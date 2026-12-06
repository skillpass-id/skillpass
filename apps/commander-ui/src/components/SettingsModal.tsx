import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Download,
  ExternalLink,
  HelpCircle,
  Info,
  Layers,
  LifeBuoy,
  LogIn,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  X,
} from "lucide-react";
import {
  api,
  getAutostartEnabled,
  getClientDiagnosticsSnapshot,
  openExternalBrowserUrl,
  requestAndroidStoragePermission,
  setAutostartEnabled,
} from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { BUILTIN_LOCALES, type TranslationKey } from "../i18n/locales";
import type {
  ClientDiagnosticsSnapshot,
  ConflictPolicy,
  DiagnosticsPayload,
  ProfileSyncMask,
  SpaceProfileConfig,
  UpdateStatusDto,
  WorkspaceDto,
} from "../types/api";
import { HelpTip } from "./HelpTip";

function formatReleaseDate(iso: string, isHu: boolean): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString(isHu ? "hu-HU" : "en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function renderInlineMd(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) {
      nodes.push(text.slice(last, m.index));
    }
    const tok = m[0];
    if (tok.startsWith("**") && tok.endsWith("**")) {
      nodes.push(<strong key={idx++}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("`") && tok.endsWith("`")) {
      nodes.push(<code key={idx++}>{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith("[")) {
      const inner = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      if (inner) {
        nodes.push(
          <a key={idx++} href={inner[2]} target="_blank" rel="noreferrer">
            {inner[1]}
          </a>
        );
      } else {
        nodes.push(tok);
      }
    }
    last = m.index + tok.length;
  }
  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes;
}

function renderReleaseBody(body: string): React.ReactNode {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const out: React.ReactNode[] = [];
  let bullets: React.ReactNode[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let skipInstallerIntro = false;
  let k = 0;

  const flushBullets = () => {
    if (bullets.length > 0) {
      out.push(<ul key={`ul-${k++}`}>{bullets}</ul>);
      bullets = [];
    }
  };

  for (const raw of lines) {
    const trimmed = raw.trim();

    if (trimmed.startsWith("```")) {
      flushBullets();
      if (inCode) {
        out.push(
          <pre key={`code-${k++}`} className="release-md-code">
            {codeLines.join("\n")}
          </pre>
        );
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(raw);
      continue;
    }

    // Skip raw Markdown installer tables & redundant URL-heavy table intro (handled cleanly by OS download buttons)
    if (trimmed.startsWith("|")) {
      flushBullets();
      continue;
    }
    if (
      /egykattintásos telepítők|one-click installers/i.test(trimmed) ||
      /válaszd ki az eszközödnek megfelelő telepítőt/i.test(trimmed)
    ) {
      skipInstallerIntro = true;
      continue;
    }
    if (skipInstallerIntro && !trimmed) {
      skipInstallerIntro = false;
      continue;
    }
    skipInstallerIntro = false;

    if (!trimmed) {
      flushBullets();
      continue;
    }

    if (trimmed.startsWith("### ")) {
      flushBullets();
      out.push(
        <h5 key={`h5-${k++}`} className="release-md-subheading">
          {renderInlineMd(trimmed.slice(4))}
        </h5>
      );
      continue;
    }
    if (trimmed.startsWith("## ")) {
      flushBullets();
      out.push(
        <h4 key={`h4-${k++}`} className="release-md-heading">
          {renderInlineMd(trimmed.slice(3))}
        </h4>
      );
      continue;
    }
    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      bullets.push(<li key={`li-${k++}`}>{renderInlineMd(trimmed.slice(2))}</li>);
      continue;
    }

    flushBullets();
    out.push(<p key={`p-${k++}`}>{renderInlineMd(trimmed)}</p>);
  }

  flushBullets();
  if (codeLines.length > 0) {
    out.push(
      <pre key={`code-${k++}`} className="release-md-code">
        {codeLines.join("\n")}
      </pre>
    );
  }
  return <div className="release-md">{out}</div>;
}

function guessOsAssetFallback(repo: string, tag: string, target?: string): { name: string; url: string } {
  const base = `https://github.com/${repo}/releases/download/${tag}`;
  const t = (target || "").toLowerCase();
  if (t.startsWith("windows")) {
    return {
      name: "SkillPass-Space-Windows-x64-Setup.exe",
      url: `${base}/SkillPass-Space-Windows-x64-Setup.exe`,
    };
  }
  if (t.startsWith("macos")) {
    const file = t.includes("aarch64")
      ? "SkillPass-Space-macOS-AppleSilicon.dmg"
      : "SkillPass-Space-macOS-Intel.dmg";
    return { name: file, url: `${base}/${file}` };
  }
  if (t.startsWith("android")) {
    return {
      name: "SkillPass-Space-Android-arm64.apk",
      url: `${base}/SkillPass-Space-Android-arm64.apk`,
    };
  }
  return {
    name: "SkillPass-Space-Linux-x64.AppImage",
    url: `${base}/SkillPass-Space-Linux-x64.AppImage`,
  };
}

export type SettingsTab =
  | "general"
  | "profile"
  | "workspaces"
  | "i18n"
  | "updates"
  | "support";

interface SettingsModalProps {
  initialTab?: SettingsTab;
  theme: "dark" | "light";
  onChangeTheme: (t: "dark" | "light") => void;
  showHidden: boolean;
  onChangeShowHidden: (v: boolean) => void;
  defaultVerify: boolean;
  onChangeDefaultVerify: (v: boolean) => void;
  defaultConflict: ConflictPolicy;
  onChangeDefaultConflict: (c: ConflictPolicy) => void;
  workspaces: WorkspaceDto[];
  activeWorkspaceId: string;
  onSelectWorkspace: (id: string) => void;
  onCreateWorkspace: (name: string) => Promise<void>;
  onUpdateActiveWorkspace: () => Promise<void>;
  onDeleteWorkspace: (id: string) => Promise<void>;
  updateStatus: UpdateStatusDto | null;
  onRefreshUpdates: () => Promise<void>;
  onOpenHelpFaq: () => void;
  profileConfig: SpaceProfileConfig | null;
  authAuthenticated: boolean;
  authUserLabel?: string;
  onOpenSkillPassAuth: () => void;
  onSaveProfile: (cfg: SpaceProfileConfig) => Promise<SpaceProfileConfig>;
  onImportProfile: (cfg: SpaceProfileConfig, mask?: ProfileSyncMask) => Promise<SpaceProfileConfig>;
  onCloudPush: (cfg: SpaceProfileConfig) => Promise<void>;
  onCloudPull: (cfg: SpaceProfileConfig) => Promise<void>;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  initialTab = "general",
  theme,
  onChangeTheme,
  showHidden,
  onChangeShowHidden,
  defaultVerify,
  onChangeDefaultVerify,
  defaultConflict,
  onChangeDefaultConflict,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onCreateWorkspace,
  onUpdateActiveWorkspace,
  onDeleteWorkspace,
  updateStatus,
  onRefreshUpdates,
  onOpenHelpFaq,
  profileConfig,
  authAuthenticated,
  authUserLabel,
  onOpenSkillPassAuth,
  onSaveProfile,
  onImportProfile,
  onCloudPush,
  onCloudPull,
  onClose,
}) => {
  const { lang, setLang, languages, customLocales, t, saveCustomLocale, deleteCustomLocale } =
    useI18n();
  const isHu = lang === "hu";
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  // Unified Profile & Cloud Config Sync state
  const [profileDraft, setProfileDraft] = useState<SpaceProfileConfig | null>(profileConfig);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileErr, setProfileErr] = useState<string | null>(null);
  const importProfileRef = useRef<HTMLInputElement>(null);
  const lastSyncedUpdatedAtRef = useRef<number>(profileConfig?.updated_at_ms ?? -1);

  useEffect(() => {
    if (!profileConfig) return;
    setProfileDraft((prev) => {
      if (!prev || profileConfig.updated_at_ms !== lastSyncedUpdatedAtRef.current) {
        lastSyncedUpdatedAtRef.current = profileConfig.updated_at_ms;
        return profileConfig;
      }
      return prev;
    });
  }, [profileConfig]);

  // Dictionary Editor state
  const [editingCode, setEditingCode] = useState<string>(
    customLocales[0]?.code || "hu"
  );
  const [dictDraft, setDictDraft] = useState<Record<string, string>>({});
  const [dictName, setDictName] = useState<string>("");
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [search, setSearch] = useState("");
  const [dictStatus, setDictStatus] = useState<string | null>(null);

  // Workspaces state
  const [newWsName, setNewWsName] = useState("");
  const [wsBusy, setWsBusy] = useState(false);

  // Updates state
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [installingTag, setInstallingTag] = useState<string | null>(null);
  const [installStatusMsg, setInstallStatusMsg] = useState<string | null>(null);
  const [installErrorMsg, setInstallErrorMsg] = useState<string | null>(null);
  const [expandedReleases, setExpandedReleases] = useState<Record<string, boolean>>({});

  const newestRelease =
    updateStatus?.releases?.find((r) => r.is_newer) || updateStatus?.releases?.[0] || null;
  const newestFallback = newestRelease
    ? guessOsAssetFallback(
        updateStatus?.repo || "skillpass-id/skillpass",
        newestRelease.tag,
        updateStatus?.target || ""
      )
    : null;
  const newestDownloadUrl =
    newestRelease?.recommended_download_url || newestFallback?.url || "";
  const newestAssetName =
    newestRelease?.recommended_asset_name || newestFallback?.name || "";

  const handleInstallRelease = async (
    tag: string,
    downloadUrl: string,
    assetName?: string
  ) => {
    setInstallErrorMsg(null);
    setInstallStatusMsg(null);
    if (!downloadUrl) return;
    const isAndroid =
      typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
    if (isAndroid) {
      openExternalBrowserUrl(downloadUrl);
      setInstallStatusMsg(
        isHu
          ? "APK letöltés megnyitva a böngészőben."
          : "Opened APK download in system browser."
      );
      return;
    }
    setInstallingTag(tag);
    try {
      const res = await api.updatesInstall({
        download_url: downloadUrl,
        asset_name: assetName,
      });
      setInstallStatusMsg(
        isHu
          ? `Telepítő letöltve és elindítva (${res.path}). Kövesd a telepítő ablakot!`
          : `Installer downloaded and launched (${res.path}).`
      );
    } catch (e) {
      setInstallErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setInstallingTag(null);
    }
  };

  // Diagnostics state
  const [diag, setDiag] = useState<DiagnosticsPayload | null>(null);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [diagClient, setDiagClient] = useState<ClientDiagnosticsSnapshot>(() =>
    getClientDiagnosticsSnapshot()
  );
  const [diagLoading, setDiagLoading] = useState(false);
  const [ticketCopied, setTicketCopied] = useState(false);

  const loadDiagnostics = async () => {
    setDiagLoading(true);
    setDiagError(null);
    setDiagClient(getClientDiagnosticsSnapshot());
    try {
      const res = await api.diagnostics();
      setDiag(res);
    } catch (e) {
      setDiag(null);
      setDiagError(e instanceof Error ? e.message : String(e));
    } finally {
      setDiagClient(getClientDiagnosticsSnapshot());
      setDiagLoading(false);
    }
  };

  // Desktop autostart state (null on mobile/web)
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [autostartBusy, setAutostartBusy] = useState(false);

  useEffect(() => {
    getAutostartEnabled()
      .then(setAutostart)
      .catch(() => setAutostart(null));
  }, []);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (tab === "support") {
      void loadDiagnostics();
    }
  }, [tab]);

  useEffect(() => {
    if (editingCode === "hu" || editingCode === "en") {
      setDictName(editingCode === "hu" ? "Magyar" : "English");
      setDictDraft({ ...BUILTIN_LOCALES[editingCode] });
    } else {
      const found = customLocales.find((l) => l.code === editingCode);
      if (found) {
        setDictName(found.name);
        setDictDraft({ ...BUILTIN_LOCALES.en, ...found.strings });
      }
    }
  }, [customLocales, editingCode]);

  const allKeys = useMemo(
    () => Object.keys(BUILTIN_LOCALES.hu) as TranslationKey[],
    []
  );

  const filteredKeys = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allKeys;
    return allKeys.filter(
      (k) =>
        k.toLowerCase().includes(q) ||
        BUILTIN_LOCALES.hu[k].toLowerCase().includes(q) ||
        BUILTIN_LOCALES.en[k].toLowerCase().includes(q) ||
        (dictDraft[k] || "").toLowerCase().includes(q)
    );
  }, [allKeys, dictDraft, search]);

  const isCustomEditing = editingCode !== "hu" && editingCode !== "en";

  const handleCreateLanguage = async () => {
    const clean = newCode.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (clean.length < 2) {
      setDictStatus("Adj meg legalább 2 karakteres nyelvi kódot (pl. de, sk)!");
      return;
    }
    const name = newName.trim() || clean.toUpperCase();
    await saveCustomLocale(clean, name, { ...BUILTIN_LOCALES.en });
    setEditingCode(clean);
    setLang(clean);
    setNewCode("");
    setNewName("");
    setDictStatus(t("settings.i18n.saved"));
  };

  const handleSaveDictionary = async () => {
    if (!isCustomEditing) return;
    await saveCustomLocale(editingCode, dictName || editingCode.toUpperCase(), dictDraft);
    setDictStatus(t("settings.i18n.saved"));
  };

  const handleExportJson = () => {
    const payload = {
      code: editingCode,
      name: dictName || editingCode,
      strings: dictDraft,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `skillpass-${editingCode}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as {
        code?: string;
        name?: string;
        strings?: Record<string, string>;
      };
      const code = (parsed.code || file.name.replace(/\.json$/i, "")).toLowerCase();
      if (!code || !parsed.strings) {
        setDictStatus("Érvénytelen nyelvi JSON fájl.");
        return;
      }
      await saveCustomLocale(code, parsed.name || code.toUpperCase(), parsed.strings);
      setEditingCode(code);
      setLang(code);
      setDictStatus(t("settings.i18n.saved"));
    } catch {
      setDictStatus("Nem sikerült beolvasni a JSON fájlt.");
    }
    e.target.value = "";
  };

  const diagText = useMemo(() => {
    const aDev = diagClient.androidDevice;
    const lines: string[] = [
      `=== SkillPass Space Diagnostics Report ===`,
      `Generated: ${new Date().toISOString()}`,
      `App Version: v${diag?.version || updateStatus?.current_version || "2.0.2"}`,
      "",
      `[APP & DEVICE]`,
      `OS / Arch: ${diag?.os || "?"} / ${diag?.arch || "?"}${diag?.hostname ? ` (${diag.hostname})` : ""}`,
      `Platform / Viewport: ${diagClient.platform || "?"} · ${diagClient.viewport || "?"}`,
      `WebView Origin: ${diagClient.origin}`,
      `Tauri Runtime: ${diagClient.isTauri ? "yes" : "no"}`,
      `User-Agent: ${diagClient.userAgent}`,
    ];
    if (aDev) {
      lines.push(
        `Android Device: ${aDev.manufacturer || ""} ${aDev.model || ""} (${aDev.device || ""}) · Android ${aDev.android_version || "?"} (API ${aDev.sdk_int ?? "?"}) · ABIs: ${aDev.abis || "?"}`,
        `Android Package: ${aDev.package_name || "?"} (${aDev.app_version || "?"})`
      );
    }
    lines.push(
      "",
      `[DAEMON & TRANSPORT]`,
      `Transport Mode: ${diagClient.transport}`,
      `Daemon URL: ${diagClient.daemonUrl}`,
      `Daemon Diagnostics Fetch: ${diagError ? `FAILED (${diagError})` : diag ? "OK" : diagLoading ? "loading" : "unavailable"}`
    );
    if (diag?.data_dirs) {
      lines.push(
        `Home Dir: ${diag.data_dirs.home_dir || "(unset)"}`,
        `Workspaces Dir: ${diag.data_dirs.workspaces_dir}`,
        `Locales Dir: ${diag.data_dirs.locales_dir}`,
        `Snapshots Dir: ${diag.data_dirs.snapshots_dir}`
      );
    }
    lines.push("", `[PERMISSIONS & STORAGE]`);
    if (aDev) {
      lines.push(
        `Android All-Files Permission (MANAGE_EXTERNAL_STORAGE): ${aDev.all_files_access ? "GRANTED" : "MISSING"}`,
        `Android /storage/emulated/0 Java CanRead: ${aDev.storage_root_readable} (entries: ${aDev.storage_root_entries ?? -1})`
      );
    }
    if (diag?.storage) {
      lines.push(
        `Rust Home Readable: ${diag.storage.home_readable}`,
        `Volumes Detected (${diag.storage.volumes_count}): ${diag.storage.volume_labels.join(", ") || "none"}`
      );
      if (diag.storage.android_storage_readable != null) {
        lines.push(
          `Android /storage/emulated/0 Rust ReadDir: ${diag.storage.android_storage_readable} (entries: ${diag.storage.android_storage_entries ?? "?"})`
        );
      }
    }
    lines.push("", `[AUTH & P2P SYNC]`);
    if (diag?.auth) {
      lines.push(
        `SkillPass.ID Auth: ${diag.auth.authenticated ? "authenticated" : "signed_out"} (${diag.auth.issuer_url})`,
        `Token Store Backend: ${diag.auth.token_store_backend}`,
        `Auth Last Error: ${diag.auth.last_error || "none"}`
      );
    } else {
      lines.push(`SkillPass.ID UI Auth State: ${authAuthenticated ? "authenticated" : "signed_out"}`);
    }
    if (diag?.sync) {
      lines.push(
        `P2P Sync: ${diag.sync.enabled ? (diag.sync.running ? "running" : "paused") : "disabled"} · Peers online: ${diag.sync.peers_online}/${diag.sync.peers_total}`,
        `Sync Dir: ${diag.sync.sync_dir || "(unset)"}`,
        `Sync Last Error: ${diag.sync.last_error || "none"}`
      );
    }
    lines.push(
      `Transfers: ${diag?.total_jobs ?? 0} total, ${diag?.active_jobs ?? 0} active`,
      "",
      `[RECENT CLIENT / API ERRORS (${diagClient.recentErrors.length})]`
    );
    if (diagClient.recentErrors.length === 0) {
      lines.push("none");
    } else {
      for (const err of diagClient.recentErrors) {
        lines.push(`- [${err.time}] (${err.transport}) ${err.endpoint}: ${err.error}`);
      }
    }
    lines.push("", `[RECENT TRANSFER ERRORS (${diag?.recent_errors?.length ?? 0})]`);
    if (!diag?.recent_errors?.length) {
      lines.push("none");
    } else {
      for (const e of diag.recent_errors) {
        lines.push(`- [${e.job_id}] ${e.source_path}: ${e.error || ""}`);
      }
    }
    return lines.join("\n");
  }, [authAuthenticated, diag, diagClient, diagError, diagLoading, updateStatus?.current_version]);

  const exportDiagTxt = () => {
    const blob = new Blob([diagText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `skillpass-diagnostics-v${diag?.version || updateStatus?.current_version || "2.0.2"}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const mailtoHref = `mailto:support@skillpass.id?subject=${encodeURIComponent(
    `SkillPass Support (${diag?.version || ""})`
  )}&body=${encodeURIComponent(`\n\n---\n${diagText}`)}`;

  const issueHref = `https://github.com/skillpass-id/skillpass/issues/new?title=${encodeURIComponent(
    `SkillPass Issue`
  )}&body=${encodeURIComponent(diagText)}`;

  const ticketUrl = `https://skillpass.id/${isHu ? "hu" : "en"}/account/tickets/add`;

  const openSkillPassTicket = async () => {
    try {
      await navigator.clipboard?.writeText(diagText);
      setTicketCopied(true);
      window.setTimeout(() => setTicketCopied(false), 3200);
    } catch {
      // Ignore clipboard permission failure
    }
    openExternalBrowserUrl(ticketUrl);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{t("settings.title")}</h3>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="settings-tabs">
          <button
            className={`btn-sm ${tab === "general" ? "primary" : ""}`}
            onClick={() => setTab("general")}
          >
            {t("settings.tab.general")}
          </button>
          <button
            className={`btn-sm ${tab === "profile" ? "primary" : ""}`}
            onClick={() => setTab("profile")}
          >
            {t("settings.tab.profile")}
          </button>
          <button
            className={`btn-sm ${tab === "workspaces" ? "primary" : ""}`}
            onClick={() => setTab("workspaces")}
          >
            {t("settings.tab.workspaces")}
          </button>
          <button
            className={`btn-sm ${tab === "i18n" ? "primary" : ""}`}
            onClick={() => setTab("i18n")}
          >
            {t("settings.tab.i18n")}
          </button>
          <button
            className={`btn-sm ${tab === "updates" ? "primary" : ""}`}
            onClick={() => setTab("updates")}
          >
            {t("settings.tab.updates")}
          </button>
          <button
            className={`btn-sm ${tab === "support" ? "primary" : ""}`}
            onClick={() => setTab("support")}
          >
            {t("settings.tab.support")}
          </button>
        </div>

        {tab === "general" && (
          <div className="settings-body">
            <label className="modal-field">
              <span>{t("settings.lang_label")}</span>
              <select value={lang} onChange={(e) => setLang(e.target.value)}>
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.code.toUpperCase()})
                  </option>
                ))}
              </select>
            </label>

            <label className="modal-field">
              <span>{t("settings.theme_label")}</span>
              <select
                value={theme}
                onChange={(e) => onChangeTheme(e.target.value as "dark" | "light")}
              >
                <option value="light">{t("topbar.theme.light")}</option>
                <option value="dark">{t("topbar.theme.dark")}</option>
              </select>
            </label>

            <label className="modal-check">
              <input
                type="checkbox"
                checked={showHidden}
                onChange={(e) => onChangeShowHidden(e.target.checked)}
              />
              <span>{t("settings.show_hidden")}</span>
              <HelpTip text={t("help.show_hidden")} />
            </label>

            <label className="modal-check">
              <input
                type="checkbox"
                checked={defaultVerify}
                onChange={(e) => onChangeDefaultVerify(e.target.checked)}
              />
              <span>{t("settings.verify_default")}</span>
              <HelpTip text={t("help.verify_blake3")} />
            </label>

            {autostart !== null && (
              <label className="modal-check">
                <input
                  type="checkbox"
                  checked={autostart}
                  disabled={autostartBusy}
                  onChange={async (e) => {
                    const next = e.target.checked;
                    setAutostartBusy(true);
                    try {
                      const applied = await setAutostartEnabled(next);
                      setAutostart(applied);
                    } finally {
                      setAutostartBusy(false);
                    }
                  }}
                />
                <span>
                  {isHu
                    ? "Automatikus indítás a rendszerrel (tálcán)"
                    : "Launch automatically on system startup (in tray)"}
                </span>
              </label>
            )}

            <label className="modal-field">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                {t("settings.conflict_default")}
                <HelpTip text={t("help.conflict_policy")} />
              </span>
              <select
                value={defaultConflict}
                onChange={(e) =>
                  onChangeDefaultConflict(e.target.value as ConflictPolicy)
                }
              >
                <option value="overwrite_newer">{t("modal.conflict.overwrite_newer")}</option>
                <option value="overwrite">{t("modal.conflict.overwrite")}</option>
                <option value="skip">{t("modal.conflict.skip")}</option>
                <option value="rename">{t("modal.conflict.rename")}</option>
              </select>
            </label>
          </div>
        )}

        {tab === "profile" && profileDraft && (
          <div className="settings-body">
            <div className="sp-auth-session-card" style={{ marginTop: 0 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  {authAuthenticated ? <UserCheck size={16} /> : <ShieldCheck size={16} />}
                  <div>
                    <strong>
                      {authAuthenticated
                        ? `${isHu ? "SkillPass.ID csatlakoztatva:" : "SkillPass.ID signed in:"} ${authUserLabel || profileDraft.account_sub || ""}`
                        : isHu
                          ? "Nincs aktív SkillPass.ID munkamenet"
                          : "No active SkillPass.ID session"}
                    </strong>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>
                      {isHu
                        ? "A kijelölt beállítások minden belépett eszközön visszatölthetők (kulcsok és jelszavak nélkül)."
                        : "Selected settings can sync across signed-in devices (zero secrets or keys included)."}
                    </div>
                  </div>
                </div>
                <button className="btn-sm" onClick={onOpenSkillPassAuth}>
                  {authAuthenticated
                    ? isHu
                      ? "Fiók megnyitása"
                      : "Open Account"
                    : isHu
                      ? "Belépés SkillPass.ID-vel"
                      : "Sign in with SkillPass.ID"}
                </button>
              </div>
            </div>

            <div>
              <strong style={{ fontSize: 12.5 }}>
                {isHu
                  ? "Mit tartalmazzon a mentett / szinkronizált konfig?"
                  : "Which sections should be saved & synced?"}
              </strong>
              <div className="sp-auth-grid" style={{ marginTop: 8 }}>
                {(
                  [
                    ["general", isHu ? "Általános, téma, nyelv és elrendezés" : "General, theme, language & layout"],
                    ["workspaces", isHu ? "Munkaterületek, Store appok és widgetek" : "Workspaces, Store apps & widgets"],
                    ["hotlist", isHu ? "Hotlist / Kedvenc mappák" : "Hotlist / Starred folders"],
                    ["locales", isHu ? "Egyéni nyelvek és szótárak" : "Custom languages & dictionaries"],
                    ["sync_prefs", isHu ? "P2P Sync beállítások (eszköznév, időzítés)" : "P2P Sync preferences (no keys)"],
                    ["editor_prefs", isHu ? "Szerkesztő / IDE beállítások" : "Editor / IDE preferences"],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="modal-check">
                    <input
                      type="checkbox"
                      checked={Boolean(profileDraft.sync_mask[key])}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          sync_mask: { ...profileDraft.sync_mask, [key]: e.target.checked },
                        })
                      }
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="faq-card">
              <strong style={{ fontSize: 12.5 }}>
                {isHu ? "Szerkesztő & IDE preferenciák" : "Editor & IDE Preferences"}
              </strong>
              <div className="sp-auth-grid" style={{ marginTop: 8 }}>
                <label className="modal-check">
                  <input
                    type="checkbox"
                    checked={profileDraft.sections.editor_prefs.autosave}
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        sections: {
                          ...profileDraft.sections,
                          editor_prefs: {
                            ...profileDraft.sections.editor_prefs,
                            autosave: e.target.checked,
                          },
                        },
                      })
                    }
                  />
                  <span>{isHu ? "Automatikus piszkozat-mentés" : "Autosave draft"}</span>
                </label>
                <label className="modal-check">
                  <input
                    type="checkbox"
                    checked={profileDraft.sections.editor_prefs.confirm_unsaved_close}
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        sections: {
                          ...profileDraft.sections,
                          editor_prefs: {
                            ...profileDraft.sections.editor_prefs,
                            confirm_unsaved_close: e.target.checked,
                          },
                        },
                      })
                    }
                  />
                  <span>{isHu ? "Kilépési jóváhagyás mentetlen fájlnál" : "Confirm close on unsaved changes"}</span>
                </label>
                <label className="modal-check">
                  <input
                    type="checkbox"
                    checked={profileDraft.sections.editor_prefs.csv_colorize}
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        sections: {
                          ...profileDraft.sections,
                          editor_prefs: {
                            ...profileDraft.sections.editor_prefs,
                            csv_colorize: e.target.checked,
                          },
                        },
                      })
                    }
                  />
                  <span>{isHu ? "CSV oszlopszínezés" : "CSV column highlighting"}</span>
                </label>
                <label className="modal-field">
                  <span>{isHu ? "Betűméret (px)" : "Font size (px)"}</span>
                  <input
                    type="number"
                    min={10}
                    max={24}
                    className="path-input"
                    value={profileDraft.sections.editor_prefs.font_size}
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        sections: {
                          ...profileDraft.sections,
                          editor_prefs: {
                            ...profileDraft.sections.editor_prefs,
                            font_size: Number(e.target.value) || 13,
                          },
                        },
                      })
                    }
                  />
                </label>
              </div>
            </div>

            <div className="faq-card">
              <strong style={{ fontSize: 12.5 }}>
                {isHu ? "SkillPass.ID Felhős Konfig Végpont" : "SkillPass.ID Cloud Config Endpoint"}
              </strong>
              <label className="modal-check" style={{ marginTop: 6 }}>
                <input
                  type="checkbox"
                  checked={profileDraft.sync_mask.cloud_sync_enabled}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      sync_mask: {
                        ...profileDraft.sync_mask,
                        cloud_sync_enabled: e.target.checked,
                      },
                    })
                  }
                />
                <span>
                  {isHu
                    ? "Automatikus szinkronizálás engedélyezése SkillPass.ID belépéskor"
                    : "Enable automatic sync upon SkillPass.ID login"}
                </span>
              </label>
              <label className="modal-field" style={{ marginTop: 6 }}>
                <span>{isHu ? "App-Config API URL (api.sios.ws)" : "App-Config API URL (api.sios.ws)"}</span>
                <input
                  className="path-input"
                  value={profileDraft.cloud_endpoint_url}
                  onChange={(e) =>
                    setProfileDraft({ ...profileDraft, cloud_endpoint_url: e.target.value })
                  }
                />
              </label>
            </div>

            {profileMsg && (
              <div className="dict-status">
                <Check size={13} /> {profileMsg}
              </div>
            )}
            {profileErr && <div className="sp-auth-err">{profileErr}</div>}

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button
                className="btn-sm primary"
                disabled={profileBusy}
                onClick={async () => {
                  setProfileBusy(true);
                  setProfileErr(null);
                  setProfileMsg(null);
                  try {
                    const saved = await onSaveProfile(profileDraft);
                    setProfileDraft(saved);
                    setProfileMsg(isHu ? "Teljes profil elmentve helyben." : "Profile saved locally.");
                  } catch (err) {
                    setProfileErr(err instanceof Error ? err.message : String(err));
                  } finally {
                    setProfileBusy(false);
                  }
                }}
              >
                <Save size={13} /> {isHu ? "Beállítások mentése" : "Save Config"}
              </button>

              <button
                className="btn-sm"
                disabled={profileBusy || !authAuthenticated}
                onClick={async () => {
                  setProfileBusy(true);
                  setProfileErr(null);
                  setProfileMsg(null);
                  try {
                    await onCloudPush(profileDraft);
                    setProfileMsg(
                      isHu
                        ? "Konfig feltöltve a SkillPass.ID fiókodba!"
                        : "Config uploaded to your SkillPass.ID account!"
                    );
                  } catch (err) {
                    setProfileErr(err instanceof Error ? err.message : String(err));
                  } finally {
                    setProfileBusy(false);
                  }
                }}
              >
                <Cloud size={13} /> {isHu ? "Feltöltés fiókba" : "Push to Account"}
              </button>

              <button
                className="btn-sm"
                disabled={profileBusy || !authAuthenticated}
                onClick={async () => {
                  setProfileBusy(true);
                  setProfileErr(null);
                  setProfileMsg(null);
                  try {
                    await onCloudPull(profileDraft);
                    setProfileMsg(
                      isHu
                        ? "Konfig betöltve és alkalmazva a SkillPass.ID fiókodból!"
                        : "Config pulled and applied from SkillPass.ID!"
                    );
                  } catch (err) {
                    setProfileErr(err instanceof Error ? err.message : String(err));
                  } finally {
                    setProfileBusy(false);
                  }
                }}
              >
                <RefreshCw size={13} /> {isHu ? "Betöltés fiókból" : "Pull from Account"}
              </button>

              <button
                className="btn-sm"
                disabled={profileBusy}
                onClick={async () => {
                  setProfileErr(null);
                  try {
                    await onSaveProfile(profileDraft);
                    const exported = await api.profileExport();
                    const blob = new Blob([JSON.stringify(exported, null, 2)], {
                      type: "application/json",
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    a.download = "skillpass-space-profile.json";
                    a.click();
                    URL.revokeObjectURL(url);
                    setProfileMsg(isHu ? "Exportálva JSON fájlba." : "Exported JSON profile.");
                  } catch (err) {
                    setProfileErr(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                <Download size={13} /> {isHu ? "Export JSON" : "Export JSON"}
              </button>

              <button
                className="btn-sm"
                disabled={profileBusy}
                onClick={() => importProfileRef.current?.click()}
              >
                <Upload size={13} /> {isHu ? "Import JSON" : "Import JSON"}
              </button>
              <input
                ref={importProfileRef}
                type="file"
                accept=".json,application/json"
                style={{ display: "none" }}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setProfileBusy(true);
                  setProfileErr(null);
                  setProfileMsg(null);
                  try {
                    const parsed = JSON.parse(await f.text()) as SpaceProfileConfig;
                    const merged = await onImportProfile(parsed, profileDraft.sync_mask);
                    setProfileDraft(merged);
                    setProfileMsg(
                      isHu
                        ? "Profil importálva és alkalmazva!"
                        : "Profile imported & applied!"
                    );
                  } catch (err) {
                    setProfileErr(err instanceof Error ? err.message : String(err));
                  } finally {
                    setProfileBusy(false);
                  }
                }}
              />
            </div>
          </div>
        )}

        {tab === "workspaces" && (
          <div className="settings-body">
            <p className="modal-sub">{t("settings.ws.intro")}</p>

            <div className="dict-add-row">
              <input
                className="filter-input"
                style={{ flex: 1 }}
                placeholder={t("settings.ws.new_ph")}
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
              />
              <button
                className="btn-sm primary"
                disabled={wsBusy || !newWsName.trim()}
                onClick={async () => {
                  setWsBusy(true);
                  try {
                    await onCreateWorkspace(newWsName.trim());
                    setNewWsName("");
                  } finally {
                    setWsBusy(false);
                  }
                }}
              >
                <Plus size={13} /> {t("settings.ws.save_current")}
              </button>
              <button
                className="btn-sm"
                disabled={wsBusy}
                onClick={async () => {
                  setWsBusy(true);
                  try {
                    await onUpdateActiveWorkspace();
                  } finally {
                    setWsBusy(false);
                  }
                }}
              >
                <Save size={13} /> {t("settings.ws.update_active")}
              </button>
            </div>

            <div className="dict-list">
              {workspaces.map((ws) => {
                const active = ws.id === activeWorkspaceId;
                return (
                  <div key={ws.id} className="ws-card">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <Layers size={14} />
                        <strong>{ws.name}</strong>
                        {active && (
                          <span className="pill-badge ok">
                            <Check size={11} /> Aktív
                          </span>
                        )}
                      </div>
                      <div className="dict-ref" style={{ marginTop: 4 }}>
                        {ws.left_uri || "local:///"} ↔ {ws.right_uri || "local:///"} ·{" "}
                        {ws.language.toUpperCase()} · {ws.theme} ·{" "}
                        {ws.installed_apps.length} app / {ws.pinned_widgets.length} widget
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6 }}>
                      {!active && (
                        <button
                          className="btn-sm primary"
                          onClick={() => onSelectWorkspace(ws.id)}
                        >
                          Váltás
                        </button>
                      )}
                      {workspaces.length > 1 && (
                        <button
                          className="btn-sm danger"
                          disabled={wsBusy}
                          onClick={() => onDeleteWorkspace(ws.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === "i18n" && (
          <div className="settings-body">
            <div className="dict-add-row">
              <input
                className="filter-input"
                style={{ width: 130 }}
                placeholder={t("settings.i18n.code_ph")}
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
              />
              <input
                className="filter-input"
                style={{ flex: 1 }}
                placeholder={t("settings.i18n.name_ph")}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <button className="btn-sm primary" onClick={handleCreateLanguage}>
                <Plus size={13} /> {t("settings.i18n.add_btn")}
              </button>
              <label className="btn-sm" style={{ cursor: "pointer" }}>
                <Upload size={13} /> {t("settings.i18n.import_btn")}
                <input
                  type="file"
                  accept=".json,application/json"
                  style={{ display: "none" }}
                  onChange={handleImportJson}
                />
              </label>
            </div>

            <div className="dict-toolbar">
              <select
                value={editingCode}
                onChange={(e) => {
                  setEditingCode(e.target.value);
                  setDictStatus(null);
                }}
              >
                {languages.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.code.toUpperCase()})
                  </option>
                ))}
              </select>

              <input
                type="search"
                className="filter-input"
                style={{ flex: 1 }}
                placeholder={t("settings.i18n.search_ph")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />

              <button className="btn-sm" onClick={handleExportJson}>
                <Download size={13} /> {t("settings.i18n.export_btn")}
              </button>

              {isCustomEditing && (
                <>
                  <button className="btn-sm primary" onClick={handleSaveDictionary}>
                    <Save size={13} /> {t("settings.i18n.save_btn")}
                  </button>
                  <button
                    className="btn-sm danger"
                    onClick={() => {
                      deleteCustomLocale(editingCode);
                      setEditingCode("hu");
                    }}
                  >
                    <Trash2 size={13} /> {t("settings.i18n.delete_btn")}
                  </button>
                </>
              )}
            </div>

            {!isCustomEditing && (
              <div className="dict-note">{t("settings.i18n.readonly_note")}</div>
            )}
            {dictStatus && <div className="dict-status">{dictStatus}</div>}

            <div className="dict-list">
              {filteredKeys.map((k) => (
                <div key={k} className="dict-item">
                  <div className="dict-key">
                    <code>{k}</code>
                    <span className="dict-ref">
                      HU: {BUILTIN_LOCALES.hu[k]} | EN: {BUILTIN_LOCALES.en[k]}
                    </span>
                  </div>
                  <input
                    className="path-input"
                    readOnly={!isCustomEditing}
                    value={dictDraft[k] ?? ""}
                    onChange={(e) =>
                      setDictDraft((prev) => ({ ...prev, [k]: e.target.value }))
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "updates" && (
          <div className="settings-body">
            <div className="ws-card">
              <div>
                <strong>
                  {t("settings.updates.current")} v{updateStatus?.current_version || "2.5.1"}
                </strong>
                <div className="dict-ref" style={{ marginTop: 3 }}>
                  {updateStatus?.last_error
                    ? `${isHu ? "Hiba" : "Error"}: ${updateStatus.last_error}`
                    : updateStatus?.update_available && updateStatus.latest_version
                    ? `${t("settings.updates.available")} ${updateStatus.latest_version}`
                    : t("settings.updates.up_to_date")}
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                {updateStatus?.update_available && newestDownloadUrl && (
                  <button
                    type="button"
                    className="btn-sm primary"
                    disabled={installingTag !== null}
                    onClick={() =>
                      void handleInstallRelease(
                        newestRelease?.tag || updateStatus.latest_version || "latest",
                        newestDownloadUrl,
                        newestAssetName
                      )
                    }
                  >
                    {installingTag ? (
                      <RefreshCw size={13} className="spin" />
                    ) : (
                      <Download size={13} />
                    )}{" "}
                    {installingTag
                      ? isHu
                        ? "Letöltés…"
                        : "Downloading…"
                      : isHu
                        ? `Frissítés telepítése (${updateStatus.latest_version || "új"})`
                        : `Install Update (${updateStatus.latest_version || "new"})`}
                  </button>
                )}
                <button
                  className={`btn-sm ${updateStatus?.update_available ? "" : "primary"}`}
                  disabled={checkingUpdates || installingTag !== null}
                  onClick={async () => {
                    setCheckingUpdates(true);
                    try {
                      await onRefreshUpdates();
                    } finally {
                      setCheckingUpdates(false);
                    }
                  }}
                >
                  <RefreshCw size={13} className={checkingUpdates ? "spin" : ""} />{" "}
                  {checkingUpdates ? t("settings.updates.checking") : t("settings.updates.check")}
                </button>
              </div>
            </div>

            {installStatusMsg && <div className="dict-status">{installStatusMsg}</div>}
            {installErrorMsg && <div className="viewer-warn">{installErrorMsg}</div>}

            <div className="release-rollback-hint">
              <Info size={14} style={{ flexShrink: 0 }} />
              <span>
                {isHu
                  ? "Minden kiadás külön verzióként marad elérhető. Egy korábbi verzióra való visszaálláshoz töltsd le és indítsd el az adott verzió telepítőjét — a helyi beállításaid és fájljaid megmaradnak."
                  : "Every release remains published sequentially. To roll back, download and launch an earlier version's installer — your settings and files remain intact."}
              </span>
            </div>

            <div className="release-list">
              {(!updateStatus?.releases || updateStatus.releases.length === 0) && (
                <div className="faq-card">
                  <strong>{isHu ? "Még nincs lekérdezett kiadási lista" : "No release history loaded yet"}</strong>
                  <p>
                    {isHu
                      ? "Kattints a „Frissítések keresése most” gombra a GitHub kiadások és visszaállási verziók betöltéséhez."
                      : "Click 'Check for updates now' to load release notes and rollback installers from GitHub."}
                  </p>
                </div>
              )}

              {updateStatus?.releases?.map((r, idx) => {
                const defaultExpanded = idx < 2 || r.is_current || r.is_newer;
                const isExpanded = expandedReleases[r.tag] ?? defaultExpanded;
                const dateLabel = formatReleaseDate(r.published_at, isHu);
                const fallback = guessOsAssetFallback(
                  updateStatus.repo || "skillpass-id/skillpass",
                  r.tag,
                  updateStatus.target
                );
                const downloadUrl = r.recommended_download_url || fallback.url;
                const assetName = r.recommended_asset_name || fallback.name;

                return (
                  <div
                    key={r.tag}
                    className={`release-card ${r.is_current ? "current" : ""} ${r.is_newer ? "newer" : ""}`}
                  >
                    <div className="release-head">
                      <div className="release-title-group">
                        <strong>{r.name || r.tag}</strong>
                        <code>{r.tag}</code>
                        {dateLabel && (
                          <span className="release-date">
                            <Calendar size={11} /> {dateLabel}
                          </span>
                        )}
                        {r.is_current && (
                          <span className="pill-badge ok">
                            {isHu ? "Jelenlegi" : "Current"}
                          </span>
                        )}
                        {r.is_newer && (
                          <span className="pill-badge warn">
                            {isHu ? "Új kiadás" : "New release"}
                          </span>
                        )}
                        {r.is_older && (
                          <span className="pill-badge muted">
                            {isHu ? "Korábbi verzió" : "Previous"}
                          </span>
                        )}
                      </div>

                      <div className="release-actions">
                        {r.is_newer && (
                          <button
                            type="button"
                            className="btn-sm primary"
                            disabled={installingTag !== null}
                            onClick={() =>
                              void handleInstallRelease(r.tag, downloadUrl, assetName)
                            }
                            title={assetName}
                          >
                            {installingTag === r.tag ? (
                              <RefreshCw size={12} className="spin" />
                            ) : (
                              <Download size={12} />
                            )}{" "}
                            {installingTag === r.tag
                              ? isHu
                                ? "Letöltés…"
                                : "Downloading…"
                              : isHu
                                ? "Frissítés telepítése"
                                : "Install Update"}
                          </button>
                        )}
                        {r.is_older && (
                          <button
                            type="button"
                            className="btn-sm"
                            disabled={installingTag !== null}
                            onClick={() =>
                              void handleInstallRelease(r.tag, downloadUrl, assetName)
                            }
                            title={assetName}
                          >
                            <RotateCcw size={12} />{" "}
                            {isHu ? "Visszaállás erre a verzióra" : "Roll back to this version"}
                          </button>
                        )}
                        {r.is_current && (
                          <button
                            type="button"
                            className="btn-sm"
                            disabled={installingTag !== null}
                            onClick={() =>
                              void handleInstallRelease(r.tag, downloadUrl, assetName)
                            }
                            title={assetName}
                          >
                            <Download size={12} />{" "}
                            {isHu ? "Telepítő" : "Installer"}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => openExternalBrowserUrl(r.html_url)}
                        >
                          <ExternalLink size={12} /> GitHub
                        </button>
                        {r.body && (
                          <button
                            className="btn-sm"
                            onClick={() =>
                              setExpandedReleases((prev) => ({
                                ...prev,
                                [r.tag]: !isExpanded,
                              }))
                            }
                            title={isHu ? "Részletek mutatása / elrejtése" : "Show / hide notes"}
                          >
                            {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && r.body && (
                      <div className="release-notes-wrap">{renderReleaseBody(r.body)}</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === "support" && (
          <div className="settings-body">
            <div className="faq-first-box">
              <div>
                <strong>{t("settings.support.faq_first")}</strong>
              </div>
              <button className="btn-sm primary" onClick={onOpenHelpFaq}>
                <HelpCircle size={13} /> {t("settings.support.open_faq")}
              </button>
            </div>

            <div className="ws-card">
              <div style={{ minWidth: 0, flex: 1 }}>
                <strong>
                  {authAuthenticated
                    ? isHu
                      ? `Bejelentkezve: ${authUserLabel || "SkillPass.ID"}`
                      : `Signed in as ${authUserLabel || "SkillPass.ID"}`
                    : isHu
                      ? "Nincs aktív SkillPass.ID munkamenet"
                      : "Not signed in to SkillPass.ID"}
                </strong>
                <div className="dict-ref" style={{ marginTop: 3 }}>
                  {authAuthenticated
                    ? isHu
                      ? "Privát hibajegyet közvetlenül a SkillPass.ID fiókodban nyithatsz (a diagnosztikát automatikusan a vágólapra másoljuk)."
                      : "Open a support ticket directly inside your SkillPass.ID account (diagnostics are copied to clipboard automatically)."
                    : isHu
                      ? "Belépés nélkül nyilvános visszajelzést és hibabejelentést a GitHubon tudsz küldeni, vagy beléphetsz a SkillPass.ID fiókodba."
                      : "Without signing in, send public feedback on GitHub Issues or sign in to open a SkillPass.ID ticket."}
                </div>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", flexShrink: 0 }}>
                {authAuthenticated ? (
                  <button className="btn-sm primary" onClick={openSkillPassTicket}>
                    <LifeBuoy size={13} />{" "}
                    {isHu ? "Hibajegy nyitása (SkillPass.ID)" : "Open Ticket (SkillPass.ID)"}
                  </button>
                ) : (
                  <>
                    <button
                      className="btn-sm primary"
                      onClick={() => openExternalBrowserUrl(issueHref)}
                    >
                      <MessageSquarePlus size={13} />{" "}
                      {isHu ? "Visszajelzés GitHubon" : "Feedback on GitHub"}
                    </button>
                    <button
                      className="btn-sm"
                      onClick={() => {
                        onClose();
                        onOpenSkillPassAuth();
                      }}
                    >
                      <LogIn size={13} />{" "}
                      {isHu ? "Belépés SkillPass.ID-vel" : "Sign in with SkillPass.ID"}
                    </button>
                  </>
                )}
              </div>
            </div>

            {ticketCopied && (
              <div className="dict-status">
                {isHu
                  ? "Diagnosztikai adatok a vágólapra másolva — illeszd be a hibajegybe (⌘/Ctrl+V)."
                  : "Diagnostics copied to clipboard — paste into the ticket form."}
              </div>
            )}

            <div className="diag-summary-grid">
              <div className="diag-chip-card">
                <span className="diag-chip-label">{isHu ? "Verzió & Eszköz" : "Version & Device"}</span>
                <strong>
                  v{diag?.version || updateStatus?.current_version || "2.0.2"} ·{" "}
                  {diagClient.androidDevice
                    ? `${diagClient.androidDevice.manufacturer || ""} ${diagClient.androidDevice.model || ""}`.trim()
                    : `${diag?.os || diagClient.platform || "?"}`}
                </strong>
              </div>
              <div className="diag-chip-card">
                <span className="diag-chip-label">{isHu ? "Daemon & Kapcsolat" : "Daemon & Link"}</span>
                <strong style={{ color: diagError ? "#f87171" : "#22c55e" }}>
                  {diagError
                    ? isHu
                      ? "Kapcsolati hiba"
                      : "Link error"
                    : `OK (${diagClient.transport === "tauri-ipc" ? "Tauri IPC" : "HTTP"})`}
                </strong>
              </div>
              <div className="diag-chip-card">
                <span className="diag-chip-label">{isHu ? "Tárhely-jogosultság" : "Storage Permission"}</span>
                <strong>
                  {diagClient.androidDevice ? (
                    diagClient.androidDevice.all_files_access ? (
                      <span style={{ color: "#22c55e" }}>
                        {isHu ? "Engedélyezve" : "Granted"} ({diag?.storage?.volumes_count ?? 0}{" "}
                        {isHu ? "kötet" : "vol"})
                      </span>
                    ) : (
                      <span style={{ color: "#f59e0b" }}>
                        {isHu ? "Hiányzik (Összes fájl)" : "Missing (All Files)"}
                      </span>
                    )
                  ) : diag?.storage ? (
                    <span style={{ color: diag.storage.home_readable ? "#22c55e" : "#f87171" }}>
                      {diag.storage.home_readable
                        ? `${isHu ? "Olvasható" : "Readable"} (${diag.storage.volumes_count})`
                        : isHu
                          ? "Nem olvasható"
                          : "Unreadable"}
                    </span>
                  ) : (
                    "—"
                  )}
                </strong>
              </div>
              <div className="diag-chip-card">
                <span className="diag-chip-label">SkillPass.ID / P2P Sync</span>
                <strong>
                  {diag?.auth?.authenticated || authAuthenticated
                    ? isHu
                      ? "Belépve"
                      : "Signed in"
                    : isHu
                      ? "Nincs belépve"
                      : "Signed out"}{" "}
                  ·{" "}
                  {diag?.sync
                    ? `${diag.sync.running ? "Sync OK" : "Paused"} (${diag.sync.peers_online}/${diag.sync.peers_total})`
                    : "Sync —"}
                </strong>
              </div>
            </div>

            {diagClient.androidDevice && !diagClient.androidDevice.all_files_access && (
              <div className="ws-card">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <strong>{isHu ? "Android fájlhozzáférés hiányzik" : "Android All-Files Permission Missing"}</strong>
                  <div className="dict-ref">
                    {isHu
                      ? "Nyisd meg a rendszerbeállítást és engedélyezd a „Minden fájl kezelése” jogosultságot, majd frissítsd a diagnosztikát."
                      : "Open Android Settings to allow 'All files access', then refresh diagnostics."}
                  </div>
                </div>
                <button
                  className="btn-sm primary"
                  onClick={() => requestAndroidStoragePermission()}
                >
                  <ShieldCheck size={13} /> {isHu ? "Jogosultság megnyitása" : "Grant Access"}
                </button>
              </div>
            )}

            <p className="modal-sub">{t("settings.support.desc")}</p>
            <textarea className="diag-textarea" readOnly value={diagText} />
            <div className="modal-actions" style={{ flexWrap: "wrap" }}>
              <button
                className="btn-sm"
                disabled={diagLoading}
                onClick={() => void loadDiagnostics()}
              >
                <RefreshCw size={12} className={diagLoading ? "spin" : ""} />{" "}
                {isHu ? "Frissítés" : "Refresh"}
              </button>
              <button
                className="btn-sm"
                onClick={() => navigator.clipboard?.writeText(diagText)}
              >
                {t("settings.support.copy")}
              </button>
              <button className="btn-sm" onClick={exportDiagTxt}>
                <Download size={12} /> {isHu ? "Mentés .txt" : "Save .txt"}
              </button>
              <a className="btn-sm" href={issueHref} target="_blank" rel="noreferrer">
                {t("settings.support.issue")}
              </a>
              <a className="btn-sm" href={mailtoHref}>
                {t("settings.support.email")}
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

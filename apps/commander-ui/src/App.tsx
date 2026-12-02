import React, { useCallback, useEffect, useState } from "react";
import { Bug, Info, Moon, Settings, Sun } from "lucide-react";
import { api, subscribeTransferEvents } from "./api/client";
import { AboutModal } from "./components/AboutModal";
import { FilePane, type PaneTab } from "./components/FilePane";
import { QuickView } from "./components/QuickView";
import { SettingsModal } from "./components/SettingsModal";
import { SkillPassLogo } from "./components/SkillPassLogo";
import { TransferBar } from "./components/TransferBar";
import { useI18n } from "./i18n/I18nContext";
import type {
  ConflictPolicy,
  FileEntry,
  PreviewPayload,
  TransferJob,
  TransferMode,
  VolumeInfo,
} from "./types/api";

interface PaneState {
  tabs: PaneTab[];
  activeTabId: string;
  entries: FileEntry[];
  parentUri?: string | null;
  loading: boolean;
  error?: string | null;
  cursor: number;
  selected: Set<string>;
}

function emptyPane(initialUri: string, title: string): PaneState {
  return {
    tabs: [{ id: "tab-1", title, uri: initialUri }],
    activeTabId: "tab-1",
    entries: [],
    parentUri: null,
    loading: false,
    error: null,
    cursor: 0,
    selected: new Set(),
  };
}

function tabTitleFromUri(uri: string): string {
  const clean = uri.replace(/\/+$/, "");
  const last = clean.split("/").pop() || clean;
  return last.length > 18 ? last.slice(0, 17) + "…" : last || "/";
}

export const App: React.FC = () => {
  const { lang, setLang, languages, t } = useI18n();
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [defaultVerify, setDefaultVerify] = useState(true);
  const [defaultConflict, setDefaultConflict] =
    useState<ConflictPolicy>("overwrite_newer");

  const [volumes, setVolumes] = useState<VolumeInfo[]>([]);
  const [activeSide, setActiveSide] = useState<"left" | "right">("left");
  const [left, setLeft] = useState<PaneState>(() =>
    emptyPane("local:///", t("pane.tab.initial"))
  );
  const [right, setRight] = useState<PaneState>(() =>
    emptyPane("local:///", t("pane.tab.initial"))
  );
  const [jobs, setJobs] = useState<TransferJob[]>([]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [settingsTab, setSettingsTab] = useState<"general" | "i18n" | "support" | null>(
    null
  );
  const [aboutOpen, setAboutOpen] = useState(false);

  const [transferModal, setTransferModal] = useState<{
    mode: TransferMode;
    sources: string[];
    destDir: string;
    verify: boolean;
    conflict: ConflictPolicy;
  } | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const loadDir = useCallback(async (side: "left" | "right", uri: string) => {
    const setter = side === "left" ? setLeft : setRight;
    setter((prev) => ({
      ...prev,
      loading: true,
      error: null,
      tabs: prev.tabs.map((tb) =>
        tb.id === prev.activeTabId
          ? { ...tb, uri, title: tabTitleFromUri(uri) }
          : tb
      ),
    }));

    try {
      const res = await api.listDir(uri);
      setter((prev) => ({
        ...prev,
        entries: res.entries,
        parentUri: res.parent_uri,
        loading: false,
        cursor: 0,
        selected: new Set(),
        tabs: prev.tabs.map((tb) =>
          tb.id === prev.activeTabId
            ? { ...tb, uri: res.uri, title: tabTitleFromUri(res.uri) }
            : tb
        ),
      }));
    } catch (e) {
      setter((prev) => ({
        ...prev,
        loading: false,
        error: e instanceof Error ? e.message : String(e),
      }));
    }
  }, []);

  useEffect(() => {
    let cleanupWs: (() => void) | undefined;
    (async () => {
      try {
        const vols = await api.listVolumes();
        setVolumes(vols);
        const startUri = vols[0]?.uri || "local:///";
        const secondUri = vols[1]?.uri || startUri;
        await Promise.all([loadDir("left", startUri), loadDir("right", secondUri)]);
        const existingJobs = await api.listTransfers();
        setJobs(existingJobs);
        cleanupWs = await subscribeTransferEvents((ev) => {
          if (ev.type === "job_updated") {
            setJobs((prev) => {
              const idx = prev.findIndex((j) => j.id === ev.job.id);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = ev.job;
                return next;
              }
              return [ev.job, ...prev];
            });
            if (
              ev.job.status === "completed" ||
              ev.job.status === "completed_with_errors"
            ) {
              setLeft((l) => {
                const u = l.tabs.find((tb) => tb.id === l.activeTabId)?.uri;
                if (u) loadDir("left", u);
                return l;
              });
              setRight((r) => {
                const u = r.tabs.find((tb) => tb.id === r.activeTabId)?.uri;
                if (u) loadDir("right", u);
                return r;
              });
            }
          }
        });
      } catch (e) {
        console.error("Bootstrap error:", e);
      }
    })();

    return () => {
      cleanupWs?.();
    };
  }, [loadDir]);

  const activePane = activeSide === "left" ? left : right;
  const oppositePane = activeSide === "left" ? right : left;
  const activeUri =
    activePane.tabs.find((tb) => tb.id === activePane.activeTabId)?.uri || "local:///";
  const oppositeUri =
    oppositePane.tabs.find((tb) => tb.id === oppositePane.activeTabId)?.uri || "local:///";

  const selectedOrCursorUris = useCallback((): string[] => {
    if (activePane.selected.size > 0) {
      return Array.from(activePane.selected);
    }
    const item = activePane.entries[activePane.cursor];
    return item ? [item.uri] : [];
  }, [activePane]);

  const handleOpenPreview = useCallback(async () => {
    const item = activePane.entries[activePane.cursor];
    if (!item) return;
    setQuickOpen(true);
    setPreviewLoading(true);
    try {
      const p = await api.preview(item.uri);
      setPreview(p);
    } catch {
      setPreview(null);
    } finally {
      setPreviewLoading(false);
    }
  }, [activePane]);

  const handleOpenTransfer = useCallback(
    (mode: TransferMode) => {
      const uris = selectedOrCursorUris();
      if (uris.length === 0) return;
      setTransferModal({
        mode,
        sources: uris,
        destDir: oppositeUri,
        verify: defaultVerify,
        conflict: defaultConflict,
      });
    },
    [defaultConflict, defaultVerify, oppositeUri, selectedOrCursorUris]
  );

  const handleMkdir = useCallback(async () => {
    const name = window.prompt(t("prompt.mkdir"));
    if (!name || !name.trim()) return;
    await api.mkdir(activeUri, name.trim());
    await loadDir(activeSide, activeUri);
  }, [activeSide, activeUri, loadDir, t]);

  const handleDelete = useCallback(async () => {
    const uris = selectedOrCursorUris();
    if (uris.length === 0) return;
    if (!window.confirm(`${t("prompt.delete")} (${uris.length})`)) {
      return;
    }
    await api.deleteUris(uris);
    await loadDir(activeSide, activeUri);
  }, [activeSide, activeUri, loadDir, selectedOrCursorUris, t]);

  const handlePackZip = useCallback(async () => {
    const uris = selectedOrCursorUris();
    if (uris.length === 0) return;
    const defaultName = `archive-${new Date().toISOString().slice(0, 10)}.zip`;
    const zipName = window.prompt(t("prompt.zip"), defaultName);
    if (!zipName || !zipName.trim()) return;
    const destZip = oppositeUri.replace(/\/+$/, "") + "/" + zipName.trim();
    await api.packZip(uris, destZip);
    await loadDir(activeSide === "left" ? "right" : "left", oppositeUri);
  }, [activeSide, loadDir, oppositeUri, selectedOrCursorUris, t]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (settingsTab || aboutOpen || transferModal) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return;
      }

      if (e.key === "Tab") {
        e.preventDefault();
        setActiveSide((s) => (s === "left" ? "right" : "left"));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const setter = activeSide === "left" ? setLeft : setRight;
        setter((p) => ({
          ...p,
          cursor: Math.min(Math.max(0, p.entries.length - 1), p.cursor + 1),
        }));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const setter = activeSide === "left" ? setLeft : setRight;
        setter((p) => ({ ...p, cursor: Math.max(0, p.cursor - 1) }));
      } else if (e.key === " ") {
        e.preventDefault();
        const entry = activePane.entries[activePane.cursor];
        if (!entry) return;
        const setter = activeSide === "left" ? setLeft : setRight;
        setter((p) => {
          const next = new Set(p.selected);
          if (next.has(entry.uri)) next.delete(entry.uri);
          else next.add(entry.uri);
          return {
            ...p,
            selected: next,
            cursor: Math.min(Math.max(0, p.entries.length - 1), p.cursor + 1),
          };
        });
      } else if (e.key === "Enter") {
        const entry = activePane.entries[activePane.cursor];
        if (!entry) return;
        if (entry.is_dir) {
          loadDir(activeSide, entry.uri);
        } else if (entry.is_archive) {
          const norm = entry.path.replace(/\\/g, "/");
          loadDir(activeSide, `archive://${norm}!/`);
        }
      } else if (e.key === "Backspace") {
        if (activePane.parentUri) {
          e.preventDefault();
          loadDir(activeSide, activePane.parentUri);
        }
      } else if (e.key === "F3" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "q")) {
        e.preventDefault();
        handleOpenPreview();
      } else if (e.key === "F5" && e.altKey) {
        e.preventDefault();
        handlePackZip();
      } else if (e.key === "F5") {
        e.preventDefault();
        handleOpenTransfer("copy");
      } else if (e.key === "F6") {
        e.preventDefault();
        handleOpenTransfer("move");
      } else if (e.key === "F7") {
        e.preventDefault();
        handleMkdir();
      } else if (e.key === "F8") {
        e.preventDefault();
        handleDelete();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r") {
        e.preventDefault();
        loadDir(activeSide, activeUri);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    aboutOpen,
    activePane,
    activeSide,
    activeUri,
    handleDelete,
    handleMkdir,
    handleOpenPreview,
    handleOpenTransfer,
    handlePackZip,
    loadDir,
    settingsTab,
    transferModal,
  ]);

  const makeTabHandlers = (side: "left" | "right", state: PaneState) => {
    const setter = side === "left" ? setLeft : setRight;
    return {
      onSelectTab: (tabId: string) => {
        const found = state.tabs.find((tb) => tb.id === tabId);
        setter((p) => ({ ...p, activeTabId: tabId }));
        if (found) loadDir(side, found.uri);
      },
      onNewTab: () => {
        const cur =
          state.tabs.find((tb) => tb.id === state.activeTabId)?.uri || "local:///";
        const id = `tab-${Date.now()}`;
        setter((p) => ({
          ...p,
          tabs: [...p.tabs, { id, title: tabTitleFromUri(cur), uri: cur }],
          activeTabId: id,
        }));
      },
      onCloseTab: (tabId: string) => {
        setter((p) => {
          const remaining = p.tabs.filter((tb) => tb.id !== tabId);
          const nextActive =
            p.activeTabId === tabId ? remaining[0]?.id || "tab-1" : p.activeTabId;
          const nextUri = remaining.find((tb) => tb.id === nextActive)?.uri;
          if (nextUri) loadDir(side, nextUri);
          return { ...p, tabs: remaining, activeTabId: nextActive };
        });
      },
      onCursorChange: (idx: number) => setter((p) => ({ ...p, cursor: idx })),
      onToggleSelect: (uri: string) =>
        setter((p) => {
          const next = new Set(p.selected);
          if (next.has(uri)) next.delete(uri);
          else next.add(uri);
          return { ...p, selected: next };
        }),
    };
  };

  const leftHandlers = makeTabHandlers("left", left);
  const rightHandlers = makeTabHandlers("right", right);

  return (
    <div className="app-shell">
      {/* Top Toolbar */}
      <header className="app-topbar">
        <div className="app-brand">
          <SkillPassLogo size={20} />
          <strong>{t("app.title")}</strong>
          <span className="pill-badge">SkillPass.ID</span>
          <span className="pill-badge muted">{t("app.subtitle")}</span>
        </div>

        <div className="app-topbar-actions">
          <select
            className="lang-select"
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            aria-label={t("settings.lang_label")}
          >
            {languages.map((l) => (
              <option key={l.code} value={l.code}>
                {l.code.toUpperCase()} · {l.name}
              </option>
            ))}
          </select>

          <button className="btn-sm" onClick={() => setSettingsTab("general")}>
            <Settings size={13} />
            <span>{t("topbar.settings")}</span>
          </button>

          <button className="btn-sm" onClick={() => setSettingsTab("support")}>
            <Bug size={13} />
            <span>{t("topbar.support")}</span>
          </button>

          <button className="btn-sm" onClick={() => setAboutOpen(true)}>
            <Info size={13} />
            <span>{t("topbar.about")}</span>
          </button>

          <button
            className="btn-sm"
            onClick={() => setTheme((cur) => (cur === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? <Sun size={13} /> : <Moon size={13} />}
            <span>
              {theme === "dark" ? t("topbar.theme.light") : t("topbar.theme.dark")}
            </span>
          </button>
        </div>
      </header>

      {/* Dual-Pane Workspace + Optional Quick View */}
      <main className="commander-main">
        <FilePane
          side="left"
          active={activeSide === "left"}
          onActivate={() => setActiveSide("left")}
          volumes={volumes}
          tabs={left.tabs}
          activeTabId={left.activeTabId}
          currentUri={
            left.tabs.find((tb) => tb.id === left.activeTabId)?.uri || "local:///"
          }
          parentUri={left.parentUri}
          entries={left.entries}
          loading={left.loading}
          error={left.error}
          cursorIndex={left.cursor}
          selectedUris={left.selected}
          onNavigate={(u) => loadDir("left", u)}
          onRefresh={() =>
            loadDir(
              "left",
              left.tabs.find((tb) => tb.id === left.activeTabId)?.uri || "local:///"
            )
          }
          onDropFromOtherPane={(sources, destDir) =>
            setTransferModal({
              mode: "copy",
              sources,
              destDir,
              verify: defaultVerify,
              conflict: defaultConflict,
            })
          }
          {...leftHandlers}
        />

        <FilePane
          side="right"
          active={activeSide === "right"}
          onActivate={() => setActiveSide("right")}
          volumes={volumes}
          tabs={right.tabs}
          activeTabId={right.activeTabId}
          currentUri={
            right.tabs.find((tb) => tb.id === right.activeTabId)?.uri || "local:///"
          }
          parentUri={right.parentUri}
          entries={right.entries}
          loading={right.loading}
          error={right.error}
          cursorIndex={right.cursor}
          selectedUris={right.selected}
          onNavigate={(u) => loadDir("right", u)}
          onRefresh={() =>
            loadDir(
              "right",
              right.tabs.find((tb) => tb.id === right.activeTabId)?.uri || "local:///"
            )
          }
          onDropFromOtherPane={(sources, destDir) =>
            setTransferModal({
              mode: "copy",
              sources,
              destDir,
              verify: defaultVerify,
              conflict: defaultConflict,
            })
          }
          {...rightHandlers}
        />

        {quickOpen && (
          <QuickView
            preview={preview}
            loading={previewLoading}
            onClose={() => setQuickOpen(false)}
          />
        )}
      </main>

      {/* SafeCopy Verified Transfer Bar */}
      <TransferBar
        jobs={jobs}
        onPause={(id) => api.pauseTransfer(id)}
        onResume={(id) => api.resumeTransfer(id)}
        onCancel={(id) => api.cancelTransfer(id)}
        onRetryFailed={(id) => api.retryFailed(id)}
      />

      {/* Dual-Pane Bottom F-Key Bar */}
      <footer className="fkey-bar">
        <button onClick={handleOpenPreview}>
          <kbd>F3</kbd> {t("fkey.view")}
        </button>
        <button onClick={() => handleOpenTransfer("copy")}>
          <kbd>F5</kbd> {t("fkey.copy")}
        </button>
        <button onClick={() => handleOpenTransfer("move")}>
          <kbd>F6</kbd> {t("fkey.move")}
        </button>
        <button onClick={handleMkdir}>
          <kbd>F7</kbd> {t("fkey.mkdir")}
        </button>
        <button onClick={handleDelete}>
          <kbd>F8</kbd> {t("fkey.delete")}
        </button>
        <button onClick={handlePackZip}>
          <kbd>Alt+F5</kbd> {t("fkey.zip")}
        </button>
      </footer>

      {/* SafeCopy Copy/Move Confirmation Modal */}
      {transferModal && (
        <div className="modal-backdrop" onClick={() => setTransferModal(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <h3>
              {transferModal.mode === "move"
                ? t("modal.move_title")
                : t("modal.copy_title")}
            </h3>
            <p className="modal-sub">
              {transferModal.sources.length} {t("modal.selected_sources")} →{" "}
              <code>{transferModal.destDir}</code>
            </p>

            <label className="modal-check">
              <input
                type="checkbox"
                checked={transferModal.verify}
                onChange={(e) =>
                  setTransferModal({ ...transferModal, verify: e.target.checked })
                }
              />
              <span>{t("modal.verify_check")}</span>
            </label>

            <label className="modal-field">
              <span>{t("modal.conflict_label")}</span>
              <select
                value={transferModal.conflict}
                onChange={(e) =>
                  setTransferModal({
                    ...transferModal,
                    conflict: e.target.value as ConflictPolicy,
                  })
                }
              >
                <option value="overwrite_newer">
                  {t("modal.conflict.overwrite_newer")}
                </option>
                <option value="overwrite">{t("modal.conflict.overwrite")}</option>
                <option value="skip">{t("modal.conflict.skip")}</option>
                <option value="rename">{t("modal.conflict.rename")}</option>
              </select>
            </label>

            <div className="modal-actions">
              <button className="btn-sm" onClick={() => setTransferModal(null)}>
                {t("modal.cancel")}
              </button>
              <button
                className="btn-sm primary"
                onClick={async () => {
                  const req = transferModal;
                  setTransferModal(null);
                  const job = await api.createTransfer({
                    sources: req.sources,
                    dest_dir: req.destDir,
                    mode: req.mode,
                    verify_after_copy: req.verify,
                    conflict_policy: req.conflict,
                  });
                  setJobs((prev) => [job, ...prev]);
                }}
              >
                {t("modal.start")}
              </button>
            </div>
          </div>
        </div>
      )}

      {settingsTab && (
        <SettingsModal
          initialTab={settingsTab}
          theme={theme}
          onChangeTheme={setTheme}
          defaultVerify={defaultVerify}
          onChangeDefaultVerify={setDefaultVerify}
          defaultConflict={defaultConflict}
          onChangeDefaultConflict={setDefaultConflict}
          onClose={() => setSettingsTab(null)}
        />
      )}

      {aboutOpen && <AboutModal onClose={() => setAboutOpen(false)} />}
    </div>
  );
};

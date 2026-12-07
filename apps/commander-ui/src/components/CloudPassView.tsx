import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Cloud,
  Edit3,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  HardDrive,
  HelpCircle,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { api, openExternalBrowserUrl } from "../api/client";
import { FolderPickerModal } from "./FolderPickerModal";
import { useI18n } from "../i18n/I18nContext";
import type { CloudConnectionDto, ProjectDto } from "../types/api";

interface CloudPassViewProps {
  onOpenUriInFilePass?: (uri: string) => void;
  onShowToast: (msg: string) => void;
}

interface ProviderMeta {
  id: string;
  name: string;
  defaultPort: number;
  defaultHost: string;
  color: string;
  tagline: string;
  consoleUrl: string;
  helpTitle: string;
  helpSteps: string[];
}

const CLOUD_PROVIDERS: ProviderMeta[] = [
  {
    id: "google_drive",
    name: "Google Drive",
    defaultPort: 443,
    defaultHost: "drive.google.com",
    color: "#2563eb",
    tagline: "Google Workspace & Drive OAuth / Service Account",
    consoleUrl: "https://console.cloud.google.com/apis/credentials",
    helpTitle: "Google Drive beállítás weben (Google Cloud Console)",
    helpSteps: [
      "Nyisd meg a console.cloud.google.com/apis/credentials oldalt és válaszd ki a projekted.",
      "Engedélyezd a Google Drive API-t (APIs & Services -> Library -> Google Drive API).",
      "Hozz létre egy OAuth 2.0 Client ID-t (Desktop app) vagy Service Account JSON kulcsot.",
      "Másold be a Refresh Tokent / JSON kulcsot a Vault titkos mezőbe itt lent!",
    ],
  },
  {
    id: "onedrive",
    name: "OneDrive",
    defaultPort: 443,
    defaultHost: "onedrive.live.com",
    color: "#0284c7",
    tagline: "Microsoft 365 & OneDrive Graph API",
    consoleUrl: "https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade",
    helpTitle: "Microsoft OneDrive beállítás weben (Azure Entra ID)",
    helpSteps: [
      "Nyisd meg az Azure App Registrations felületet (portal.azure.com).",
      "Hozd létre az új regisztrációt, majd az API Permissions alatt add hozzá a Files.ReadWrite.All jogosultságot.",
      "A Certificates & Secrets menüben generálj egy új Client Secret értéket.",
      "Illeszd be a titkot ide — a SkillPass Vault biztonságosan tárolja.",
    ],
  },
  {
    id: "s3",
    name: "Amazon S3",
    defaultPort: 443,
    defaultHost: "s3.amazonaws.com",
    color: "#d97706",
    tagline: "AWS S3 vagy S3-kompatibilis MinIO / Wasabi",
    consoleUrl: "https://console.aws.amazon.com/iam/home#/users",
    helpTitle: "Amazon S3 beállítás weben (AWS IAM & S3 Console)",
    helpSteps: [
      "Az AWS S3 konzolon hozd létre vagy válaszd ki a Bucket-et (pl. ceges-archiv-2026) és írd fel a Régiót (pl. eu-central-1).",
      "Lépj az IAM -> Users menüpontba -> Create Access Key.",
      "A Felhasználó mezőbe az Access Key ID, a Jelszó / Kulcs mezőbe a Secret Access Key kerüljön.",
    ],
  },
  {
    id: "r2",
    name: "Cloudflare R2",
    defaultPort: 443,
    defaultHost: "r2.cloudflarestorage.com",
    color: "#ea580c",
    tagline: "Zero-egress gyors felhőtárhely",
    consoleUrl: "https://dash.cloudflare.com/",
    helpTitle: "Cloudflare R2 beállítás weben (Cloudflare Dashboard)",
    helpSteps: [
      "Jelentkezz be a dash.cloudflare.com oldalra -> R2 Object Storage -> Overview.",
      "Kattints a 'Manage R2 API Tokens' -> 'Create API token' gombra (Read & Write jogosultsággal).",
      "Másold ki az R2 Endpoint hostot (<account_id>.r2.cloudflarestorage.com), az Access Key-t és a Secretet.",
    ],
  },
  {
    id: "skillpass_space",
    name: "SkillPass.space Cloud",
    defaultPort: 443,
    defaultHost: "app.skillpass.space",
    color: "#059669",
    tagline: "Natív SkillPass S3 tárhely (100 MB ingyenes + Space Kreditek)",
    consoleUrl: "https://app.skillpass.space",
    helpTitle: "SkillPass.space Cloud beállítás",
    helpSteps: [
      "Jelentkezz be a SkillPass.ID fiókoddal a jobb felső menüben.",
      "A tárhely kvótádat és krediteket az app.skillpass.space és a skillpass.id/hu/account/credits felületen éred el.",
    ],
  },
  {
    id: "dropbox",
    name: "Dropbox",
    defaultPort: 443,
    defaultHost: "api.dropboxapi.com",
    color: "#2563eb",
    tagline: "Dropbox Business & App Console",
    consoleUrl: "https://www.dropbox.com/developers/apps",
    helpTitle: "Dropbox API beállítás weben",
    helpSteps: [
      "Nyisd meg a dropbox.com/developers/apps oldalt -> Create app (Scoped access, Full Dropbox).",
      "A Permissions fülön kapcsold be a files.content.read és files.content.write jogokat.",
      "A Settings fülön generálj egy Access Tokent és másold a Vault mezőbe.",
    ],
  },
  {
    id: "webdav",
    name: "WebDAV / Nextcloud",
    defaultPort: 443,
    defaultHost: "cloud.example.com",
    color: "#7c3aed",
    tagline: "Nextcloud, ownCloud, Synology WebDAV",
    consoleUrl: "https://nextcloud.com/",
    helpTitle: "Nextcloud / WebDAV beállítás",
    helpSteps: [
      "Nyisd meg a Nextcloud webes felületét -> Beállítások -> Biztonság -> Eszközök és munkamenetek.",
      "Hozz létre egy 'Alkalmazásjelszót' (App Password) néven 'SkillPass Space'.",
      "Hostnak add meg a szerver címet és a távoli útvonalba a /remote.php/dav/files/<felhasználó>/ részt.",
    ],
  },
  {
    id: "ftp",
    name: "FTP",
    defaultPort: 21,
    defaultHost: "ftp.example.com",
    color: "#0f766e",
    tagline: "Klasszikus FTP szerver kapcsolat (port 21)",
    consoleUrl: "https://app.skillpass.space",
    helpTitle: "FTP szerver adatok beszerzése (tárhelyszolgáltató / cPanel)",
    helpSteps: [
      "Nyisd meg a tárhelyszolgáltatód adminisztrációs felületét (cPanel / Plesk / DirectAdmin) -> FTP Accounts.",
      "Másold ki az FTP Host nevet (pl. ftp.ceged.hu), portot (21), FTP felhasználónevet és jelszót.",
    ],
  },
  {
    id: "ftps",
    name: "FTPS (TLS)",
    defaultPort: 990,
    defaultHost: "ftp.example.com",
    color: "#0891b2",
    tagline: "Titkosított TLS FTP kapcsolat",
    consoleUrl: "https://app.skillpass.space",
    helpTitle: "FTPS (TLS) beállítás",
    helpSteps: [
      "A tárhelyszolgáltatód FTP paneljén válaszd a 'Require Explicit FTP over TLS' vagy implicit port 990 adatokat.",
      "Írd be a hostot, a 990-es (vagy 21-es TLS) portot, és a belépési jelszót.",
    ],
  },
  {
    id: "sftp",
    name: "SFTP (SSH)",
    defaultPort: 22,
    defaultHost: "sftp.example.com",
    color: "#4f46e5",
    tagline: "SSH alapú biztonságos SFTP szerver (port 22)",
    consoleUrl: "https://app.skillpass.space",
    helpTitle: "SFTP / SSH szerver kapcsolat beállítása",
    helpSteps: [
      "VPS vagy tárhely esetén a szolgáltató SSH/SFTP hozzáférési oldalán találod az IP/host címet, a 22-es portot és az SSH felhasználót.",
      "Másold be a jelszót vagy privát kulcs jelszavát a Vault titkos mezőbe.",
    ],
  },
];

export const CloudPassView: React.FC<CloudPassViewProps> = ({
  onOpenUriInFilePass,
  onShowToast,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [conns, setConns] = useState<CloudConnectionDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<"mount" | "backup" | null>(null);

  // Create / Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [provider, setProvider] = useState("google_drive");
  const [name, setName] = useState("Google Drive");
  const [host, setHost] = useState("drive.google.com");
  const [port, setPort] = useState(443);
  const [bucket, setBucket] = useState("");
  const [region, setRegion] = useState("eu-central-1");
  const [remotePath, setRemotePath] = useState("/");
  const [username, setUsername] = useState("");
  const [secretPlain, setSecretPlain] = useState("");
  const [usageMode, setUsageMode] = useState<"virtual_drive" | "backup_only" | "both">("both");
  const [mountLabel, setMountLabel] = useState("");
  const [mountLocalDir, setMountLocalDir] = useState("");
  const [backupSchedule, setBackupSchedule] = useState<"manual" | "hourly" | "daily">("daily");
  const [backupSourceUri, setBackupSourceUri] = useState("");

  const activeMeta =
    CLOUD_PROVIDERS.find((p) => p.id === provider) || CLOUD_PROVIDERS[0];

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cList, pList] = await Promise.all([
        api.listCloudConnections(),
        api.listProjects().catch(() => []),
      ]);
      setConns(cList);
      setProjects(pList);
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setLoading(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const selectProvider = (id: string) => {
    const p = CLOUD_PROVIDERS.find((x) => x.id === id);
    setProvider(id);
    if (p) {
      setHost(p.defaultHost);
      setPort(p.defaultPort);
      if (!editingId) setName(p.name);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setName(activeMeta.name);
    setSecretPlain("");
    setMountLabel("");
    setMountLocalDir("");
    setBackupSourceUri("");
  };

  const loadForEdit = (c: CloudConnectionDto) => {
    setEditingId(c.id);
    setProvider(c.provider);
    setName(c.name);
    setHost(c.host);
    setPort(c.port);
    setBucket(c.bucket);
    setRegion(c.region);
    setRemotePath(c.remote_path);
    setUsername(c.username);
    setSecretPlain("");
    setUsageMode(
      (c.usage_mode as "virtual_drive" | "backup_only" | "both") || "backup_only"
    );
    setMountLabel(c.mount_label || "");
    setMountLocalDir(c.mount_local_dir || "");
    setBackupSchedule(
      (c.backup_schedule as "manual" | "hourly" | "daily") || "manual"
    );
    setBackupSourceUri(c.backup_source_uri || "");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const saved = await api.upsertCloudConnection({
        id: editingId || undefined,
        name: name.trim(),
        provider,
        host: host.trim(),
        port: Number(port) || 443,
        bucket: bucket.trim(),
        region: region.trim(),
        remote_path: remotePath.trim() || "/",
        username: username.trim(),
        secret_plaintext: secretPlain.trim() || undefined,
        sync_mode: usageMode === "backup_only" ? "backup" : "mount",
        usage_mode: usageMode,
        mount_label: mountLabel.trim() || name.trim(),
        mount_local_dir: mountLocalDir.trim(),
        backup_schedule: backupSchedule,
        backup_source_uri: backupSourceUri.trim(),
      });
      setConns((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)]);
      onShowToast(editingId ? "Felhő kapcsolat frissítve." : "Felhő / FTP kapcsolat mentve.");
      resetForm();
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleMountToggle = async (c: CloudConnectionDto) => {
    try {
      const updated = c.mounted
        ? await api.unmountCloudConnection(c.id)
        : await api.mountCloudConnection(c.id);
      setConns((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      onShowToast(
        updated.mounted
          ? `Csatlakoztatva virtuális meghajtóként: ${updated.mount_local_dir}`
          : "Virtuális meghajtó lecsatolva."
      );
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleTest = async (c: CloudConnectionDto) => {
    setTestingId(c.id);
    try {
      const res = await api.testCloudConnection(c.id);
      if (res.connection) {
        setConns((prev) =>
          prev.map((x) => (x.id === res.connection!.id ? res.connection! : x))
        );
      }
      onShowToast(`${c.name}: ${res.detail} (${res.latency_ms} ms)`);
    } catch (err) {
      onShowToast(String(err));
    } finally {
      setTestingId(null);
    }
  };

  const isFtpLike = ["ftp", "ftps", "sftp", "webdav"].includes(provider);
  const isS3Like = ["s3", "r2", "skillpass_space"].includes(provider);

  return (
    <div className="suite-page">
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Cloud size={22} color="#2563eb" />
          <div>
            <h2 style={{ margin: 0 }}>CloudPass — Felhő meghajtók, Backup & FTP</h2>
            <div className="muted-sm">
              {isHu
                ? "Csatlakoztasd a Google Drive, OneDrive, S3, Cloudflare R2 vagy FTP tárhelyeket virtuális meghajtóként a FilePass-ba, vagy használd őket automata backup célként."
                : "Mount Google Drive, OneDrive, S3, R2 or FTP/SFTP as FilePass virtual drives or dedicated backup targets."}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className={`btn-sm ${showHelp ? "primary" : ""}`}
            onClick={() => setShowHelp((v) => !v)}
          >
            <HelpCircle size={14} /> Hol találom a weben a beállítást?
          </button>
          <button type="button" className="icon-btn" onClick={loadAll}>
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {/* Expandable Web Setup Help Drawer */}
      {showHelp && (
        <div className="cloud-help-drawer">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <HelpCircle size={15} color={activeMeta.color} /> {activeMeta.helpTitle}
            </strong>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="btn-xs primary"
                onClick={() => openExternalBrowserUrl(activeMeta.consoleUrl)}
              >
                <ExternalLink size={12} /> Webes felület megnyitása
              </button>
              <button type="button" className="icon-btn" onClick={() => setShowHelp(false)}>
                <X size={14} />
              </button>
            </div>
          </div>
          <ol className="cloud-help-steps">
            {activeMeta.helpSteps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        </div>
      )}

      {/* Visual Provider Selector */}
      <div className="cloud-provider-grid">
        {CLOUD_PROVIDERS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`cloud-provider-tile ${provider === p.id ? "active" : ""}`}
            onClick={() => selectProvider(p.id)}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
              <span
                className="cloud-provider-dot"
                style={{ background: p.color }}
              />
              <span className="pill-badge">:{p.defaultPort}</span>
            </div>
            <strong>{p.name}</strong>
            <span className="muted-sm">{p.tagline}</span>
          </button>
        ))}
      </div>

      {/* Expressive Connection + Usage Mode Form */}
      <form className="drive-detail-card" onSubmit={handleSave}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <strong>
            {editingId
              ? `Kapcsolat szerkesztése (${name})`
              : `Új ${activeMeta.name} kapcsolat beállítása`}
          </strong>
          {editingId && (
            <button type="button" className="btn-xs" onClick={resetForm}>
              <X size={12} /> Új létrehozása
            </button>
          )}
        </div>

        {/* Step 1: Role / Usage Mode */}
        <div>
          <div className="muted-sm" style={{ marginBottom: 6, fontWeight: 600 }}>
            1. Mire használjuk ezt a tárhelyet?
          </div>
          <div className="cloud-mode-grid">
            <button
              type="button"
              className={`cloud-mode-card ${usageMode === "virtual_drive" ? "active" : ""}`}
              onClick={() => setUsageMode("virtual_drive")}
            >
              <HardDrive size={18} color="#2563eb" />
              <div>
                <strong>Csak Virtuális Meghajtó</strong>
                <div className="muted-sm">
                  Megjelenik a FilePass meghajtók között, azonnal böngészhető.
                </div>
              </div>
            </button>
            <button
              type="button"
              className={`cloud-mode-card ${usageMode === "backup_only" ? "active" : ""}`}
              onClick={() => setUsageMode("backup_only")}
            >
              <ShieldCheck size={18} color="#059669" />
              <div>
                <strong>Csak Biztonsági Mentés (Backup)</strong>
                <div className="muted-sm">
                  Nem foglal helyet meghajtóként — csak titkosított 3-2-1 mentésre szolgál.
                </div>
              </div>
            </button>
            <button
              type="button"
              className={`cloud-mode-card ${usageMode === "both" ? "active" : ""}`}
              onClick={() => setUsageMode("both")}
            >
              <Cloud size={18} color="#7c3aed" />
              <div>
                <strong>Mindkettő (Meghajtó + Backup)</strong>
                <div className="muted-sm">
                  Virtuális meghajtóként is elérhető, és backup célként is fut.
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Step 2: Connection Fields */}
        <div className="prj-datasheet-grid">
          <label className="task-modal-field">
            <span>Kapcsolat neve *</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="pl. Céges Google Drive / Synology SFTP"
              required
            />
          </label>
          <label className="task-modal-field">
            <span>Host / Endpoint</span>
            <input value={host} onChange={(e) => setHost(e.target.value)} />
          </label>
          <label className="task-modal-field">
            <span>Port</span>
            <input
              type="number"
              value={port}
              onChange={(e) => setPort(Number(e.target.value) || 443)}
            />
          </label>
          {isS3Like && (
            <>
              <label className="task-modal-field">
                <span>Bucket</span>
                <input
                  value={bucket}
                  onChange={(e) => setBucket(e.target.value)}
                  placeholder="my-bucket"
                />
              </label>
              <label className="task-modal-field">
                <span>Régió</span>
                <input value={region} onChange={(e) => setRegion(e.target.value)} />
              </label>
            </>
          )}
          <label className="task-modal-field">
            <span>Távoli útvonal</span>
            <input value={remotePath} onChange={(e) => setRemotePath(e.target.value)} />
          </label>
          <label className="task-modal-field">
            <span>{isFtpLike ? "Felhasználónév" : "Access Key / Fiók e-mail"}</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={isFtpLike ? "ftpuser" : "user@domain.com"}
            />
          </label>
          <label className="task-modal-field">
            <span>
              <KeyRound size={12} style={{ verticalAlign: "middle" }} /> Titkos jelszó / Token (Vault)
            </span>
            <input
              type="password"
              value={secretPlain}
              onChange={(e) => setSecretPlain(e.target.value)}
              placeholder={editingId ? "Üresen hagyva marad a meglévő kulcs" : "Vault titkosítja..."}
            />
          </label>

          {usageMode !== "backup_only" && (
            <>
              <label className="task-modal-field">
                <span>Meghajtó neve a FilePass-ban</span>
                <input
                  value={mountLabel}
                  onChange={(e) => setMountLabel(e.target.value)}
                  placeholder={name || "☁️ Felhő meghajtó"}
                />
              </label>
              <label className="task-modal-field">
                <span>Lokális csatolási mappa</span>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    value={mountLocalDir}
                    onChange={(e) => setMountLocalDir(e.target.value)}
                    placeholder="Üres = ~/SkillPassCloud/<név>"
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => setPickerTarget("mount")}
                  >
                    <FolderOpen size={13} />
                  </button>
                </div>
              </label>
            </>
          )}

          {usageMode !== "virtual_drive" && (
            <>
              <label className="task-modal-field">
                <span>Backup ütemezés</span>
                <select
                  value={backupSchedule}
                  onChange={(e) =>
                    setBackupSchedule(e.target.value as "manual" | "hourly" | "daily")
                  }
                >
                  <option value="manual">Kézi backup</option>
                  <option value="hourly">Óránkénti automata backup</option>
                  <option value="daily">Napi automata backup</option>
                </select>
              </label>
              <label className="task-modal-field">
                <span>Mentendő helyi mappa</span>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    value={backupSourceUri}
                    onChange={(e) => setBackupSourceUri(e.target.value)}
                    placeholder="Válassz mentendő mappát..."
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => setPickerTarget("backup")}
                  >
                    <FolderOpen size={13} />
                  </button>
                </div>
              </label>
            </>
          )}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn-xs"
            onClick={() => openExternalBrowserUrl(activeMeta.consoleUrl)}
          >
            <ExternalLink size={12} /> {activeMeta.name} webes konzol megnyitása
          </button>
          <button type="submit" className="btn-primary">
            <Plus size={14} /> {editingId ? "Módosítás mentése" : "Kapcsolat mentése Vaultba"}
          </button>
        </div>
      </form>

      {/* Saved Connections */}
      {loading ? (
        <div className="superapp-empty">Betöltés...</div>
      ) : conns.length === 0 ? (
        <div className="superapp-empty">
          Még nincs felhő vagy FTP kapcsolat felvéve. Válassz fent egy szolgáltatót!
        </div>
      ) : (
        <div className="suite-card-list">
          {conns.map((c) => {
            const pMeta = CLOUD_PROVIDERS.find((p) => p.id === c.provider);
            return (
              <div key={c.id} className="drive-detail-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span
                      className="cloud-provider-dot"
                      style={{ background: pMeta?.color || "#2563eb" }}
                    />
                    <strong>{c.name}</strong>
                    <span className="pill-badge">{c.provider.toUpperCase()}</span>
                    <span className={`pill-badge ${c.status === "connected" ? "online" : ""}`}>
                      {c.status}
                    </span>
                    <span className="pill-badge">
                      {c.usage_mode === "virtual_drive"
                        ? "💾 Virtuális meghajtó"
                        : c.usage_mode === "both"
                          ? "💾+🛡️ Meghajtó & Backup"
                          : "🛡️ Csak Backup"}
                    </span>
                    {c.mounted && <span className="pill-badge online">Csatolva</span>}
                  </div>

                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {c.usage_mode !== "backup_only" && (
                      <button
                        type="button"
                        className={`btn-sm ${c.mounted ? "danger" : "primary"}`}
                        onClick={() => void handleMountToggle(c)}
                      >
                        <HardDrive size={13} />{" "}
                        {c.mounted ? "Lecsatolás" : "Csatolás meghajtóként"}
                      </button>
                    )}
                    {c.mounted && c.mount_local_dir && onOpenUriInFilePass && (
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={() => onOpenUriInFilePass(`local://${c.mount_local_dir}`)}
                      >
                        <FolderOpen size={13} /> FilePass-ban
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-sm"
                      disabled={testingId === c.id}
                      onClick={() => void handleTest(c)}
                    >
                      <Activity size={13} />{" "}
                      {testingId === c.id ? "Teszt..." : "Teszt"}
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => loadForEdit(c)}
                    >
                      <Edit3 size={13} /> Szerkesztés
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={async () => {
                        await api.deleteCloudConnection(c.id);
                        setConns((prev) => prev.filter((x) => x.id !== c.id));
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <div className="muted-sm">
                  Host: {c.host}:{c.port} · Útvonal: {c.remote_path}
                  {c.bucket ? ` · Bucket: ${c.bucket}` : ""}
                  {c.has_secret ? " · 🔐 Vault titkosítva" : ""}
                  {c.mount_local_dir ? ` · Helyi pont: ${c.mount_local_dir}` : ""}
                  {c.backup_source_uri ? ` · Backup forrás: ${c.backup_source_uri}` : ""}
                </div>
                {c.last_error && (
                  <div className="muted-sm" style={{ color: "#f87171" }}>
                    {c.last_error}
                  </div>
                )}

                {projects.length > 0 && (
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", paddingTop: 4 }}>
                    <FolderPlus size={13} />
                    <span className="muted-sm">Csatolás projekthez:</span>
                    <select
                      className="lang-select"
                      defaultValue=""
                      onChange={async (e) => {
                        const pid = e.target.value;
                        if (!pid) return;
                        try {
                          await api.addProjectFolder(pid, {
                            label: `${c.name} (${c.provider})`,
                            uri: `${c.provider}://${c.host}${c.remote_path}`,
                            kind: "cloud",
                            machine_name: c.host,
                          });
                          onShowToast("Felhő útvonal hozzáadva a projekthez!");
                        } catch (err) {
                          onShowToast(String(err));
                        }
                      }}
                    >
                      <option value="">— Válassz projektet —</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {pickerTarget && (
        <FolderPickerModal
          title={
            pickerTarget === "mount"
              ? "Virtuális meghajtó helyi csatolási pontja"
              : "Biztonsági mentésre szánt helyi mappa"
          }
          returnFormat="path"
          onSelect={(chosen) => {
            if (pickerTarget === "mount") setMountLocalDir(chosen);
            else setBackupSourceUri(chosen);
            setPickerTarget(null);
          }}
          onClose={() => setPickerTarget(null)}
        />
      )}
    </div>
  );
};

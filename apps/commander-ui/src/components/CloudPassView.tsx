import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Cloud,
  FolderPlus,
  HardDrive,
  KeyRound,
  Plus,
  RefreshCw,
  Server,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { CloudConnectionDto, ProjectDto } from "../types/api";

interface CloudPassViewProps {
  onShowToast: (msg: string) => void;
}

const CLOUD_PROVIDERS = [
  { id: "google_drive", name: "Google Drive", defaultPort: 443, defaultHost: "drive.google.com", color: "#2563eb" },
  { id: "onedrive", name: "Microsoft OneDrive", defaultPort: 443, defaultHost: "onedrive.live.com", color: "#0284c7" },
  { id: "s3", name: "Amazon S3", defaultPort: 443, defaultHost: "s3.amazonaws.com", color: "#d97706" },
  { id: "r2", name: "Cloudflare R2", defaultPort: 443, defaultHost: "r2.cloudflarestorage.com", color: "#ea580c" },
  { id: "skillpass_space", name: "SkillPass.space Cloud", defaultPort: 443, defaultHost: "app.skillpass.space", color: "#059669" },
  { id: "dropbox", name: "Dropbox", defaultPort: 443, defaultHost: "api.dropboxapi.com", color: "#2563eb" },
  { id: "webdav", name: "WebDAV / Nextcloud", defaultPort: 443, defaultHost: "cloud.example.com", color: "#7c3aed" },
  { id: "ftp", name: "FTP", defaultPort: 21, defaultHost: "ftp.example.com", color: "#0f766e" },
  { id: "ftps", name: "FTPS (TLS)", defaultPort: 990, defaultHost: "ftp.example.com", color: "#0891b2" },
  { id: "sftp", name: "SFTP (SSH)", defaultPort: 22, defaultHost: "sftp.example.com", color: "#4f46e5" },
];

export const CloudPassView: React.FC<CloudPassViewProps> = ({ onShowToast }) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [conns, setConns] = useState<CloudConnectionDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [testingId, setTestingId] = useState<string | null>(null);

  const [provider, setProvider] = useState("google_drive");
  const [name, setName] = useState("");
  const [host, setHost] = useState("drive.google.com");
  const [port, setPort] = useState(443);
  const [bucket, setBucket] = useState("");
  const [region, setRegion] = useState("eu-central-1");
  const [remotePath, setRemotePath] = useState("/");
  const [username, setUsername] = useState("");
  const [secretPlain, setSecretPlain] = useState("");
  const [syncMode, setSyncMode] = useState("structure");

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
      if (!name.trim()) setName(p.name);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const saved = await api.upsertCloudConnection({
        name: name.trim(),
        provider,
        host: host.trim(),
        port: Number(port) || 443,
        bucket: bucket.trim(),
        region: region.trim(),
        remote_path: remotePath.trim() || "/",
        username: username.trim(),
        secret_plaintext: secretPlain.trim() || undefined,
        sync_mode: syncMode,
      });
      setConns((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)]);
      setName("");
      setSecretPlain("");
      onShowToast(isHu ? "Felhő / FTP kapcsolat elmentve." : "Connection saved.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleTest = async (c: CloudConnectionDto) => {
    setTestingId(c.id);
    try {
      const res = await api.testCloudConnection(c.id);
      if (res.connection) {
        setConns((prev) => prev.map((x) => (x.id === res.connection!.id ? res.connection! : x)));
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
            <h2 style={{ margin: 0 }}>CloudPass</h2>
            <div className="muted-sm">
              {isHu
                ? "Google Drive, OneDrive, Amazon S3, Cloudflare R2, Dropbox, WebDAV és FTP/FTPS/SFTP kapcsolatok Vault-titkosítással."
                : "Google Drive, OneDrive, Amazon S3, Cloudflare R2, Dropbox, WebDAV & FTP/FTPS/SFTP connectors."}
            </div>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={loadAll}>
          <RefreshCw size={14} />
        </button>
      </div>

      {/* Provider quick selector */}
      <div className="prj-preset-chips">
        {CLOUD_PROVIDERS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`prj-preset-chip ${provider === p.id ? "active" : ""}`}
            onClick={() => selectProvider(p.id)}
          >
            <span className="prj-dot" style={{ background: p.color }} />
            <span>{p.name}</span>
          </button>
        ))}
      </div>

      {/* Connection form */}
      <form className="drive-detail-card" onSubmit={handleSave}>
        <h4 style={{ margin: "0 0 10px" }}>
          {isHu ? "Új felhő / FTP kapcsolat bekötése" : "Connect Cloud or FTP Endpoint"}
        </h4>
        <div className="prj-datasheet-grid">
          <div className="task-modal-field">
            <label>{isHu ? "Kapcsolat neve*" : "Connection Name*"}</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isHu ? "Pl. Cégrész S3 / Backup FTP" : "Connection name"}
            />
          </div>
          <div className="task-modal-field">
            <label>{isHu ? "Szolgáltató" : "Provider"}</label>
            <select value={provider} onChange={(e) => selectProvider(e.target.value)}>
              {CLOUD_PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="task-modal-field">
            <label>{isHu ? "Host / Endpoint" : "Host / Endpoint"}</label>
            <input value={host} onChange={(e) => setHost(e.target.value)} />
          </div>
          <div className="task-modal-field">
            <label>Port</label>
            <input
              type="number"
              value={port}
              onChange={(e) => setPort(Number(e.target.value))}
            />
          </div>
          {isS3Like && (
            <>
              <div className="task-modal-field">
                <label>Bucket</label>
                <input
                  value={bucket}
                  onChange={(e) => setBucket(e.target.value)}
                  placeholder="my-skillpass-bucket"
                />
              </div>
              <div className="task-modal-field">
                <label>{isHu ? "Régió" : "Region"}</label>
                <input value={region} onChange={(e) => setRegion(e.target.value)} />
              </div>
            </>
          )}
          <div className="task-modal-field">
            <label>{isFtpLike ? (isHu ? "Felhasználónév" : "Username") : "Access Key / Account"}</label>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="user / AKIA..."
            />
          </div>
          <div className="task-modal-field">
            <label>
              <KeyRound size={11} /> {isHu ? "Jelszó / Token / Secret Key (Vaultba)" : "Secret / Token (Saved to Vault)"}
            </label>
            <input
              type="password"
              value={secretPlain}
              onChange={(e) => setSecretPlain(e.target.value)}
              placeholder="••••••••"
            />
          </div>
          <div className="task-modal-field">
            <label>{isHu ? "Távoli mappa" : "Remote Path"}</label>
            <input value={remotePath} onChange={(e) => setRemotePath(e.target.value)} />
          </div>
          <div className="task-modal-field">
            <label>{isHu ? "Szinkron mód" : "Sync Mode"}</label>
            <select value={syncMode} onChange={(e) => setSyncMode(e.target.value)}>
              <option value="structure">{isHu ? "Csak könyvtárszerkezet" : "Structure only"}</option>
              <option value="backup">{isHu ? "Teljes biztonsági mentés" : "Full backup"}</option>
              <option value="mount">{isHu ? "Élő távoli csatolás" : "Live mount"}</option>
            </select>
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
          <button type="submit" className="btn-primary">
            <Plus size={14} /> {isHu ? "Kapcsolat mentése" : "Save Connection"}
          </button>
        </div>
      </form>

      {loading && conns.length === 0 ? (
        <div className="muted-sm">{isHu ? "Betöltés..." : "Loading..."}</div>
      ) : conns.length === 0 ? (
        <div className="superapp-empty">
          <Server size={36} strokeWidth={1.4} />
          <h3>{isHu ? "Még nincs felhő vagy FTP kapcsolat" : "No cloud or FTP connections yet"}</h3>
          <p>
            {isHu
              ? "Add hozzá Google Drive, OneDrive, Amazon S3, Cloudflare R2 vagy FTP/SFTP tárhelyedet, teszteld egy kattintással, és csatold projektjeidhez."
              : "Add Google Drive, OneDrive, S3, R2, or FTP/SFTP endpoints and test connectivity."}
          </p>
        </div>
      ) : (
        <div className="prj-subprojects-grid">
          {conns.map((c) => (
            <div key={c.id} className="prj-subproject-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                  {["ftp", "ftps", "sftp"].includes(c.provider) ? (
                    <HardDrive size={16} color="#0891b2" />
                  ) : (
                    <Cloud size={16} color="#2563eb" />
                  )}
                  <strong className="truncate">{c.name}</strong>
                </div>
                <span className="pill-badge">{c.provider.toUpperCase()}</span>
              </div>
              <div className="muted-sm truncate">
                {c.host}:{c.port} {c.bucket ? `· s3://${c.bucket}` : ""} · {c.remote_path}
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span
                  className="pill-badge"
                  style={{
                    background:
                      c.status === "connected"
                        ? "rgba(16,185,129,0.16)"
                        : c.status === "error"
                          ? "rgba(220,38,38,0.16)"
                          : undefined,
                    color:
                      c.status === "connected"
                        ? "#10b981"
                        : c.status === "error"
                          ? "#dc2626"
                          : undefined,
                  }}
                >
                  {c.status}
                </span>
                <span className="pill-badge">{c.sync_mode}</span>
                {c.has_secret && <span className="pill-badge">Vault ✓</span>}
              </div>
              {c.last_error && (
                <div className="muted-sm" style={{ color: "#dc2626" }}>
                  {c.last_error}
                </div>
              )}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                <button
                  type="button"
                  className="btn-sm primary"
                  disabled={testingId === c.id}
                  onClick={() => handleTest(c)}
                >
                  <Activity size={12} />
                  <span>
                    {testingId === c.id
                      ? isHu
                        ? "Tesztelés..."
                        : "Testing..."
                      : isHu
                        ? "Kapcsolat teszt"
                        : "Test"}
                  </span>
                </button>
                {projects.length > 0 && (
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={async () => {
                      const prj = projects[0];
                      const uri = `${c.provider}://${c.host}:${c.port}${c.bucket ? `/${c.bucket}` : ""}${c.remote_path}`;
                      await api.addProjectFolder(prj.id, {
                        label: c.name,
                        uri,
                        kind: "cloud",
                      });
                      onShowToast(
                        isHu
                          ? `Csatolva ehhez a projekthez: ${prj.name}`
                          : `Attached to project: ${prj.name}`
                      );
                    }}
                  >
                    <FolderPlus size={12} /> ProjectPass
                  </button>
                )}
                <button
                  type="button"
                  className="btn-sm danger"
                  onClick={async () => {
                    await api.deleteCloudConnection(c.id);
                    setConns((prev) => prev.filter((x) => x.id !== c.id));
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

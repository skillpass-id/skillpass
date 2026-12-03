import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  Cloud,
  Copy,
  Database,
  FolderSearch,
  HardDrive,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
} from "lucide-react";
import { api } from "../api/client";
import { fmtBytes } from "./FilePane";
import { useI18n } from "../i18n/I18nContext";
import type {
  CatalogSearchHit,
  CatalogVolumeDto,
  SecretMetaDto,
  SkillPassAuthConfig,
  VaultStatusDto,
} from "../types/api";

interface VaultViewProps {
  activeLocalUri: string;
  initialTab?: "catalog" | "search" | "secrets" | "skillpass";
  onOpenCatalogUri: (uri: string) => void;
  onVolumesChanged: () => void;
}

export const VaultView: React.FC<VaultViewProps> = ({
  activeLocalUri,
  initialTab = "catalog",
  onOpenCatalogUri,
  onVolumesChanged,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [tab, setTab] = useState<"catalog" | "search" | "secrets" | "skillpass">(initialTab);
  const [status, setStatus] = useState<VaultStatusDto | null>(null);
  const [volumes, setVolumes] = useState<CatalogVolumeDto[]>([]);
  const [secrets, setSecrets] = useState<SecretMetaDto[]>([]);
  const [authCfg, setAuthCfg] = useState<SkillPassAuthConfig>({
    issuer_url: "https://skillpass.id",
    client_id: "filepass-desktop",
    account_email: "",
    subject_id: "",
    connected: false,
  });

  // Scan state
  const [scanUri, setScanUri] = useState(activeLocalUri);
  const [scanLabel, setScanLabel] = useState("");
  const [scanIsCloud, setScanIsCloud] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState<string | null>(null);

  // Global search
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<CatalogSearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  // Vault init / unlock / secret creation
  const [masterPass, setMasterPass] = useState("");
  const [recoveryInput, setRecoveryInput] = useState("");
  const [generatedPhrase, setGeneratedPhrase] = useState<string | null>(null);
  const [copiedPhrase, setCopiedPhrase] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [secName, setSecName] = useState("");
  const [secKind, setSecKind] = useState("ai_api");
  const [secVal, setSecVal] = useState("");
  const [authSavedMsg, setAuthSavedMsg] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (activeLocalUri.startsWith("local://")) {
      setScanUri(activeLocalUri);
    }
  }, [activeLocalUri]);

  const refreshAll = useCallback(async () => {
    try {
      const [st, vols, secs, auth] = await Promise.all([
        api.vaultStatus(),
        api.catalogVolumes(),
        api.vaultListSecrets(),
        api.vaultGetSkillPass(),
      ]);
      setStatus(st);
      setVolumes(vols);
      setSecrets(secs);
      setAuthCfg(auth);
    } catch (e) {
      setVaultError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const handleScan = async () => {
    if (!scanUri.trim() || scanning) return;
    setScanning(true);
    setScanMsg(null);
    setVaultError(null);
    try {
      const res = await api.catalogScan({
        uri: scanUri.trim(),
        label: scanLabel.trim() || undefined,
        is_cloud: scanIsCloud,
      });
      setScanMsg(
        isHu
          ? `Indexelve: ${res.label} (${res.scanned_files} fájl, ${res.hashed_files} új BLAKE3 hash)`
          : `Indexed: ${res.label} (${res.scanned_files} files, ${res.hashed_files} newly hashed)`
      );
      await refreshAll();
      onVolumesChanged();
    } catch (e) {
      setVaultError(e instanceof Error ? e.message : String(e));
    } finally {
      setScanning(false);
    }
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!searchQuery.trim()) {
      setSearchHits([]);
      return;
    }
    setSearching(true);
    try {
      const hits = await api.catalogSearch(searchQuery.trim(), 120);
      setSearchHits(hits);
    } catch (e) {
      setVaultError(e instanceof Error ? e.message : String(e));
    } finally {
      setSearching(false);
    }
  };

  const dotClass = (level: string) =>
    level === "green_three_plus"
      ? "green"
      : level === "yellow_two_copies"
      ? "yellow"
      : level === "red_one_copy"
      ? "red"
      : "unknown";

  return (
    <div className="vault-workspace">
      <div className="vault-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Database size={20} />
          <div>
            <strong>
              {isHu ? "SkillPass Vault & 3-2-1 Adatvagyon-katalógus" : "SkillPass Vault & 3-2-1 Asset Catalog"}
            </strong>
            <div className="dict-ref">
              {status?.initialized
                ? status.unlocked
                  ? isHu
                    ? "Vault feloldva (DEK aktív a memóriában)"
                    : "Vault unlocked (DEK active in memory)"
                  : isHu
                  ? "Vault zárolva"
                  : "Vault locked"
                : isHu
                ? "Még nincs inicializálva"
                : "Not initialized yet"}
            </div>
          </div>
        </div>

        <div className="settings-tabs" style={{ marginBottom: 0, borderBottom: "none", paddingBottom: 0 }}>
          <button
            className={`btn-sm ${tab === "catalog" ? "primary" : ""}`}
            onClick={() => setTab("catalog")}
          >
            <HardDrive size={13} /> {isHu ? "3-2-1 Katalógus" : "3-2-1 Catalog"}
          </button>
          <button
            className={`btn-sm ${tab === "search" ? "primary" : ""}`}
            onClick={() => setTab("search")}
          >
            <Search size={13} /> {isHu ? "Globális keresés (Ctrl+K)" : "Global Search (Ctrl+K)"}
          </button>
          <button
            className={`btn-sm ${tab === "secrets" ? "primary" : ""}`}
            onClick={() => setTab("secrets")}
          >
            <KeyRound size={13} /> {isHu ? "Titkos Kulcstár" : "Encrypted Secrets"} ({secrets.length})
          </button>
          <button
            className={`btn-sm ${tab === "skillpass" ? "primary" : ""}`}
            onClick={() => setTab("skillpass")}
          >
            <ShieldCheck size={13} /> SkillPass.ID
          </button>
        </div>
      </div>

      {vaultError && <div className="viewer-warn">{vaultError}</div>}

      {/* KPI Strip */}
      <div className="vault-kpi-grid">
        <div className="vault-kpi-card">
          <span>{isHu ? "Indexelt tárolók" : "Indexed Volumes"}</span>
          <strong>{status?.total_volumes ?? 0}</strong>
        </div>
        <div className="vault-kpi-card">
          <span>🔴 {isHu ? "1 példány (Veszélyben)" : "1 Copy (At Risk)"}</span>
          <strong style={{ color: "#ef4444" }}>{status?.red_files ?? 0}</strong>
        </div>
        <div className="vault-kpi-card">
          <span>🟡 {isHu ? "2 példány (Részleges)" : "2 Copies (Partial)"}</span>
          <strong style={{ color: "#f59e0b" }}>{status?.yellow_files ?? 0}</strong>
        </div>
        <div className="vault-kpi-card">
          <span>🟢 {isHu ? "3+ helyen (Biztonságos)" : "3+ Copies (Safe)"}</span>
          <strong style={{ color: "#22c55e" }}>{status?.green_files ?? 0}</strong>
        </div>
      </div>

      {tab === "catalog" && (
        <div className="vault-body">
          <div className="ws-card" style={{ flexWrap: "wrap", gap: 10 }}>
            <input
              className="path-input"
              style={{ minWidth: 260 }}
              value={scanUri}
              onChange={(e) => setScanUri(e.target.value)}
              placeholder="local:///Users/..."
            />
            <input
              className="filter-input"
              style={{ width: 170 }}
              value={scanLabel}
              onChange={(e) => setScanLabel(e.target.value)}
              placeholder={isHu ? "Címke (pl. Piros USB)" : "Label (e.g. Red USB)"}
            />
            <label className="modal-check" style={{ marginBottom: 0 }}>
              <input
                type="checkbox"
                checked={scanIsCloud}
                onChange={(e) => setScanIsCloud(e.target.checked)}
              />
              <span>{isHu ? "Felhő tároló" : "Cloud mirror"}</span>
            </label>
            <button className="btn-sm primary" disabled={scanning} onClick={handleScan}>
              <RefreshCw size={13} className={scanning ? "spin" : ""} />{" "}
              {scanning
                ? isHu
                  ? "Indexelés…"
                  : "Indexing…"
                : isHu
                ? "Mappa BLAKE3 indexelése"
                : "Index Folder (BLAKE3)"}
            </button>
          </div>
          {scanMsg && <div className="dict-status">{scanMsg}</div>}

          <div className="vault-list">
            {volumes.length === 0 ? (
              <div className="pane-empty">
                {isHu
                  ? "Még nincs indexelt meghajtó. Kattints a fenti gombra az aktív mappa 3-2-1 leltározásához!"
                  : "No volumes indexed yet. Click above to index your active folder."}
              </div>
            ) : (
              volumes.map((v) => (
                <div key={v.id} className="ws-card">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      {v.is_cloud ? <Cloud size={15} /> : <HardDrive size={15} />}
                      <strong>{v.label}</strong>
                      <code>{v.id}</code>
                      <span className={`pill-badge ${v.is_online ? "ok" : "warn"}`}>
                        {v.is_online ? "Online" : "Offline"}
                      </span>
                    </div>
                    <div className="dict-ref" style={{ marginTop: 4 }}>
                      {v.mount_path} · {v.file_count} {isHu ? "fájl" : "files"}
                    </div>
                  </div>
                  <button
                    className="btn-sm primary"
                    onClick={() => onOpenCatalogUri(`catalog://${v.id}/`)}
                  >
                    <FolderSearch size={13} />{" "}
                    {isHu ? "Böngészés (catalog://)" : "Browse (catalog://)"}
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === "search" && (
        <div className="vault-body">
          <form onSubmit={handleSearch} className="dict-add-row">
            <input
              autoFocus
              className="filter-input"
              style={{ flex: 1 }}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isHu ? "Fájlnév vagy útvonal keresése minden online és offline lemezen…" : "Search files across online and offline volumes…"}
            />
            <button type="submit" className="btn-sm primary" disabled={searching}>
              <Search size={13} /> {isHu ? "Keresés" : "Search"}
            </button>
          </form>

          <div className="vault-list">
            {searchHits.map((h) => (
              <div key={`${h.volume_id}-${h.rel_path}`} className="ws-card">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className={`rdot ${dotClass(h.redundancy)}`} />
                    <strong>{h.name}</strong>
                    <span className="pill-badge muted">{h.volume_label}</span>
                    {!h.is_online && <span className="pill-badge warn">Offline</span>}
                    {h.has_cloud && <Cloud size={12} className="badge-cloud" />}
                  </div>
                  <div className="dict-ref" style={{ marginTop: 4 }}>
                    {h.rel_path} · {fmtBytes(h.size)} · {h.copy_count} {isHu ? "helyen:" : "copies:"}{" "}
                    {h.copy_volumes.join(", ")}
                  </div>
                </div>
                <button
                  className="btn-sm"
                  onClick={() => {
                    const target = h.is_online ? h.local_uri : h.catalog_uri;
                    const parent = target.includes("/")
                      ? target.slice(0, target.lastIndexOf("/")) || target
                      : target;
                    onOpenCatalogUri(parent);
                  }}
                >
                  {isHu ? "Mappa megnyitása" : "Open folder"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "secrets" && (
        <div className="vault-body">
          {!status?.initialized ? (
            <div className="faq-card">
              <strong>
                {isHu
                  ? "Vault létrehozása (Argon2id + ChaCha20Poly1305 + BIP39)"
                  : "Initialize Encrypted Vault (Argon2id + ChaCha20Poly1305 + BIP39)"}
              </strong>
              <p>
                {isHu
                  ? "Adj meg egy mesterjelszót (min. 6 karakter). Automatikusan generálunk 12 BIP39 helyreállító szót vészhelyzeti feloldáshoz."
                  : "Choose a master password (min 6 chars). A 12-word BIP39 recovery phrase will be generated once."}
              </p>
              <div className="dict-add-row">
                <input
                  type="password"
                  className="filter-input"
                  style={{ flex: 1 }}
                  value={masterPass}
                  onChange={(e) => setMasterPass(e.target.value)}
                  placeholder={isHu ? "Mesterjelszó…" : "Master password…"}
                />
                <button
                  className="btn-sm primary"
                  onClick={async () => {
                    setVaultError(null);
                    try {
                      const res = await api.vaultInit(masterPass);
                      setGeneratedPhrase(res.recovery_phrase);
                      setMasterPass("");
                      await refreshAll();
                    } catch (e) {
                      setVaultError(e instanceof Error ? e.message : String(e));
                    }
                  }}
                >
                  <Unlock size={13} /> {isHu ? "Vault létrehozása" : "Initialize Vault"}
                </button>
              </div>
            </div>
          ) : !status.unlocked ? (
            <div className="faq-card">
              <strong>{isHu ? "Vault feloldása" : "Unlock Vault"}</strong>
              <div className="dict-add-row">
                <input
                  type="password"
                  className="filter-input"
                  style={{ flex: 1 }}
                  value={masterPass}
                  onChange={(e) => setMasterPass(e.target.value)}
                  placeholder={isHu ? "Mesterjelszó…" : "Master password…"}
                />
                <button
                  className="btn-sm primary"
                  onClick={async () => {
                    setVaultError(null);
                    try {
                      await api.vaultUnlock({ password: masterPass });
                      setMasterPass("");
                      await refreshAll();
                    } catch (e) {
                      setVaultError(e instanceof Error ? e.message : String(e));
                    }
                  }}
                >
                  <Unlock size={13} /> {isHu ? "Feloldás jelszóval" : "Unlock"}
                </button>
              </div>
              <div className="dict-add-row">
                <input
                  className="filter-input"
                  style={{ flex: 1 }}
                  value={recoveryInput}
                  onChange={(e) => setRecoveryInput(e.target.value)}
                  placeholder={isHu ? "Vagy 12 szavas BIP39 helyreállító kifejezés…" : "Or 12-word BIP39 recovery phrase…"}
                />
                <button
                  className="btn-sm"
                  onClick={async () => {
                    setVaultError(null);
                    try {
                      await api.vaultUnlock({ recovery_phrase: recoveryInput });
                      setRecoveryInput("");
                      await refreshAll();
                    } catch (e) {
                      setVaultError(e instanceof Error ? e.message : String(e));
                    }
                  }}
                >
                  {isHu ? "Feloldás szavakkal" : "Unlock with phrase"}
                </button>
              </div>
            </div>
          ) : (
            <>
              {generatedPhrase && (
                <div className="faq-first-box" style={{ flexDirection: "column", alignItems: "stretch" }}>
                  <strong>
                    {isHu
                      ? "12 szavas BIP39 helyreállító szavaid (mentsd el biztonságos helyre!):"
                      : "Your 12-word BIP39 Recovery Phrase (store offline safely!):"}
                  </strong>
                  <code style={{ padding: 8, background: "var(--panel)", borderRadius: 6 }}>
                    {generatedPhrase}
                  </code>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      className="btn-sm primary"
                      onClick={() => {
                        navigator.clipboard?.writeText(generatedPhrase);
                        setCopiedPhrase(true);
                      }}
                    >
                      <Copy size={13} /> {copiedPhrase ? "Másolva!" : "Szavak másolása"}
                    </button>
                    <button className="btn-sm" onClick={() => setGeneratedPhrase(null)}>
                      Elrejtés
                    </button>
                  </div>
                </div>
              )}

              <div className="ws-card" style={{ flexWrap: "wrap", gap: 8 }}>
                <input
                  className="filter-input"
                  style={{ width: 160 }}
                  value={secName}
                  onChange={(e) => setSecName(e.target.value)}
                  placeholder={isHu ? "Kulcs neve" : "Secret name"}
                />
                <select
                  className="lang-select"
                  value={secKind}
                  onChange={(e) => setSecKind(e.target.value)}
                >
                  <option value="ai_api">AI API Key (BYOK)</option>
                  <option value="ssh_key">SSH / SFTP Kulcs</option>
                  <option value="folder_key">Mappakulcs (FP-FLD)</option>
                  <option value="server_cred">Szerver jelszó / token</option>
                </select>
                <input
                  type="password"
                  className="filter-input"
                  style={{ flex: 1, minWidth: 180 }}
                  value={secVal}
                  onChange={(e) => setSecVal(e.target.value)}
                  placeholder={isHu ? "Titkos érték…" : "Secret value…"}
                />
                <button
                  className="btn-sm primary"
                  disabled={!secName.trim() || !secVal.trim()}
                  onClick={async () => {
                    setVaultError(null);
                    try {
                      await api.vaultPutSecret({
                        name: secName.trim(),
                        kind: secKind,
                        value: secVal,
                      });
                      setSecName("");
                      setSecVal("");
                      await refreshAll();
                    } catch (e) {
                      setVaultError(e instanceof Error ? e.message : String(e));
                    }
                  }}
                >
                  <Plus size={13} /> {isHu ? "Mentés Vaultba" : "Store Secret"}
                </button>
                <button
                  className="btn-sm warn"
                  onClick={async () => {
                    await api.vaultLock();
                    await refreshAll();
                  }}
                >
                  <Lock size={13} /> {isHu ? "Zárolás" : "Lock"}
                </button>
              </div>
            </>
          )}

          <div className="vault-list">
            {secrets.map((s) => (
              <div key={s.id} className="ws-card">
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <KeyRound size={14} />
                    <strong>{s.name}</strong>
                    <span className="pill-badge muted">{s.kind}</span>
                  </div>
                  <div className="dict-ref" style={{ marginTop: 3 }}>
                    {s.preview}
                  </div>
                </div>
                <button
                  className="btn-sm danger"
                  onClick={async () => {
                    await api.vaultDeleteSecret(s.id);
                    await refreshAll();
                  }}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "skillpass" && (
        <div className="vault-body">
          <div className="faq-card">
            <strong>
              {isHu
                ? "SkillPass.ID Összekötés (cjm PHP OIDC / Passkey illesztés)"
                : "SkillPass.ID Binding (cjm PHP OIDC / Passkey ready)"}
            </strong>
            <p>
              {isHu
                ? "Itt állíthatod be a SkillPass.ID végpontot, ahol a SkillPass biztonságosan tárolja a fiók-, Vault- és munkaterület-adatokat (az alkalmazás hivatalos letöltési oldala: https://skillpass.space/)."
                : "Configure your SkillPass.ID endpoint where SkillPass securely stores account, vault, and workspace data (official app downloads live at https://skillpass.space/)."}
            </p>
            <label className="modal-field">
              <span>Issuer URL</span>
              <input
                className="path-input"
                value={authCfg.issuer_url}
                onChange={(e) => setAuthCfg({ ...authCfg, issuer_url: e.target.value })}
              />
            </label>
            <label className="modal-field">
              <span>Client ID</span>
              <input
                className="path-input"
                value={authCfg.client_id}
                onChange={(e) => setAuthCfg({ ...authCfg, client_id: e.target.value })}
              />
            </label>
            <label className="modal-field">
              <span>{isHu ? "Fiók e-mail (opcionális)" : "Account email (optional)"}</span>
              <input
                className="path-input"
                value={authCfg.account_email}
                onChange={(e) => setAuthCfg({ ...authCfg, account_email: e.target.value })}
              />
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button
                className="btn-sm primary"
                onClick={async () => {
                  const saved = await api.vaultSetSkillPass(authCfg);
                  setAuthCfg(saved);
                  setAuthSavedMsg(true);
                  window.setTimeout(() => setAuthSavedMsg(false), 2000);
                }}
              >
                {isHu ? "Beállítás mentése" : "Save Config"}
              </button>
              {authSavedMsg && (
                <span className="dict-status">
                  <Check size={12} /> {isHu ? "Elmentve!" : "Saved!"}
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

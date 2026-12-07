import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Cloud,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  History,
  Laptop,
  RefreshCw,
  Search,
  Server,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Usb,
} from "lucide-react";
import { api, openExternalBrowserUrl } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  CloudInventoryStatusDto,
  DriveCloudBackupFileDto,
  DriveDetailDto,
  DriveFileEntryDto,
  DriveSharePolicy,
  DriveSummaryDto,
  SyncDashboardDto,
  TransferAuditEntry,
} from "../types/api";
import { fmtBytes } from "./FilePane";
import { FolderPickerModal } from "./FolderPickerModal";

interface DrivesViewProps {
  onOpenLocalPath?: (mountPath: string) => void;
}

type DetailTab = "stats" | "files" | "changes" | "sightings" | "sharing" | "audit";

export const DrivesView: React.FC<DrivesViewProps> = ({ onOpenLocalPath }) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [drives, setDrives] = useState<DriveSummaryDto[]>([]);
  const [syncDash, setSyncDash] = useState<SyncDashboardDto | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DriveDetailDto | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudInventoryStatusDto | null>(null);
  const [auditEntries, setAuditEntries] = useState<TransferAuditEntry[]>([]);
  const [tab, setTab] = useState<DetailTab>("stats");
  const [collapsedMachines, setCollapsedMachines] = useState<Record<string, boolean>>({});
  const [driveFilter, setDriveFilter] = useState("");
  const [onlyOnline, setOnlyOnline] = useState(false);

  const [customMount, setCustomMount] = useState("");
  const [customLabel, setCustomLabel] = useState("");
  const [writeMarker, setWriteMarker] = useState(false);

  const [shareDraft, setShareDraft] = useState<DriveSharePolicy | null>(null);
  const [friendsText, setFriendsText] = useState("");
  const [groupsText, setGroupsText] = useState("");
  const [orgsText, setOrgsText] = useState("");
  const [workspacesText, setWorkspacesText] = useState("");

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveFileEntryDto[]>([]);
  const [fileQuery, setFileQuery] = useState("");
  const [cloudFiles, setCloudFiles] = useState<DriveCloudBackupFileDto[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudLoaded, setCloudLoaded] = useState(false);
  const [restorePicker, setRestorePicker] = useState<null | {
    relPath?: string;
    title: string;
    initialPath: string;
  }>(null);

  const loadDrives = useCallback(async () => {
    try {
      const [list, cloud, dash] = await Promise.all([
        api.drivesList(),
        api.cloudInventoryStatus().catch(() => null),
        api.syncDashboard().catch(() => null),
      ]);
      setDrives(list);
      if (cloud) setCloudStatus(cloud);
      if (dash) setSyncDash(dash);
      setSelectedId((prev) => (prev && list.some((d) => d.id === prev) ? prev : list[0]?.id ?? null));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const loadDetails = useCallback(async (id: string) => {
    try {
      const d = await api.driveDetails(id);
      setDetail(d);
      const pol = d.summary.share_policy;
      setShareDraft(pol);
      setFriendsText((pol.shared_friend_subs || []).join(", "));
      setGroupsText((pol.shared_group_ids || []).join(", "));
      setOrgsText((pol.shared_org_ids || []).join(", "));
      setWorkspacesText((pol.shared_workspace_ids || []).join(", "));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const loadAudit = useCallback(async () => {
    try {
      const res = await api.transferAuditLog(100);
      setAuditEntries(res.entries);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadDrives();
    loadAudit();
    const onVolumesChanged = () => {
      void loadDrives();
    };
    window.addEventListener("skillpass:volumes-changed", onVolumesChanged);
    return () => {
      window.removeEventListener("skillpass:volumes-changed", onVolumesChanged);
    };
  }, [loadDrives, loadAudit]);

  useEffect(() => {
    if (selectedId) {
      loadDetails(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, loadDetails]);

  const handleScanDrive = async (driveId: string, forceRehash: boolean) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await api.drivesScan({
        drive_id: driveId,
        force_rehash: forceRehash,
        write_marker: writeMarker,
      });
      setMsg(
        isHu
          ? `Szkennelés kész: ${res.summary.file_count} fájl (${res.hashed_files} új/ellenőrzött BLAKE3 hash). Bit-rot: ${res.snapshot.bitrot_count}`
          : `Scan complete: ${res.summary.file_count} files (${res.hashed_files} hashed). Bit-rot: ${res.snapshot.bitrot_count}`
      );
      await loadDrives();
      await loadDetails(res.summary.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleScanCustomPath = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customMount.trim()) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await api.drivesScan({
        mount_path: customMount.trim(),
        label: customLabel.trim() || undefined,
        force_rehash: false,
        write_marker: writeMarker,
      });
      setCustomMount("");
      setCustomLabel("");
      setSelectedId(res.summary.id);
      await loadDrives();
      await loadDetails(res.summary.id);
      setMsg(
        isHu
          ? `Tároló indexelve: ${res.summary.label} (${res.summary.file_count} fájl)`
          : `Indexed storage: ${res.summary.label}`
      );
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  };

  const loadCloudFiles = useCallback(async (driveId: string) => {
    if (!driveId || driveId.startsWith("remote::")) {
      setCloudFiles([]);
      setCloudLoaded(false);
      return;
    }
    setCloudLoading(true);
    try {
      const res = await api.driveCloudFiles(driveId);
      setCloudFiles(res.files || []);
      setCloudLoaded(true);
    } catch {
      setCloudFiles([]);
      setCloudLoaded(false);
    } finally {
      setCloudLoading(false);
    }
  }, []);

  const cloudFileByRelPath = useMemo(() => {
    const map = new Map<string, DriveCloudBackupFileDto>();
    for (const cf of cloudFiles) {
      map.set(cf.rel_path, cf);
    }
    return map;
  }, [cloudFiles]);

  const runCloudRestore = useCallback(
    async (relPath?: string, targetDir?: string) => {
      if (!detail) return;
      setBusy(true);
      setErr(null);
      setMsg(null);
      try {
        const res = await api.driveCloudRestore(detail.summary.id, {
          rel_path: relPath,
          target_dir: targetDir,
          overwrite: true,
        });
        const warnTxt =
          res.errors.length > 0 ? ` (${res.errors.slice(0, 2).join("; ")})` : "";
        setMsg(
          `Visszaállítás kész: ${res.restored_files} fájl (${fmtBytes(res.restored_bytes)}) ide: ${res.target_dir}${warnTxt}`
        );
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [detail]
  );

  useEffect(() => {
    setCloudFiles([]);
    setCloudLoaded(false);
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId || tab !== "files" || selectedId.startsWith("remote::")) {
      return;
    }
    api
      .driveFiles(selectedId, fileQuery.trim() || undefined, 400)
      .then(setDriveFiles)
      .catch(() => setDriveFiles([]));
  }, [fileQuery, selectedId, tab, detail?.summary.last_scan_ms]);

  const handleSaveSharing = async () => {
    if (!detail || !shareDraft) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    const splitCsv = (s: string) =>
      s
        .split(/[,\n]/)
        .map((x) => x.trim())
        .filter(Boolean);
    const updated: DriveSharePolicy = {
      ...shareDraft,
      shared_friend_subs: splitCsv(friendsText),
      shared_group_ids: splitCsv(groupsText),
      shared_org_ids: splitCsv(orgsText),
      shared_workspace_ids: splitCsv(workspacesText),
    };
    try {
      await api.driveUpdateSharing(detail.summary.id, updated);
      const cloud = await api.cloudInventoryExport(true);
      setCloudStatus(cloud);
      await loadDrives();
      await loadDetails(detail.summary.id);
      setMsg(
        updated.cloud_sync_opt_in
          ? isHu
            ? "Megosztás és app.skillpass.space S3 opt-in csomag mentve!"
            : "Sharing & cloud opt-in inventory bundle updated!"
          : isHu
            ? "Megosztási szabályzat mentve (csak lokális tárolás)."
            : "Sharing rules saved (local-only mode)."
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onlineCount = drives.filter((d) => d.is_online).length;
  const totalUsedBytes = drives.reduce((a, d) => a + (d.used_bytes || 0), 0);
  const totalFilesCount = drives.reduce((a, d) => a + (d.file_count || 0), 0);
  const totalFoldersCount = drives.reduce((a, d) => a + (d.folder_count || 0), 0);
  const bitrotAlerts = drives.reduce((a, d) => a + (d.last_bitrot_count || 0), 0);

  const localMachineName =
    syncDash?.device_name?.trim() ||
    drives.find((d) => !d.id.startsWith("remote::"))?.last_device_name?.trim() ||
    (isHu ? "Ez a gép" : "This Device");

  interface MachineGroup {
    key: string;
    name: string;
    isLocal: boolean;
    isOnline: boolean;
    connectionKind?: string;
    users: string[];
    drives: DriveSummaryDto[];
  }

  const allMachineGroups = useMemo<MachineGroup[]>(() => {
    const map = new Map<string, MachineGroup>();

    const ensureMachine = (rawName: string, isLocal: boolean) => {
      const cleanName = rawName.trim() || localMachineName;
      const key = isLocal ? "__local__" : cleanName.toLowerCase();
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          name: cleanName,
          isLocal,
          isOnline: isLocal,
          users: [],
          drives: [],
        };
        map.set(key, g);
      }
      return g;
    };

    ensureMachine(localMachineName, true);

    for (const d of drives) {
      const isRemote = d.id.startsWith("remote::");
      const machineName = isRemote ? d.last_device_name || "Távoli gép" : localMachineName;
      const grp = ensureMachine(machineName, !isRemote);
      if (d.is_online) grp.isOnline = true;
      const usr = d.last_user_label?.trim();
      if (usr && !grp.users.includes(usr)) grp.users.push(usr);
      grp.drives.push(d);
    }

    for (const peer of syncDash?.peers || []) {
      const grp = ensureMachine(peer.device_name || peer.short_id, false);
      if (peer.online) grp.isOnline = true;
      if (peer.connection_kind) grp.connectionKind = peer.connection_kind;
    }

    const list = Array.from(map.values());
    for (const grp of list) {
      grp.drives.sort((a, b) => {
        if (a.is_online !== b.is_online) return a.is_online ? -1 : 1;
        if (a.is_removable !== b.is_removable) return a.is_removable ? 1 : -1;
        return a.label.localeCompare(b.label);
      });
    }
    list.sort((a, b) => {
      if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
      if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [drives, localMachineName, syncDash]);

  const filteredMachineGroups = useMemo(() => {
    const q = driveFilter.trim().toLowerCase();
    return allMachineGroups
      .map((grp) => {
        const machineMatch = !q || grp.name.toLowerCase().includes(q);
        const matchingDrives = grp.drives.filter((d) => {
          if (onlyOnline && !d.is_online) return false;
          if (machineMatch) return true;
          return (
            d.label.toLowerCase().includes(q) ||
            d.model.toLowerCase().includes(q) ||
            d.manufacturer.toLowerCase().includes(q) ||
            d.last_mount_path.toLowerCase().includes(q) ||
            d.serial_masked.toLowerCase().includes(q)
          );
        });
        if (onlyOnline && matchingDrives.length === 0) return null;
        if (q && !machineMatch && matchingDrives.length === 0) return null;
        return { ...grp, drives: matchingDrives };
      })
      .filter((x): x is MachineGroup => x !== null);
  }, [allMachineGroups, driveFilter, onlyOnline]);

  const onlineMachinesCount = allMachineGroups.filter((g) => g.isOnline).length;
  const allExpanded = allMachineGroups.every((g) => !collapsedMachines[g.key]);

  const cloudPct = cloudStatus
    ? Math.min(100, Math.round((cloudStatus.estimated_bundle_bytes / Math.max(1, cloudStatus.free_quota_bytes)) * 100))
    : 0;

  return (
    <div className="drives-workspace">
      <div className="drives-head">
        <div>
          <h2 style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
            <HardDrive size={20} />
            <span>{isHu ? "DrivePass — Meghajtókezelő & Hardver-szintű Adatleltár" : "DrivePass — Drive Inventory & Bit-Rot Guard"}</span>
          </h2>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
            {isHu
              ? "Fizikai hardver-ujjlenyomat alapján újraformázás/törlés és gépváltás után is azonosítja a belső és külső meghajtókat."
              : "Recognizes internal & external drives across machines even after wiping or reformatting."}
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <label className="modal-check" style={{ margin: 0 }}>
            <input
              type="checkbox"
              checked={writeMarker}
              onChange={(e) => setWriteMarker(e.target.checked)}
            />
            <span>{isHu ? ".skillpass-drive.json jelölő írása" : "Write .skillpass-drive.json marker"}</span>
          </label>
          <button className="btn-sm primary" disabled={busy} onClick={loadDrives}>
            <RefreshCw size={13} /> {isHu ? "Hardverek frissítése" : "Refresh Drives"}
          </button>
        </div>
      </div>

      {err && <div className="viewer-warn">{err}</div>}
      {msg && <div className="dict-status">{msg}</div>}

      {/* KPI Cards */}
      <div className="vault-kpi-grid">
        <div className="vault-kpi-card">
          <span className="muted">{isHu ? "Gépek (Online / Összes)" : "Machines (Online / Total)"}</span>
          <strong>
            {onlineMachinesCount} / {allMachineGroups.length}
          </strong>
          <small className="muted">
            {isHu ? `Meghajtók: ${onlineCount} / ${drives.length}` : `Drives: ${onlineCount} / ${drives.length}`}
          </small>
        </div>
        <div className="vault-kpi-card">
          <span className="muted">{isHu ? "Indexelt adatvagyon" : "Indexed Assets"}</span>
          <strong>{fmtBytes(totalUsedBytes)}</strong>
          <small className="muted">
            {totalFilesCount} fájl · {totalFoldersCount} mappa
          </small>
        </div>
        <div className="vault-kpi-card">
          <span className="muted">{isHu ? "Bit-rot / Integritás" : "Bit-Rot Alerts"}</span>
          <strong style={{ color: bitrotAlerts > 0 ? "var(--danger, #ef4444)" : undefined }}>
            {bitrotAlerts > 0 ? `⚠️ ${bitrotAlerts} sérült` : "✅ Tiszta (0)"}
          </strong>
        </div>
        <div className="vault-kpi-card">
          <span className="muted">{isHu ? "S3 Felhő Leltár (100 MB ingyenes)" : "S3 Cloud Quota (100 MB Free)"}</span>
          <strong>
            {cloudStatus ? `${fmtBytes(cloudStatus.estimated_bundle_bytes)} / 100 MB` : "0 B / 100 MB"}
          </strong>
          <small className="muted">
            {cloudStatus?.opted_in_drive_count ?? 0} {isHu ? "engedélyezett meghajtó" : "opted-in drives"}
          </small>
        </div>
      </div>

      {/* Cross-device sync hint banner */}
      <div className="drives-mesh-banner">
        <Laptop size={15} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          {isHu
            ? "Több eszköz (Mac, Windows, Android) meghajtóinak közös megjelenítése: engedélyezd a meghajtónál a „Megosztás a saját bejelentkezett gépeim között” kapcsolót és párosítsd a gépeket a P2P Sync fülön (a SkillPass.ID felhős S3 szinkron élesítése után P2P párosítás nélkül is szinkronizálódnak)."
            : "Cross-device inventory (Mac, Windows, Android): enable 'Share across my own signed-in devices' on any drive and pair your devices in P2P Sync."}
        </span>
      </div>

      {/* Add custom folder/drive path */}
      <form
        className="drives-custom-form"
        onSubmit={handleScanCustomPath}
      >
        <input
          className="path-input"
          style={{ flex: "2 1 180px", minWidth: 0 }}
          value={customMount}
          onChange={(e) => setCustomMount(e.target.value)}
          placeholder={isHu ? "Egyéni meghajtó vagy mappa útvonala (pl. /Volumes/T7 vagy D:\\Backups)" : "Mount path or folder to index"}
        />
        <input
          className="path-input"
          style={{ flex: "1 1 130px", minWidth: 0 }}
          value={customLabel}
          onChange={(e) => setCustomLabel(e.target.value)}
          placeholder={isHu ? "Címke (pl. Piros Samsung T7)" : "Label"}
        />
        <button className="btn-sm primary" type="submit" disabled={busy || !customMount.trim()}>
          <Sparkles size={13} /> {isHu ? "Indexelés & Felvétel" : "Index Path"}
        </button>
      </form>

      <div className="drives-layout">
        {/* Left Hierarchical Machines -> Drives List */}
        <div className="drive-list">
          <div className="machine-filter-bar">
            <div className="machine-search-wrap">
              <Search size={13} />
              <input
                value={driveFilter}
                onChange={(e) => setDriveFilter(e.target.value)}
                placeholder={isHu ? "Keresés gép vagy meghajtó névre…" : "Filter machines or drives…"}
              />
            </div>
            <button
              type="button"
              className={`btn-xs ${onlyOnline ? "primary" : ""}`}
              onClick={() => setOnlyOnline((v) => !v)}
              title={isHu ? "Csak az online meghajtók mutatása" : "Show only online drives"}
            >
              Online
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={() => {
                if (allExpanded) {
                  const next: Record<string, boolean> = {};
                  for (const g of allMachineGroups) next[g.key] = true;
                  setCollapsedMachines(next);
                } else {
                  setCollapsedMachines({});
                }
              }}
              title={isHu ? "Összes gép kinyitása / becsukása" : "Expand / collapse all machines"}
            >
              {allExpanded ? (isHu ? "Becsuk" : "Collapse") : isHu ? "Kinyit" : "Expand"}
            </button>
          </div>

          {filteredMachineGroups.map((grp) => {
            const isCollapsed = Boolean(collapsedMachines[grp.key]);
            const isMobileName = /android|galaxy|pixel|phone|iphone|ipad/i.test(grp.name);
            const grpOnlineDrives = grp.drives.filter((d) => d.is_online).length;
            return (
              <div key={grp.key} className="machine-group-card">
                <button
                  type="button"
                  className="machine-group-head"
                  onClick={() =>
                    setCollapsedMachines((prev) => ({
                      ...prev,
                      [grp.key]: !prev[grp.key],
                    }))
                  }
                >
                  <div className="machine-group-title-row">
                    {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                    {isMobileName ? (
                      <Smartphone size={15} color="#7c3aed" />
                    ) : grp.isLocal ? (
                      <Laptop size={15} color="#2563eb" />
                    ) : (
                      <Server size={15} color="#0891b2" />
                    )}
                    <strong className="truncate">{grp.name}</strong>
                    {grp.isLocal ? (
                      <span className="pill-badge ok">{isHu ? "Ez a gép" : "Local"}</span>
                    ) : (
                      <span className={`pill-badge ${grp.isOnline ? "ok" : "muted"}`}>
                        {grp.isOnline ? "Online" : "Offline"}
                      </span>
                    )}
                  </div>
                  <div className="machine-group-meta">
                    <span className="muted-sm">
                      {grpOnlineDrives}/{grp.drives.length} {isHu ? "meghajtó" : "drives"}
                      {grp.users.length > 0 ? ` · ${grp.users.join(", ")}` : ""}
                    </span>
                  </div>
                </button>

                {!isCollapsed && (
                  <div className="machine-drives-branch">
                    {grp.drives.length === 0 ? (
                      <div className="machine-empty-drives">
                        {isHu
                          ? "Még nincs megosztott meghajtó erről a gépről — kapcsold be a meghajtónál a „Megosztás a saját gépeim között” opciót."
                          : "No shared drives from this machine yet."}
                      </div>
                    ) : (
                      grp.drives.map((d) => {
                        const active = d.id === selectedId;
                        const isRemote = d.id.startsWith("remote::");
                        const capPct =
                          d.total_bytes > 0
                            ? Math.min(
                                100,
                                Math.round(((d.total_bytes - d.available_bytes) / d.total_bytes) * 100)
                              )
                            : 0;
                        return (
                          <div
                            key={d.id}
                            className={`drive-card ${active ? "active" : ""}`}
                            onClick={() => setSelectedId(d.id)}
                          >
                            <div className="drive-card-top">
                              <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                                {d.is_removable ? (
                                  <Usb size={15} style={{ flexShrink: 0 }} />
                                ) : (
                                  <HardDrive size={15} style={{ flexShrink: 0 }} />
                                )}
                                <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {d.label}
                                </strong>
                              </div>
                              <span
                                className={`pill-badge ${d.is_online ? "ok" : "muted"}`}
                                style={{ flexShrink: 0 }}
                              >
                                {d.is_online ? "Online" : "Offline"}
                              </span>
                            </div>

                            <div className="drive-card-specs">
                              {d.manufacturer} · {d.model} · <code>{d.bus_type}</code> · SN:{" "}
                              <code>{d.serial_masked}</code>
                            </div>

                            <div className="drive-card-badges">
                              <span
                                className={`pill-badge ${
                                  d.fingerprint_confidence === "hardware_serial" ? "ok" : "warn"
                                }`}
                              >
                                {d.fingerprint_confidence === "hardware_serial"
                                  ? isHu
                                    ? "Hardver-azonosított"
                                    : "Hardware ID"
                                  : isHu
                                    ? "Kötet UUID tartalék"
                                    : "Volume fallback"}
                              </span>
                              {d.is_removable && (
                                <span className="pill-badge">{isHu ? "Külső / USB" : "Removable"}</span>
                              )}
                              {isRemote && <span className="pill-badge">P2P</span>}
                              {d.cloud_sync_opt_in && <span className="pill-badge ok">☁️ Opt-In</span>}
                              {d.last_bitrot_count > 0 && (
                                <span className="pill-badge danger">⚠ {d.last_bitrot_count} bit-rot</span>
                              )}
                              {d.wiped_alert_count > 0 && (
                                <span className="pill-badge warn">
                                  🧹 Formázva/törölve ({d.wiped_alert_count})
                                </span>
                              )}
                            </div>

                            {d.total_bytes > 0 && (
                              <div>
                                <div className="transfer-progress-track" style={{ height: 5 }}>
                                  <div className="transfer-progress-fill" style={{ width: `${capPct}%` }} />
                                </div>
                                <div
                                  style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    fontSize: 11,
                                    color: "var(--muted)",
                                    marginTop: 3,
                                  }}
                                >
                                  <span>{fmtBytes(d.total_bytes - d.available_bytes)} foglalt</span>
                                  <span>{fmtBytes(d.total_bytes)} össz</span>
                                </div>
                              </div>
                            )}

                            <div className="drive-card-footer">
                              {d.file_count} fájl ({fmtBytes(d.used_bytes)}) · {d.last_mount_path}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Right Detail Panel */}
        <div className="drive-detail-card">
          {!detail ? (
            <div className="muted" style={{ padding: 24, textAlign: "center" }}>
              {isHu ? "Válassz egy meghajtót a részletes statisztikákhoz és műveletekhez." : "Select a drive to inspect inventory and sharing."}
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, flexWrap: "wrap" }}>
                <div>
                  <div className="drive-breadcrumb">
                    <Laptop size={12} />
                    <span>{detail.summary.last_device_name || localMachineName}</span>
                    <span>›</span>
                    <strong>{detail.summary.label}</strong>
                    <span className="pill-badge">
                      {detail.summary.id.startsWith("remote::")
                        ? isHu
                          ? "Távoli gép"
                          : "Remote"
                        : isHu
                          ? "Ez a gép"
                          : "Local"}
                    </span>
                    {detail.summary.last_user_label && (
                      <span className="muted-sm">· {detail.summary.last_user_label}</span>
                    )}
                  </div>
                  <h3 style={{ margin: 0 }}>{detail.summary.label}</h3>
                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                    <code>{detail.summary.id}</code> · FP: <code>{detail.summary.hardware_fingerprint.slice(0, 16)}…</code> · {detail.summary.last_mount_path}
                  </div>
                  {detail.summary.generic_bridge_warning && (
                    <div className="viewer-warn" style={{ marginTop: 6, padding: "6px 10px", fontSize: 12 }}>
                      <AlertTriangle size={13} />{" "}
                      {isHu
                        ? "Ez az USB/kötet vezérlő nem ad át egyedi gyári lemez-sorozatszámot, így a kötet UUID alapján azonosítjuk. Törlés/formázás előtti pontosabb azonosításhoz kapcsold be a `.skillpass-drive.json` jelölőt!"
                        : "Adapter did not expose unique disk serial; using Volume UUID fallback."}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {onOpenLocalPath && detail.summary.is_online && !detail.summary.id.startsWith("remote::") && (
                    <button
                      className="btn-sm"
                      onClick={() => onOpenLocalPath(detail.summary.last_mount_path)}
                    >
                      <FolderOpen size={13} /> FilePass
                    </button>
                  )}
                  <button
                    className="btn-sm primary"
                    disabled={busy || !detail.summary.is_online || detail.summary.id.startsWith("remote::")}
                    title={detail.summary.id.startsWith("remote::") ? (isHu ? "Távoli gép meghajtója — azon a gépen szkennelhető" : "Remote device drive") : undefined}
                    onClick={() => handleScanDrive(detail.summary.id, false)}
                  >
                    <RefreshCw size={13} /> {isHu ? "Gyors szkennelés" : "Quick Scan"}
                  </button>
                  <button
                    className="btn-sm"
                    disabled={busy || !detail.summary.is_online || detail.summary.id.startsWith("remote::")}
                    onClick={() => handleScanDrive(detail.summary.id, true)}
                    title={isHu ? "Minden fájl újraszámítása BLAKE3-mal bit-rot felderítéshez" : "Re-hash all files for bit-rot verification"}
                  >
                    <ShieldCheck size={13} /> {isHu ? "Bit-rot ellenőrzés" : "Verify Bit-Rot"}
                  </button>
                </div>
              </div>

              <div className="settings-tabs">
                <button
                  className={`btn-sm ${tab === "stats" ? "primary" : ""}`}
                  onClick={() => setTab("stats")}
                >
                  {isHu ? "Statisztika & Top fájlok" : "Stats & Largest"}
                </button>
                <button
                  className={`btn-sm ${tab === "files" ? "primary" : ""}`}
                  onClick={() => setTab("files")}
                >
                  <Cloud size={13} /> {isHu ? "Fájlok & Felhő szabályok" : "Files & Cloud Rules"}
                </button>
                <button
                  className={`btn-sm ${tab === "changes" ? "primary" : ""}`}
                  onClick={() => setTab("changes")}
                >
                  <History size={13} /> {isHu ? `Változások (${detail.change_events.length})` : `Changes (${detail.change_events.length})`}
                </button>
                <button
                  className={`btn-sm ${tab === "sightings" ? "primary" : ""}`}
                  onClick={() => setTab("sightings")}
                >
                  <Laptop size={13} /> {isHu ? `Gépek & Fiókok (${detail.sightings.length})` : `Sightings (${detail.sightings.length})`}
                </button>
                <button
                  className={`btn-sm ${tab === "sharing" ? "primary" : ""}`}
                  onClick={() => setTab("sharing")}
                >
                  <Share2 size={13} /> {isHu ? "Megosztás & 100 MB Felhő" : "Sharing & Cloud"}
                </button>
                <button
                  className={`btn-sm ${tab === "audit" ? "primary" : ""}`}
                  onClick={() => setTab("audit")}
                >
                  <ClipboardList size={13} /> {isHu ? "Átviteli Audit" : "Transfer Audit"}
                </button>
              </div>

              {tab === "stats" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div>
                    <strong style={{ fontSize: 12.5 }}>{isHu ? "Fájltípus megoszlás" : "File Types Breakdown"}</strong>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
                      {detail.type_breakdown.length === 0 ? (
                        <span className="muted" style={{ fontSize: 12 }}>
                          {isHu ? "Még nincs indexelt adat — kattints a Gyors szkennelés gombra!" : "No indexed scan yet."}
                        </span>
                      ) : (
                        detail.type_breakdown.map((tb) => {
                          const p = detail.summary.used_bytes > 0
                            ? Math.round((tb.total_bytes / detail.summary.used_bytes) * 100)
                            : 0;
                          return (
                            <div key={tb.category} style={{ fontSize: 12 }}>
                              <div style={{ display: "flex", justifyContent: "space-between" }}>
                                <span>{tb.category} ({tb.file_count} db)</span>
                                <span className="mono-num">{fmtBytes(tb.total_bytes)} ({p}%)</span>
                              </div>
                              <div className="transfer-progress-track" style={{ height: 5 }}>
                                <div className="transfer-progress-fill" style={{ width: `${Math.max(2, p)}%` }} />
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="drive-top-tables">
                    <div>
                      <strong style={{ fontSize: 12.5 }}>{isHu ? "Legnagyobb fájlok (Top 50)" : "Largest Files"}</strong>
                      <div className="sync-table-wrap" style={{ maxHeight: 240, overflowY: "auto", marginTop: 6 }}>
                        <table className="sync-table">
                          <tbody>
                            {detail.largest_files.map((f) => (
                              <tr key={f.rel_path}>
                                <td title={f.rel_path}><code>{f.rel_path}</code></td>
                                <td className="mono-num" style={{ textAlign: "right" }}>{fmtBytes(f.size)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div>
                      <strong style={{ fontSize: 12.5 }}>{isHu ? "Legnagyobb mappák (Top 25)" : "Largest Folders"}</strong>
                      <div className="sync-table-wrap" style={{ maxHeight: 240, overflowY: "auto", marginTop: 6 }}>
                        <table className="sync-table">
                          <tbody>
                            {detail.largest_folders.map((fo) => (
                              <tr key={fo.folder_path}>
                                <td><code>{fo.folder_path}</code> ({fo.file_count} db)</td>
                                <td className="mono-num" style={{ textAlign: "right" }}>{fmtBytes(fo.total_bytes)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {tab === "files" && detail && shareDraft && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div className="sp-auth-session-card" style={{ marginTop: 0, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <div>
                      <strong>SkillPass.space Meghajtó Szintű Mód:</strong>
                      <div className="muted-sm">
                        Válaszd ki, hogy ez a meghajtó ne szinkronizáljon fel, csak a fájl-/mappastruktúrát küldje, vagy valódi biztonsági mentést töltsön fel.
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                      <select
                        value={
                          shareDraft.cloud_sync_mode ||
                          (shareDraft.cloud_sync_opt_in ? "structure_only" : "off")
                        }
                        onChange={async (e) => {
                          const mode = e.target.value;
                          const nextPol: DriveSharePolicy = {
                            ...shareDraft,
                            cloud_sync_mode: mode,
                            cloud_sync_opt_in: mode !== "off",
                          };
                          setShareDraft(nextPol);
                          const saved = await api.driveUpdateSharing(detail.summary.id, nextPol);
                          setShareDraft(saved);
                          await loadDrives();
                          const refreshed = await api.driveFiles(
                            detail.summary.id,
                            fileQuery.trim() || undefined,
                            400
                          );
                          setDriveFiles(refreshed);
                          setMsg(
                            `Meghajtó mód frissítve: ${
                              mode === "backup_3x"
                                ? "Hetzner 3× biztonság (dupla Space Token)"
                                : mode === "backup"
                                  ? "Felhő 2× biztonság (1× Space Token)"
                                  : mode === "structure_only"
                                    ? "Csak struktúra (0× token)"
                                    : "Local / Kikapcsolva (0× token)"
                            }`
                          );
                        }}
                      >
                        <option value="off">Local · Kikapcsolva (0× token)</option>
                        <option value="structure_only">Csak a fájl struktúra (0× token)</option>
                        <option value="backup">Felhő 2× biztonság (1× Space Token)</option>
                        <option value="backup_3x">Hetzner 3× biztonság (dupla Space Token)</option>
                      </select>

                      <button
                        type="button"
                        className="btn-sm"
                        disabled={busy || detail.summary.id.startsWith("remote::")}
                        onClick={async () => {
                          setBusy(true);
                          setErr(null);
                          setMsg(null);
                          try {
                            const pollRes = await api.pollSpaceRemoteCommands();
                            await loadDrives();
                            const refreshed = await api.driveFiles(
                              detail.summary.id,
                              fileQuery.trim() || undefined,
                              400
                            );
                            setDriveFiles(refreshed);
                            setMsg(
                              pollRes.processed > 0
                                ? `Webes parancsok végrehajtva: ${pollRes.completed}/${pollRes.processed} kész${pollRes.failed > 0 ? `, ${pollRes.failed} hibás` : ""}.`
                                : "Nincs függő webes parancs a SkillPass.space várólistán."
                            );
                          } catch (e) {
                            setErr(e instanceof Error ? e.message : String(e));
                          } finally {
                            setBusy(false);
                          }
                        }}
                        title="Webportálon kiadott 2×/3× feltöltési és újraszkennelési kérések lekérdezése"
                      >
                        <RefreshCw size={13} /> Webes parancsok lekérése
                      </button>

                      <button
                        type="button"
                        className="btn-sm primary"
                        disabled={busy || !detail.summary.is_online || detail.summary.id.startsWith("remote::")}
                        onClick={async () => {
                          setBusy(true);
                          setErr(null);
                          setMsg(null);
                          try {
                            const res = await api.driveCloudSync(detail.summary.id);
                            setMsg(
                              `Feltöltés kész: ${res.structure_entries} struktúra elem, ${res.uploaded_files} fájl (${fmtBytes(res.uploaded_bytes)}) feltöltve SkillPass.space-re.${res.skipped_files > 0 ? ` (${res.skipped_files} kihagyva)` : ""}`
                            );
                            await loadCloudFiles(detail.summary.id);
                          } catch (e) {
                            setErr(e instanceof Error ? e.message : String(e));
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <Cloud size={13} /> Feltöltés SkillPass.space-re
                      </button>

                      <button
                        type="button"
                        className="btn-sm"
                        disabled={cloudLoading || detail.summary.id.startsWith("remote::")}
                        onClick={() => loadCloudFiles(detail.summary.id)}
                      >
                        <RefreshCw size={13} />{" "}
                        {cloudLoading
                          ? "Felhő ellenőrzés…"
                          : cloudLoaded
                            ? `Felhő mentések (${cloudFiles.length})`
                            : "Felhő mentések betöltése"}
                      </button>

                      <button
                        type="button"
                        className="btn-sm"
                        disabled={busy || detail.summary.id.startsWith("remote::")}
                        onClick={() =>
                          setRestorePicker({
                            title: `${detail.summary.label} · Összes felhő mentés visszaállítása mappába`,
                            initialPath: detail.summary.is_online
                              ? detail.summary.last_mount_path
                              : "/",
                          })
                        }
                      >
                        <Download size={13} /> Visszaállítás felhőből…
                      </button>
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <Search size={14} />
                    <input
                      className="filter-input"
                      style={{ flex: 1 }}
                      value={fileQuery}
                      onChange={(e) => setFileQuery(e.target.value)}
                      placeholder="Keresés fájl vagy mappa nevére… (minden elem külön állítható)"
                    />
                  </div>

                  <div className="sync-table-wrap" style={{ maxHeight: 330, overflowY: "auto" }}>
                    <table className="sync-table">
                      <thead>
                        <tr>
                          <th>Útvonal (Mappa / Fájl)</th>
                          <th>Méret</th>
                          <th>Aktív mód</th>
                          <th>Egyedi szabály</th>
                          <th>Visszaállítás</th>
                        </tr>
                      </thead>
                      <tbody>
                        {driveFiles.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="muted-sm">
                              Nincs indexelt bejegyzés (kattints a Gyors szkennelés gombra).
                            </td>
                          </tr>
                        ) : (
                          driveFiles.map((f) => {
                            const cloudBackup = !f.is_dir
                              ? cloudFileByRelPath.get(f.rel_path)
                              : undefined;
                            return (
                              <tr key={f.rel_path}>
                                <td>
                                  {f.is_dir ? "📁" : "📄"} <code>{f.rel_path}</code>
                                  {cloudBackup && (
                                    <span
                                      className="pill-badge ok"
                                      style={{ marginLeft: 6, fontSize: 10 }}
                                    >
                                      ☁️ Felhőben
                                    </span>
                                  )}
                                </td>
                                <td className="mono-num">
                                  {f.is_dir ? "—" : fmtBytes(f.size)}
                                </td>
                                <td>
                                  <span
                                    className={`pill-badge ${
                                      f.effective_mode === "backup_3x" ||
                                      f.effective_mode === "backup"
                                        ? "ok"
                                        : ""
                                    }`}
                                  >
                                    {f.effective_mode === "backup_3x"
                                      ? "Hetzner 3× (2× token)"
                                      : f.effective_mode === "backup"
                                        ? "Felhő 2× (1× token)"
                                        : f.effective_mode === "structure_only"
                                          ? "Struktúra (0×)"
                                          : "Local (0×)"}
                                  </span>
                                </td>
                                <td>
                                  <select
                                    value={f.explicit_rule || "inherit"}
                                    disabled={detail.summary.id.startsWith("remote::")}
                                    onChange={async (e) => {
                                      const pol = await api.driveSetFileRule(
                                        detail.summary.id,
                                        f.rel_path,
                                        e.target.value
                                      );
                                      setShareDraft(pol);
                                      const refreshed = await api.driveFiles(
                                        detail.summary.id,
                                        fileQuery.trim() || undefined,
                                        400
                                      );
                                      setDriveFiles(refreshed);
                                      await loadDrives();
                                    }}
                                  >
                                    <option value="inherit">Örökölt</option>
                                    <option value="off">Local (0× token)</option>
                                    <option value="structure_only">Csak struktúra (0×)</option>
                                    <option value="backup">Felhő 2× (1× token)</option>
                                    <option value="backup_3x">Hetzner 3× (2× token)</option>
                                  </select>
                                </td>
                                <td>
                                  {!f.is_dir &&
                                  (cloudBackup ||
                                    f.effective_mode === "backup" ||
                                    f.effective_mode === "backup_3x") ? (
                                    <button
                                      type="button"
                                      className="btn-sm"
                                      disabled={busy}
                                      onClick={() => {
                                        if (detail.summary.is_online && detail.summary.last_mount_path) {
                                          void runCloudRestore(f.rel_path);
                                        } else {
                                          setRestorePicker({
                                            relPath: f.rel_path,
                                            title: `${f.rel_path} visszaállítása mappába`,
                                            initialPath: "/",
                                          });
                                        }
                                      }}
                                    >
                                      <Download size={12} /> Visszaállítás
                                    </button>
                                  ) : (
                                    <span className="muted-sm">—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {cloudFiles.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 6 }}>
                      <strong style={{ fontSize: 12.5 }}>
                        ☁️ Felhőben tárolt mentések (SkillPass.space · {cloudFiles.length} fájl)
                      </strong>
                      <div className="sync-table-wrap" style={{ maxHeight: 220, overflowY: "auto" }}>
                        <table className="sync-table">
                          <thead>
                            <tr>
                              <th>Relatív útvonal</th>
                              <th>Méret</th>
                              <th>Feltöltve</th>
                              <th>Művelet</th>
                            </tr>
                          </thead>
                          <tbody>
                            {cloudFiles.map((cf) => (
                              <tr key={cf.key}>
                                <td>
                                  <code>{cf.rel_path}</code>
                                </td>
                                <td className="mono-num">{fmtBytes(cf.size)}</td>
                                <td className="mono-num">
                                  {cf.last_modified
                                    ? new Date(cf.last_modified).toLocaleString()
                                    : "—"}
                                </td>
                                <td style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                  {detail.summary.is_online && (
                                    <button
                                      type="button"
                                      className="btn-sm primary"
                                      disabled={busy}
                                      onClick={() => void runCloudRestore(cf.rel_path)}
                                    >
                                      <Download size={12} /> Meghajtóra
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="btn-sm"
                                    disabled={busy}
                                    onClick={() =>
                                      setRestorePicker({
                                        relPath: cf.rel_path,
                                        title: `${cf.name} visszaállítása célmappába`,
                                        initialPath: detail.summary.is_online
                                          ? detail.summary.last_mount_path
                                          : "/",
                                      })
                                    }
                                  >
                                    Mentés mappába…
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === "changes" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {detail.snapshots.length > 0 && (
                    <div className="dict-ref">
                      Utolsó pillanatkép ({new Date(detail.snapshots[0].scanned_at_ms).toLocaleString()}):
                      +{detail.snapshots[0].added_count} új · ~{detail.snapshots[0].modified_count} módosított ·{" "}
                      -{detail.snapshots[0].deleted_count} törölt · ↪{detail.snapshots[0].renamed_count} átnevezett ·{" "}
                      ⚠{detail.snapshots[0].bitrot_count} bit-rot
                    </div>
                  )}
                  <div className="sync-table-wrap" style={{ maxHeight: 300, overflowY: "auto" }}>
                    <table className="sync-table">
                      <thead>
                        <tr>
                          <th>{isHu ? "Típus" : "Event"}</th>
                          <th>{isHu ? "Fájl útvonal" : "Path"}</th>
                          <th>{isHu ? "Méret" : "Size"}</th>
                          <th>{isHu ? "Időpont" : "Time"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.change_events.map((ev) => (
                          <tr key={ev.id}>
                            <td>
                              <span
                                className={`pill-badge ${
                                  ev.event_type === "bitrot"
                                    ? "danger"
                                    : ev.event_type === "added"
                                      ? "ok"
                                      : ev.event_type === "deleted"
                                        ? "warn"
                                        : ""
                                }`}
                              >
                                {ev.event_type}
                              </span>
                            </td>
                            <td>
                              <code>{ev.rel_path}</code>
                              {ev.old_rel_path && (
                                <span className="muted"> ← {ev.old_rel_path}</span>
                              )}
                            </td>
                            <td className="mono-num">{fmtBytes(ev.size)}</td>
                            <td className="mono-num">{new Date(ev.detected_at_ms).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === "sightings" && (
                <div className="sync-table-wrap" style={{ maxHeight: 320, overflowY: "auto" }}>
                  <table className="sync-table">
                    <thead>
                      <tr>
                        <th>{isHu ? "Időpont" : "Seen"}</th>
                        <th>{isHu ? "Gép / OS" : "Machine / OS"}</th>
                        <th>{isHu ? "SkillPass.ID Felhasználó" : "User"}</th>
                        <th>{isHu ? "Csatolási út" : "Mount"}</th>
                        <th>{isHu ? "Állapot" : "State"}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.sightings.map((sg) => (
                        <tr key={sg.id}>
                          <td className="mono-num">{new Date(sg.seen_at_ms).toLocaleString()}</td>
                          <td><strong>{sg.device_name}</strong> ({sg.os})</td>
                          <td>{sg.user_label} (<code>{sg.user_sub}</code>)</td>
                          <td><code>{sg.mount_path}</code></td>
                          <td>
                            {sg.was_wiped_or_reformatted ? (
                              <span className="pill-badge danger">🧹 Formázva / Letörölve!</span>
                            ) : (
                              <span className="pill-badge ok"><CheckCircle2 size={11} /> OK</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === "sharing" && shareDraft && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div className="sp-auth-session-card" style={{ marginTop: 0 }}>
                    <label className="modal-check" style={{ margin: 0 }}>
                      <input
                        type="checkbox"
                        checked={shareDraft.cloud_sync_opt_in}
                        onChange={(e) =>
                          setShareDraft({
                            ...shareDraft,
                            cloud_sync_opt_in: e.target.checked,
                            cloud_sync_mode: e.target.checked
                              ? shareDraft.cloud_sync_mode && shareDraft.cloud_sync_mode !== "off"
                                ? shareDraft.cloud_sync_mode
                                : "structure_only"
                              : "off",
                          })
                        }
                      />
                      <Cloud size={15} />
                      <span>
                        <strong>
                          {isHu
                            ? "Opt-In S3 felhős szinkron engedélyezése (app.skillpass.space · 100 MB ingyenes)"
                            : "Enable Opt-In S3 Cloud Sync (app.skillpass.space · 100 MB Free)"}
                        </strong>
                      </span>
                    </label>
                    <label className="modal-field" style={{ marginTop: 8, marginBottom: 4 }}>
                      <span>Szinkronizálás módja ezen a meghajtón</span>
                      <select
                        value={
                          shareDraft.cloud_sync_mode ||
                          (shareDraft.cloud_sync_opt_in ? "structure_only" : "off")
                        }
                        onChange={(e) => {
                          const mode = e.target.value;
                          setShareDraft({
                            ...shareDraft,
                            cloud_sync_mode: mode,
                            cloud_sync_opt_in: mode !== "off",
                          });
                        }}
                      >
                        <option value="off">Kikapcsolva (nem kerül fel)</option>
                        <option value="structure_only">Csak a fájl struktúra</option>
                        <option value="backup">Biztonsági mentés (fájlokkal együtt)</option>
                      </select>
                    </label>
                    <p className="muted" style={{ fontSize: 12, margin: "6px 0 6px" }}>
                      {isHu
                        ? "Csak akkor kerül fel az adatleltár az S3 bucketbe a SkillPass.ID fiókodhoz, ha itt kifejezetten engedélyezed. Ellenkező esetben 100%-ban csak lokálisan tárolódik."
                        : "Inventory data stays 100% local unless explicitly opted in here."}
                    </p>
                    <div className="transfer-progress-track" style={{ height: 6 }}>
                      <div className="transfer-progress-fill" style={{ width: `${cloudPct}%` }} />
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5, marginTop: 4 }}>
                      <span>
                        {fmtBytes(cloudStatus?.estimated_bundle_bytes ?? 0)} / 100 MB ({cloudPct}%)
                      </span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => openExternalBrowserUrl("https://app.skillpass.space")}
                        >
                          <ExternalLink size={11} /> app.skillpass.space
                        </button>
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => openExternalBrowserUrl("https://skillpass.id/hu/account/credits")}
                        >
                          <ShieldAlert size={11} /> {isHu ? "Kredit főkönyv (bővítés)" : "Credits Ledger"}
                        </button>
                      </div>
                    </div>
                  </div>

                  <label className="modal-check">
                    <input
                      type="checkbox"
                      checked={shareDraft.own_devices}
                      onChange={(e) =>
                        setShareDraft({ ...shareDraft, own_devices: e.target.checked })
                      }
                    />
                    <span>
                      {isHu
                        ? "Megosztás a saját bejelentkezett gépeim között"
                        : "Share across my own signed-in devices"}
                    </span>
                  </label>

                  <label className="modal-field">
                    <span>{isHu ? "SkillPass.ID ismerősök (sub / @handle, vesszővel elválasztva)" : "SkillPass.ID Friends (comma-separated)"}</span>
                    <input className="path-input" value={friendsText} onChange={(e) => setFriendsText(e.target.value)} placeholder="@barat1, user_uuid..." />
                  </label>
                  <label className="modal-field">
                    <span>{isHu ? "Csoportok (Group IDs)" : "Groups"}</span>
                    <input className="path-input" value={groupsText} onChange={(e) => setGroupsText(e.target.value)} placeholder="dev-team, family" />
                  </label>
                  <label className="modal-field">
                    <span>{isHu ? "Szervezetek (Organization IDs)" : "Organizations"}</span>
                    <input className="path-input" value={orgsText} onChange={(e) => setOrgsText(e.target.value)} placeholder="superskiller" />
                  </label>
                  <label className="modal-field">
                    <span>{isHu ? "Munkaterületek (Workspaces)" : "Workspaces"}</span>
                    <input className="path-input" value={workspacesText} onChange={(e) => setWorkspacesText(e.target.value)} placeholder="default, studio" />
                  </label>

                  <div className="modal-actions">
                    <button
                      className="btn-sm primary"
                      disabled={busy || detail.summary.id.startsWith("remote::")}
                      onClick={handleSaveSharing}
                    >
                      {isHu ? "Megosztás & S3 Csomag Mentése" : "Save Sharing & Export Bundle"}
                    </button>
                  </div>
                </div>
              )}

              {tab === "audit" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {isHu ? "SafeCopy nagy másolások és szinkron műveletek teljes audit naplója." : "Asset Transfer Audit Log"}
                    </span>
                    <button
                      className="btn-sm"
                      onClick={async () => {
                        const url = await api.transferAuditCsvUrl(250);
                        openExternalBrowserUrl(url);
                      }}
                    >
                      <Download size={12} /> CSV
                    </button>
                  </div>
                  <div className="sync-table-wrap" style={{ maxHeight: 300, overflowY: "auto" }}>
                    <table className="sync-table">
                      <thead>
                        <tr>
                          <th>{isHu ? "Időpont" : "Time"}</th>
                          <th>{isHu ? "Művelet" : "Action"}</th>
                          <th>{isHu ? "Gép / Fiók" : "Device / User"}</th>
                          <th>{isHu ? "Méret" : "Size"}</th>
                          <th>BLAKE3</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditEntries.map((ev) => (
                          <tr key={ev.id}>
                            <td className="mono-num">{new Date(ev.finished_at_ms).toLocaleString()}</td>
                            <td><strong>{ev.label}</strong> ({ev.status})</td>
                            <td>{ev.device_name} · <code>{ev.actor_sub}</code></td>
                            <td className="mono-num">{ev.completed_files}/{ev.total_files} · {fmtBytes(ev.total_bytes)}</td>
                            <td>{ev.verified_blake3 ? "✅" : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {restorePicker && (
        <FolderPickerModal
          title={restorePicker.title}
          initialUri={restorePicker.initialPath}
          returnFormat="path"
          onSelect={(chosenPath) => {
            const relPath = restorePicker.relPath;
            setRestorePicker(null);
            void runCloudRestore(relPath, chosenPath);
          }}
          onClose={() => setRestorePicker(null)}
        />
      )}
    </div>
  );
};

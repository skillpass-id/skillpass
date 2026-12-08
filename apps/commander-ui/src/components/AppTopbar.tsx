import React, { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Clipboard,
  Cloud,
  Columns2,
  Columns3,
  GitCompare,
  HardDrive,
  Info,
  Layers,
  LifeBuoy,
  Link2,
  Menu,
  Moon,
  Package,
  Pencil,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Sun,
  X,
} from "lucide-react";
import { api, openExternalBrowserUrl } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  HubTabId,
  ProfileRegistryDto,
  SkillPassSessionStatusDto,
  SpaceAppId,
  SpaceProfileConfig,
  SpaceQuotaResponseDto,
  SyncDashboardDto,
  UpdateStatusDto,
  VolumeInfo,
  WorkspaceDto,
} from "../types/api";
import { AccountMenu } from "./AccountMenu";
import { EcosystemSwitcher } from "./EcosystemSwitcher";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { SkillPassLogo } from "./SkillPassLogo";
import type { SettingsTab } from "./SettingsModal";

interface AppTopbarProps {
  isMobile: boolean;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  activeApp: SpaceAppId;
  hubTab: HubTabId;
  layoutMode: "dual" | "triple" | "focus";
  syncNav: boolean;
  updateStatus: UpdateStatusDto | null;
  workspaces: WorkspaceDto[];
  activeWorkspaceId: string;
  favoriteApps: SpaceAppId[];
  favoritesByWorkspace: Record<string, SpaceAppId[]>;
  primaryFreeVolume: VolumeInfo | null;
  syncSummary: SyncDashboardDto | null;
  onToggleFavoriteApp: (app: SpaceAppId) => void;
  onReorderFavoriteApps: (fromApp: SpaceAppId, toApp: SpaceAppId) => void;
  onCreateWorkspace: (name: string) => Promise<void> | void;
  onUpdateWorkspace: (
    wsId: string,
    patch: { name: string; description?: string; color?: string }
  ) => Promise<void> | void;
  authStatus: SkillPassSessionStatusDto | null;
  profileRegistry: ProfileRegistryDto | null;
  onSelectApp: (app: SpaceAppId, hubTab?: HubTabId) => void;
  onChangeLayout: (mode: "dual" | "triple" | "focus") => void;
  onToggleSyncNav: () => void;
  onOpenMultiRename: () => void;
  onOpenCompare: () => void;
  onSelectWorkspace: (ws: WorkspaceDto) => void;
  onOpenPalette: () => void;
  onOpenQuickClipPass?: () => void;
  onOpenVaultSearch: () => void;
  onOpenVaultSkillPass: () => void;
  onOpenStore: () => void;
  onOpenWizard: () => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onOpenAbout: () => void;
  onOpenHelp: () => void;
  onOpenMobileMenu: () => void;
  onAuthChanged: (st: SkillPassSessionStatusDto) => void | Promise<void>;
  onRegistryChanged: (reg: ProfileRegistryDto) => void;
  onProfileLoaded: (cfg: SpaceProfileConfig) => Promise<void>;
  onShowToast: (msg: string) => void;
}

const MOBILE_APP_TITLES: Record<SpaceAppId, string> = {
  filepass: "FilePass",
  editpass: "EditPass",
  projectpass: "ProjectPass",
  notespass: "NotesPass",
  screenpass: "ScreenPass",
  clippass: "ClipPass",
  autopass: "AutoPass",
  sync: "P2P Sync",
  vault: "Vault",
  drives: "DrivePass",
  cloudpass: "CloudPass",
  talkpass: "TalkPass",
  remotepass: "RemotePass",
  agentpass: "AgentPass",
  contactspass: "ContactsPass",
  queuepass: "QueuePass",
  modelpass: "ModellPass",
  hub: "Space Hub",
};

const WS_BADGE_COLORS = [
  "#2563EB",
  "#059669",
  "#EA580C",
  "#7C3AED",
  "#0891B2",
  "#DB2777",
];

function fmtCompactBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const val = bytes / 1024 ** idx;
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export const AppTopbar: React.FC<AppTopbarProps> = ({
  isMobile,
  theme,
  onToggleTheme,
  activeApp,
  hubTab,
  layoutMode,
  syncNav,
  updateStatus,
  workspaces,
  activeWorkspaceId,
  favoriteApps,
  favoritesByWorkspace,
  primaryFreeVolume,
  syncSummary,
  onToggleFavoriteApp,
  onReorderFavoriteApps,
  onCreateWorkspace,
  onUpdateWorkspace,
  authStatus,
  profileRegistry,
  onSelectApp,
  onChangeLayout,
  onToggleSyncNav,
  onOpenMultiRename,
  onOpenCompare,
  onSelectWorkspace,
  onOpenPalette,
  onOpenQuickClipPass,
  onOpenVaultSearch,
  onOpenVaultSkillPass,
  onOpenStore,
  onOpenWizard,
  onOpenSettings,
  onOpenAbout,
  onOpenHelp,
  onOpenMobileMenu,
  onAuthChanged,
  onRegistryChanged,
  onProfileLoaded,
  onShowToast,
}) => {
  const { t, lang } = useI18n();
  const isHu = lang === "hu";

  const [searchScope, setSearchScope] = useState<"workspace" | "everywhere">(
    "workspace"
  );
  const [creatingWs, setCreatingWs] = useState(false);
  const [newWsName, setNewWsName] = useState("");
  const [editingWsId, setEditingWsId] = useState<string | null>(null);
  const [editWsName, setEditWsName] = useState("");
  const [editWsDesc, setEditWsDesc] = useState("");
  const [editWsColor, setEditWsColor] = useState("#2563EB");
  const [spaceQuota, setSpaceQuota] = useState<SpaceQuotaResponseDto | null>(null);

  useEffect(() => {
    let active = true;
    const loadQuota = async () => {
      if (!authStatus?.authenticated) {
        if (active) setSpaceQuota(null);
        return;
      }
      try {
        const res = await api.spaceQuota();
        if (active) setSpaceQuota(res);
      } catch {
        // Non-blocking header metric
      }
    };
    void loadQuota();
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadQuota();
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [authStatus?.authenticated, authStatus?.user?.sub]);

  const cloudQuota = spaceQuota?.connected ? spaceQuota.quota ?? null : null;
  const cloudTotalBytes = cloudQuota?.totalQuotaBytes ?? 0;
  const cloudHasUsed = typeof cloudQuota?.usedBytes === "number";
  const cloudUsedBytes = cloudQuota?.usedBytes ?? 0;
  const cloudUsedPct =
    cloudHasUsed && cloudTotalBytes > 0
      ? Math.min(100, Math.round((cloudUsedBytes / cloudTotalBytes) * 100))
      : 0;
  const cloudTokens =
    cloudTotalBytes > 0 ? Math.round(cloudTotalBytes / (1024 * 1024)) : 0;
  const cloudFillColor =
    cloudUsedPct >= 90 ? "#ef4444" : cloudUsedPct >= 75 ? "#f59e0b" : "#10b981";
  const cloudPlanTag = cloudQuota?.planLabel
    ? cloudQuota.planLabel
    : cloudTotalBytes > 0
      ? fmtCompactBytes(cloudTotalBytes)
      : "";

  const handleSubmitNewWorkspace = async () => {
    const trimmed = newWsName.trim();
    if (!trimmed) {
      setCreatingWs(false);
      return;
    }
    setCreatingWs(false);
    setNewWsName("");
    await onCreateWorkspace(trimmed);
  };

  if (isMobile) {
    return (
      <div className="sp-chrome-header">
        <header className="app-topbar app-topbar-mobile">
          <button
            type="button"
            className="eco-brand-trigger mobile"
            onClick={onOpenMobileMenu}
            title={t("app.title")}
          >
            <SkillPassLogo size={20} />
            <strong>{MOBILE_APP_TITLES[activeApp] || "Space Hub"}</strong>
            {authStatus?.authenticated && (
              <span
                className="auth-pill-dot online"
                title={authStatus.user?.email || "SkillPass.ID"}
              />
            )}
            <ChevronDown size={14} className="eco-brand-chev" />
          </button>

          <div className="mobile-topbar-btns">
            <button
              className="icon-btn"
              onClick={onToggleTheme}
              aria-label={isHu ? "Téma váltás" : "Toggle theme"}
              title={
                theme === "dark"
                  ? isHu
                    ? "Világos (Antigravity / Claude)"
                    : "Light Mode"
                  : isHu
                    ? "Sötét (VS Code)"
                    : "Dark Mode"
              }
            >
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>
            <button
              className="icon-btn"
              onClick={onOpenVaultSearch}
              aria-label={t("shell.search")}
              title={t("shell.search")}
            >
              <Search size={18} />
            </button>
            <AccountMenu
              isMobile
              authStatus={authStatus}
              profileRegistry={profileRegistry}
              onAuthChanged={async (st) => {
                await onAuthChanged(st);
                const reg = await api.listProfiles().catch(() => null);
                if (reg) onRegistryChanged(reg);
              }}
              onRegistryChanged={onRegistryChanged}
              onProfileLoaded={onProfileLoaded}
              onOpenHelp={onOpenHelp}
              onOpenAccountSettings={() => onOpenSettings("profile")}
              onOpenFullAuthView={onOpenVaultSkillPass}
              onShowToast={onShowToast}
            />
            <button
              className="icon-btn"
              onClick={onOpenMobileMenu}
              aria-label="Menu"
              title="Menu"
            >
              <Menu size={20} />
            </button>
          </div>
        </header>
        <div className="sp-spectrum-bar" aria-hidden="true" />
      </div>
    );
  }

  const totalBytes = primaryFreeVolume?.total_bytes ?? 0;
  const freeBytes = primaryFreeVolume?.available_bytes ?? 0;
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usedPct =
    totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 100)) : 0;

  const onlinePeers = syncSummary
    ? syncSummary.peers.filter((p) => p.online).length
    : 0;
  const totalPeers = syncSummary?.peers.length ?? 0;

  return (
    <div className="sp-chrome-header">
      {/* Row 1: app.skillpass.space Header above the Pulsing Spectrum Ribbon */}
      <header className="app-topbar">
        <div className="app-brand">
          <EcosystemSwitcher
            variant="brand"
            activeApp={activeApp}
            hubTab={hubTab}
            favoriteApps={favoriteApps}
            onToggleFavoriteApp={onToggleFavoriteApp}
            onReorderFavoriteApps={onReorderFavoriteApps}
            workspaces={workspaces}
            activeWorkspaceId={activeWorkspaceId}
            onSelectWorkspace={onSelectWorkspace}
            onSelectApp={onSelectApp}
            brandTitle={t("app.title")}
            versionLabel={updateStatus?.current_version || "2.8.0"}
            hasUpdate={Boolean(updateStatus?.update_available)}
            onOpenUpdates={() => onOpenSettings("updates")}
          />
        </div>

        {/* Center Unified Search Bar */}
        <div className="sp-search-pill">
          <button
            type="button"
            className="sp-search-trigger"
            onClick={() =>
              searchScope === "everywhere"
                ? onOpenVaultSearch()
                : onOpenPalette()
            }
            title={
              searchScope === "everywhere"
                ? isHu
                  ? "Keresés mindenhol (Vault)"
                  : "Search everywhere (Vault)"
                : isHu
                  ? "Gyors parancs & munkatér keresés (⌘K)"
                  : "Command & workspace search (⌘K)"
            }
          >
            <Search size={14} />
            <span>{isHu ? "Keresés (⌘K)" : "Search (⌘K)"}</span>
          </button>

          <div className="sp-search-scope">
            <button
              type="button"
              className={`sp-search-scope-btn ${
                searchScope === "workspace" ? "active" : ""
              }`}
              onClick={() => {
                setSearchScope("workspace");
                onOpenPalette();
              }}
            >
              {isHu ? "Ez a munkatér" : "This workspace"}
            </button>
            <button
              type="button"
              className={`sp-search-scope-btn ${
                searchScope === "everywhere" ? "active" : ""
              }`}
              onClick={() => {
                setSearchScope("everywhere");
                onOpenVaultSearch();
              }}
            >
              {isHu ? "Mindenhol" : "Everywhere"}
            </button>
          </div>

          <kbd className="sp-search-kbd">⌘K</kbd>
        </div>

        {/* Right Utility Pills + SkillPass.ID Profile */}
        <div className="sp-topbar-right">
          {primaryFreeVolume && totalBytes > 0 && (
            <button
              type="button"
              className="sp-storage-pill"
              onClick={() => onSelectApp("drives")}
              title={`${primaryFreeVolume.label}: ${fmtCompactBytes(freeBytes)} ${t("pane.drive.free")}`}
            >
              <HardDrive size={13} />
              <span>
                {fmtCompactBytes(usedBytes)} / {fmtCompactBytes(totalBytes)}
              </span>
              <span className="sp-storage-bar" aria-hidden="true">
                <span
                  className="sp-storage-fill"
                  style={{ width: `${usedPct}%` }}
                />
              </span>
              <span className="sp-storage-pct">{usedPct}%</span>
            </button>
          )}

          {cloudQuota && cloudTotalBytes > 0 && (
            <button
              type="button"
              className="sp-storage-pill"
              onClick={() => void openExternalBrowserUrl("https://app.skillpass.space/tarhely/#vasarlas")}
              title={
                cloudHasUsed
                  ? `SkillPass.space Felhő (${cloudPlanTag}): ${fmtCompactBytes(cloudUsedBytes)} / ${fmtCompactBytes(cloudTotalBytes)} (${cloudTokens.toLocaleString("hu-HU")} Space Token)`
                  : `SkillPass.space Felhő (${cloudPlanTag}): ${fmtCompactBytes(cloudTotalBytes)} · ${cloudTokens.toLocaleString("hu-HU")} Space Token — Tárhely & Token vásárlás`
              }
            >
              <Cloud size={13} style={{ color: cloudFillColor }} />
              <span>
                {cloudHasUsed
                  ? `${fmtCompactBytes(cloudUsedBytes)} / ${fmtCompactBytes(cloudTotalBytes)}`
                  : `${fmtCompactBytes(cloudTotalBytes)} · ${cloudTokens.toLocaleString("hu-HU")} Token`}
              </span>
              {cloudHasUsed && (
                <>
                  <span className="sp-storage-bar" aria-hidden="true">
                    <span
                      className="sp-storage-fill"
                      style={{ width: `${cloudUsedPct}%`, background: cloudFillColor }}
                    />
                  </span>
                  <span className="sp-storage-pct">{cloudUsedPct}%</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            className="icon-btn sp-header-icon-btn"
            onClick={() => void openExternalBrowserUrl("https://app.skillpass.space/tamogatas/")}
            title="SkillPass Support & SLA"
            aria-label="SkillPass Support & SLA"
          >
            <LifeBuoy size={15} />
          </button>

          <button
            type="button"
            className="sp-sync-pill"
            onClick={() => onSelectApp("sync")}
            title={t("sync.title")}
          >
            <CheckCircle2 size={13} />
            <span className="sp-sync-label">
              {isHu ? "Asztali szinkron" : "Desktop Sync"}
              {totalPeers > 0 ? ` · ${onlinePeers}/${totalPeers}` : " · Online"}
            </span>
          </button>

          {onOpenQuickClipPass && (
            <button
              type="button"
              className="icon-btn sp-header-icon-btn"
              onClick={onOpenQuickClipPass}
              title={isHu ? "ClipPass Gyorsvezérlő (⌘⇧V)" : "ClipPass Quick Controller (⌘⇧V)"}
              aria-label="ClipPass"
            >
              <Clipboard size={15} />
            </button>
          )}

          <button
            type="button"
            className="icon-btn sp-header-icon-btn sp-theme-btn"
            onClick={onToggleTheme}
            aria-label={isHu ? "Téma váltás" : "Toggle theme"}
            title={
              theme === "dark"
                ? isHu
                  ? "Váltás világos módra (Antigravity / Claude)"
                  : "Switch to Light Mode (Antigravity / Claude)"
                : isHu
                  ? "Váltás sötét módra (VS Code)"
                  : "Switch to Dark Mode (VS Code)"
            }
          >
            {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          <LanguageSwitcher
            variant="popover"
            compact
            onManageLanguages={() => onOpenSettings("i18n")}
          />

          <button
            type="button"
            className="icon-btn sp-header-icon-btn"
            onClick={() => onOpenSettings("general")}
            title={t("topbar.settings")}
            aria-label={t("topbar.settings")}
          >
            <Settings size={15} />
          </button>

          <AccountMenu
            authStatus={authStatus}
            profileRegistry={profileRegistry}
            onAuthChanged={async (st) => {
              await onAuthChanged(st);
              const reg = await api.listProfiles().catch(() => null);
              if (reg) onRegistryChanged(reg);
            }}
            onRegistryChanged={onRegistryChanged}
            onProfileLoaded={onProfileLoaded}
            onOpenHelp={onOpenHelp}
            onOpenAccountSettings={() => onOpenSettings("profile")}
            onOpenFullAuthView={onOpenVaultSkillPass}
            onShowToast={onShowToast}
          />
        </div>
      </header>

      {/* Thin Animated Pulsing Rainbow Spectrum Band */}
      <div className="sp-spectrum-bar" aria-hidden="true" />

      {/* Row 2: Workspace Strip & Contextual App Actions */}
      <div className="sp-workspace-bar" style={{ position: "relative" }}>
        <div className="sp-ws-strip">
          {workspaces.map((ws, idx) => {
            const isActive = ws.id === activeWorkspaceId;
            const badgeColor = ws.color || WS_BADGE_COLORS[idx % WS_BADGE_COLORS.length];
            const favCount = favoritesByWorkspace[ws.id]?.length ?? 6;
            const initial = (ws.name.trim()[0] || "W").toUpperCase();
            const openWsEdit = () => {
              setEditingWsId(ws.id);
              setEditWsName(ws.name);
              setEditWsDesc(ws.description || "");
              setEditWsColor(ws.color || WS_BADGE_COLORS[idx % WS_BADGE_COLORS.length]);
            };
            return (
              <div
                key={ws.id}
                className={`sp-ws-tab-wrap ${isActive ? "active" : ""}`}
              >
                <button
                  type="button"
                  className={`sp-ws-tab ${isActive ? "active" : ""}`}
                  onClick={() => onSelectWorkspace(ws)}
                  onDoubleClick={openWsEdit}
                  title={
                    ws.description
                      ? `${ws.description} (${isHu ? "Dupla katt: szerkesztés" : "Double-click to edit"})`
                      : `${ws.name} (${isHu ? "Dupla katt: szerkesztés" : "Double-click to edit"})`
                  }
                >
                  <span
                    className="sp-ws-badge"
                    style={{ background: badgeColor }}
                  >
                    {idx === 0 || ws.id === "default" ? (
                      <Layers size={11} />
                    ) : (
                      initial
                    )}
                  </span>
                  <span>{ws.name}</span>
                  <span className="sp-ws-app-tag">
                    {favCount} {isHu ? "app" : "apps"}
                  </span>
                </button>
                <button
                  type="button"
                  className="sp-ws-edit-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (editingWsId === ws.id) {
                      setEditingWsId(null);
                    } else {
                      openWsEdit();
                    }
                  }}
                  title={isHu ? "Munkatér átnevezése / szerkesztése" : "Rename / edit workspace"}
                  aria-label={isHu ? "Munkatér szerkesztése" : "Edit workspace"}
                >
                  <Pencil size={11} />
                </button>
              </div>
            );
          })}

          {creatingWs ? (
            <form
              className="sp-ws-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                void handleSubmitNewWorkspace();
              }}
            >
              <input
                type="text"
                className="sp-ws-inline-input"
                autoFocus
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setCreatingWs(false);
                    setNewWsName("");
                  }
                }}
                placeholder={isHu ? "Munkatér neve..." : "Workspace name..."}
              />
              <button
                type="submit"
                className="icon-btn"
                title={isHu ? "Létrehozás" : "Create"}
              >
                <Check size={13} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setCreatingWs(false);
                  setNewWsName("");
                }}
                title={isHu ? "Mégse" : "Cancel"}
              >
                <X size={13} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="sp-ws-add-btn"
              onClick={() => setCreatingWs(true)}
            >
              <Plus size={12} />
              <span>{isHu ? "Új munkatér" : "New workspace"}</span>
            </button>
          )}

          <button
            type="button"
            className="sp-ws-manage-btn"
            onClick={() => onOpenSettings("workspaces")}
            title={isHu ? "Munkaterek rendezése" : "Organize workspaces"}
          >
            <SlidersHorizontal size={12} />
            <span>{isHu ? "Rendezés" : "Organize"}</span>
          </button>
        </div>

        <div className="sp-ws-right">
          {activeApp === "filepass" && (
            <>
              <div className="seg-group" title="Elrendezés">
                <button
                  className={`seg-btn ${layoutMode === "dual" ? "active" : ""}`}
                  onClick={() => onChangeLayout("dual")}
                  title={t("layout.dual")}
                >
                  <Columns2 size={13} />
                </button>
                <button
                  className={`seg-btn ${layoutMode === "triple" ? "active" : ""}`}
                  onClick={() => onChangeLayout("triple")}
                  title={t("layout.triple")}
                >
                  <Columns3 size={13} />
                </button>
                <button
                  className={`seg-btn ${layoutMode === "focus" ? "active" : ""}`}
                  onClick={() => onChangeLayout("focus")}
                  title={t("layout.focus")}
                >
                  <Square size={12} />
                </button>
              </div>

              <button
                className={`btn-sm ${syncNav ? "primary" : ""}`}
                onClick={onToggleSyncNav}
                title={t("nav.sync_nav")}
              >
                <Link2 size={13} />
              </button>

              <button
                className="btn-sm"
                onClick={onOpenMultiRename}
                title={t("ops.rename")}
              >
                <Sparkles size={13} />
                <span className="topbar-compact-label">Multi-Rename</span>
              </button>

              <button
                className="btn-sm"
                onClick={onOpenCompare}
                title={`${t("ops.compare")} (Ctrl+Shift+D)`}
              >
                <GitCompare size={13} />
                <span className="topbar-compact-label">Diff</span>
              </button>
            </>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={onOpenStore}
            title={t("topbar.store")}
            aria-label={t("topbar.store")}
          >
            <Package size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onOpenWizard}
            title={t("topbar.wizard")}
            aria-label={t("topbar.wizard")}
          >
            <Sparkles size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onOpenAbout}
            title={t("topbar.about")}
            aria-label={t("topbar.about")}
          >
            <Info size={14} />
          </button>
        </div>

        {editingWsId && (
          <form
            className="sp-ws-edit-popover"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editWsName.trim()) return;
              const targetId = editingWsId;
              setEditingWsId(null);
              await onUpdateWorkspace(targetId, {
                name: editWsName.trim(),
                description: editWsDesc.trim(),
                color: editWsColor,
              });
            }}
          >
            <span className="sp-ws-edit-title">
              {isHu ? "Munkatér szerkesztése:" : "Edit Workspace:"}
            </span>
            <input
              type="text"
              className="filter-input"
              style={{ minWidth: 160 }}
              value={editWsName}
              onChange={(e) => setEditWsName(e.target.value)}
              placeholder={isHu ? "Munkatér neve..." : "Workspace name..."}
              autoFocus
            />
            <input
              type="text"
              className="filter-input"
              style={{ minWidth: 180, flex: "1 1 180px" }}
              value={editWsDesc}
              onChange={(e) => setEditWsDesc(e.target.value)}
              placeholder={isHu ? "Rövid leírás (opcionális)..." : "Short description..."}
            />
            <div className="sp-ws-color-row">
              {WS_BADGE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`sp-ws-color-dot ${editWsColor.toUpperCase() === c ? "active" : ""}`}
                  style={{ background: c }}
                  onClick={() => setEditWsColor(c)}
                  title={c}
                />
              ))}
              <input
                type="color"
                value={editWsColor || "#2563EB"}
                onChange={(e) => setEditWsColor(e.target.value.toUpperCase())}
                title={isHu ? "Egyedi szín" : "Custom color"}
                style={{ width: 26, height: 24, padding: 1, borderRadius: 6, border: "1px solid var(--border)", background: "transparent", cursor: "pointer" }}
              />
            </div>
            <button type="submit" className="btn-sm primary" disabled={!editWsName.trim()}>
              <Check size={12} /> {isHu ? "Mentés" : "Save"}
            </button>
            <button
              type="button"
              className="btn-sm"
              onClick={() => setEditingWsId(null)}
            >
              <X size={12} /> {isHu ? "Mégse" : "Cancel"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

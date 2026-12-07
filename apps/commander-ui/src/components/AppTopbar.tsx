import React from "react";
import {
  ChevronDown,
  Columns2,
  Columns3,
  Command,
  GitCompare,
  Info,
  Layers,
  Link2,
  Menu,
  Package,
  Search,
  Settings,
  Sparkles,
  Square,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  HubTabId,
  ProfileRegistryDto,
  SkillPassSessionStatusDto,
  SpaceAppId,
  SpaceProfileConfig,
  UpdateStatusDto,
  WorkspaceDto,
} from "../types/api";
import { AccountMenu } from "./AccountMenu";
import { EcosystemSwitcher } from "./EcosystemSwitcher";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { SkillPassLogo } from "./SkillPassLogo";
import type { SettingsTab } from "./SettingsModal";

interface AppTopbarProps {
  isMobile: boolean;
  activeApp: SpaceAppId;
  hubTab: HubTabId;
  layoutMode: "dual" | "triple" | "focus";
  syncNav: boolean;
  updateStatus: UpdateStatusDto | null;
  workspaces: WorkspaceDto[];
  activeWorkspaceId: string;
  favoriteApps: SpaceAppId[];
  onToggleFavoriteApp: (app: SpaceAppId) => void;
  onReorderFavoriteApps: (fromApp: SpaceAppId, toApp: SpaceAppId) => void;
  authStatus: SkillPassSessionStatusDto | null;
  profileRegistry: ProfileRegistryDto | null;
  onSelectApp: (app: SpaceAppId, hubTab?: HubTabId) => void;
  onChangeLayout: (mode: "dual" | "triple" | "focus") => void;
  onToggleSyncNav: () => void;
  onOpenMultiRename: () => void;
  onOpenCompare: () => void;
  onSelectWorkspace: (ws: WorkspaceDto) => void;
  onOpenPalette: () => void;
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

export const AppTopbar: React.FC<AppTopbarProps> = ({
  isMobile,
  activeApp,
  hubTab,
  layoutMode,
  syncNav,
  updateStatus,
  workspaces,
  activeWorkspaceId,
  favoriteApps,
  onToggleFavoriteApp,
  onReorderFavoriteApps,
  authStatus,
  profileRegistry,
  onSelectApp,
  onChangeLayout,
  onToggleSyncNav,
  onOpenMultiRename,
  onOpenCompare,
  onSelectWorkspace,
  onOpenPalette,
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
  const { t } = useI18n();

  if (isMobile) {
    return (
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
            onClick={onOpenVaultSearch}
            aria-label={t("shell.search")}
            title={t("shell.search")}
          >
            <Search size={18} />
          </button>
          <LanguageSwitcher
            variant="popover"
            compact
            onManageLanguages={() => onOpenSettings("i18n")}
          />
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
    );
  }

  return (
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
          versionLabel={updateStatus?.current_version || "2.6.0"}
          hasUpdate={Boolean(updateStatus?.update_available)}
          onOpenUpdates={() => onOpenSettings("updates")}
        />
      </div>

      <div className="app-topbar-actions">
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
              <span>Multi-Rename</span>
            </button>

            <button
              className="btn-sm"
              onClick={onOpenCompare}
              title={`${t("ops.compare")} (Ctrl+Shift+D)`}
            >
              <GitCompare size={13} />
              <span>Diff</span>
            </button>
          </>
        )}

        {workspaces.length > 0 && (
          <label className="ws-select-wrap" title={t("workspace.label")}>
            <Layers size={13} />
            <select
              className="lang-select"
              value={activeWorkspaceId}
              onChange={(e) => {
                const ws = workspaces.find((w) => w.id === e.target.value);
                if (ws) onSelectWorkspace(ws);
              }}
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <button className="btn-sm" onClick={onOpenPalette} title="Ctrl/Cmd+Shift+P">
          <Command size={13} />
          <span className="topbar-compact-label">⌘⇧P</span>
        </button>

        <button className="btn-sm" onClick={onOpenVaultSearch} title={t("shell.search")}>
          <Search size={13} />
          <span className="topbar-compact-label">
            {t("topbar.search_short")}
          </span>
        </button>

        <button className="btn-sm" onClick={onOpenStore} title={t("topbar.store")}>
          <Package size={13} />
          <span className="topbar-compact-label">Store</span>
        </button>

        <button
          className="btn-sm"
          onClick={onOpenWizard}
          title={t("topbar.wizard")}
        >
          <Sparkles size={13} />
          <span className="topbar-compact-label">
            {t("topbar.wizard_short")}
          </span>
        </button>

        <LanguageSwitcher
          variant="popover"
          onManageLanguages={() => onOpenSettings("i18n")}
        />

        <button
          className="btn-sm"
          onClick={() => onOpenSettings("general")}
          title={t("topbar.settings")}
        >
          <Settings size={13} />
          <span className="topbar-compact-label">{t("topbar.settings")}</span>
        </button>

        <button className="icon-btn" onClick={onOpenAbout} title={t("topbar.about")}>
          <Info size={15} />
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
  );
};

import React from "react";
import {
  StickyNote as SuiteStickyNoteIcon,
  Zap as SuiteZapIcon,
  Cloud as SuiteCloudIcon,
  Network as SuiteNetworkIcon,
  Box as SuiteBoxIcon,
} from "lucide-react";
import {
  Bot,
  Database,
  Disc3,
  Edit3,
  ExternalLink,
  FolderKanban,
  HardDrive,
  LayoutGrid,
  MessageSquare,
  Monitor,
  Package,
  RefreshCw,
  Users,
} from "lucide-react";
import { openAppWindow } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { SpaceAppId, SyncDashboardDto } from "../types/api";

interface AppRailProps {
  activeApp: SpaceAppId;
  hasDirtyEditTabs: boolean;
  syncSummary: SyncDashboardDto | null;
  onSelectApp: (app: SpaceAppId) => void;
  onSelectVaultCatalog: () => void;
  onOpenStore: () => void;
}

export const AppRail: React.FC<AppRailProps> = ({
  activeApp,
  hasDirtyEditTabs,
  syncSummary,
  onSelectApp,
  onSelectVaultCatalog,
  onOpenStore,
}) => {
  const { t } = useI18n();

  const popoutTitles: Record<SpaceAppId, string> = {
    filepass: `SkillPass · ${t("shell.filepass")}`,
    editpass: "SkillPass · EditPass IDE",
    projectpass: "SkillPass · ProjectPass",
    notespass: "SkillPass · NotesPass",
    autopass: "SkillPass · AutoPass",
    sync: `SkillPass · ${t("shell.sync")}`,
    vault: `SkillPass · ${t("shell.vault")}`,
    drives: "SkillPass · DrivePass",
    cloudpass: "SkillPass · CloudPass & FTP",
    talkpass: `SkillPass · ${t("shell.talkpass")}`,
    remotepass: "SkillPass · RemotePass & NodePass",
    agentpass: "SkillPass · AgentPass & MCP",
    contactspass: "SkillPass · ContactsPass & Cégek",
    queuepass: "SkillPass · QueuePass Mesh",
    modelpass: "SkillPass · ModellPass",
    hub: "SkillPass · Space Hub",
  };

  return (
    <aside className="app-rail">
      <button
        className={`rail-btn ${activeApp === "filepass" ? "active" : ""}`}
        onClick={() => onSelectApp("filepass")}
        title={t("shell.filepass")}
      >
        <HardDrive size={18} />
        <span>{t("shell.filepass")}</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "editpass" ? "active" : ""}`}
        onClick={() => onSelectApp("editpass")}
        title="EditPass IDE"
      >
        <Edit3 size={18} />
        <span>EditPass</span>
        {hasDirtyEditTabs && <span className="rail-badge">•</span>}
      </button>
      <button
        className={`rail-btn ${activeApp === "projectpass" ? "active" : ""}`}
        onClick={() => onSelectApp("projectpass")}
        title="ProjectPass"
      >
        <FolderKanban size={18} />
        <span>ProjectPass</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "sync" ? "active" : ""}`}
        onClick={() => onSelectApp("sync")}
        title={t("shell.sync")}
      >
        <RefreshCw size={18} />
        <span>{t("shell.sync")}</span>
        {syncSummary && syncSummary.peers.length > 0 && (
          <span className="rail-badge">
            {syncSummary.peers.filter((p) => p.online).length}
          </span>
        )}
      </button>
      <button
        className={`rail-btn ${activeApp === "vault" ? "active" : ""}`}
        onClick={onSelectVaultCatalog}
        title={t("shell.vault")}
      >
        <Database size={18} />
        <span>{t("shell.vault")}</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "drives" ? "active" : ""}`}
        onClick={() => onSelectApp("drives")}
        title={t("shell.drives")}
      >
        <Disc3 size={18} />
        <span>{t("shell.drives_short")}</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "talkpass" ? "active" : ""}`}
        onClick={() => onSelectApp("talkpass")}
        title={t("shell.talkpass")}
      >
        <MessageSquare size={18} />
        <span>{t("shell.talkpass")}</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "remotepass" ? "active" : ""}`}
        onClick={() => onSelectApp("remotepass")}
        title="RemotePass & NodePass"
      >
        <Monitor size={18} />
        <span>{t("shell.remote_short")}</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "agentpass" ? "active" : ""}`}
        onClick={() => onSelectApp("agentpass")}
        title="AgentPass & MCP (Codex, Claude, Antigravity, Gemini, Ollama, MLX, Perplexity, Grok)"
      >
        <Bot size={18} />
        <span>{t("shell.agentpass")}</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "contactspass" ? "active" : ""}`}
        onClick={() => onSelectApp("contactspass")}
        title="ContactsPass (Cégek, Emberek, Agentek, Szervezetek)"
      >
        <Users size={18} />
        <span>Kapcsolat</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "notespass" ? "active" : ""}`}
        onClick={() => onSelectApp("notespass")}
        title="NotesPass (Keep jegyzetek és feladatlisták)"
      >
        <SuiteStickyNoteIcon size={18} />
        <span>Notes</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "autopass" ? "active" : ""}`}
        onClick={() => onSelectApp("autopass")}
        title="AutoPass (Automatizmusok és ütemezett feladatok)"
      >
        <SuiteZapIcon size={18} />
        <span>Auto</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "cloudpass" ? "active" : ""}`}
        onClick={() => onSelectApp("cloudpass")}
        title="CloudPass (Google Drive, OneDrive, S3, R2, FTP/SFTP)"
      >
        <SuiteCloudIcon size={18} />
        <span>Cloud</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "queuepass" ? "active" : ""}`}
        onClick={() => onSelectApp("queuepass")}
        title="QueuePass (Gépközi elosztott + poszt-kvantum AI sorok & Space Kredit)"
      >
        <SuiteNetworkIcon size={18} />
        <span>Queue</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "modelpass" ? "active" : ""}`}
        onClick={() => onSelectApp("modelpass")}
        title="ModellPass (Lokális LLM, Kép, Videó & Audio modellek)"
      >
        <SuiteBoxIcon size={18} />
        <span>Modellek</span>
      </button>
      <button
        className={`rail-btn ${activeApp === "hub" ? "active" : ""}`}
        onClick={() => onSelectApp("hub")}
        title="Space Hub (Share, Contacts, Tickets, News)"
      >
        <LayoutGrid size={18} />
        <span>Hub</span>
      </button>

      <div style={{ flex: 1 }} />

      <button className="rail-btn" onClick={onOpenStore} title={t("topbar.store")}>
        <Package size={18} />
        <span>{t("topbar.store")}</span>
      </button>
      <button
        className="rail-btn"
        onClick={() => openAppWindow(activeApp, popoutTitles[activeApp])}
        title={t("shell.popout")}
      >
        <ExternalLink size={16} />
        <span>{t("shell.popout")}</span>
      </button>
    </aside>
  );
};

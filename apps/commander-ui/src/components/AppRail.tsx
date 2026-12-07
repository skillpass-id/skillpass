import React, { useState } from "react";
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
  Star,
  Users,
} from "lucide-react";
import { openAppWindow } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { SpaceAppId, SyncDashboardDto, WorkspaceDto } from "../types/api";

interface AppRailProps {
  activeApp: SpaceAppId;
  favoriteApps: SpaceAppId[];
  onReorderFavoriteApps?: (fromApp: SpaceAppId, toApp: SpaceAppId) => void;
  workspaces?: WorkspaceDto[];
  activeWorkspaceId?: string;
  activeWorkspaceName?: string;
  onSelectWorkspace?: (ws: WorkspaceDto) => void;
  hasDirtyEditTabs: boolean;
  syncSummary: SyncDashboardDto | null;
  onSelectApp: (app: SpaceAppId) => void;
  onSelectVaultCatalog: () => void;
  onOpenStore: () => void;
}

export const AppRail: React.FC<AppRailProps> = ({
  activeApp,
  favoriteApps,
  onReorderFavoriteApps,
  workspaces = [],
  activeWorkspaceId = "default",
  activeWorkspaceName = "Default",
  onSelectWorkspace,
  hasDirtyEditTabs,
  syncSummary,
  onSelectApp,
  onSelectVaultCatalog,
  onOpenStore,
}) => {
  const { t, lang } = useI18n();
  const isHu = lang === "hu";
  const [draggingApp, setDraggingApp] = useState<SpaceAppId | null>(null);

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

  const registry: Record<
    SpaceAppId,
    {
      label: string;
      title: string;
      icon: React.ReactNode;
      badge?: React.ReactNode;
      onClick: () => void;
    }
  > = {
    filepass: {
      label: t("shell.filepass"),
      title: t("shell.filepass"),
      icon: <HardDrive size={18} />,
      onClick: () => onSelectApp("filepass"),
    },
    editpass: {
      label: "EditPass",
      title: "EditPass IDE",
      icon: <Edit3 size={18} />,
      badge: hasDirtyEditTabs ? <span className="rail-badge">•</span> : undefined,
      onClick: () => onSelectApp("editpass"),
    },
    projectpass: {
      label: "ProjectPass",
      title: "ProjectPass",
      icon: <FolderKanban size={18} />,
      onClick: () => onSelectApp("projectpass"),
    },
    notespass: {
      label: "Notes",
      title: "NotesPass (Keep jegyzetek és feladatlisták)",
      icon: <SuiteStickyNoteIcon size={18} />,
      onClick: () => onSelectApp("notespass"),
    },
    autopass: {
      label: "Auto",
      title: "AutoPass (Automatizmusok és ütemezett feladatok)",
      icon: <SuiteZapIcon size={18} />,
      onClick: () => onSelectApp("autopass"),
    },
    sync: {
      label: t("shell.sync"),
      title: t("shell.sync"),
      icon: <RefreshCw size={18} />,
      badge:
        syncSummary && syncSummary.peers.length > 0 ? (
          <span className="rail-badge">
            {syncSummary.peers.filter((p) => p.online).length}
          </span>
        ) : undefined,
      onClick: () => onSelectApp("sync"),
    },
    vault: {
      label: t("shell.vault"),
      title: t("shell.vault"),
      icon: <Database size={18} />,
      onClick: onSelectVaultCatalog,
    },
    drives: {
      label: t("shell.drives_short"),
      title: t("shell.drives"),
      icon: <Disc3 size={18} />,
      onClick: () => onSelectApp("drives"),
    },
    cloudpass: {
      label: "Cloud",
      title: "CloudPass (Google Drive, OneDrive, S3, R2, FTP/SFTP)",
      icon: <SuiteCloudIcon size={18} />,
      onClick: () => onSelectApp("cloudpass"),
    },
    talkpass: {
      label: t("shell.talkpass"),
      title: t("shell.talkpass"),
      icon: <MessageSquare size={18} />,
      onClick: () => onSelectApp("talkpass"),
    },
    remotepass: {
      label: t("shell.remote_short"),
      title: "RemotePass & NodePass",
      icon: <Monitor size={18} />,
      onClick: () => onSelectApp("remotepass"),
    },
    agentpass: {
      label: t("shell.agentpass"),
      title: "AgentPass & MCP",
      icon: <Bot size={18} />,
      onClick: () => onSelectApp("agentpass"),
    },
    contactspass: {
      label: "Kapcsolat",
      title: "ContactsPass (Cégek, Emberek, Agentek, Szervezetek)",
      icon: <Users size={18} />,
      onClick: () => onSelectApp("contactspass"),
    },
    queuepass: {
      label: "Queue",
      title: "QueuePass",
      icon: <SuiteNetworkIcon size={18} />,
      onClick: () => onSelectApp("queuepass"),
    },
    modelpass: {
      label: "Modellek",
      title: "ModellPass",
      icon: <SuiteBoxIcon size={18} />,
      onClick: () => onSelectApp("modelpass"),
    },
    hub: {
      label: "Hub",
      title: "Space Hub (Share, Tickets, News)",
      icon: <LayoutGrid size={18} />,
      onClick: () => onSelectApp("hub"),
    },
  };

  const handleCycleWorkspace = () => {
    if (!workspaces.length || !onSelectWorkspace) return;
    const idx = workspaces.findIndex((w) => w.id === activeWorkspaceId);
    const next = workspaces[(idx + 1) % workspaces.length];
    if (next) onSelectWorkspace(next);
  };

  const visibleItems = favoriteApps
    .map((appId) => ({ id: appId, item: registry[appId] }))
    .filter((entry) => Boolean(entry.item));

  return (
    <aside className="app-rail">
      {/* Compact Workspace Favorites Switcher Pill */}
      {workspaces.length > 0 && onSelectWorkspace && (
        <button
          type="button"
          className="rail-ws-pill"
          onClick={handleCycleWorkspace}
          title={
            isHu
              ? `Munkatér kedvencei: ${activeWorkspaceName} (kattints a váltáshoz)`
              : `Workspace favorites: ${activeWorkspaceName} (click to switch)`
          }
        >
          <span className="rail-ws-dot">{activeWorkspaceName.slice(0, 2).toUpperCase()}</span>
          <span className="truncate">{activeWorkspaceName}</span>
        </button>
      )}

      {visibleItems.length === 0 ? (
        <div
          className="rail-empty-hint"
          title={
            isHu
              ? "Kattints a bal felső SkillPass Space gombra appok csillagozásához!"
              : "Open SkillPass Space menu above to star apps!"
          }
        >
          <Star size={16} />
          <span>{isHu ? "Nincs kedvenc" : "No favorites"}</span>
        </div>
      ) : (
        visibleItems.map(({ id, item }) => (
          <button
            key={id}
            draggable={Boolean(onReorderFavoriteApps)}
            className={`rail-btn ${activeApp === id ? "active" : ""} ${
              draggingApp === id ? "dragging" : ""
            }`}
            onClick={item.onClick}
            onDragStart={(e) => {
              if (!onReorderFavoriteApps) return;
              setDraggingApp(id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", id);
            }}
            onDragOver={(e) => {
              if (!onReorderFavoriteApps) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (draggingApp && draggingApp !== id) {
                onReorderFavoriteApps(draggingApp, id);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDraggingApp(null);
            }}
            onDragEnd={() => setDraggingApp(null)}
            title={item.title}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge}
          </button>
        ))
      )}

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

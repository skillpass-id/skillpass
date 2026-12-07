import React, { useEffect, useRef, useState } from "react";
import {
  StickyNote as SuiteStickyNoteIcon,
  Zap as SuiteZapIcon,
  Cloud as SuiteCloudIcon,
  Network as SuiteNetworkIcon,
  Box as SuiteBoxIcon,
} from "lucide-react";
import {
  Bot,
  ChevronDown,
  Database,
  Disc3,
  Edit3,
  ExternalLink,
  FolderKanban,
  Globe,
  HardDrive,
  LayoutGrid,
  LifeBuoy,
  MessageSquare,
  Monitor,
  Newspaper,
  RefreshCw,
  Share2,
  Users,
} from "lucide-react";
import { openExternalBrowserUrl } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { SkillPassLogo } from "./SkillPassLogo";
import type { HubTabId, SpaceAppId } from "../types/api";

interface EcosystemSwitcherProps {
  activeApp: SpaceAppId;
  hubTab?: HubTabId;
  onSelectApp: (app: SpaceAppId, hubTab?: HubTabId) => void;
  variant?: "brand" | "button";
  brandTitle?: string;
  versionLabel?: string;
  hasUpdate?: boolean;
  onOpenUpdates?: () => void;
}

const ECOSYSTEM_APPS = [
  {
    name: "SkillPass Space",
    domain: "app.skillpass.space",
    url: "https://app.skillpass.space",
    tagHu: "Szuperapp",
    tagEn: "Super App",
    current: true,
  },
  {
    name: "SkillPass.ID",
    domain: "app.skillpass.id",
    url: "https://app.skillpass.id",
    tagHu: "Fiók & Jogosultság",
    tagEn: "Identity",
  },
  {
    name: "SuperSkiller",
    domain: "app.superskiller.com",
    url: "https://app.superskiller.com",
    tagHu: "AI Készségek",
    tagEn: "AI Skills",
  },
  {
    name: "AIBOS Club",
    domain: "app.aibos.club",
    url: "https://app.aibos.club",
    tagHu: "Vezetői Rendszer",
    tagEn: "Business OS",
  },
  {
    name: "AI2Know",
    domain: "app.ai2know.it",
    url: "https://app.ai2know.it",
    tagHu: "Tudásbázis",
    tagEn: "Knowledge",
  },
  {
    name: "AI Agentek a Gyakorlatban",
    domain: "app.aiagentekagyakorlatban.hu",
    url: "https://app.aiagentekagyakorlatban.hu",
    tagHu: "Gyakorlat",
    tagEn: "Practice",
  },
  {
    name: "AI Audit Club",
    domain: "app.aiaudit.club",
    url: "https://app.aiaudit.club",
    tagHu: "Compliance & Eval",
    tagEn: "AI Audit",
  },
  {
    name: "Monitor.CAT",
    domain: "app.monitor.cat",
    url: "https://app.monitor.cat",
    tagHu: "Felügyelet",
    tagEn: "Monitoring",
  },
  {
    name: "AIBootcamp",
    domain: "app.aibootcamp.hu",
    url: "https://app.aibootcamp.hu",
    tagHu: "Képzés & Cikkek",
    tagEn: "Bootcamp",
  },
];

export const EcosystemSwitcher: React.FC<EcosystemSwitcherProps> = ({
  activeApp,
  hubTab,
  onSelectApp,
  variant = "brand",
  brandTitle = "SkillPass Space",
  versionLabel,
  hasUpdate,
  onOpenUpdates,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDocClick, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDocClick, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const spaceModules: Array<{
    app: SpaceAppId;
    hub?: HubTabId;
    label: string;
    icon: React.ReactNode;
  }> = [
    { app: "filepass", label: "FilePass", icon: <HardDrive size={16} /> },
    { app: "editpass", label: "EditPass IDE", icon: <Edit3 size={16} /> },
    { app: "projectpass", label: "ProjectPass", icon: <FolderKanban size={16} /> },
    { app: "notespass", label: "NotesPass", icon: <SuiteStickyNoteIcon size={16} /> },
    { app: "autopass", label: "AutoPass", icon: <SuiteZapIcon size={16} /> },
    { app: "talkpass", label: "TalkPass", icon: <MessageSquare size={16} /> },
    { app: "remotepass", label: "RemotePass", icon: <Monitor size={16} /> },
    { app: "agentpass", label: "AgentPass & MCP", icon: <Bot size={16} /> },
    { app: "queuepass", label: "QueuePass", icon: <SuiteNetworkIcon size={16} /> },
    { app: "modelpass", label: "ModellPass", icon: <SuiteBoxIcon size={16} /> },
    { app: "drives", label: "DrivePass", icon: <Disc3 size={16} /> },
    { app: "cloudpass", label: "CloudPass", icon: <SuiteCloudIcon size={16} /> },
    { app: "sync", label: "P2P Sync", icon: <RefreshCw size={16} /> },
    { app: "vault", label: "Vault & 3-2-1", icon: <Database size={16} /> },
    { app: "contactspass", label: "ContactsPass", icon: <Users size={16} /> },
    { app: "hub", hub: "sharepass", label: "SharePass", icon: <Share2 size={16} /> },
    { app: "hub", hub: "ticketspass", label: "TicketsPass", icon: <LifeBuoy size={16} /> },
    { app: "hub", hub: "newspass", label: "NewsPass", icon: <Newspaper size={16} /> },
  ];

  return (
    <div className="eco-switcher-wrap" ref={wrapRef}>
      {variant === "brand" ? (
        <button
          type="button"
          className={`eco-brand-trigger ${open ? "open" : ""}`}
          onClick={() => setOpen((o) => !o)}
          title={
            isHu
              ? "SkillPass Space — Összes modul és munkatér"
              : "SkillPass Space — All modules & workspaces"
          }
        >
          <SkillPassLogo size={20} />
          <strong>{brandTitle}</strong>
          {hasUpdate && <span className="eco-brand-dot" />}
          <ChevronDown size={15} className={`eco-brand-chev ${open ? "open" : ""}`} />
        </button>
      ) : (
        <button
          type="button"
          className={`btn-sm ${open ? "primary" : ""}`}
          onClick={() => setOpen((o) => !o)}
          title={isHu ? "SkillPass Ökoszisztéma & App Váltó" : "SkillPass Ecosystem & App Switcher"}
        >
          <LayoutGrid size={14} />
          <span>{isHu ? "Appok" : "Apps"}</span>
          <ChevronDown size={13} />
        </button>
      )}

      {open && (
        <div className="eco-switcher-popover">
          <div className="eco-section-head">
            <span className="eco-section-title">
              {isHu ? "SkillPass Space Modulok" : "SkillPass Space Modules"}
            </span>
            {versionLabel && (
              <button
                type="button"
                className={`pill-badge btn-pill ${hasUpdate ? "warn" : ""}`}
                onClick={() => {
                  setOpen(false);
                  onOpenUpdates?.();
                }}
              >
                v{versionLabel}
                {hasUpdate ? (isHu ? " · Frissítés!" : " · Update!") : ""}
              </button>
            )}
          </div>
          <div className="eco-grid-modules">
            {spaceModules.map((m) => {
              const isSelected = m.hub
                ? activeApp === "hub" && hubTab === m.hub
                : activeApp === m.app;
              return (
                <button
                  key={`${m.app}-${m.hub || "root"}`}
                  type="button"
                  className={`eco-tile ${isSelected ? "active" : ""}`}
                  onClick={() => {
                    onSelectApp(m.app, m.hub);
                    setOpen(false);
                  }}
                >
                  <span className="eco-tile-icon">{m.icon}</span>
                  <span className="eco-tile-label">{m.label}</span>
                </button>
              );
            })}
          </div>

          <div className="eco-sep" />

          <div className="eco-section-title">
            {isHu ? "SkillPass Ökoszisztéma Munkaterek" : "SkillPass Ecosystem Workspaces"}
          </div>
          <div className="eco-list-sites">
            {ECOSYSTEM_APPS.map((site) => (
              <button
                key={site.domain}
                type="button"
                className={`eco-site-row ${site.current ? "current" : ""}`}
                onClick={() => {
                  openExternalBrowserUrl(site.url);
                  setOpen(false);
                }}
              >
                <Globe size={14} />
                <div className="eco-site-meta">
                  <strong>{site.name}</strong>
                  <span>{site.domain}</span>
                </div>
                <span className="pill-badge">
                  {site.current
                    ? isHu
                      ? "Aktív"
                      : "Active"
                    : isHu
                      ? site.tagHu
                      : site.tagEn}
                </span>
                <ExternalLink size={12} style={{ opacity: 0.65 }} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

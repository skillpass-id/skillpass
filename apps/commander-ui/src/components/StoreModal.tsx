import React, { useState } from "react";
import { Check, ExternalLink, Layers, Package, Pin, Sparkles, X } from "lucide-react";
import { openAppWindow } from "../api/client";
import { useI18n } from "../i18n/I18nContext";

export interface StoreCatalogItem {
  id: string;
  kind: "app" | "widget";
  tier: "free" | "paid" | "subscription";
  nameHu: string;
  nameEn: string;
  descHu: string;
  descEn: string;
  version: string;
  permissions: string[];
  popoutAppId?: string;
}

export const STORE_CATALOG: StoreCatalogItem[] = [
  {
    id: "sync",
    kind: "app",
    tier: "free",
    nameHu: "FilePass P2P Szinkron",
    nameEn: "FilePass P2P Sync",
    descHu: "Végponttól végpontig titkosított Iroh QUIC mappaszinkronizálás LAN-on és interneten (v0.5.6 kompatibilis).",
    descEn: "End-to-end encrypted Iroh QUIC folder synchronization over LAN & internet (v0.5.6 compatible).",
    version: "2.0.0",
    permissions: ["sync:p2p", "vfs:read", "vfs:write"],
    popoutAppId: "sync",
  },
  {
    id: "viewer-editor",
    kind: "app",
    tier: "free",
    nameHu: "Markdown, JSON és Kép Megnéző/Szerkesztő",
    nameEn: "Markdown, JSON & Image Viewer/Editor",
    descHu: "Beépített F3/F4 teljes képernyős és ablakos fájlnéző, osztott Markdown szerkesztővel.",
    descEn: "Built-in F3/F4 windowed & fullscreen viewer with split Markdown and JSON formatting.",
    version: "2.0.0",
    permissions: ["vfs:read", "vfs:write"],
    popoutAppId: "filepass",
  },
  {
    id: "archive-manager",
    kind: "app",
    tier: "free",
    nameHu: "Archívum Menedzser (ZIP / TAR.GZ)",
    nameEn: "Archive Manager (ZIP / TAR.GZ)",
    descHu: "Közvetlen archívumba böngészés, egykattintásos be- és kicsomagolás Zip-Slip védelemmel.",
    descEn: "Browse into archives natively with 1-click pack & extract guarded against Zip-Slip.",
    version: "2.0.0",
    permissions: ["vfs:read", "vfs:write"],
    popoutAppId: "filepass",
  },
  {
    id: "ssh-sftp-bridge",
    kind: "app",
    tier: "free",
    nameHu: "RemotePass & NodePass · Távoli Vezérlés & VPS",
    nameEn: "RemotePass & NodePass · Remote Desktop & Servers",
    descHu: "PIN-védett WebRTC távoli képernyőmegosztás és vezérlés, valamint SSH/VPS csomópont nyilvántartás.",
    descEn: "PIN-protected WebRTC remote desktop control & screen share plus SSH/VPS server management.",
    version: "2.1.0",
    permissions: ["vfs:read", "vfs:write", "vault:secrets"],
    popoutAppId: "remotepass",
  },
  {
    id: "p2p-chat-call",
    kind: "app",
    tier: "free",
    nameHu: "TalkPass · Chat, Hangátírás & Whiteboard",
    nameEn: "TalkPass · Chat, Transcript & Whiteboard",
    descHu: "Csapatkommunikáció beszélőkhöz kötött élő hangátírással, felirat-fordítással, közös vászonnal és Projekt/Feladat konverzióval.",
    descEn: "Team channels with live speaker transcripts, subtitle translation, interactive whiteboard, and 1-click Project conversion.",
    version: "2.1.0",
    permissions: ["p2p:chat", "p2p:call", "notifications"],
    popoutAppId: "talkpass",
  },
  {
    id: "projectpass-app",
    kind: "app",
    tier: "free",
    nameHu: "ProjectPass · Projektek, Kanban & Meghajtók",
    nameEn: "ProjectPass · Projects, Kanban & Linked Drives",
    descHu: "Projektek, Kanban feladatok és több gépen/meghajtón lévő mappák egységes kezelése.",
    descEn: "Projects, Kanban tasks and cross-machine/drive linked folders.",
    version: "2.1.0",
    permissions: ["vault:catalog", "vfs:read"],
    popoutAppId: "projectpass",
  },
  {
    id: "editpass-app",
    kind: "app",
    tier: "free",
    nameHu: "EditPass · Multi-tab IDE & Dokumentumstúdió",
    nameEn: "EditPass · Multi-tab IDE & Document Studio",
    descHu: "Több lapos Markdown/Kód/CSV szerkesztő, Git verziótörténet visszaállítással, HTML/DOC/PDF exporttal és biztonsági ellenőrzővel.",
    descEn: "Multi-tab Markdown/Code/CSV IDE with Git history restore, HTML/DOC/PDF export and security scan.",
    version: "2.1.0",
    permissions: ["vfs:read", "vfs:write"],
    popoutAppId: "editpass",
  },
  {
    id: "storage-meter",
    kind: "widget",
    tier: "free",
    nameHu: "Tárhely és Kötet Állapot Widget",
    nameEn: "Storage & Volume Health Widget",
    descHu: "Élő összesített lemezkapacitás és csatolt meghajtó kijelző a munkaterület tetején.",
    descEn: "Live free-space and mounted volume strip pinned at the top of your workspace.",
    version: "2.0.0",
    permissions: ["vfs:read"],
  },
  {
    id: "blake3-quickcheck",
    kind: "widget",
    tier: "free",
    nameHu: "SafeCopy & BLAKE3 Állapot Widget",
    nameEn: "SafeCopy & BLAKE3 Status Widget",
    descHu: "Azonnali ellenőrzőösszeg- és aktív másolási állapotjelző sáv.",
    descEn: "At-a-glance integrity verification and active transfer monitor badge.",
    version: "2.0.0",
    permissions: ["transfer:run"],
  },
  {
    id: "sync-pulse",
    kind: "widget",
    tier: "free",
    nameHu: "SkillPass.ID Hálózati Pulzus Widget",
    nameEn: "SkillPass.ID Network Pulse Widget",
    descHu: "Helyi daemon kapcsolat, aktív munkaterület és társgép-szinkron visszajelző.",
    descEn: "Local daemon heartbeat, workspace binding, and P2P readiness badge.",
    version: "2.0.0",
    permissions: ["auth:skillpass"],
  },
  {
    id: "media-organizer",
    kind: "app",
    tier: "paid",
    nameHu: "RAW / EXIF Fotó Rendező Pro",
    nameEn: "RAW / EXIF Photo Organizer Pro",
    descHu: "Automatikus dátum/kamera alapú rendezés és duplikátum-szűrés nagy médiatárakhoz.",
    descEn: "Automatic camera/EXIF sorting and visual duplicate detection for media vaults.",
    version: "Roadmap",
    permissions: ["vfs:read", "vfs:write", "vault:catalog"],
  },
  {
    id: "cloud-ai-vault",
    kind: "app",
    tier: "subscription",
    nameHu: "AI Tudástár & Szuverén Felhő Indexelő",
    nameEn: "AI Knowledge Vault & Sovereign Cloud Index",
    descHu: "Helyi Ollama + Whisper indexelés titkosított SkillPass.ID felhő biztonsági mentéssel.",
    descEn: "Local Ollama + Whisper indexing paired with encrypted SkillPass.ID cloud snapshots.",
    version: "Roadmap",
    permissions: ["vfs:read", "vault:secrets", "vault:catalog"],
  },
];

interface StoreModalProps {
  installedApps: string[];
  pinnedWidgets: string[];
  onToggleApp: (id: string) => void;
  onToggleWidget: (id: string) => void;
  onClose: () => void;
}

export const StoreModal: React.FC<StoreModalProps> = ({
  installedApps,
  pinnedWidgets,
  onToggleApp,
  onToggleWidget,
  onClose,
}) => {
  const { lang, t } = useI18n();
  const isHu = lang === "hu";
  const [filter, setFilter] = useState<"all" | "app" | "widget">("all");

  const items = STORE_CATALOG.filter((it) => filter === "all" || it.kind === filter);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Package size={18} />
            <h3>{t("store.title")}</h3>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <p className="modal-sub">{t("store.desc")}</p>

        <div className="settings-tabs">
          <button
            className={`btn-sm ${filter === "all" ? "primary" : ""}`}
            onClick={() => setFilter("all")}
          >
            {t("store.filter.all")}
          </button>
          <button
            className={`btn-sm ${filter === "app" ? "primary" : ""}`}
            onClick={() => setFilter("app")}
          >
            {t("store.filter.app")}
          </button>
          <button
            className={`btn-sm ${filter === "widget" ? "primary" : ""}`}
            onClick={() => setFilter("widget")}
          >
            {t("store.filter.widget")}
          </button>
        </div>

        <div className="store-grid">
          {items.map((item) => {
            const active =
              item.kind === "app"
                ? installedApps.includes(item.id)
                : pinnedWidgets.includes(item.id);
            const tierLabel =
              item.tier === "free"
                ? t("store.tier.free")
                : item.tier === "paid"
                ? t("store.tier.paid")
                : t("store.tier.subscription");
            const isAvailable = item.tier === "free";

            return (
              <div key={item.id} className="store-card">
                <div className="store-card-top">
                  <div className="store-card-badges">
                    <span className="pill-badge muted">
                      {item.kind === "app" ? <Layers size={11} /> : <Sparkles size={11} />}{" "}
                      {item.kind.toUpperCase()}
                    </span>
                    <span className={`pill-badge ${item.tier === "free" ? "ok" : "warn"}`}>
                      {tierLabel}
                    </span>
                  </div>
                  <span className="dict-ref">v{item.version}</span>
                </div>

                <strong>{isHu ? item.nameHu : item.nameEn}</strong>
                <p className="store-card-desc">{isHu ? item.descHu : item.descEn}</p>

                <div className="perm-tags">
                  {item.permissions.map((perm) => (
                    <code key={perm} className="perm-pill">
                      {perm}
                    </code>
                  ))}
                </div>

                <div className="store-card-actions" style={{ gap: 6 }}>
                  {active && item.popoutAppId && (
                    <button
                      className="btn-sm store-popout-btn"
                      onClick={() =>
                        openAppWindow(
                          item.popoutAppId!,
                          isHu ? item.nameHu : item.nameEn
                        )
                      }
                    >
                      <ExternalLink size={12} /> {t("shell.popout")}
                    </button>
                  )}
                  {isAvailable ? (
                    <button
                      className={`btn-sm ${active ? "primary" : ""}`}
                      onClick={() =>
                        item.kind === "app"
                          ? onToggleApp(item.id)
                          : onToggleWidget(item.id)
                      }
                    >
                      {active ? (
                        <>
                          <Check size={13} />{" "}
                          {item.kind === "app" ? t("store.installed") : t("store.pinned")}
                        </>
                      ) : (
                        <>
                          {item.kind === "widget" && <Pin size={13} />}
                          {item.kind === "app" ? t("store.install") : t("store.pin")}
                        </>
                      )}
                    </button>
                  ) : (
                    <button className="btn-sm" disabled>
                      {tierLabel}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

import React from "react";
import { Cloud, ExternalLink, MessageSquare, Server, Shield, Video } from "lucide-react";
import { openAppWindow } from "../api/client";
import { useI18n } from "../i18n/I18nContext";

interface AppShellPlaceholderProps {
  appId: "talkpass" | "nodepass";
  isPopout?: boolean;
}

export const AppShellPlaceholder: React.FC<AppShellPlaceholderProps> = ({
  appId,
  isPopout = false,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const isTalk = appId === "talkpass";
  const title = isTalk
    ? isHu
      ? "TalkPass — Szervermentes P2P Chat és Videóhívás"
      : "TalkPass — Serverless P2P Chat & Video Call"
    : isHu
    ? "NodePass — SSH/SFTP, Raspberry Pi és Felhő Szerverek"
    : "NodePass — SSH/SFTP, Raspberry Pi & Cloud Servers";

  return (
    <div className="vault-workspace">
      <div className="vault-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {isTalk ? <MessageSquare size={20} /> : <Server size={20} />}
          <div>
            <strong>{title}</strong>
            <div className="dict-ref">
              {isTalk
                ? "Fázis 3 modul · filepass/chat/1 (iroh QUIC) + WebRTC (filepass/rtc-signal/1)"
                : "Fázis 4–5 modul · OpenDAL (SFTP/FTP/S3/Drive) + Headless RPi + ratatui TUI"}
            </div>
          </div>
        </div>

        {!isPopout && (
          <button
            className="btn-sm"
            onClick={() => openAppWindow(appId, title)}
          >
            <ExternalLink size={13} /> {isHu ? "Megnyitás külön ablakban" : "Open in separate window"}
          </button>
        )}
      </div>

      <div className="vault-kpi-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
        {isTalk ? (
          <>
            <div className="faq-card">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <MessageSquare size={15} />
                <strong>{isHu ? "Titkosított P2P Chat" : "Encrypted P2P Chat"}</strong>
              </div>
              <p>
                {isHu
                  ? "Közvetlen eszközök közti és csoportos üzenetküldés drag-and-drop fájlküldéssel, az üzenetek a helyi Vaultban tárolva."
                  : "Direct 1-on-1 & group messaging with drag-and-drop files stored inside your local Vault."}
              </p>
            </div>
            <div className="faq-card">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Video size={15} />
                <strong>{isHu ? "WebRTC Videóhívás & Képernyő" : "WebRTC Video & Screen Share"}</strong>
              </div>
              <p>
                {isHu
                  ? "Központi jelzőszerver nélkül: az SDP/ICE egyeztetés a titkosított iroh csatornán fut, választható saját TURN gyorsítóval."
                  : "Serverless signaling: SDP/ICE travels over encrypted iroh QUIC with optional custom TURN relay."}
              </p>
            </div>
            <div className="faq-card">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Shield size={15} />
                <strong>{isHu ? "Zero-Trust Engedélyek" : "Zero-Trust Permissions"}</strong>
              </div>
              <p>
                <code>p2p:chat</code> · <code>p2p:call</code> · <code>notifications</code> —{" "}
                {isHu
                  ? "külön ablakba leválasztható, miközben a közös daemon kezeli az értesítéseket."
                  : "runs integrated or popped out while the shared daemon handles background notifications."}
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="faq-card">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Server size={15} />
                <strong>{isHu ? "SSH / SFTP / FTP Szerverek" : "SSH / SFTP / FTP Servers"}</strong>
              </div>
              <p>
                {isHu
                  ? "Kétirányú mappaszinkronizálás előnézeti diff-listával és a Vaultban védett SSH kulcsokkal."
                  : "Bidirectional sync with diff preview and SSH keys stored inside your encrypted Vault."}
              </p>
            </div>
            <div className="faq-card">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Cloud size={15} />
                <strong>{isHu ? "SkillPass Cloud & RPi NAS" : "SkillPass Cloud & RPi NAS"}</strong>
              </div>
              <p>
                {isHu
                  ? "Saját vagy felhős csomópontok (S3, Google Drive, OneDrive) bekötése a 3-2-1 védelembe."
                  : "Mount personal Raspberry Pi nodes or cloud buckets directly into 3-2-1 protection."}
              </p>
            </div>
            <div className="faq-card">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <Shield size={15} />
                <strong>{isHu ? "Szerver Terminál TUI" : "Server Terminal TUI"}</strong>
              </div>
              <p>
                {isHu
                  ? "Később elérhető ratatui terminálos kétpaneles vezérlő közvetlenül SSH munkamenetből."
                  : "Upcoming ratatui dual-pane terminal interface runnable directly over SSH."}
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

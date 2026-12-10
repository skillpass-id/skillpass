import React, { useEffect, useRef, useState } from "react";
import {
  Copy,
  ExternalLink,
  Languages,
  Link2,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  Radio,
  Settings2,
  Share2,
  Square,
  UserPlus,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import type { TalkSyncStatusDto } from "../types/api";
import { getPublicCallGuestUrl, openExternalBrowserUrl } from "../api/client";
import {
  listCallMediaDevices,
  TalkCallEngine,
  type MediaDeviceLists,
  type TalkCallState,
} from "../utils/webrtcCall";

interface TalkCallStageProps {
  channelId: string;
  channelName: string;
  currentUserLabel: string;
  syncStatus?: TalkSyncStatusDto | null;
  transcribing: boolean;
  recording: boolean;
  subtitleLang: string;
  onChangeSubtitleLang: (lang: string) => void;
  onToggleTranscript: () => void;
  onToggleRecord: () => void;
  engine: TalkCallEngine;
  onShowToast: (msg: string) => void;
}

const StreamVideo: React.FC<{
  stream: MediaStream | null;
  muted?: boolean;
  mirrored?: boolean;
}> = ({ stream, muted, mirrored }) => {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = stream;
    }
  }, [stream]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      className={mirrored ? "mirrored" : ""}
    />
  );
};

function formatElapsed(startedAtMs: number | null, nowMs: number): string {
  if (!startedAtMs) return "00:00";
  const sec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

export const TalkCallStage: React.FC<TalkCallStageProps> = ({
  channelId,
  channelName,
  currentUserLabel,
  syncStatus,
  transcribing,
  recording,
  subtitleLang,
  onChangeSubtitleLang,
  onToggleTranscript,
  onToggleRecord,
  engine,
  onShowToast,
}) => {
  const [callState, setCallState] = useState<TalkCallState>(() => engine.getState());
  const [devices, setDevices] = useState<MediaDeviceLists>({ audioInputs: [], videoInputs: [] });
  const [selectedAudioId, setSelectedAudioId] = useState("");
  const [selectedVideoId, setSelectedVideoId] = useState("");
  const [showDevices, setShowDevices] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [guestUrl, setGuestUrl] = useState("");
  const [nowMs, setNowMs] = useState(Date.now());

  // Manual P2P fallback state
  const [inviteTab, setInviteTab] = useState<"guest" | "manual">("guest");
  const [manualOfferOut, setManualOfferOut] = useState("");
  const [manualRemoteOfferIn, setManualRemoteOfferIn] = useState("");
  const [manualAnswerOut, setManualAnswerOut] = useState("");
  const [manualRemoteAnswerIn, setManualRemoteAnswerIn] = useState("");

  useEffect(() => {
    const unsub = engine.subscribe(setCallState);
    return unsub;
  }, [engine]);

  useEffect(() => {
    if (callState.status !== "connected") return;
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [callState.status]);

  useEffect(() => {
    getPublicCallGuestUrl(channelId).then(setGuestUrl).catch(() => {});
  }, [channelId]);

  const refreshDevices = async () => {
    const list = await listCallMediaDevices();
    setDevices(list);
  };

  const inCall = callState.status === "connected" || callState.status === "joining";
  const inThisRoom = inCall && callState.roomId === channelId;

  const startCall = async (wantVideo: boolean) => {
    await engine.join({
      roomId: channelId,
      displayName: currentUserLabel,
      wantAudio: true,
      wantVideo,
      audioDeviceId: selectedAudioId || undefined,
      videoDeviceId: selectedVideoId || undefined,
    });
    await refreshDevices();
  };

  const copyGuestLink = async () => {
    const url = guestUrl || (await getPublicCallGuestUrl(channelId));
    await navigator.clipboard.writeText(url);
    onShowToast("Vendég híváslink vágólapra másolva.");
  };

  const openGuestWindow = async () => {
    const url = guestUrl || (await getPublicCallGuestUrl(channelId));
    await openExternalBrowserUrl(url);
  };

  return (
    <div className="talk-call-shell">
      <div className="talk-call-toolbar">
        <div className="talk-call-status-left">
          {inThisRoom ? (
            <span className="pill-badge ok">
              <Radio size={11} /> Élő hívás · {formatElapsed(callState.startedAtMs, nowMs)} ·{" "}
              {callState.peers.length + 1} fő
            </span>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="muted-sm">TalkPass WebRTC Szoba · #{channelName}</span>
              <span
                className={`pill-badge ${syncStatus?.p2p_active && (syncStatus?.authorized_peers ?? 0) > 0 ? "ok" : ""}`}
                title="Iroh P2P WebRTC jelzéshíd Windows / Mac gépek között"
              >
                {syncStatus?.p2p_active
                  ? (syncStatus?.authorized_peers ?? 0) > 0
                    ? `P2P jelzés aktív (${syncStatus?.authorized_peers} gép)`
                    : "P2P jelzés kész"
                  : "Helyi hívás"}
              </span>
            </div>
          )}
          {callState.warning && <span className="talk-warn-pill">{callState.warning}</span>}
        </div>

        <div className="talk-call-actions-right">
          {!inThisRoom ? (
            <>
              <button
                type="button"
                className="btn-sm primary"
                onClick={() => void startCall(true)}
              >
                <Video size={14} /> Videóhívás indítása
              </button>
              <button type="button" className="btn-sm" onClick={() => void startCall(false)}>
                <Phone size={14} /> Hanghívás
              </button>
            </>
          ) : (
            <button type="button" className="btn-sm danger" onClick={() => void engine.leave()}>
              <PhoneOff size={14} /> Kilépés
            </button>
          )}
          <button
            type="button"
            className="btn-sm"
            onClick={() => setShowInviteModal(true)}
            title="Résztvevő vagy böngészős vendég meghívása"
          >
            <UserPlus size={14} /> Meghívás / P2P
          </button>
          <button
            type="button"
            className="btn-sm"
            onClick={() => void openGuestWindow()}
            title="Második hívó fél megnyitása böngészőben teszthez"
          >
            <ExternalLink size={13} /> Vendég teszt
          </button>
          <button
            type="button"
            className={`btn-sm ${showDevices ? "primary" : ""}`}
            onClick={() => {
              setShowDevices((v) => !v);
              void refreshDevices();
            }}
            title="Kamera és mikrofon választása"
          >
            <Settings2 size={14} />
          </button>
        </div>
      </div>

      {showDevices && (
        <div className="talk-device-bar">
          <label>
            <span>Mikrofon:</span>
            <select
              value={selectedAudioId}
              onChange={(e) => {
                setSelectedAudioId(e.target.value);
                if (inThisRoom) void engine.switchInputDevice("audio", e.target.value);
              }}
            >
              <option value="">Alapértelmezett</option>
              {devices.audioInputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Mikrofon (${d.deviceId.slice(0, 6)})`}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Kamera:</span>
            <select
              value={selectedVideoId}
              onChange={(e) => {
                setSelectedVideoId(e.target.value);
                if (inThisRoom) void engine.switchInputDevice("video", e.target.value);
              }}
            >
              <option value="">Alapértelmezett</option>
              {devices.videoInputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Kamera (${d.deviceId.slice(0, 6)})`}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {inThisRoom && (
        <div className="talk-video-stage">
          <div className="talk-video-grid">
            <div
              className={`talk-video-tile ${callState.speakingLevel > 0.08 ? "speaking" : ""}`}
            >
              {callState.camOn && callState.localStream ? (
                <StreamVideo stream={callState.localStream} muted mirrored />
              ) : (
                <div className="talk-avatar-badge">
                  {(currentUserLabel || "ÉN").slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="talk-tile-footer">
                <span>
                  {currentUserLabel} (Te) {!callState.micOn ? "· Némítva" : ""}
                </span>
                {callState.micOn && (
                  <span
                    className="talk-vu-dot"
                    style={{ opacity: Math.max(0.25, callState.speakingLevel) }}
                  />
                )}
              </div>
            </div>

            {callState.screenOn && callState.screenStream && (
              <div className="talk-video-tile screen">
                <StreamVideo stream={callState.screenStream} muted />
                <div className="talk-tile-footer">
                  <span>Megosztott képernyőd</span>
                </div>
              </div>
            )}

            {callState.peers.map((p) => (
              <div key={p.peerId} className="talk-video-tile">
                {p.stream && p.stream.getVideoTracks().length > 0 ? (
                  <StreamVideo stream={p.stream} />
                ) : (
                  <div className="talk-avatar-badge">{p.label.slice(0, 2).toUpperCase()}</div>
                )}
                {p.stream && p.stream.getVideoTracks().length === 0 && (
                  <StreamVideo stream={p.stream} />
                )}
                <div className="talk-tile-footer">
                  <span>
                    {p.label} {p.micMuted ? "· 🔇" : ""} · {p.connectionState}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="talk-floating-dock">
            <button
              type="button"
              className={`dock-btn ${callState.micOn ? "on" : ""}`}
              onClick={() => void engine.toggleMic()}
            >
              {callState.micOn ? <Mic size={16} /> : <MicOff size={16} />}
              <span>{callState.micOn ? "Mikrofon" : "Némítva"}</span>
            </button>
            <button
              type="button"
              className={`dock-btn ${callState.camOn ? "on" : ""}`}
              onClick={() => void engine.toggleCamera(selectedVideoId || undefined)}
            >
              {callState.camOn ? <Video size={16} /> : <VideoOff size={16} />}
              <span>Kamera</span>
            </button>
            <button
              type="button"
              className={`dock-btn ${callState.screenOn ? "on" : ""}`}
              onClick={() => void engine.toggleScreenShare()}
            >
              <MonitorUp size={16} />
              <span>Képernyő</span>
            </button>
            <button
              type="button"
              className={`dock-btn ${transcribing ? "on" : ""}`}
              onClick={onToggleTranscript}
            >
              <Mic size={16} />
              <span>{transcribing ? "Átírás BE" : "Átirat"}</span>
            </button>
            <button
              type="button"
              className={`dock-btn ${recording ? "danger" : ""}`}
              onClick={onToggleRecord}
            >
              <Square size={14} />
              <span>{recording ? "STOP" : "Felvétel"}</span>
            </button>
            <label className="talk-sub-select dock-sub">
              <Languages size={13} />
              <select
                className="lang-select"
                value={subtitleLang}
                onChange={(e) => onChangeSubtitleLang(e.target.value)}
              >
                <option value="en">EN</option>
                <option value="hu">HU</option>
                <option value="de">DE</option>
                <option value="es">ES</option>
                <option value="tr">TR</option>
                <option value="ro">RO</option>
                <option value="sk">SK</option>
                <option value="sr">SR</option>
                <option value="off">Off</option>
              </select>
            </label>
            <button
              type="button"
              className="dock-btn danger"
              onClick={() => void engine.leave()}
            >
              <PhoneOff size={16} />
              <span>Befejezés</span>
            </button>
          </div>
        </div>
      )}

      {showInviteModal && (
        <div className="modal-backdrop" onClick={() => setShowInviteModal(false)}>
          <div className="modal-box" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Share2 size={18} color="#2563eb" />
                <strong>Hívás megosztása & P2P kapcsolat</strong>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowInviteModal(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <div className="seg-group" style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  className={`seg-btn ${inviteTab === "guest" ? "active" : ""}`}
                  onClick={() => setInviteTab("guest")}
                >
                  <Link2 size={13} /> Böngészős Vendég Link
                </button>
                <button
                  type="button"
                  className={`seg-btn ${inviteTab === "manual" ? "active" : ""}`}
                  onClick={() => setInviteTab("manual")}
                >
                  Szerver nélküli Kézi P2P (SDP)
                </button>
              </div>

              {inviteTab === "guest" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <p className="muted-sm" style={{ margin: 0 }}>
                    <strong>Másik SkillPass Space gépről (Windows / Mac):</strong> egyszerűen nyisd meg
                    ugyanezt a szobát a TalkPass-ban és kattints a Videó/Hanghívásra — az Iroh P2P híd
                    automatikusan összeköti a hívást! Az alábbi link ugyanazon a gépen futó böngészős
                    vendéghez szól:
                  </p>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input readOnly value={guestUrl} style={{ flex: 1 }} />
                    <button
                      type="button"
                      className="btn-sm primary"
                      onClick={() => void copyGuestLink()}
                    >
                      <Copy size={13} /> Másolás
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void openGuestWindow()}
                    >
                      <ExternalLink size={13} /> Megnyitás
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <p className="muted-sm" style={{ margin: 0 }}>
                    Közvetlen SDP Offer/Answer csere jelzőszerver nélkül:
                  </p>
                  <button
                    type="button"
                    className="btn-sm primary"
                    onClick={async () => {
                      try {
                        setManualOfferOut(await engine.createManualOfferCode());
                      } catch (e) {
                        onShowToast(String(e));
                      }
                    }}
                  >
                    1. Kézi Offer kód generálása
                  </button>
                  {manualOfferOut && (
                    <textarea
                      rows={3}
                      readOnly
                      value={manualOfferOut}
                      onClick={(e) => (e.target as HTMLTextAreaElement).select()}
                    />
                  )}
                  <input
                    value={manualRemoteAnswerIn}
                    onChange={(e) => setManualRemoteAnswerIn(e.target.value)}
                    placeholder="2. Illeszd be a másik fél Answer kódját..."
                  />
                  {manualRemoteAnswerIn && (
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() =>
                        engine
                          .acceptManualAnswerCode(manualRemoteAnswerIn)
                          .then(() => onShowToast("Kézi P2P kapcsolat felépült!"))
                          .catch((e) => onShowToast(String(e)))
                      }
                    >
                      Answer elfogadása
                    </button>
                  )}
                  <hr style={{ border: "none", borderTop: "1px solid var(--border)", width: "100%" }} />
                  <input
                    value={manualRemoteOfferIn}
                    onChange={(e) => setManualRemoteOfferIn(e.target.value)}
                    placeholder="Vagy: Partner Offer kód beillesztése válaszhoz..."
                  />
                  {manualRemoteOfferIn && (
                    <button
                      type="button"
                      className="btn-sm primary"
                      onClick={async () => {
                        try {
                          setManualAnswerOut(await engine.acceptManualOfferCode(manualRemoteOfferIn));
                        } catch (e) {
                          onShowToast(String(e));
                        }
                      }}
                    >
                      Answer kód generálása
                    </button>
                  )}
                  {manualAnswerOut && <textarea rows={3} readOnly value={manualAnswerOut} />}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

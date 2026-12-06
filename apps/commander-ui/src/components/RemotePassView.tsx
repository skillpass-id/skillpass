import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Clipboard,
  KeyRound,
  Maximize2,
  Monitor,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import { api, connectSignalSocket } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { RemoteHostDto, SyncPeerDto } from "../types/api";

interface RemotePassViewProps {
  onShowToast: (msg: string) => void;
  currentUserLabel?: string;
}

export const RemotePassView: React.FC<RemotePassViewProps> = ({
  onShowToast,
  currentUserLabel = "Operátor",
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [tab, setTab] = useState<"remote" | "nodepass">("remote");
  const [hosts, setHosts] = useState<RemoteHostDto[]>([]);
  const [peers, setPeers] = useState<SyncPeerDto[]>([]);
  const [roomCode, setRoomCode] = useState("space-remote-01");
  const [viewerPin, setViewerPin] = useState("");
  const [sharingHost, setSharingHost] = useState(false);
  const [viewerConnected, setViewerConnected] = useState(false);
  const [eventLog, setEventLog] = useState<string[]>([]);
  const [clipboardText, setClipboardText] = useState("");

  // Add remote host / VPS form
  const [showAdd, setShowAdd] = useState(false);
  const [hostName, setHostName] = useState("");
  const [hostOs, setHostOs] = useState("macOS / Windows");
  const [hostEndpoint, setHostEndpoint] = useState("");
  const [hostKind, setHostKind] = useState<"desktop" | "vps" | "ssh">("desktop");
  const [hostNotes, setHostNotes] = useState("");

  // NodePass Ops checklist
  const [opsChecks, setOpsChecks] = useState<Record<string, boolean>>({
    backup: true,
    guardrails: true,
    evals: false,
    compliance: true,
    scheduler: false,
  });

  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const hostStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const sockRef = useRef<{ send: (p: Record<string, unknown>) => void; close: () => void } | null>(
    null
  );

  const appendLog = useCallback((line: string) => {
    setEventLog((prev) => [`[${new Date().toLocaleTimeString()}] ${line}`, ...prev].slice(0, 35));
  }, []);

  const loadData = useCallback(async () => {
    try {
      const [h, syncDash] = await Promise.all([
        api.listRemoteHosts(),
        api.syncDashboard().catch(() => null),
      ]);
      setHosts(h);
      if (syncDash?.peers) setPeers(syncDash.peers);
    } catch (e) {
      onShowToast(String(e));
    }
  }, [onShowToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const stopSession = useCallback(() => {
    hostStreamRef.current?.getTracks().forEach((t) => t.stop());
    hostStreamRef.current = null;
    dcRef.current?.close();
    dcRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    sockRef.current?.close();
    sockRef.current = null;
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    setSharingHost(false);
    setViewerConnected(false);
  }, []);

  useEffect(() => () => stopSession(), [stopSession]);

  const startHostShare = async () => {
    try {
      if (!navigator.mediaDevices?.getDisplayMedia || typeof RTCPeerConnection === "undefined") {
        onShowToast(
          isHu
            ? "WebRTC / Képernyőmegosztás ezen a kliensen nem támogatott."
            : "WebRTC / getDisplayMedia unavailable on this platform."
        );
        return;
      }
      stopSession();
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      hostStreamRef.current = stream;
      setSharingHost(true);
      appendLog(isHu ? `Gazda képernyőmegosztás aktív: ${roomCode}` : `Host sharing active: ${roomCode}`);

      const pc = new RTCPeerConnection();
      pcRef.current = pc;
      stream.getTracks().forEach((tr) => pc.addTrack(tr, stream));
      stream.getVideoTracks()[0]?.addEventListener("ended", () => stopSession());

      const dc = pc.createDataChannel("remotepass-control");
      dcRef.current = dc;
      dc.onmessage = (ev) => appendLog(`Remote input: ${ev.data}`);

      const sock = await connectSignalSocket(`remote:${roomCode}`, `${currentUserLabel}-host`, async (env) => {
        if (env.role === "host") return;
        if (env.type === "viewer_ready") {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          sock.send({ role: "host", type: "sdp_offer", sdp: offer });
        } else if (env.type === "sdp_answer" && env.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(env.sdp as RTCSessionDescriptionInit));
          appendLog(isHu ? "Távoli néző WebRTC kapcsolata él." : "Remote viewer connected.");
        } else if (env.type === "ice_candidate" && env.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(env.candidate as RTCIceCandidateInit));
        } else if (env.type === "input_event") {
          appendLog(`Input relay (${env.action}): ${JSON.stringify(env.detail || {})}`);
        } else if (env.type === "clipboard_push") {
          appendLog(`Clipboard érkezett (${String(env.text || "").slice(0, 40)})`);
        }
      });
      sockRef.current = sock;
      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sock.send({ role: "host", type: "ice_candidate", candidate: ev.candidate });
        }
      };
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const connectAsViewer = async () => {
    if (typeof RTCPeerConnection === "undefined") {
      onShowToast("WebRTC nem érhető el ezen az eszközön.");
      return;
    }
    try {
      stopSession();
      const pc = new RTCPeerConnection();
      pcRef.current = pc;
      pc.ontrack = (ev) => {
        if (remoteVideoRef.current && ev.streams[0]) {
          remoteVideoRef.current.srcObject = ev.streams[0];
          setViewerConnected(true);
        }
      };
      pc.ondatachannel = (ev) => {
        dcRef.current = ev.channel;
      };
      const sock = await connectSignalSocket(`remote:${roomCode}`, `${currentUserLabel}-viewer`, async (env) => {
        if (env.role === "viewer") return;
        if (env.type === "sdp_offer" && env.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(env.sdp as RTCSessionDescriptionInit));
          const ans = await pc.createAnswer();
          await pc.setLocalDescription(ans);
          sock.send({ role: "viewer", type: "sdp_answer", sdp: ans });
        } else if (env.type === "ice_candidate" && env.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(env.candidate as RTCIceCandidateInit));
        }
      });
      sockRef.current = sock;
      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sock.send({ role: "viewer", type: "ice_candidate", candidate: ev.candidate });
        }
      };
      sock.send({ role: "viewer", type: "viewer_ready", pin: viewerPin });
      setViewerConnected(true);
      appendLog(isHu ? `Csatlakozási jelzés elküldve: ${roomCode}` : `Viewer signal sent to ${roomCode}`);
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const emitRemoteInput = (action: string, detail: Record<string, unknown>) => {
    const payload = JSON.stringify({ action, detail });
    if (dcRef.current?.readyState === "open") {
      dcRef.current.send(payload);
    }
    sockRef.current?.send({ role: "viewer", type: "input_event", action, detail });
  };

  return (
    <div className="superapp-page">
      <div className="superapp-header">
        <div>
          <h2>
            {tab === "remote"
              ? "RemotePass — Távoli Képernyő & Vezérlés"
              : "NodePass — VPS, Virtuális Környezet & Guardrails"}
          </h2>
          <div className="muted-sm">
            {isHu
              ? "PIN-védett WebRTC munkamenet-megosztás és szerver / ütemező központ"
              : "PIN-protected WebRTC remote sessions and VPS / runtime environment registry"}
          </div>
        </div>
        <div className="seg-group">
          <button
            type="button"
            className={`seg-btn ${tab === "remote" ? "active" : ""}`}
            onClick={() => setTab("remote")}
          >
            <Monitor size={14} /> RemotePass
          </button>
          <button
            type="button"
            className={`seg-btn ${tab === "nodepass" ? "active" : ""}`}
            onClick={() => setTab("nodepass")}
          >
            <Server size={14} /> NodePass & VPS
          </button>
        </div>
      </div>

      {tab === "remote" ? (
        <div className="remote-grid">
          <div className="remote-left-col">
            <div className="drive-detail-card">
              <h4>{isHu ? "1. Képernyő megosztása (Gazda mód)" : "1. Share This Screen (Host Mode)"}</h4>
              <p className="muted-sm">
                {isHu
                  ? "Oszd meg ezt a munkamenetet WebRTC-n keresztül jóváhagyási sávval és azonnali leállítással."
                  : "Share screen over WebRTC with instant revocation banner."}
              </p>
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <input
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value)}
                  placeholder="Munkamenet azonosító"
                />
                {!sharingHost ? (
                  <button type="button" className="btn-primary" onClick={startHostShare}>
                    <Monitor size={14} /> Képernyőmegosztás indítása
                  </button>
                ) : (
                  <button type="button" className="btn-sm danger" onClick={stopSession}>
                    <ShieldAlert size={14} /> Azonnali leállítás
                  </button>
                )}
              </div>
              {sharingHost && (
                <div className="remote-consent-banner">
                  <ShieldCheck size={16} />
                  <span>
                    Élő képernyőmegosztás aktív a(z) <strong>{roomCode}</strong> szobában!
                  </span>
                </div>
              )}
            </div>

            <div className="drive-detail-card">
              <h4>{isHu ? "2. Csatlakozás távoli géphez (Néző)" : "2. Connect to Remote Machine"}</h4>
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <input
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value)}
                  placeholder="Szoba kód"
                />
                <input
                  value={viewerPin}
                  onChange={(e) => setViewerPin(e.target.value)}
                  placeholder="6 jegyű PIN"
                  style={{ width: 120 }}
                />
                <button type="button" className="btn-sm primary" onClick={connectAsViewer}>
                  Csatlakozás
                </button>
              </div>
              <div className="remote-video-stage">
                <video
                  ref={remoteVideoRef}
                  autoPlay
                  playsInline
                  tabIndex={0}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    emitRemoteInput("click", {
                      x: Number(((e.clientX - rect.left) / rect.width).toFixed(3)),
                      y: Number(((e.clientY - rect.top) / rect.height).toFixed(3)),
                    });
                  }}
                  onKeyDown={(e) => emitRemoteInput("key", { key: e.key })}
                />
                {!viewerConnected && (
                  <div className="remote-video-overlay">
                    <Monitor size={34} strokeWidth={1.3} />
                    <span>Várakozás a távoli videófolyamra ({roomCode})</span>
                  </div>
                )}
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                <input
                  value={clipboardText}
                  onChange={(e) => setClipboardText(e.target.value)}
                  placeholder={isHu ? "Vágólap küldése távoli gépre..." : "Push clipboard..."}
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => {
                    sockRef.current?.send({
                      role: "viewer",
                      type: "clipboard_push",
                      text: clipboardText,
                    });
                    appendLog(`Vágólap elküldve: ${clipboardText.slice(0, 30)}`);
                    setClipboardText("");
                  }}
                >
                  <Clipboard size={13} /> Küldés
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => remoteVideoRef.current?.requestFullscreen?.().catch(() => {})}
                >
                  <Maximize2 size={13} /> Teljes képernyő
                </button>
              </div>
            </div>
          </div>

          <div className="remote-right-col">
            <div className="drive-detail-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h4>{isHu ? "Mentett Gépek & Hozzáférési PIN" : "Saved Machines & Access PINs"}</h4>
                <button type="button" className="btn-sm primary" onClick={() => setShowAdd((v) => !v)}>
                  <Plus size={13} /> Új gép
                </button>
              </div>

              {showAdd && (
                <form
                  className="superapp-inline-form"
                  style={{ marginTop: 8 }}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!hostName.trim()) return;
                    const saved = await api.upsertRemoteHost({
                      name: hostName.trim(),
                      host_os: hostOs,
                      endpoint_url: hostEndpoint,
                      kind: hostKind,
                      notes: hostNotes,
                      unattended_enabled: true,
                    });
                    setHosts((prev) => [saved, ...prev]);
                    setHostName("");
                    setHostEndpoint("");
                    setHostNotes("");
                    setShowAdd(false);
                  }}
                >
                  <input
                    required
                    value={hostName}
                    onChange={(e) => setHostName(e.target.value)}
                    placeholder="Gép / VPS neve"
                  />
                  <input
                    value={hostOs}
                    onChange={(e) => setHostOs(e.target.value)}
                    placeholder="Operációs rendszer (pl. macOS / Windows / Ubuntu)"
                  />
                  <input
                    value={hostEndpoint}
                    onChange={(e) => setHostEndpoint(e.target.value)}
                    placeholder="IP / Host / Szoba kód"
                  />
                  <select
                    value={hostKind}
                    onChange={(e) => setHostKind(e.target.value as "desktop" | "vps" | "ssh")}
                  >
                    <option value="desktop">Remote Desktop</option>
                    <option value="vps">VPS / Felhő</option>
                    <option value="ssh">SSH / Raspberry Pi</option>
                  </select>
                  <button type="submit" className="btn-sm primary">
                    Mentés
                  </button>
                </form>
              )}

              <div className="remote-hosts-list">
                {hosts.map((h) => (
                  <div key={h.id} className="remote-host-row">
                    <div>
                      <strong>{h.name}</strong>
                      <div className="muted-sm">
                        {h.host_os} · {h.endpoint_url || h.peer_id || "WebRTC szoba"}
                      </div>
                      <div style={{ display: "flex", gap: 6, marginTop: 4, alignItems: "center" }}>
                        <span className="pill-badge">
                          <KeyRound size={11} /> PIN: {h.access_pin}
                        </span>
                        <span className="pill-badge">{h.kind}</span>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={() => {
                          setRoomCode(h.endpoint_url || h.id);
                          setViewerPin(h.access_pin);
                        }}
                      >
                        Betöltés
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title="Új PIN"
                        onClick={async () => {
                          const rot = await api.rotateRemoteHostPin(h.id);
                          setHosts((prev) => prev.map((x) => (x.id === rot.id ? rot : x)));
                        }}
                      >
                        <RefreshCw size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={async () => {
                          await api.deleteRemoteHost(h.id);
                          setHosts((prev) => prev.filter((x) => x.id !== h.id));
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
                {peers.map((p) => (
                  <div key={p.endpoint_id} className="remote-host-row">
                    <div>
                      <strong>{p.device_name} (P2P)</strong>
                      <div className="muted-sm">{p.short_id || p.endpoint_id.slice(0, 14)}</div>
                    </div>
                    <span className={`pill-badge ${p.online ? "" : "warn"}`}>
                      {p.online ? "Online" : "Offline"}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="drive-detail-card">
              <h4>{isHu ? "Jelzésátviteli & Vezérlési napló" : "Signaling & Input Log"}</h4>
              <div className="remote-log-box">
                {eventLog.length === 0 ? (
                  <span className="muted-sm">Még nincs munkamenet esemény.</span>
                ) : (
                  eventLog.map((l, i) => <div key={i}>{l}</div>)
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="remote-grid">
          <div className="drive-detail-card">
            <h4>
              <Terminal size={15} /> Virtuális Környezet, VPS & Agent Compliance Ellenőrzőlista
            </h4>
            <p className="muted-sm">
              Csatold a fejlesztői VPS csomópontokat és ellenőrizd a futtatási guardraileket, ütemezett feladatokat és evalokat.
            </p>
            <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
              {[
                { key: "backup", label: "3-2-1 Mentés & Snapshot ütemezés aktív" },
                { key: "guardrails", label: "Agent Guardrails: Zip-Slip, útvonal-szűrés és olvasási határok" },
                { key: "evals", label: "Automatizált Evals tesztfutás jóváhagyva" },
                { key: "compliance", label: "Compliance & Audit napló titkosított Vault tárolóban" },
                { key: "scheduler", label: "Ütemezett háttérfeladatok (cron / daemon) ellenőrizve" },
              ].map((item) => (
                <label key={item.key} className="prj-list-row" style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={Boolean(opsChecks[item.key])}
                    onChange={(e) =>
                      setOpsChecks((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                  />
                  <CheckCircle2 size={14} color={opsChecks[item.key] ? "#16a34a" : "#94a3b8"} />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </div>
          <div className="drive-detail-card">
            <h4>Regisztrált VPS / SSH Csomópontok</h4>
            <button
              type="button"
              className="btn-sm primary"
              style={{ marginBottom: 8 }}
              onClick={() => {
                setHostKind("vps");
                setShowAdd(true);
                setTab("remote");
              }}
            >
              <Plus size={13} /> VPS / Szerver hozzáadása
            </button>
            {hosts
              .filter((h) => h.kind !== "desktop")
              .map((h) => (
                <div key={h.id} className="remote-host-row">
                  <div>
                    <strong>{h.name}</strong>
                    <div className="muted-sm">{h.endpoint_url}</div>
                  </div>
                  <span className="pill-badge">{h.kind.toUpperCase()}</span>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
};

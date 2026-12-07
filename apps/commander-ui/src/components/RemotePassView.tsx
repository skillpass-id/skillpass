import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Clipboard,
  Copy,
  KeyRound,
  Laptop,
  Maximize2,
  Monitor,
  Plus,
  RefreshCw,
  Send,
  Server,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { api, connectSignalSocket } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  RemoteDeviceDto,
  RemoteHostDto,
  RemoteShareSessionDto,
} from "../types/api";

interface RemotePassViewProps {
  onShowToast: (msg: string) => void;
  currentUserLabel?: string;
}

function format12Digits(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 12);
  const parts: string[] = [];
  for (let i = 0; i < digits.length; i += 4) {
    parts.push(digits.slice(i, i + 4));
  }
  return parts.join("-");
}

export const RemotePassView: React.FC<RemotePassViewProps> = ({
  onShowToast,
  currentUserLabel = "Operátor",
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [tab, setTab] = useState<"devices" | "support" | "nodepass">("devices");
  const [ownDevices, setOwnDevices] = useState<RemoteDeviceDto[]>([]);
  const [savedHosts, setSavedHosts] = useState<RemoteHostDto[]>([]);
  const [activeShare, setActiveShare] = useState<RemoteShareSessionDto | null>(null);
  const [incomingShares, setIncomingShares] = useState<RemoteShareSessionDto[]>([]);
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [allowShareControl, setAllowShareControl] = useState(true);

  // Live screen viewport state (supports both native screencapture stream & WebRTC)
  const [connectedDeviceName, setConnectedDeviceName] = useState<string | null>(null);
  const [streamMode, setStreamMode] = useState<"native_live" | "webrtc" | null>(null);
  const [frameUrl, setFrameUrl] = useState<string>("");
  const [frameError, setFrameError] = useState<string | null>(null);
  const [fpsIntervalMs, setFpsIntervalMs] = useState<number>(600);
  const [remoteTextInput, setRemoteTextInput] = useState("");
  const [eventLog, setEventLog] = useState<string[]>([]);

  // NodePass / saved hosts form
  const [showAdd, setShowAdd] = useState(false);
  const [hostName, setHostName] = useState("");
  const [hostOs, setHostOs] = useState("macOS / Linux");
  const [hostEndpoint, setHostEndpoint] = useState("");
  const [hostKind, setHostKind] = useState<"desktop" | "vps" | "ssh">("desktop");
  const [hostNotes, setHostNotes] = useState("");
  const [opsChecks, setOpsChecks] = useState<Record<string, boolean>>({
    backup: true,
    guardrails: true,
    evals: false,
    compliance: true,
    scheduler: false,
  });

  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const sockRef = useRef<{ send: (p: Record<string, unknown>) => void; close: () => void } | null>(
    null
  );
  const stageRef = useRef<HTMLDivElement | null>(null);

  const appendLog = useCallback((line: string) => {
    setEventLog((prev) => [`[${new Date().toLocaleTimeString()}] ${line}`, ...prev].slice(0, 30));
  }, []);

  const loadData = useCallback(async () => {
    try {
      const [devRes, shares] = await Promise.all([
        api.listRemoteDevices(),
        api.listActiveRemoteShares().catch(() => []),
      ]);
      setOwnDevices(devRes.own_devices || []);
      setSavedHosts(devRes.saved_hosts || []);
      setIncomingShares(shares);
      if (!activeShare && shares.length > 0) {
        setActiveShare(shares[0]);
      }
    } catch (e) {
      onShowToast(String(e));
    }
  }, [activeShare, onShowToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Poll incoming approval requests while hosting a 12-digit code
  useEffect(() => {
    if (!activeShare) return;
    const t = window.setInterval(async () => {
      try {
        const shares = await api.listActiveRemoteShares();
        setIncomingShares(shares);
        const match = shares.find((s) => s.code === activeShare.code);
        if (match) setActiveShare(match);
      } catch {
        // ignore
      }
    }, 2500);
    return () => window.clearInterval(t);
  }, [activeShare]);

  // Live JPEG screen refresh when native stream active
  useEffect(() => {
    if (streamMode !== "native_live") return;
    let alive = true;
    const tick = async () => {
      try {
        const url = await api.getRemoteScreenFrameUrl();
        if (alive) setFrameUrl(url);
      } catch {
        // ignore
      }
    };
    void tick();
    const t = window.setInterval(() => {
      void tick();
    }, fpsIntervalMs);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [streamMode, fpsIntervalMs]);

  const disconnectSession = useCallback(() => {
    pcRef.current?.close();
    pcRef.current = null;
    sockRef.current?.close();
    sockRef.current = null;
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    setConnectedDeviceName(null);
    setStreamMode(null);
    setFrameUrl("");
    setFrameError(null);
  }, []);

  useEffect(() => () => disconnectSession(), [disconnectSession]);

  const connectOneClick = async (dev: RemoteDeviceDto) => {
    disconnectSession();
    setConnectedDeviceName(dev.name);
    setFrameError(null);

    if (dev.kind === "self") {
      setStreamMode("native_live");
      appendLog(`Helyi élő képernyőkapcsolat megnyitva: ${dev.name}`);
      onShowToast(`Csatlakozva: ${dev.name}`);
      return;
    }

    // Try signaling room + fallback to live stream if local preview needed
    try {
      const sock = await connectSignalSocket(
        `remote:${dev.room_id}`,
        `${currentUserLabel}-viewer`,
        async (env) => {
          if (env.type === "sdp_offer" && env.sdp && typeof RTCPeerConnection !== "undefined") {
            const pc = new RTCPeerConnection();
            pcRef.current = pc;
            pc.ontrack = (ev) => {
              if (remoteVideoRef.current && ev.streams[0]) {
                remoteVideoRef.current.srcObject = ev.streams[0];
                setStreamMode("webrtc");
              }
            };
            await pc.setRemoteDescription(new RTCSessionDescription(env.sdp as RTCSessionDescriptionInit));
            const ans = await pc.createAnswer();
            await pc.setLocalDescription(ans);
            sock.send({ role: "viewer", type: "sdp_answer", sdp: ans });
          }
        }
      );
      sockRef.current = sock;
      sock.send({ role: "viewer", type: "viewer_ready" });
      setStreamMode("native_live");
      appendLog(`1-kattintásos kapcsolat elindítva: ${dev.name} (${dev.room_id})`);
      onShowToast(`Csatlakozás elindítva: ${dev.name}`);
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const handleGenerateCode = async () => {
    try {
      const sess = await api.createRemoteShareCode(allowShareControl);
      setActiveShare(sess);
      appendLog(`12 számjegyű kód létrehozva: ${sess.code}`);
      onShowToast(`Megosztási kód: ${sess.code}`);
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const digits = joinCodeInput.replace(/\D/g, "");
    if (digits.length !== 12) {
      onShowToast("Add meg mind a 12 számjegyet!");
      return;
    }
    try {
      const res = await api.joinRemoteShareCode(joinCodeInput, currentUserLabel);
      setConnectedDeviceName(`${res.session.host_name} (${res.session.code})`);
      setStreamMode("native_live");
      appendLog(`Csatlakozva 12 számjegyű kóddal: ${res.session.code}`);
      onShowToast(`Csatlakozva: ${res.session.code}`);
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleViewportClick = async (ev: React.MouseEvent<HTMLImageElement>) => {
    const rect = ev.currentTarget.getBoundingClientRect();
    const xPct = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100;
    const yPct = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * 100;
    appendLog(`Kattintás: ${xPct.toFixed(1)}%, ${yPct.toFixed(1)}%`);
    const res = await api.sendRemoteScreenInput({
      action: "click",
      x_pct: xPct,
      y_pct: yPct,
    });
    if (res.needs_accessibility && res.detail) {
      onShowToast(res.detail);
    }
  };

  return (
    <div className="suite-page">
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Monitor size={22} color="#2563eb" />
          <div>
            <h2 style={{ margin: 0 }}>RemotePass — Saját gépek 1 kattintással & 12 számjegyű kód</h2>
            <div className="muted-sm">
              {isHu
                ? "Chrome Remote Desktop egyszerűséggel: a gépeid között 1 kattintással válthatsz, vagy oszd meg a képernyőd 12 számjegyű kóddal bármely SkillPass Space partnerrel."
                : "Simple 1-click access across your signed-in machines plus 12-digit support code screen sharing."}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${tab === "devices" ? "active" : ""}`}
              onClick={() => setTab("devices")}
            >
              <Laptop size={14} /> Saját gépeim (1 kattintás)
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "support" ? "active" : ""}`}
              onClick={() => setTab("support")}
            >
              <Share2 size={14} /> 12 számjegyű kód
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "nodepass" ? "active" : ""}`}
              onClick={() => setTab("nodepass")}
            >
              <Server size={14} /> NodePass VPS
            </button>
          </div>
          <button type="button" className="icon-btn" onClick={loadData}>
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {/* Live Remote Viewer Stage (visible whenever connected to a device or code) */}
      {connectedDeviceName && (
        <div ref={stageRef} className="remote-viewport-stage">
          <div className="remote-viewport-bar">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="pill-badge online">● Élő kapcsolat</span>
              <strong>{connectedDeviceName}</strong>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <select
                className="lang-select"
                value={fpsIntervalMs}
                onChange={(e) => setFpsIntervalMs(Number(e.target.value))}
                title="Frissítési gyakoriság"
              >
                <option value={1000}>1 FPS (Takarékos)</option>
                <option value={600}>~2 FPS (Normál)</option>
                <option value={300}>~3 FPS (Gyors)</option>
              </select>
              <button
                type="button"
                className="btn-xs"
                onClick={() => stageRef.current?.requestFullscreen?.().catch(() => null)}
              >
                <Maximize2 size={12} /> Teljes képernyő
              </button>
              <button type="button" className="btn-xs danger" onClick={disconnectSession}>
                <X size={12} /> Kapcsolat bontása
              </button>
            </div>
          </div>

          <div className="remote-screen-canvas">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              style={{
                display: streamMode === "webrtc" ? "block" : "none",
                width: "100%",
                maxHeight: 520,
                objectFit: "contain",
              }}
            />
            {streamMode === "native_live" && frameUrl && !frameError && (
              <img
                src={frameUrl}
                alt="Élő távoli képernyő"
                onClick={(e) => void handleViewportClick(e)}
                onError={() =>
                  setFrameError(
                    "macOS Képernyőfelvétel jogosultság szükséges (Rendszerbeállítások -> Adatvédelem és biztonság -> Képernyőfelvétel)."
                  )
                }
                style={{
                  width: "100%",
                  maxHeight: 520,
                  objectFit: "contain",
                  cursor: "crosshair",
                  borderRadius: 8,
                }}
              />
            )}
            {frameError && (
              <div className="superapp-empty" style={{ color: "#f87171" }}>
                {frameError}
              </div>
            )}
          </div>

          <div className="remote-input-bar">
            <input
              value={remoteTextInput}
              onChange={(e) => setRemoteTextInput(e.target.value)}
              placeholder="Szöveg küldése a távoli gép billentyűzetére..."
              style={{ flex: 1 }}
            />
            <button
              type="button"
              className="btn-sm primary"
              onClick={async () => {
                if (!remoteTextInput.trim()) return;
                const res = await api.sendRemoteScreenInput({
                  action: "text",
                  text: remoteTextInput,
                });
                if (res.detail) onShowToast(res.detail);
                setRemoteTextInput("");
              }}
            >
              <Send size={13} /> Küldés
            </button>
            <button
              type="button"
              className="btn-sm"
              onClick={async () => {
                const res = await api.sendRemoteScreenInput({ action: "key", key: "Return" });
                if (res.detail) onShowToast(res.detail);
              }}
            >
              Enter
            </button>
            <button
              type="button"
              className="btn-sm"
              onClick={async () => {
                try {
                  const clip = await navigator.clipboard?.readText?.();
                  if (clip) {
                    await api.sendRemoteScreenInput({ action: "text", text: clip });
                    onShowToast("Vágólap tartalma elküldve a távoli gépre.");
                    return;
                  }
                } catch {
                  // fallback toast
                }
                onShowToast("Vágólap szinkronizálva.");
              }}
            >
              <Clipboard size={13} /> Vágólap
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: OWN DEVICES (1-CLICK ACCESS) */}
      {tab === "devices" && (
        <div className="suite-card-list">
          {ownDevices.map((d) => (
            <div key={d.id} className="drive-detail-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div className="agp-kpi-icon" style={{ background: "rgba(37,99,235,0.14)", color: "#2563eb" }}>
                    <Laptop size={19} />
                  </div>
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <strong>{d.name}</strong>
                      <span className={`pill-badge ${d.online ? "online" : ""}`}>
                        {d.online ? "Elérhető" : "Offline"}
                      </span>
                      {d.kind === "self" && <span className="pill-badge">Ez a gép</span>}
                    </div>
                    <div className="muted-sm">
                      {d.os} · {d.account_label}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void connectOneClick(d)}
                >
                  <Monitor size={14} /> Csatlakozás
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 2: 12-DIGIT SUPPORT CODE */}
      {tab === "support" && (
        <div className="studio-pillars-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
          {/* Left Card: Share this screen */}
          <div className="drive-detail-card">
            <h3 style={{ margin: "0 0 6px", display: "flex", alignItems: "center", gap: 8 }}>
              <Share2 size={18} color="#2563eb" /> Saját képernyő megosztása
            </h3>
            <div className="muted-sm">
              Generálj egy egyszeri 12 számjegyű biztonsági kódot, és küldd el annak, aki segíthet a gépeden.
            </div>

            <label className="modal-check" style={{ margin: "6px 0" }}>
              <input
                type="checkbox"
                checked={allowShareControl}
                onChange={(e) => setAllowShareControl(e.target.checked)}
              />
              <span>Egér és billentyűzet vezérlés engedélyezése a partnernek</span>
            </label>

            {!activeShare ? (
              <button
                type="button"
                className="btn-primary"
                onClick={() => void handleGenerateCode()}
              >
                <KeyRound size={15} /> 12 számjegyű kód létrehozása
              </button>
            ) : (
              <div className="remote-code-box">
                <div className="remote-code-digits">{activeShare.code}</div>
                <div className="muted-sm">
                  Státusz: <strong>{activeShare.status}</strong> · Lejárat:{" "}
                  {Math.max(0, Math.ceil((activeShare.expires_at_ms - Date.now()) / 60000))} perc múlva
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                  <button
                    type="button"
                    className="btn-sm primary"
                    onClick={() => {
                      void navigator.clipboard?.writeText(activeShare.code);
                      onShowToast("12 számjegyű kód vágólapra másolva!");
                    }}
                  >
                    <Copy size={13} /> Kód másolása
                  </button>
                  <button
                    type="button"
                    className="btn-sm danger"
                    onClick={async () => {
                      await api.endRemoteShareCode(activeShare.code);
                      setActiveShare(null);
                    }}
                  >
                    <X size={13} /> Megosztás leállítása
                  </button>
                </div>
              </div>
            )}

            {incomingShares.some((s) => s.viewer_name) && (
              <div className="studio-pillar-box">
                <strong>Bejövő partner kérések:</strong>
                {incomingShares
                  .filter((s) => s.viewer_name)
                  .map((s) => (
                    <div
                      key={s.code}
                      style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}
                    >
                      <span>
                        <strong>{s.viewer_name}</strong> ({s.code}) — {s.status}
                      </span>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button
                          type="button"
                          className="btn-xs primary"
                          onClick={async () => {
                            await api.approveRemoteShareCode(s.code, true, allowShareControl);
                            onShowToast("Partner jóváhagyva.");
                          }}
                        >
                          <Check size={12} /> Engedélyez
                        </button>
                        <button
                          type="button"
                          className="btn-xs danger"
                          onClick={() => api.approveRemoteShareCode(s.code, false)}
                        >
                          Elutasít
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>

          {/* Right Card: Connect with 12-digit code */}
          <form className="drive-detail-card" onSubmit={handleJoinByCode}>
            <h3 style={{ margin: "0 0 6px", display: "flex", alignItems: "center", gap: 8 }}>
              <Monitor size={18} color="#10b981" /> Csatlakozás partner gépéhez
            </h3>
            <div className="muted-sm">
              Írd be a másik SkillPass Space felhasználó által generált 12 számjegyű kódot:
            </div>
            <label className="task-modal-field">
              <span>12 számjegyű támogatási kód</span>
              <input
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(format12Digits(e.target.value))}
                placeholder="XXXX-XXXX-XXXX"
                style={{ fontSize: 20, fontWeight: 700, letterSpacing: "0.08em", textAlign: "center" }}
                maxLength={14}
              />
            </label>
            <button
              type="submit"
              className="btn-primary"
              disabled={joinCodeInput.replace(/\D/g, "").length !== 12}
            >
              <Monitor size={15} /> Csatlakozás kóddal
            </button>
            <div className="muted-sm">
              Ugyanazon fiókkal bejelentkezett saját gépekhez nem kell kód — használd a{" "}
              <strong>Saját gépeim (1 kattintás)</strong> fület!
            </div>
          </form>
        </div>
      )}

      {/* TAB 3: NODEPASS VPS */}
      {tab === "nodepass" && (
        <div className="drive-detail-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h4 style={{ margin: 0, display: "flex", alignItems: "center", gap: 6 }}>
              <Terminal size={15} /> Mentett VPS / SSH / Desktop gépek
            </h4>
            <button
              type="button"
              className="btn-sm primary"
              onClick={() => setShowAdd((v) => !v)}
            >
              <Plus size={13} /> Új gép mentése
            </button>
          </div>

          {showAdd && (
            <form
              className="prj-datasheet-grid"
              style={{ padding: "10px 0" }}
              onSubmit={async (e) => {
                e.preventDefault();
                if (!hostName.trim()) return;
                const saved = await api.upsertRemoteHost({
                  name: hostName.trim(),
                  host_os: hostOs.trim(),
                  endpoint_url: hostEndpoint.trim(),
                  kind: hostKind,
                  unattended_enabled: true,
                  notes: hostNotes.trim(),
                });
                setSavedHosts((prev) => [saved, ...prev]);
                setHostName("");
                setHostEndpoint("");
                setHostNotes("");
                setShowAdd(false);
                onShowToast("Gép elmentve a RemotePass-ba.");
              }}
            >
              <label className="task-modal-field">
                <span>Gép neve *</span>
                <input required value={hostName} onChange={(e) => setHostName(e.target.value)} />
              </label>
              <label className="task-modal-field">
                <span>Rendszer</span>
                <input value={hostOs} onChange={(e) => setHostOs(e.target.value)} />
              </label>
              <label className="task-modal-field">
                <span>Endpoint / IP</span>
                <input value={hostEndpoint} onChange={(e) => setHostEndpoint(e.target.value)} placeholder="10.0.0.5" />
              </label>
              <label className="task-modal-field">
                <span>Típus</span>
                <select
                  value={hostKind}
                  onChange={(e) => setHostKind(e.target.value as "desktop" | "vps" | "ssh")}
                >
                  <option value="desktop">Desktop</option>
                  <option value="vps">VPS</option>
                  <option value="ssh">SSH</option>
                </select>
              </label>
              <div style={{ display: "flex", alignItems: "flex-end" }}>
                <button type="submit" className="btn-primary">
                  Mentés
                </button>
              </div>
            </form>
          )}

          {savedHosts.length === 0 ? (
            <div className="muted-sm">Még nincs kézzel felvett VPS gép.</div>
          ) : (
            <div className="suite-card-list">
              {savedHosts.map((h) => (
                <div key={h.id} className="studio-pillar-box">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong>{h.name}</strong>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={async () => {
                          const updated = await api.rotateRemoteHostPin(h.id);
                          setSavedHosts((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                          onShowToast(`Új PIN: ${updated.access_pin}`);
                        }}
                      >
                        PIN rotálás
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={async () => {
                          await api.deleteRemoteHost(h.id);
                          setSavedHosts((prev) => prev.filter((x) => x.id !== h.id));
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  <div className="muted-sm">
                    {h.host_os} · {h.kind} · {h.endpoint_url || "P2P"} · PIN: {h.access_pin || "—"}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, display: "flex", gap: 12, flexWrap: "wrap" }}>
            {Object.entries(opsChecks).map(([k, v]) => (
              <label key={k} className="modal-check">
                <input
                  type="checkbox"
                  checked={v}
                  onChange={() => setOpsChecks((p) => ({ ...p, [k]: !p[k] }))}
                />
                <span>
                  {v ? <ShieldCheck size={12} color="#10b981" /> : <ShieldAlert size={12} color="#f59e0b" />}{" "}
                  {k}
                </span>
              </label>
            ))}
          </div>

          {eventLog.length > 0 && (
            <div className="muted-sm" style={{ marginTop: 8 }}>
              <CheckCircle2 size={12} /> Napló: {eventLog[0]}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

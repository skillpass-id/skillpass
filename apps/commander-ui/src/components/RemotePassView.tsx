import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import type {
  RemoteDeviceDto,
  RemoteDevicesResponseDto,
  RemoteDisplayInfoDto,
  RemoteShareSessionDto,
  RemoteWallFrameDto,
} from "../types/api";

interface RemotePassViewProps {
  onShowToast: (msg: string) => void;
  currentUserLabel?: string;
}

interface ActiveRemoteTarget {
  peerId: string; // "self_host" or Iroh EndpointId
  name: string;
  os: string;
  transport: string;
  shareCode?: string;
  allowControl: boolean;
}

function format12Digits(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.toLowerCase().startsWith("sp-rem:")) {
    return trimmed;
  }
  const d = raw.replace(/\D/g, "").slice(0, 12);
  const parts: string[] = [];
  for (let i = 0; i < d.length; i += 4) {
    parts.push(d.slice(i, i + 4));
  }
  return parts.join("-");
}

export const RemotePassView: React.FC<RemotePassViewProps> = ({
  onShowToast,
  currentUserLabel = "Operátor",
}) => {
  const [tab, setTab] = useState<"devices" | "share">("devices");
  const [devicesResp, setDevicesResp] = useState<RemoteDevicesResponseDto | null>(null);
  const [activeShares, setActiveShares] = useState<RemoteShareSessionDto[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);

  // Connected session + Multi-monitor state
  const [target, setTarget] = useState<ActiveRemoteTarget | null>(null);
  const [displays, setDisplays] = useState<RemoteDisplayInfoDto[]>([]);
  const [selectedDisplay, setSelectedDisplay] = useState<"all" | number>("all");
  const [wallLayout, setWallLayout] = useState<"grid" | "spatial">("grid");
  const [wallFrames, setWallFrames] = useState<RemoteWallFrameDto[]>([]);
  const [wallLatencyMs, setWallLatencyMs] = useState<number>(0);
  const [wallError, setWallError] = useState<string>("");

  // Single monitor stream state
  const [singleFrameUrl, setSingleFrameUrl] = useState<string>("");
  const [singleError, setSingleError] = useState<string>("");
  const [fps, setFps] = useState<1 | 2 | 4>(2);
  const [maxWidth, setMaxWidth] = useState<1280 | 1920>(1280);
  const [paused, setPaused] = useState(false);

  // Input & Clipboard state
  const [captureKeyboard, setCaptureKeyboard] = useState(false);
  const [remoteText, setRemoteText] = useState("");
  const [clipboardText, setClipboardText] = useState("");
  const [lastInputNote, setLastInputNote] = useState("");

  // 12-digit share / join state
  const [allowControlNew, setAllowControlNew] = useState(true);
  const [joinInput, setJoinInput] = useState("");
  const [joining, setJoining] = useState(false);

  // Manual saved host creation
  const [showAddHost, setShowAddHost] = useState(false);
  const [newHostName, setNewHostName] = useState("");
  const [newHostPeerId, setNewHostPeerId] = useState("");

  const stageRef = useRef<HTMLDivElement | null>(null);
  const screenImgRef = useRef<HTMLImageElement | null>(null);
  const wallBusyRef = useRef(false);
  const scrollThrottleRef = useRef(0);

  const loadAll = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const [devs, shares] = await Promise.all([
        api.listRemoteDevices(),
        api.listActiveRemoteShares(),
      ]);
      setDevicesResp(devs);
      setActiveShares(shares);
    } catch (e) {
      onShowToast(`RemotePass betöltési hiba: ${String(e)}`);
    } finally {
      setLoadingDevices(false);
    }
  }, [onShowToast]);

  useEffect(() => {
    void loadAll();
    const timer = window.setInterval(() => {
      void api.listActiveRemoteShares().then(setActiveShares).catch(() => {});
      void api.listRemoteDevices().then(setDevicesResp).catch(() => {});
    }, 6000);
    return () => window.clearInterval(timer);
  }, [loadAll]);

  const connectTarget = useCallback(
    async (nextTarget: ActiveRemoteTarget, initialDisplays?: RemoteDisplayInfoDto[]) => {
      setTarget(nextTarget);
      setPaused(false);
      setWallError("");
      setSingleError("");
      setWallFrames([]);
      setSingleFrameUrl("");

      try {
        let list = initialDisplays;
        if (!list || list.length === 0) {
          const resp = await api.listRemoteDisplays(nextTarget.peerId, nextTarget.shareCode);
          list = resp.displays || [];
          if (typeof resp.allow_control === "boolean") {
            nextTarget = { ...nextTarget, allowControl: resp.allow_control };
            setTarget(nextTarget);
          }
        }
        setDisplays(list);
        if (list.length > 1) {
          setSelectedDisplay("all");
        } else if (list.length === 1) {
          setSelectedDisplay(list[0].index);
        } else {
          setSelectedDisplay(1);
        }
        onShowToast(
          `Csatlakozva: ${nextTarget.name} (${Math.max(1, list.length)} monitor)`
        );
      } catch (e) {
        setDisplays([]);
        setSelectedDisplay("all");
        setWallError(String(e));
        onShowToast(`Kapcsolódási hiba (${nextTarget.name}): ${String(e)}`);
      }
    },
    [onShowToast]
  );

  const handleOneClickDevice = async (dev: RemoteDeviceDto) => {
    const peerId = dev.kind === "self" ? "self_host" : dev.node_id || dev.id;
    if (!peerId || dev.transport === "sync_only") {
      onShowToast(
        "Ez a gép még régebbi verzión fut, vagy nincs RemotePass Node ID-ja. Frissítsd a SkillPass Space-t a másik gépen, vagy csatlakozz sp-rem:... meghívóval!"
      );
      return;
    }
    await connectTarget({
      peerId,
      name: dev.name,
      os: dev.os,
      transport: dev.transport || dev.kind,
      allowControl: true,
    });
  };

  // Live Multi-Monitor Overview Wall polling (when selectedDisplay === "all")
  useEffect(() => {
    if (!target || selectedDisplay !== "all" || paused) {
      return;
    }
    let cancelled = false;

    const tick = async () => {
      if (cancelled || wallBusyRef.current) return;
      wallBusyRef.current = true;
      try {
        const res = await api.getRemoteScreenWall(target.peerId, 520, target.shareCode);
        if (!cancelled) {
          setWallFrames(res.frames || []);
          setWallLatencyMs(res.total_ms || 0);
          if (res.frames && res.frames.length > 0) {
            setDisplays(res.frames.map((f) => f.display));
          }
          setWallError("");
        }
      } catch (e) {
        if (!cancelled) {
          setWallError(String(e));
        }
      } finally {
        wallBusyRef.current = false;
      }
    };

    void tick();
    const intervalMs = Math.max(450, Math.round(1000 / Math.min(fps, 2)));
    const id = window.setInterval(() => void tick(), intervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [target, selectedDisplay, paused, fps]);

  // Single-Monitor Sequential High-Res Frame Loader
  useEffect(() => {
    if (!target || typeof selectedDisplay !== "number" || paused) {
      return;
    }
    let cancelled = false;
    let timerId: number | null = null;
    const intervalMs = Math.round(1000 / fps);

    const fetchNextFrame = async () => {
      if (cancelled) return;
      const started = performance.now();
      try {
        const url = await api.getRemoteScreenFrameUrl(
          target.peerId,
          selectedDisplay,
          maxWidth,
          target.shareCode
        );
        if (cancelled) return;

        await new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            if (!cancelled) {
              setSingleFrameUrl(url);
              setSingleError("");
            }
            resolve();
          };
          img.onerror = () => {
            if (!cancelled) {
              setSingleError(
                "A monitor képkocka betöltése sikertelen (ellenőrizd a Képernyőfelvétel / P2P kapcsolatot)."
              );
            }
            resolve();
          };
          img.src = url;
        });
      } catch (e) {
        if (!cancelled) {
          setSingleError(String(e));
        }
      }
      if (!cancelled) {
        const elapsed = performance.now() - started;
        const wait = Math.max(60, intervalMs - elapsed);
        timerId = window.setTimeout(() => void fetchNextFrame(), wait);
      }
    };

    void fetchNextFrame();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [target, selectedDisplay, paused, fps, maxWidth]);

  // Spatial bounding box calculation for multi-monitor desk map
  const spatialBounds = useMemo(() => {
    const src = displays.length > 0 ? displays : wallFrames.map((f) => f.display);
    if (src.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const d of src) {
      minX = Math.min(minX, d.x);
      minY = Math.min(minY, d.y);
      maxX = Math.max(maxX, d.x + Math.max(1, d.width));
      maxY = Math.max(maxY, d.y + Math.max(1, d.height));
    }
    const spanW = Math.max(1, maxX - minX);
    const spanH = Math.max(1, maxY - minY);
    return { minX, minY, spanW, spanH, ratio: spanW / spanH };
  }, [displays, wallFrames]);

  const computeImagePct = (e: React.MouseEvent<HTMLImageElement>): { x: number; y: number } | null => {
    const img = screenImgRef.current;
    if (!img) return null;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
    return { x, y };
  };

  const sendPointerAction = async (
    action: "click" | "dblclick" | "rightclick" | "scroll",
    pct: { x: number; y: number },
    deltaY = 0
  ) => {
    if (!target || typeof selectedDisplay !== "number") return;
    if (!target.allowControl) {
      onShowToast("Ez a munkamenet csak megtekintési módban van.");
      return;
    }
    try {
      const res = await api.sendRemoteScreenInput({
        peer: target.peerId,
        code: target.shareCode,
        display_index: selectedDisplay,
        action,
        x_pct: pct.x,
        y_pct: pct.y,
        delta_y: deltaY,
      });
      if (res.detail) setLastInputNote(res.detail);
      if (res.needs_accessibility) {
        onShowToast(
          "A távoli gépen engedélyezni kell a Kisegítő lehetőségek (Accessibility) jogosultságot a vezérléshez."
        );
      }
    } catch (e) {
      setLastInputNote(`Input hiba: ${String(e)}`);
    }
  };

  const handleScreenClick = (e: React.MouseEvent<HTMLImageElement>) => {
    const pct = computeImagePct(e);
    if (!pct) return;
    void sendPointerAction("click", pct);
  };

  const handleScreenDoubleClick = (e: React.MouseEvent<HTMLImageElement>) => {
    const pct = computeImagePct(e);
    if (!pct) return;
    void sendPointerAction("dblclick", pct);
  };

  const handleScreenRightClick = (e: React.MouseEvent<HTMLImageElement>) => {
    e.preventDefault();
    const pct = computeImagePct(e);
    if (!pct) return;
    void sendPointerAction("rightclick", pct);
  };

  const handleScreenWheel = (e: React.WheelEvent<HTMLImageElement>) => {
    const now = Date.now();
    if (now - scrollThrottleRef.current < 90) return;
    scrollThrottleRef.current = now;
    const pct = computeImagePct(e);
    if (!pct) return;
    const dy = Math.max(-12, Math.min(12, Math.round(-e.deltaY / 25)));
    if (dy !== 0) {
      void sendPointerAction("scroll", pct, dy);
    }
  };

  const sendSpecialKey = async (key: string, modifiers: string[] = []) => {
    if (!target) return;
    const disp = typeof selectedDisplay === "number" ? selectedDisplay : 1;
    try {
      const res = await api.sendRemoteScreenInput({
        peer: target.peerId,
        code: target.shareCode,
        display_index: disp,
        action: "key",
        key,
        modifiers,
      });
      setLastInputNote(res.detail || `Billentyű elküldve: ${key}`);
      if (res.needs_accessibility) {
        onShowToast("Accessibility jogosultság kell a billentyűzet vezérléshez!");
      }
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const handleStageKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!captureKeyboard || !target || !target.allowControl) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    e.preventDefault();

    const modifiers: string[] = [];
    if (e.metaKey) modifiers.push("cmd");
    if (e.ctrlKey) modifiers.push("ctrl");
    if (e.altKey) modifiers.push("alt");
    if (e.shiftKey) modifiers.push("shift");

    if (e.key.length === 1 && modifiers.length === 0) {
      const disp = typeof selectedDisplay === "number" ? selectedDisplay : 1;
      void api.sendRemoteScreenInput({
        peer: target.peerId,
        code: target.shareCode,
        display_index: disp,
        action: "text",
        text: e.key,
      });
      return;
    }
    const specialMap: Record<string, string> = {
      Enter: "Enter",
      Escape: "Escape",
      Tab: "Tab",
      " ": "Space",
      Backspace: "Backspace",
      Delete: "Delete",
      ArrowUp: "ArrowUp",
      ArrowDown: "ArrowDown",
      ArrowLeft: "ArrowLeft",
      ArrowRight: "ArrowRight",
    };
    const mapped = specialMap[e.key] || (e.key.length === 1 ? e.key.toLowerCase() : e.key);
    void sendSpecialKey(mapped, modifiers);
  };

  const handleSendText = async () => {
    if (!target || !remoteText.trim()) return;
    const disp = typeof selectedDisplay === "number" ? selectedDisplay : 1;
    try {
      const res = await api.sendRemoteScreenInput({
        peer: target.peerId,
        code: target.shareCode,
        display_index: disp,
        action: "text",
        text: remoteText,
      });
      setLastInputNote(res.detail || "Szöveg elküldve");
      setRemoteText("");
      if (res.needs_accessibility) {
        onShowToast("Accessibility jogosultság szükséges a vezérléshez.");
      }
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const handleCreateShareCode = async () => {
    try {
      const sess = await api.createRemoteShareCode(allowControlNew);
      setActiveShares((prev) => [sess, ...prev.filter((s) => s.code !== sess.code)]);
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(sess.invite_token || sess.code).catch(() => {});
      }
      onShowToast(`12 számjegyű megosztási kód kész: ${sess.code}`);
    } catch (e) {
      onShowToast(`Kód generálási hiba: ${String(e)}`);
    }
  };

  const handleJoinCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinInput.trim()) return;
    setJoining(true);
    try {
      const res = await api.joinRemoteShareCode(joinInput.trim(), currentUserLabel);
      onShowToast(`Csatlakozva a partner gépéhez: ${res.session.host_name}`);
      await connectTarget(
        {
          peerId: res.peer_node_id || res.session.node_id || "self_host",
          name: res.session.host_name,
          os: res.session.host_os,
          transport: res.mode,
          shareCode: res.session.code,
          allowControl: res.session.allow_control,
        },
        res.displays
      );
    } catch (err) {
      onShowToast(`Csatlakozási hiba: ${String(err)}`);
    } finally {
      setJoining(false);
    }
  };

  const handleSaveManualHost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHostName.trim() || !newHostPeerId.trim()) return;
    try {
      await api.upsertRemoteHost({
        name: newHostName.trim(),
        peer_id: newHostPeerId.trim(),
        unattended_enabled: true,
        host_os: "macOS / SkillPass Space",
      });
      setNewHostName("");
      setNewHostPeerId("");
      setShowAddHost(false);
      await loadAll();
      onShowToast("Távoli gép elmentve!");
    } catch (err) {
      onShowToast(`Mentési hiba: ${String(err)}`);
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (stageRef.current) {
        await stageRef.current.requestFullscreen();
      }
    } catch {
      // ignore if fullscreen denied
    }
  };

  const frameByIndex = useMemo(() => {
    const map = new Map<number, RemoteWallFrameDto>();
    for (const f of wallFrames) {
      map.set(f.display.index, f);
    }
    return map;
  }, [wallFrames]);

  const ownCount = devicesResp?.own_devices.length ?? 0;

  return (
    <div className="superapp-shell">
      <div className="superapp-header">
        <div>
          <h2 className="superapp-title">🖥️ RemotePass — Távoli elérés &amp; Többmonitoros fal</h2>
          <p className="superapp-sub">
            Valódi gépközi P2P kapcsolat (LAN + Internet), 1 kattintásos gépelérés és{" "}
            <strong>6+ monitoros élő áttekintő nézet</strong>.
          </p>
        </div>
        <div className="remote-simple-tabs">
          <button
            type="button"
            className={`agent-subtab ${tab === "devices" ? "active" : ""}`}
            onClick={() => setTab("devices")}
          >
            🖥️ Saját gépek ({ownCount})
          </button>
          <button
            type="button"
            className={`agent-subtab ${tab === "share" ? "active" : ""}`}
            onClick={() => setTab("share")}
          >
            🔑 12 számjegyű kód / Meghívó
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void loadAll()}
            disabled={loadingDevices}
          >
            {loadingDevices ? "Keresés..." : "🔄 Frissítés"}
          </button>
        </div>
      </div>

      {/* Host status & macOS permissions strip */}
      {devicesResp && (
        <div className="remote-status-strip">
          <span>
            <strong>Ez a gép:</strong> {devicesResp.self_device.name} (
            {devicesResp.self_display_count ?? 1} monitor)
          </span>
          {devicesResp.self_node_id && (
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              title="Kattints a gép P2P Node ID másolásához"
              onClick={() => {
                void navigator.clipboard?.writeText(devicesResp.self_node_id || "");
                onShowToast("Ennek a gépnek a RemotePass Node ID-ja vágólapra másolva!");
              }}
            >
              🆔 {devicesResp.self_node_id.slice(0, 14)}… (másolás)
            </button>
          )}
          <span
            className={`badge ${devicesResp.has_screen_permission ? "badge-ok" : "badge-warn"}`}
          >
            {devicesResp.has_screen_permission
              ? "✅ Képernyőfelvétel OK"
              : "⚠️ Képernyőfelvétel engedély kell (System Settings)"}
          </span>
          <span
            className={`badge ${devicesResp.has_accessibility_permission ? "badge-ok" : "badge-warn"}`}
          >
            {devicesResp.has_accessibility_permission
              ? "✅ Vezérlés (Accessibility) OK"
              : "⚠️ Accessibility kell a távoli kattintáshoz"}
          </span>
        </div>
      )}

      {/* Active connected remote desktop stage */}
      {target && (
        <div
          ref={stageRef}
          className="remote-viewport-stage"
          tabIndex={0}
          onKeyDown={handleStageKeyDown}
        >
          <div className="remote-viewport-bar">
            <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className="badge badge-ok">● Élő P2P</span>
              <strong>{target.name}</strong>
              <span className="muted" style={{ fontSize: 12 }}>
                {target.os} •{" "}
                {target.transport === "lan"
                  ? "Helyi hálózat (LAN)"
                  : target.transport === "iroh_p2p"
                  ? "Iroh QUIC P2P"
                  : target.transport}{" "}
                • {target.allowControl ? "Vezérlés aktív" : "Csak megtekintés"}
              </span>
              {selectedDisplay === "all" && wallLatencyMs > 0 && (
                <span className="badge">{wallLatencyMs} ms / kör</span>
              )}
            </div>

            <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {selectedDisplay === "all" ? (
                <div className="remote-layout-toggle">
                  <button
                    type="button"
                    className={`btn btn-xs ${wallLayout === "grid" ? "btn-primary" : "btn-ghost"}`}
                    onClick={() => setWallLayout("grid")}
                  >
                    ⊞ Rács ({displays.length || wallFrames.length})
                  </button>
                  <button
                    type="button"
                    className={`btn btn-xs ${wallLayout === "spatial" ? "btn-primary" : "btn-ghost"}`}
                    onClick={() => setWallLayout("spatial")}
                  >
                    🗺️ Valós elrendezés
                  </button>
                </div>
              ) : (
                <>
                  <select
                    className="input input-sm"
                    value={maxWidth}
                    onChange={(e) => setMaxWidth(Number(e.target.value) as 1280 | 1920)}
                    title="Képfelbontás"
                  >
                    <option value={1280}>HD (1280px)</option>
                    <option value={1920}>Full HD (1920px)</option>
                  </select>
                </>
              )}

              <select
                className="input input-sm"
                value={fps}
                onChange={(e) => setFps(Number(e.target.value) as 1 | 2 | 4)}
                title="Frissítési sebesség"
              >
                <option value={1}>1 FPS</option>
                <option value={2}>2 FPS</option>
                <option value={4}>4 FPS</option>
              </select>

              <button
                type="button"
                className={`btn btn-xs ${captureKeyboard ? "btn-primary" : "btn-ghost"}`}
                onClick={() => setCaptureKeyboard((v) => !v)}
              >
                {captureKeyboard ? "⌨️ Billentyűzet AKTÍV" : "⌨️ Billentyűzet"}
              </button>

              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => setPaused((p) => !p)}
              >
                {paused ? "▶ Folytatás" : "⏸ Szünet"}
              </button>

              <button type="button" className="btn btn-xs btn-ghost" onClick={toggleFullscreen}>
                ⛶ Teljes képernyő
              </button>

              <button
                type="button"
                className="btn btn-xs btn-danger"
                onClick={() => {
                  setTarget(null);
                  setDisplays([]);
                  setWallFrames([]);
                }}
              >
                ✕ Bontás
              </button>
            </div>
          </div>

          {/* Monitor Switcher Bar: All Monitors + 1..N */}
          <div className="remote-monitor-bar">
            <button
              type="button"
              className={`remote-monitor-pill ${selectedDisplay === "all" ? "active" : ""}`}
              onClick={() => setSelectedDisplay("all")}
            >
              ⊞ Összes monitor ({displays.length || wallFrames.length || 1})
            </button>
            {(displays.length > 0 ? displays : wallFrames.map((f) => f.display)).map((d) => (
              <button
                key={d.index}
                type="button"
                className={`remote-monitor-pill ${selectedDisplay === d.index ? "active" : ""}`}
                onClick={() => setSelectedDisplay(d.index)}
              >
                🖥️ {d.index}
                {d.is_main ? " (Fő)" : ""} · {d.width}×{d.height}
              </button>
            ))}
          </div>

          {/* Multi-Monitor Wall View */}
          {selectedDisplay === "all" ? (
            <>
              {wallError && (
                <div className="remote-error-banner">
                  ⚠️ Monitorfal hiba: {wallError}
                </div>
              )}

              {wallLayout === "grid" || !spatialBounds ? (
                <div className="remote-wall-grid">
                  {(displays.length > 0 ? displays : wallFrames.map((f) => f.display)).map((d) => {
                    const frame = frameByIndex.get(d.index);
                    return (
                      <button
                        key={d.index}
                        type="button"
                        className="remote-wall-tile"
                        onClick={() => setSelectedDisplay(d.index)}
                        title={`Kattints a(z) ${d.index}. monitor nagyításához és vezérléséhez`}
                      >
                        <div className="remote-wall-tile-head">
                          <span>
                            <strong>Monitor #{d.index}</strong>
                            {d.is_main ? " ★ Fő" : ""}
                          </span>
                          <span className="muted" style={{ fontSize: 11 }}>
                            {d.width}×{d.height}
                            {frame?.capture_ms ? ` · ${frame.capture_ms}ms` : ""}
                          </span>
                        </div>
                        <div className="remote-wall-thumb-wrap">
                          {frame?.data_url ? (
                            <img src={frame.data_url} alt={`Monitor ${d.index}`} />
                          ) : (
                            <div className="remote-wall-placeholder">
                              {frame?.error || "Képkocka betöltése…"}
                            </div>
                          )}
                        </div>
                        <div className="remote-wall-tile-foot">
                          Kattints a részletes nézethez és vezérléshez →
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="remote-spatial-outer">
                  <div
                    className="remote-spatial-stage"
                    style={{
                      aspectRatio: `${Math.max(1.2, Math.min(4.8, spatialBounds.ratio))}`,
                    }}
                  >
                    {(displays.length > 0 ? displays : wallFrames.map((f) => f.display)).map(
                      (d) => {
                        const frame = frameByIndex.get(d.index);
                        const leftPct =
                          ((d.x - spatialBounds.minX) / spatialBounds.spanW) * 100;
                        const topPct =
                          ((d.y - spatialBounds.minY) / spatialBounds.spanH) * 100;
                        const widthPct = (Math.max(1, d.width) / spatialBounds.spanW) * 100;
                        const heightPct = (Math.max(1, d.height) / spatialBounds.spanH) * 100;
                        return (
                          <button
                            key={d.index}
                            type="button"
                            className="remote-spatial-tile"
                            style={{
                              left: `${leftPct}%`,
                              top: `${topPct}%`,
                              width: `${widthPct}%`,
                              height: `${heightPct}%`,
                            }}
                            onClick={() => setSelectedDisplay(d.index)}
                            title={`Monitor #${d.index} (${d.width}×${d.height})`}
                          >
                            <span className="remote-spatial-badge">
                              #{d.index} {d.is_main ? "★" : ""}
                            </span>
                            {frame?.data_url ? (
                              <img src={frame.data_url} alt={`Monitor ${d.index}`} />
                            ) : (
                              <div className="remote-wall-placeholder">#{d.index}</div>
                            )}
                          </button>
                        );
                      }
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Single-Monitor Detailed View & Full Input Control */
            <>
              <div className="remote-screen-canvas">
                {singleFrameUrl ? (
                  <img
                    ref={screenImgRef}
                    src={singleFrameUrl}
                    alt={`${target.name} Monitor #${selectedDisplay}`}
                    onClick={handleScreenClick}
                    onDoubleClick={handleScreenDoubleClick}
                    onContextMenu={handleScreenRightClick}
                    onWheel={handleScreenWheel}
                    draggable={false}
                    style={{
                      width: "100%",
                      maxHeight: "64vh",
                      objectFit: "contain",
                      cursor: target.allowControl ? "crosshair" : "default",
                      userSelect: "none",
                    }}
                  />
                ) : (
                  <div style={{ color: "#94a3b8", padding: 36, textAlign: "center" }}>
                    {singleError || `Monitor #${selectedDisplay} élő képkép betöltése…`}
                  </div>
                )}
              </div>

              {singleError && singleFrameUrl && (
                <div className="remote-error-banner">⚠️ {singleError}</div>
              )}

              <div className="remote-input-bar">
                {displays.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => setSelectedDisplay("all")}
                  >
                    ⊞ Összes monitor ({displays.length})
                  </button>
                )}
                <input
                  className="input input-sm"
                  style={{ flex: 1, minWidth: 180 }}
                  placeholder="Gépelés küldése a távoli gépre..."
                  value={remoteText}
                  onChange={(e) => setRemoteText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSendText();
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => void handleSendText()}
                >
                  Küldés
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => void sendSpecialKey("Return")}
                >
                  ↵ Enter
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => void sendSpecialKey("Escape")}
                >
                  Esc
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => void sendSpecialKey("Tab")}
                >
                  Tab
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => void sendSpecialKey("c", ["cmd"])}
                >
                  ⌘C
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => void sendSpecialKey("v", ["cmd"])}
                >
                  ⌘V
                </button>
                <div className="row" style={{ gap: 4, alignItems: "center" }}>
                  <input
                    className="input input-sm"
                    style={{ width: 150 }}
                    placeholder="Vágólap küldése..."
                    value={clipboardText}
                    onChange={(e) => setClipboardText(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={async () => {
                      if (!clipboardText) return;
                      await api.pushRemoteClipboard(target.peerId, clipboardText, target.shareCode);
                      onShowToast("Vágólap elküldve a távoli gépnek!");
                    }}
                  >
                    📋 Küldés
                  </button>
                </div>
                {lastInputNote && (
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    {lastInputNote}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Own Machines (1-Click) OR 12-Digit Code Sharing */}
      {tab === "devices" ? (
        <div className="superapp-card">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <h3 style={{ margin: 0 }}>Saját bejelentkezett gépeim (1 kattintás)</h3>
              <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
                Automatikus felderítés a helyi hálózaton (UDP Beacon + mDNS) és szinkronizált
                SkillPass Space mappán keresztül (Iroh QUIC P2P).
              </p>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowAddHost((v) => !v)}
            >
              {showAddHost ? "Bezárás" : "+ Gép felvétele Node ID-val"}
            </button>
          </div>

          {showAddHost && (
            <form
              onSubmit={handleSaveManualHost}
              className="row"
              style={{ gap: 8, marginTop: 10, flexWrap: "wrap" }}
            >
              <input
                className="input input-sm"
                style={{ minWidth: 160 }}
                placeholder="Gép neve (pl. Irodai Mac Studio)"
                value={newHostName}
                onChange={(e) => setNewHostName(e.target.value)}
              />
              <input
                className="input input-sm"
                style={{ flex: 1, minWidth: 260 }}
                placeholder="Távoli gép RemotePass Node ID (lásd felül: 🆔 ...)"
                value={newHostPeerId}
                onChange={(e) => setNewHostPeerId(e.target.value)}
              />
              <button type="submit" className="btn btn-sm btn-primary">
                Mentés
              </button>
            </form>
          )}

          <div className="remote-device-list" style={{ marginTop: 12 }}>
            {(devicesResp?.own_devices || []).map((dev) => (
              <div key={dev.id} className="remote-device-card">
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{dev.name}</div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {dev.os} • {dev.account_label}
                    </div>
                  </div>
                  <span className={`badge ${dev.online ? "badge-ok" : ""}`}>
                    {dev.online ? "Online" : "Offline"}
                  </span>
                </div>

                <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <span className="badge">
                    🖥️ {dev.display_count ?? 1} monitor
                  </span>
                  <span className="badge">
                    {dev.transport === "lan"
                      ? "📡 LAN P2P"
                      : dev.transport === "iroh_p2p"
                      ? "🌐 Iroh P2P"
                      : dev.transport === "local"
                      ? "🏠 Ez a gép"
                      : dev.kind}
                  </span>
                </div>

                <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    {dev.endpoint || dev.room_id}
                  </span>
                  <button
                    type="button"
                    className={`btn btn-sm ${
                      target?.peerId === (dev.kind === "self" ? "self_host" : dev.node_id || dev.id)
                        ? "btn-primary"
                        : "btn-ghost"
                    }`}
                    disabled={!dev.can_one_click && dev.kind !== "self"}
                    onClick={() => void handleOneClickDevice(dev)}
                  >
                    {dev.can_one_click
                      ? target?.peerId === (dev.kind === "self" ? "self_host" : dev.node_id || dev.id)
                        ? "● Aktív"
                        : "⚡ Csatlakozás"
                      : "Kód szükséges"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="remote-grid">
          <div className="superapp-card">
            <h3 style={{ marginTop: 0 }}>Képernyő megosztása — 12 számjegyű kód</h3>
            <p className="muted" style={{ fontSize: 12.5 }}>
              Helyi hálózaton elég a 12 számjegyű kód; más hálózatból (interneten át) használd az{" "}
              <code>sp-rem:...</code> meghívót.
            </p>
            <label className="row" style={{ gap: 8, alignItems: "center", marginBottom: 10 }}>
              <input
                type="checkbox"
                checked={allowControlNew}
                onChange={(e) => setAllowControlNew(e.target.checked)}
              />
              <span>Egér és billentyűzet vezérlés engedélyezése a partnernek</span>
            </label>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleCreateShareCode()}
            >
              🔑 Új 12 számjegyű kód létrehozása
            </button>

            {activeShares.length > 0 && (
              <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
                {activeShares.map((s) => (
                  <div key={s.code} className="remote-code-box">
                    <div className="remote-code-digits">{s.code}</div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      Állapot: <strong>{s.status}</strong> •{" "}
                      {s.allow_control ? "Teljes vezérlés" : "Csak nézet"} •{" "}
                      {s.display_count ?? 1} monitor
                      {s.viewer_name ? ` • Partner: ${s.viewer_name}` : ""}
                    </div>
                    <div className="row" style={{ gap: 6, justifyContent: "center", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost"
                        onClick={() => {
                          void navigator.clipboard?.writeText(s.code);
                          onShowToast(`12 számjegyű kód másolva: ${s.code}`);
                        }}
                      >
                        📋 Kód másolása
                      </button>
                      {s.invite_token && (
                        <button
                          type="button"
                          className="btn btn-xs btn-primary"
                          onClick={() => {
                            void navigator.clipboard?.writeText(s.invite_token || "");
                            onShowToast("Internetes meghívó (sp-rem:...) másolva!");
                          }}
                        >
                          🌐 Internetes meghívó másolása
                        </button>
                      )}
                      {s.status !== "active" && (
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost"
                          onClick={() =>
                            void api.approveRemoteShareCode(s.code, true).then(loadAll)
                          }
                        >
                          ✅ Jóváhagyás
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-xs btn-danger"
                        onClick={() => void api.endRemoteShareCode(s.code).then(loadAll)}
                      >
                        Leállítás
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="superapp-card">
            <h3 style={{ marginTop: 0 }}>Csatlakozás másik géphez</h3>
            <p className="muted" style={{ fontSize: 12.5 }}>
              Add meg a partner 12 számjegyű kódját (pl. <code>4829-1034-9912</code>) vagy az{" "}
              <code>sp-rem:...</code> internetes meghívót.
            </p>
            <form onSubmit={handleJoinCode} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <input
                className="input"
                placeholder="12 számjegyű kód vagy sp-rem:..."
                value={joinInput}
                onChange={(e) => setJoinInput(format12Digits(e.target.value))}
              />
              <button type="submit" className="btn btn-primary" disabled={joining}>
                {joining ? "Kapcsolódás P2P-n..." : "🚀 Csatlakozás a géphez"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

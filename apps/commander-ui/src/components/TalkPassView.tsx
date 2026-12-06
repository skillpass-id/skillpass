import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquare,
  Download,
  Eraser,
  FileText,
  FolderKanban,
  FolderOpen,
  Languages,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  Paperclip,
  PenTool,
  Plus,
  Send,
  Square,
  Users,
  Video,
  VideoOff,
} from "lucide-react";
import { api, connectSignalSocket } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  ContactDto,
  ProjectDto,
  TalkChannelDto,
  TalkMessageDto,
  TalkWhiteboardStroke,
} from "../types/api";

interface TalkPassViewProps {
  onOpenProjectPass?: (projectId?: string) => void;
  onOpenUriInFilePass: (uri: string) => void;
  onShowToast: (msg: string) => void;
  currentUserLabel?: string;
  activeLocalUri?: string;
  initialChannelId?: string | null;
}

const WB_COLORS = ["#1e293b", "#2563eb", "#dc2626", "#16a34a", "#d97706", "#9333ea"];

function simpleTranslateSubtitle(text: string, targetLang: string): string {
  if (!text.trim() || targetLang === "off") return "";
  const prefix: Record<string, string> = {
    en: "[EN felirat]",
    de: "[DE Untertitel]",
    hu: "[HU felirat]",
    es: "[ES subtítulo]",
    fr: "[FR sous-titre]",
  };
  return `${prefix[targetLang] || `[${targetLang.toUpperCase()}]`} ${text}`;
}

export const TalkPassView: React.FC<TalkPassViewProps> = ({
  onOpenProjectPass,
  onOpenUriInFilePass,
  onShowToast,
  currentUserLabel = "Én",
  activeLocalUri,
  initialChannelId,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [channels, setChannels] = useState<TalkChannelDto[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [messages, setMessages] = useState<TalkMessageDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [tab, setTab] = useState<"chat" | "notes" | "whiteboard" | "files">("chat");

  // Composer & New room
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [newChnName, setNewChnName] = useState("");
  const [newChnTopic, setNewChnTopic] = useState("");
  const [msgInput, setMsgInput] = useState("");
  const [speakerName, setSpeakerName] = useState(currentUserLabel);
  const [attachUri, setAttachUri] = useState("");
  const [attachName, setAttachName] = useState("");
  const [subtitleLang, setSubtitleLang] = useState("en");
  const [liveSubtitle, setLiveSubtitle] = useState("");

  // Notes editor
  const [notesDraft, setNotesDraft] = useState("");
  const [notesDirty, setNotesDirty] = useState(false);

  // Media / Speech / Recording states
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [screenOn, setScreenOn] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [recording, setRecording] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const signalRef = useRef<{ send: (p: Record<string, unknown>) => void; close: () => void } | null>(
    null
  );

  // Whiteboard state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [wbTool, setWbTool] = useState<"pen" | "line" | "rect">("pen");
  const [wbColor, setWbColor] = useState(WB_COLORS[1]);
  const [wbSize, setWbSize] = useState(3);
  const [strokes, setStrokes] = useState<TalkWhiteboardStroke[]>([]);
  const drawingStrokeRef = useRef<TalkWhiteboardStroke | null>(null);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === selectedId) || null,
    [channels, selectedId]
  );

  const loadChannels = useCallback(async () => {
    try {
      const [chns, prjs, cnts] = await Promise.all([
        api.listTalkChannels(),
        api.listProjects().catch(() => []),
        api.listContacts().catch(() => []),
      ]);
      setChannels(chns);
      setProjects(prjs);
      setContacts(cnts);
      if (initialChannelId && chns.some((c) => c.id === initialChannelId)) {
        setSelectedId(initialChannelId);
      } else if (chns.length > 0 && (!selectedId || !chns.some((c) => c.id === selectedId))) {
        setSelectedId(chns[0].id);
      }
    } catch (e) {
      onShowToast(String(e));
    }
  }, [initialChannelId, onShowToast, selectedId]);

  useEffect(() => {
    loadChannels();
  }, [loadChannels]);

  useEffect(() => {
    if (!activeChannel) return;
    setNotesDraft(activeChannel.meeting_notes || "");
    setNotesDirty(false);
    setStrokes(activeChannel.whiteboard_strokes || []);
    api
      .listTalkMessages(activeChannel.id)
      .then(setMessages)
      .catch(() => setMessages([]));

    let active = true;
    connectSignalSocket(`talk:${activeChannel.id}`, currentUserLabel, (env) => {
      if (!active) return;
      if (env.type === "talk_message" && env.payload) {
        const incoming = env.payload as TalkMessageDto;
        setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
      } else if (env.type === "wb_stroke" && env.stroke && env.peer !== currentUserLabel) {
        setStrokes((prev) => [...prev, env.stroke as TalkWhiteboardStroke]);
      } else if (env.type === "wb_clear" && env.peer !== currentUserLabel) {
        setStrokes([]);
      }
    }).then((sock) => {
      if (!active) {
        sock.close();
        return;
      }
      signalRef.current = sock;
    });

    return () => {
      active = false;
      signalRef.current?.close();
      signalRef.current = null;
    };
  }, [activeChannel?.id, currentUserLabel]);

  // Repaint whiteboard canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const drawList = drawingStrokeRef.current ? [...strokes, drawingStrokeRef.current] : strokes;
    for (const s of drawList) {
      if (s.points.length === 0) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.size;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      if (s.tool === "pen") {
        ctx.moveTo(s.points[0].x, s.points[0].y);
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i].x, s.points[i].y);
        }
        ctx.stroke();
      } else if (s.tool === "line" && s.points.length >= 2) {
        const a = s.points[0];
        const b = s.points[s.points.length - 1];
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      } else if (s.tool === "rect" && s.points.length >= 2) {
        const a = s.points[0];
        const b = s.points[s.points.length - 1];
        ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
      }
    }
  }, [strokes, tab]);

  const sendTalkMessage = async (
    bodyText: string,
    kind: "text" | "transcript" | "file" = "text"
  ) => {
    if (!activeChannel) return;
    if (!bodyText.trim() && !attachUri.trim()) return;
    const translated = simpleTranslateSubtitle(bodyText, subtitleLang);
    if (translated) setLiveSubtitle(`${speakerName}: ${translated}`);
    try {
      const msg = await api.createTalkMessage(activeChannel.id, {
        sender: speakerName.trim() || currentUserLabel,
        kind,
        body: bodyText.trim() || attachName || attachUri,
        translated_body: translated,
        lang: isHu ? "hu" : "en",
        attachment_uri: attachUri.trim(),
        attachment_name: attachName.trim(),
      });
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      setMsgInput("");
      setAttachUri("");
      setAttachName("");
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const handleToggleMicOrCam = async (wantMic: boolean, wantCam: boolean) => {
    try {
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
      if (!wantMic && !wantCam) {
        setMicOn(false);
        setCamOn(false);
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        onShowToast(isHu ? "A böngésző/WebView nem támogatja a kamerát/mikrofont." : "Media devices unavailable.");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: wantMic,
        video: wantCam,
      });
      mediaStreamRef.current = stream;
      setMicOn(wantMic);
      setCamOn(wantCam);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleToggleScreen = async () => {
    try {
      if (screenOn) {
        screenStreamRef.current?.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
        setScreenOn(false);
        return;
      }
      if (!navigator.mediaDevices?.getDisplayMedia) {
        onShowToast(isHu ? "Képernyőmegosztás ezen az eszközön nem elérhető." : "Screen share not available.");
        return;
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      screenStreamRef.current = stream;
      setScreenOn(true);
      if (screenVideoRef.current) {
        screenVideoRef.current.srcObject = stream;
      }
      stream.getVideoTracks()[0]?.addEventListener("ended", () => setScreenOn(false));
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleToggleTranscript = () => {
    if (transcribing) {
      speechRecRef.current?.stop();
      speechRecRef.current = null;
      setTranscribing(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      onShowToast(
        isHu
          ? "Élő beszédfelismerés nincs ebben a WebView-ban — használhatod a kézi átirat-beküldést alul!"
          : "Web SpeechRecognition unavailable in this WebView — use manual transcript entry."
      );
      return;
    }
    const rec = new Rec();
    rec.lang = isHu ? "hu-HU" : "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      const idx = ev.results.length - 1;
      if (idx < 0) return;
      const item = ev.results[idx];
      const text = item[0]?.transcript?.trim() || "";
      if (item.isFinal && text) {
        sendTalkMessage(text, "transcript");
      } else if (text) {
        setLiveSubtitle(`${speakerName}: ${text}`);
      }
    };
    rec.onerror = () => setTranscribing(false);
    rec.onend = () => setTranscribing(false);
    rec.start();
    speechRecRef.current = rec;
    setTranscribing(true);
  };

  const handleToggleRecord = () => {
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    const activeStream = screenStreamRef.current || mediaStreamRef.current;
    if (!activeStream || typeof MediaRecorder === "undefined") {
      onShowToast(
        isHu
          ? "Felvételhez előbb kapcsold be a mikrofont, kamerát vagy képernyőmegosztást."
          : "Enable mic, camera or screen share before recording."
      );
      return;
    }
    recordedChunksRef.current = [];
    const rec = new MediaRecorder(activeStream);
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
    };
    rec.onstop = () => {
      const blob = new Blob(recordedChunksRef.current, { type: "video/webm" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `talkpass-${activeChannel?.name || "meeting"}-${Date.now()}.webm`;
      a.click();
      URL.revokeObjectURL(url);
      onShowToast(isHu ? "Beszélgetés felvétele letöltve (.webm)." : "Recording saved (.webm).");
    };
    rec.start();
    recorderRef.current = rec;
    setRecording(true);
  };

  const handleConvert = async (target: "project" | "task") => {
    if (!activeChannel) return;
    try {
      const res = await api.convertTalkChannel(activeChannel.id, {
        target,
        project_id: activeChannel.project_id || projects[0]?.id,
      });
      onShowToast(
        target === "project"
          ? isHu
            ? `Új projekt létrehozva: ${res.project?.name || ""}`
            : `Project created: ${res.project?.name || ""}`
          : isHu
            ? `Feladat létrehozva: ${res.task?.title || ""}`
            : `Task created: ${res.task?.title || ""}`
      );
      onOpenProjectPass?.(res.project?.id || res.task?.project_id);
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleExportNotes = () => {
    if (!activeChannel) return;
    const transcriptMd = messages
      .map((m) => `- **${m.sender}** [${m.kind}]: ${m.body}`)
      .join("\n");
    const full = `# ${activeChannel.name}\n\n${notesDraft}\n\n## Átirat & Üzenetek\n${transcriptMd}\n`;
    const blob = new Blob([full], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeChannel.name.replace(/\s+/g, "_")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const canvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  const saveWhiteboard = async (nextStrokes: TalkWhiteboardStroke[]) => {
    if (!activeChannel) return;
    setStrokes(nextStrokes);
    try {
      await api.updateTalkChannel(activeChannel.id, { whiteboard_strokes: nextStrokes });
    } catch {
      // non-fatal
    }
  };

  const linkedProject = projects.find((p) => p.id === activeChannel?.project_id);
  const sharedFiles = messages.filter((m) => m.attachment_uri);

  return (
    <div className="superapp-split">
      <aside className="superapp-sidebar">
        <div className="superapp-side-head">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <MessageSquare size={18} color="#7c3aed" />
            <strong>TalkPass</strong>
          </div>
          <button
            type="button"
            className="btn-sm primary"
            onClick={() => setShowNewChannel((v) => !v)}
          >
            <Plus size={14} />
            <span>{isHu ? "Szoba" : "Room"}</span>
          </button>
        </div>

        {showNewChannel && (
          <form
            className="superapp-inline-form"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newChnName.trim()) return;
              const ch = await api.createTalkChannel({
                name: newChnName.trim(),
                topic: newChnTopic.trim(),
                participants: [currentUserLabel],
              });
              setChannels((prev) => [ch, ...prev]);
              setSelectedId(ch.id);
              setNewChnName("");
              setNewChnTopic("");
              setShowNewChannel(false);
            }}
          >
            <input
              required
              value={newChnName}
              onChange={(e) => setNewChnName(e.target.value)}
              placeholder={isHu ? "Szoba / meeting neve..." : "Channel or meeting name..."}
            />
            <input
              value={newChnTopic}
              onChange={(e) => setNewChnTopic(e.target.value)}
              placeholder={isHu ? "Téma..." : "Topic..."}
            />
            <button type="submit" className="btn-sm primary">
              {isHu ? "Létrehozás" : "Create"}
            </button>
          </form>
        )}

        <div className="superapp-list">
          {channels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className={`superapp-list-item ${ch.id === selectedId ? "active" : ""}`}
              onClick={() => setSelectedId(ch.id)}
            >
              <strong className="truncate">{ch.name}</strong>
              {ch.topic && <span className="muted-sm truncate">{ch.topic}</span>}
            </button>
          ))}
        </div>

        <div className="talk-participants-box">
          <div className="talk-subhead">
            <Users size={13} />
            <span>{isHu ? "Résztvevők & Névjegyek" : "Participants & Contacts"}</span>
          </div>
          <div className="talk-part-chips">
            {activeChannel?.participants.map((p) => (
              <button
                key={p}
                type="button"
                className={`pill-badge btn-pill ${speakerName === p ? "warn" : ""}`}
                onClick={() => setSpeakerName(p)}
                title={isHu ? "Aktív beszélő váltása" : "Switch active speaker"}
              >
                {p}
              </button>
            ))}
            {contacts.slice(0, 6).map((c) => (
              <button
                key={c.id}
                type="button"
                className="pill-badge btn-pill"
                onClick={async () => {
                  if (!activeChannel || activeChannel.participants.includes(c.name)) return;
                  const upd = await api.updateTalkChannel(activeChannel.id, {
                    participants: [...activeChannel.participants, c.name],
                  });
                  setChannels((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                }}
              >
                + {c.name}
              </button>
            ))}
          </div>
        </div>
      </aside>

      <section className="superapp-main">
        {!activeChannel ? (
          <div className="superapp-empty">
            <MessageSquare size={36} />
            <p>{isHu ? "Válassz vagy hozz létre egy szobát." : "Select or create a room."}</p>
          </div>
        ) : (
          <>
            <div className="superapp-header">
              <div>
                <h2>{activeChannel.name}</h2>
                <div className="muted-sm">{activeChannel.topic || "TalkPass Csapatmunka"}</div>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => handleConvert("project")}
                  title={isHu ? "Konvertálás új ProjectPass projektté" : "Convert to Project"}
                >
                  <FolderKanban size={13} />
                  <span>{isHu ? "→ Projekt" : "→ Project"}</span>
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => handleConvert("task")}
                  title={isHu ? "Konvertálás feladattá" : "Convert to Task"}
                >
                  <CheckSquare size={13} />
                  <span>{isHu ? "→ Feladat" : "→ Task"}</span>
                </button>
                <div className="seg-group">
                  <button
                    type="button"
                    className={`seg-btn ${tab === "chat" ? "active" : ""}`}
                    onClick={() => setTab("chat")}
                  >
                    Chat & Hívás
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${tab === "notes" ? "active" : ""}`}
                    onClick={() => setTab("notes")}
                  >
                    Jegyzet & Átirat
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${tab === "whiteboard" ? "active" : ""}`}
                    onClick={() => setTab("whiteboard")}
                  >
                    Whiteboard
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${tab === "files" ? "active" : ""}`}
                    onClick={() => setTab("files")}
                  >
                    Projekt & Fájlok ({sharedFiles.length})
                  </button>
                </div>
              </div>
            </div>

            {tab === "chat" && (
              <div className="talk-chat-layout">
                <div className="talk-call-bar">
                  <button
                    type="button"
                    className={`btn-sm ${micOn ? "primary" : ""}`}
                    onClick={() => handleToggleMicOrCam(!micOn, camOn)}
                  >
                    {micOn ? <Mic size={14} /> : <MicOff size={14} />}
                    <span>{micOn ? "Mikrofon BE" : "Mikrofon"}</span>
                  </button>
                  <button
                    type="button"
                    className={`btn-sm ${camOn ? "primary" : ""}`}
                    onClick={() => handleToggleMicOrCam(micOn, !camOn)}
                  >
                    {camOn ? <Video size={14} /> : <VideoOff size={14} />}
                    <span>{camOn ? "Kamera BE" : "Kamera"}</span>
                  </button>
                  <button
                    type="button"
                    className={`btn-sm ${screenOn ? "primary" : ""}`}
                    onClick={handleToggleScreen}
                  >
                    <MonitorUp size={14} />
                    <span>{screenOn ? "Képernyő aktív" : "Képernyőmegosztás"}</span>
                  </button>
                  <button
                    type="button"
                    className={`btn-sm ${transcribing ? "primary" : ""}`}
                    onClick={handleToggleTranscript}
                  >
                    <Mic size={14} />
                    <span>{transcribing ? "Átírás fut…" : "Hangátírás"}</span>
                  </button>
                  <button
                    type="button"
                    className={`btn-sm ${recording ? "danger" : ""}`}
                    onClick={handleToggleRecord}
                  >
                    <Square size={13} />
                    <span>{recording ? "Felvétel STOP" : "Felvétel"}</span>
                  </button>
                  <label className="talk-sub-select">
                    <Languages size={13} />
                    <select
                      className="lang-select"
                      value={subtitleLang}
                      onChange={(e) => setSubtitleLang(e.target.value)}
                    >
                      <option value="en">Felirat: EN</option>
                      <option value="de">Felirat: DE</option>
                      <option value="hu">Felirat: HU</option>
                      <option value="es">Felirat: ES</option>
                      <option value="off">Felirat ki</option>
                    </select>
                  </label>
                </div>

                {(camOn || screenOn) && (
                  <div className="talk-media-stage">
                    {camOn && <video ref={localVideoRef} autoPlay muted playsInline />}
                    {screenOn && <video ref={screenVideoRef} autoPlay muted playsInline />}
                  </div>
                )}

                {liveSubtitle && (
                  <div className="talk-subtitle-bar">
                    <Languages size={14} />
                    <span>{liveSubtitle}</span>
                  </div>
                )}

                <div className="talk-messages-scroll">
                  {messages.length === 0 ? (
                    <div className="muted-sm" style={{ padding: 16 }}>
                      {isHu
                        ? "Indíts beszélgetést, ossz meg egy fájlt vagy kapcsold be az élő hangátírást!"
                        : "Start chatting, share a file, or toggle live transcription!"}
                    </div>
                  ) : (
                    messages.map((m) => (
                      <div key={m.id} className={`talk-msg ${m.kind}`}>
                        <div className="talk-msg-meta">
                          <strong>{m.sender}</strong>
                          <span className="pill-badge">{m.kind}</span>
                          <span className="muted-sm">
                            {new Date(m.created_at_ms).toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="talk-msg-body">{m.body}</div>
                        {m.translated_body && (
                          <div className="talk-msg-tr">{m.translated_body}</div>
                        )}
                        {m.attachment_uri && (
                          <button
                            type="button"
                            className="btn-xs"
                            style={{ marginTop: 4 }}
                            onClick={() => onOpenUriInFilePass(m.attachment_uri)}
                          >
                            <Paperclip size={11} />{" "}
                            {m.attachment_name || m.attachment_uri}
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <form
                  className="talk-composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    sendTalkMessage(msgInput, attachUri ? "file" : "text");
                  }}
                >
                  <select
                    className="lang-select"
                    value={speakerName}
                    onChange={(e) => setSpeakerName(e.target.value)}
                    title={isHu ? "Beszélő" : "Speaker"}
                  >
                    <option value={currentUserLabel}>{currentUserLabel}</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <input
                    value={msgInput}
                    onChange={(e) => setMsgInput(e.target.value)}
                    placeholder={
                      isHu
                        ? "Üzenet vagy hangátirat sor írása..."
                        : "Write a message or transcript note..."
                    }
                    style={{ flex: 1 }}
                  />
                  {activeLocalUri && (
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => {
                        setAttachUri(activeLocalUri);
                        setAttachName(activeLocalUri.split("/").pop() || "Mappa");
                      }}
                      title={isHu ? "Aktív FilePass mappa csatolása" : "Attach current FilePass path"}
                    >
                      <Paperclip size={14} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => sendTalkMessage(msgInput, "transcript")}
                    title={isHu ? "Küldés beszélőkhöz kötött hangátiratként" : "Save as speaker transcript"}
                  >
                    <Mic size={14} />
                  </button>
                  <button type="submit" className="btn-sm primary">
                    <Send size={14} />
                  </button>
                </form>
                {attachUri && (
                  <div className="muted-sm" style={{ padding: "2px 4px" }}>
                    Csatolmány készen: <code>{attachUri}</code>
                  </div>
                )}
              </div>
            )}

            {tab === "notes" && (
              <div className="talk-notes-panel">
                <div className="talk-notes-toolbar">
                  <strong>{isHu ? "Közös megbeszélés-jegyzet (Markdown)" : "Shared Meeting Notes"}</strong>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={handleExportNotes}
                    >
                      <Download size={14} />
                      <span>Export .md</span>
                    </button>
                    <button
                      type="button"
                      className="btn-sm primary"
                      disabled={!notesDirty}
                      onClick={async () => {
                        const upd = await api.updateTalkChannel(activeChannel.id, {
                          meeting_notes: notesDraft,
                        });
                        setChannels((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                        setNotesDirty(false);
                        onShowToast(isHu ? "Jegyzet mentve." : "Notes saved.");
                      }}
                    >
                      {isHu ? "Mentés" : "Save Notes"}
                    </button>
                  </div>
                </div>
                <textarea
                  rows={10}
                  value={notesDraft}
                  onChange={(e) => {
                    setNotesDraft(e.target.value);
                    setNotesDirty(true);
                  }}
                />
                <strong style={{ marginTop: 8 }}>
                  {isHu ? "Beszélőkhöz kötött átirat & elhangzottak" : "Speaker-tagged Transcript Log"}
                </strong>
                <div className="talk-transcript-box">
                  {messages.map((m) => (
                    <div key={m.id} className="talk-transcript-row">
                      <strong>{m.sender}:</strong> <span>{m.body}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === "whiteboard" && (
              <div className="talk-wb-panel">
                <div className="talk-wb-toolbar">
                  <div className="seg-group">
                    <button
                      type="button"
                      className={`seg-btn ${wbTool === "pen" ? "active" : ""}`}
                      onClick={() => setWbTool("pen")}
                    >
                      <PenTool size={13} /> Toll
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${wbTool === "line" ? "active" : ""}`}
                      onClick={() => setWbTool("line")}
                    >
                      Vonal
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${wbTool === "rect" ? "active" : ""}`}
                      onClick={() => setWbTool("rect")}
                    >
                      Téglalap
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                    {WB_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setWbColor(c)}
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: "50%",
                          background: c,
                          border: wbColor === c ? "2px solid var(--text)" : "none",
                          cursor: "pointer",
                        }}
                      />
                    ))}
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    value={wbSize}
                    onChange={(e) => setWbSize(Number(e.target.value))}
                  />
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => {
                      const next = strokes.slice(0, -1);
                      saveWhiteboard(next);
                    }}
                  >
                    Visszavonás
                  </button>
                  <button
                    type="button"
                    className="btn-sm danger"
                    onClick={() => {
                      saveWhiteboard([]);
                      signalRef.current?.send({ type: "wb_clear" });
                    }}
                  >
                    <Eraser size={13} /> Törlés
                  </button>
                  <button
                    type="button"
                    className="btn-sm primary"
                    onClick={() => {
                      const url = canvasRef.current?.toDataURL("image/png");
                      if (!url) return;
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `whiteboard-${activeChannel.name}.png`;
                      a.click();
                    }}
                  >
                    <Download size={13} /> PNG
                  </button>
                </div>
                <canvas
                  ref={canvasRef}
                  width={960}
                  height={480}
                  className="talk-wb-canvas"
                  onPointerDown={(e) => {
                    const pt = canvasCoords(e);
                    drawingStrokeRef.current = {
                      id: `st_${Date.now()}`,
                      tool: wbTool,
                      color: wbColor,
                      size: wbSize,
                      points: [pt],
                      author: currentUserLabel,
                    };
                  }}
                  onPointerMove={(e) => {
                    if (!drawingStrokeRef.current) return;
                    drawingStrokeRef.current.points.push(canvasCoords(e));
                    setStrokes((prev) => [...prev]);
                  }}
                  onPointerUp={() => {
                    const finished = drawingStrokeRef.current;
                    drawingStrokeRef.current = null;
                    if (!finished) return;
                    const next = [...strokes, finished];
                    saveWhiteboard(next);
                    signalRef.current?.send({ type: "wb_stroke", stroke: finished });
                  }}
                />
              </div>
            )}

            {tab === "files" && (
              <div className="talk-files-panel">
                <div className="drive-detail-card">
                  <h4>{isHu ? "Meghívott Projekt & Mappa" : "Linked Project & Folder"}</h4>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    <select
                      value={activeChannel.project_id}
                      onChange={async (e) => {
                        const upd = await api.updateTalkChannel(activeChannel.id, {
                          project_id: e.target.value,
                        });
                        setChannels((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                      }}
                    >
                      <option value="">{isHu ? "Nincs projekt társítva" : "No linked project"}</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    {linkedProject && (
                      <button
                        type="button"
                        className="btn-sm primary"
                        onClick={() => onOpenProjectPass?.(linkedProject.id)}
                      >
                        <FolderKanban size={13} />
                        <span>Megnyitás ProjectPass-ban</span>
                      </button>
                    )}
                    {activeLocalUri && (
                      <button
                        type="button"
                        className="btn-sm"
                        onClick={async () => {
                          const upd = await api.updateTalkChannel(activeChannel.id, {
                            linked_folder_uri: activeLocalUri,
                          });
                          setChannels((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                          onShowToast("Aktív mappa csatolva a beszélgetéshez.");
                        }}
                      >
                        + Aktív FilePass mappa csatolása
                      </button>
                    )}
                  </div>
                  {activeChannel.linked_folder_uri && (
                    <div style={{ marginTop: 8, display: "flex", gap: 8, alignItems: "center" }}>
                      <code>{activeChannel.linked_folder_uri}</code>
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={() => onOpenUriInFilePass(activeChannel.linked_folder_uri)}
                      >
                        <FolderOpen size={12} /> Megnyitás
                      </button>
                    </div>
                  )}
                </div>

                <div className="drive-detail-card" style={{ marginTop: 12 }}>
                  <h4>{isHu ? "Megosztott fájlok a beszélgetésben" : "Shared Files"}</h4>
                  {sharedFiles.length === 0 ? (
                    <div className="muted-sm">
                      {isHu ? "Még nincs megosztott fájl." : "No shared files yet."}
                    </div>
                  ) : (
                    sharedFiles.map((m) => (
                      <div key={m.id} className="prj-list-row">
                        <FileText size={15} />
                        <div style={{ flex: 1 }}>
                          <strong>{m.attachment_name || m.attachment_uri}</strong>
                          <div className="muted-sm">
                            {m.sender} · {m.attachment_uri}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => onOpenUriInFilePass(m.attachment_uri)}
                        >
                          Megnyitás
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};

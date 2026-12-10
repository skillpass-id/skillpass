import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AtSign,
  Bot,
  Brain,
  Check,
  CheckCheck,
  CheckSquare,
  Clock,
  Cpu,
  Download,
  FileText,
  FolderKanban,
  FolderOpen,
  Hash,
  Laptop,
  Languages,
  Loader2,
  MessageSquare,
  Mic,
  Monitor,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  User,
  Users,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { api, connectSignalSocket } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  ContactDto,
  ProjectDto,
  TalkAgentEntryDto,
  TalkChannelDto,
  TalkDirectoryDto,
  TalkMachineEntryDto,
  TalkMessageDto,
  TalkUserEntryDto,
  TalkWhiteboardStroke,
} from "../types/api";
import {
  analyzeTalkIntent,
  extractTalkTokens,
  initTalkIntentModel,
  type TalkIntentPrediction,
} from "../utils/talkIntentTf";
import { TalkCallEngine } from "../utils/webrtcCall";
import {
  type DictationState,
  WHISPER_MODELS,
  WhisperDictationController,
} from "../utils/whisperDictation";
import { FolderPickerModal } from "./FolderPickerModal";
import { TalkCallStage } from "./TalkCallStage";
import { TalkDictationPanel } from "./TalkDictationPanel";
import { TalkWhiteboard } from "./TalkWhiteboard";

interface TalkPassViewProps {
  onOpenProjectPass?: (projectId?: string) => void;
  onOpenUriInFilePass: (uri: string) => void;
  onShowToast: (msg: string) => void;
  currentUserLabel?: string;
  activeLocalUri?: string;
  initialChannelId?: string | null;
}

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

interface TriggerSuggestion {
  id: string;
  label: string;
  sublabel: string;
  isCreate?: boolean;
  value: string;
}

function renderMessageWithChips(text: string): React.ReactNode {
  const parts = text.split(/([@+#](?:"[^"]+"|[\p{L}\p{N}._-]{2,48}))/gu);
  return parts.map((part, i) => {
    if (part.startsWith("@")) {
      return (
        <span key={i} className="talk-chip chip-mention">
          {part}
        </span>
      );
    }
    if (part.startsWith("+")) {
      return (
        <span key={i} className="talk-chip chip-project">
          {part}
        </span>
      );
    }
    if (part.startsWith("#")) {
      return (
        <span key={i} className="talk-chip chip-task">
          {part}
        </span>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

function formatShortOs(raw?: string): string {
  const s = (raw || "").toLowerCase();
  if (!s) return "";
  if (s.includes("win")) return "Windows";
  if (s.includes("mac") || s.includes("darwin")) return "macOS";
  if (s.includes("android")) return "Android";
  if (s.includes("ios") || s.includes("iphone") || s.includes("ipad")) return "iOS";
  if (s.includes("linux")) return "Linux";
  return raw || "";
}

function formatTransportBadge(transport?: string, online?: boolean): string {
  if (!online || transport === "offline") return "Offline";
  switch (transport) {
    case "lan":
      return "LAN P2P";
    case "iroh_p2p":
      return "Iroh P2P";
    case "sync_mesh":
      return "Sync Háló";
    case "local":
      return "Ez a gép";
    default:
      return "P2P";
  }
}

interface ClassifiedIdentity {
  role: "agent" | "device" | "system" | "user";
  verified: boolean;
  initials: string;
  agentBadge: string;
  deviceLabel: string;
  osLabel: string;
}

function classifyMessageIdentity(m: TalkMessageDto): ClassifiedIdentity {
  const sender = m.sender || "Ismeretlen";
  const kind = m.kind || "text";
  const isAgent =
    m.sender_type === "agent" ||
    kind === "agent_response" ||
    kind === "agent_tasks_ingested" ||
    sender.startsWith("🤖") ||
    sender.startsWith("⏱") ||
    sender.startsWith("⚙️") ||
    sender.startsWith("📥") ||
    sender === "TensorFlow.js AI";

  const isSystem = m.sender_type === "system" || kind === "system" || kind === "agent_dispatch";
  const isDevice = m.sender_type === "device";

  const role: ClassifiedIdentity["role"] = isAgent
    ? "agent"
    : isDevice
      ? "device"
      : isSystem
        ? "system"
        : "user";

  const cleanName = sender.replace(/^[🤖⏱⚙️📥📤]\s*/u, "").trim();
  const initials =
    cleanName
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0] || "")
      .join("")
      .toUpperCase() || "SP";

  const provider = m.sender_agent_provider ? m.sender_agent_provider.toUpperCase() : "";
  const model = m.sender_agent_model ? m.sender_agent_model : "";
  const agentBadge = provider && model ? `${provider} · ${model}` : provider || model || "AI Agent";

  return {
    role,
    verified: Boolean(m.sender_verified),
    initials,
    agentBadge,
    deviceLabel: m.sender_device_name || "",
    osLabel: formatShortOs(m.sender_device_os),
  };
}

export const TalkPassView: React.FC<TalkPassViewProps> = ({
  onOpenProjectPass,
  onOpenUriInFilePass,
  onShowToast,
  currentUserLabel = "Felhasználó",
  activeLocalUri,
  initialChannelId,
}) => {
  const { lang, bcp47, t } = useI18n();
  const isHu = lang === "hu";
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);

  const [channels, setChannels] = useState<TalkChannelDto[]>([]);
  const [directory, setDirectory] = useState<TalkDirectoryDto | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const selectedIdRef = useRef("");
  selectedIdRef.current = selectedId;

  const [unreadMap, setUnreadMap] = useState<Record<string, number>>({});
  const [messages, setMessages] = useState<TalkMessageDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [tab, setTab] = useState<"chat" | "notes" | "whiteboard" | "files">("chat");

  // Sidebar filtering & navigation
  const [dirFilter, setDirFilter] = useState<"all" | "rooms" | "machines" | "users" | "agents">(
    "all"
  );
  const [dirSearch, setDirSearch] = useState("");
  const [msgFilter, setMsgFilter] = useState<"all" | "humans" | "agents" | "files">("all");
  const [syncingNow, setSyncingNow] = useState(false);

  // Composer & AI Agent invocation
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [newChnName, setNewChnName] = useState("");
  const [newChnTopic, setNewChnTopic] = useState("");
  const [msgInput, setMsgInput] = useState("");
  const [selectedAgentId, setSelectedAgentId] = useState<string>("");
  const [sendingMsg, setSendingMsg] = useState(false);
  const [attachUri, setAttachUri] = useState("");
  const [attachName, setAttachName] = useState("");
  const [subtitleLang, setSubtitleLang] = useState("en");
  const [liveSubtitle, setLiveSubtitle] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);

  // @ / + / # Trigger Autocomplete
  const [triggerMatch, setTriggerMatch] = useState<{
    sigil: "@" | "+" | "#";
    query: string;
    startIdx: number;
    endIdx: number;
  } | null>(null);
  const [triggerHighlight, setTriggerHighlight] = useState(0);

  // TensorFlow.js Intent Engine state
  const [tfReady, setTfReady] = useState(false);
  const [tfPrediction, setTfPrediction] = useState<TalkIntentPrediction | null>(null);
  const [tfDraftProject, setTfDraftProject] = useState("");
  const [tfDraftTask, setTfDraftTask] = useState("");
  const [tfDraftAssignee, setTfDraftAssignee] = useState("");
  const [tfDraftDue, setTfDraftDue] = useState("");
  const [tfBusy, setTfBusy] = useState(false);

  // Notes & Whiteboard
  const [notesDraft, setNotesDraft] = useState("");
  const [notesDirty, setNotesDirty] = useState(false);
  const [strokes, setStrokes] = useState<TalkWhiteboardStroke[]>([]);

  // Speech / Recording / WebRTC engine
  const [transcribing, setTranscribing] = useState(false);
  const [recording, setRecording] = useState(false);
  const callEngineRef = useRef<TalkCallEngine | null>(null);
  if (!callEngineRef.current) {
    callEngineRef.current = new TalkCallEngine();
  }
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const wbSignalRef = useRef<{ send: (p: Record<string, unknown>) => void; close: () => void } | null>(
    null
  );

  // Local CPU Whisper Dictation state
  const [dictationModel, setDictationModel] = useState<string>(() => {
    try {
      return window.localStorage.getItem("talkpass-whisper-model") || WHISPER_MODELS[0].id;
    } catch {
      return WHISPER_MODELS[0].id;
    }
  });
  const [dictationLang, setDictationLang] = useState<string>(() => {
    try {
      return (
        window.localStorage.getItem("talkpass-whisper-lang") ||
        (lang === "hu" ? "hungarian" : "english")
      );
    } catch {
      return lang === "hu" ? "hungarian" : "english";
    }
  });
  const [dictationAutoSend, setDictationAutoSend] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("talkpass-whisper-autosend") === "true";
    } catch {
      return false;
    }
  });
  const [showDictationPanel, setShowDictationPanel] = useState(false);
  const [dictationTarget, setDictationTarget] = useState<"chat" | "notes">("chat");
  const dictationRef = useRef<WhisperDictationController | null>(null);
  if (!dictationRef.current) {
    dictationRef.current = new WhisperDictationController(dictationModel);
  }
  const [dictationState, setDictationState] = useState<DictationState>(() =>
    dictationRef.current!.getState()
  );

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === selectedId) || null,
    [channels, selectedId]
  );

  const linkedProject = useMemo(
    () => projects.find((p) => p.id === activeChannel?.project_id) || null,
    [projects, activeChannel?.project_id]
  );

  const selfId = directory?.self_identity;
  const effectiveSenderLabel = selfId?.display_name || currentUserLabel;

  const loadDirectory = useCallback(async () => {
    try {
      const dir = await api.getTalkDirectory();
      setDirectory(dir);
    } catch {
      // non-fatal on initial load
    }
  }, []);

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
      } else if (
        chns.length > 0 &&
        (!selectedIdRef.current || !chns.some((c) => c.id === selectedIdRef.current))
      ) {
        setSelectedId(chns[0].id);
      }
    } catch (e) {
      onShowToast(String(e));
    }
  }, [initialChannelId, onShowToast]);

  useEffect(() => {
    initTalkIntentModel().then((ok) => setTfReady(ok));
    const unsubDict = dictationRef.current?.subscribe(setDictationState);
    void loadChannels();
    void loadDirectory();

    const refreshTimer = window.setInterval(() => {
      void loadDirectory();
    }, 12000);

    return () => {
      window.clearInterval(refreshTimer);
      unsubDict?.();
      dictationRef.current?.dispose();
      void callEngineRef.current?.leave();
    };
  }, [loadChannels, loadDirectory]);

  // Global cross-machine live WebSocket listener (`talk:__all__`)
  useEffect(() => {
    let active = true;
    let sockRef: { send: (p: Record<string, unknown>) => void; close: () => void } | null = null;
    connectSignalSocket("talk:__all__", effectiveSenderLabel, (env) => {
      if (!active) return;
      if (env.type === "talk_message" && env.payload) {
        const incoming = env.payload as TalkMessageDto;
        if (incoming.channel_id === selectedIdRef.current) {
          setMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
          );
        } else {
          setUnreadMap((prev) => ({
            ...prev,
            [incoming.channel_id]: (prev[incoming.channel_id] || 0) + 1,
          }));
        }
        setChannels((prev) =>
          prev
            .map((c) =>
              c.id === incoming.channel_id
                ? { ...c, updated_at_ms: Math.max(c.updated_at_ms, incoming.created_at_ms) }
                : c
            )
            .sort((a, b) => b.updated_at_ms - a.updated_at_ms)
        );
      } else if (env.type === "talk_delivery_update" && env.payload) {
        const upd = env.payload as {
          id: string;
          channel_id: string;
          delivery_status: string;
          delivered_peers: string[];
        };
        if (upd.channel_id === selectedIdRef.current) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === upd.id
                ? {
                    ...m,
                    delivery_status: upd.delivery_status,
                    delivered_peers: upd.delivered_peers,
                  }
                : m
            )
          );
        }
      } else if (env.type === "talk_channel_updated" && env.payload) {
        const ch = env.payload as TalkChannelDto;
        setChannels((prev) => {
          const exists = prev.some((x) => x.id === ch.id);
          const next = exists ? prev.map((x) => (x.id === ch.id ? ch : x)) : [ch, ...prev];
          return next.sort((a, b) => b.updated_at_ms - a.updated_at_ms);
        });
      }
    }).then((sock) => {
      if (!active) {
        sock.close();
        return;
      }
      sockRef = sock;
    });
    return () => {
      active = false;
      sockRef?.close();
    };
  }, [effectiveSenderLabel]);

  // Active channel messages + whiteboard collaboration socket
  useEffect(() => {
    if (!activeChannel) return;
    setUnreadMap((prev) => {
      if (!prev[activeChannel.id]) return prev;
      const next = { ...prev };
      delete next[activeChannel.id];
      return next;
    });
    setNotesDraft(activeChannel.meeting_notes || "");
    setNotesDirty(false);
    setStrokes(activeChannel.whiteboard_strokes || []);
    if (activeChannel.target_type === "dm_agent" && activeChannel.target_id) {
      setSelectedAgentId(activeChannel.target_id);
    } else if (activeChannel.target_type && activeChannel.target_type !== "dm_agent") {
      setSelectedAgentId("");
    }
    api
      .listTalkMessages(activeChannel.id)
      .then(setMessages)
      .catch(() => setMessages([]));

    let active = true;
    connectSignalSocket(`talk:${activeChannel.id}`, effectiveSenderLabel, (env) => {
      if (!active) return;
      if (env.type === "wb_stroke" && env.stroke && env.peer !== effectiveSenderLabel) {
        setStrokes((prev) => [...prev, env.stroke as TalkWhiteboardStroke]);
      } else if (env.type === "wb_clear" && env.peer !== effectiveSenderLabel) {
        setStrokes([]);
      }
    }).then((sock) => {
      if (!active) {
        sock.close();
        return;
      }
      wbSignalRef.current = sock;
    });

    return () => {
      active = false;
      wbSignalRef.current?.close();
      wbSignalRef.current = null;
    };
  }, [activeChannel?.id, effectiveSenderLabel]);

  // Auto scroll to newest message when messages change
  useEffect(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, activeChannel?.id]);

  // Debounced TensorFlow.js intent detection as user types
  useEffect(() => {
    const trimmed = msgInput.trim();
    if (trimmed.length < 6) return;
    const tmr = window.setTimeout(async () => {
      const pred = await analyzeTalkIntent(trimmed, {
        currentProjectName: linkedProject?.name,
      });
      if (pred) {
        setTfPrediction(pred);
        setTfDraftProject(pred.projectName);
        setTfDraftTask(pred.taskTitle);
        setTfDraftAssignee(pred.people[0] || activeChannel?.participants[0] || "");
        setTfDraftDue(pred.dueDate);
      }
    }, 260);
    return () => window.clearTimeout(tmr);
  }, [msgInput, linkedProject?.name, activeChannel?.participants]);

  const handleSyncNow = async () => {
    if (syncingNow) return;
    setSyncingNow(true);
    try {
      const res = await api.syncTalkNow();
      await Promise.all([loadChannels(), loadDirectory()]);
      onShowToast(
        isHu
          ? `Szinkron kész (${res.peers_contacted} gép elérve, ${res.pulled_messages} új üzenet).`
          : `Sync done (${res.peers_contacted} peers, ${res.pulled_messages} new messages).`
      );
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setSyncingNow(false);
    }
  };

  const handleOpenMachineDm = async (m: TalkMachineEntryDto) => {
    if (m.is_self) {
      onShowToast(isHu ? `${m.name} ez a jelenlegi géped.` : `${m.name} is this machine.`);
      return;
    }
    try {
      const ch = await api.openDirectTalk({
        target_type: "dm_device",
        target_id: m.node_id || m.id,
        target_label: m.name,
        topic: `Közvetlen P2P gép kapcsolat · ${m.name} (${formatShortOs(m.os)})`,
        target_meta: {
          os: m.os,
          logged_in_user_name: m.logged_in_user_name,
          logged_in_skillpass_id: m.logged_in_skillpass_id,
          logged_in_verified: m.logged_in_verified,
        },
      });
      setChannels((prev) => (prev.some((x) => x.id === ch.id) ? prev : [ch, ...prev]));
      setSelectedId(ch.id);
      setTab("chat");
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const handleOpenUserDm = async (u: TalkUserEntryDto) => {
    try {
      const ch = await api.openDirectTalk({
        target_type: "dm_user",
        target_id: u.skillpass_id || u.email || u.id,
        target_label: u.display_name,
        topic: u.verified
          ? `Hitelesített SkillPass.ID beszélgetés · ${u.email || u.display_name}`
          : `Helyi névjegy beszélgetés · ${u.display_name}`,
        target_meta: {
          verified: u.verified,
          email: u.email,
          skillpass_id: u.skillpass_id,
        },
      });
      setChannels((prev) => (prev.some((x) => x.id === ch.id) ? prev : [ch, ...prev]));
      setSelectedId(ch.id);
      setTab("chat");
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const handleOpenAgentDm = async (a: TalkAgentEntryDto) => {
    try {
      const ch = await api.openDirectTalk({
        target_type: "dm_agent",
        target_id: a.id,
        target_label: a.name,
        topic: `AI Agent csatorna · ${a.provider.toUpperCase()}${a.model_name ? ` (${a.model_name})` : ""} · ${a.machine_name}`,
        target_meta: {
          provider: a.provider,
          model_name: a.model_name,
          machine_name: a.machine_name,
        },
      });
      setChannels((prev) => (prev.some((x) => x.id === ch.id) ? prev : [ch, ...prev]));
      setSelectedId(ch.id);
      setSelectedAgentId(a.id);
      setTab("chat");
      inputRef.current?.focus();
    } catch (e) {
      onShowToast(String(e));
    }
  };

  const detectTrigger = (val: string, caretPos: number | null) => {
    const pos = caretPos ?? val.length;
    const before = val.slice(0, pos);
    const m = /(?:^|\s)([@+#])([^\s"]*)$/.exec(before);
    if (!m) {
      setTriggerMatch(null);
      return;
    }
    const sigil = m[1] as "@" | "+" | "#";
    const query = m[2];
    const startIdx = before.length - query.length - 1;
    setTriggerMatch({ sigil, query, startIdx, endIdx: pos });
    setTriggerHighlight(0);
  };

  const triggerSuggestions: TriggerSuggestion[] = useMemo(() => {
    if (!triggerMatch) return [];
    const q = triggerMatch.query.toLowerCase();

    if (triggerMatch.sigil === "@") {
      const userPool = directory?.users || [];
      const existing: TriggerSuggestion[] = [
        ...userPool
          .filter(
            (u) =>
              u.display_name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
          )
          .slice(0, 5)
          .map((u) => ({
            id: `usr_${u.id}`,
            label: `@${u.display_name}`,
            sublabel: u.verified
              ? `SkillPass.ID ✓ · ${u.email || u.active_devices.join(", ")}`
              : u.email || "Névjegy",
            value: u.display_name,
          })),
        ...(directory?.agents || [])
          .filter((a) => a.name.toLowerCase().includes(q))
          .slice(0, 3)
          .map((a) => ({
            id: `agt_${a.id}`,
            label: `@${a.name}`,
            sublabel: `AI Agent · ${a.provider.toUpperCase()}`,
            value: a.name,
          })),
      ].slice(0, 7);

      if (triggerMatch.query.trim().length >= 2) {
        const clean = triggerMatch.query.trim();
        if (!existing.some((e) => e.value.toLowerCase() === clean.toLowerCase())) {
          existing.push({
            id: "create_person",
            label: `+ Új ember felvétele és meghívása: "${clean}"`,
            sublabel: "Hozzáadás a ContactsPass-hoz és a szobához",
            isCreate: true,
            value: clean,
          });
        }
      }
      return existing;
    }

    if (triggerMatch.sigil === "+") {
      const existing: TriggerSuggestion[] = projects
        .filter((p) => p.name.toLowerCase().includes(q))
        .slice(0, 6)
        .map((p) => ({
          id: `prj_${p.id}`,
          label: `+${p.name}`,
          sublabel: `${p.tasks.length} feladat · Projekt csatolása`,
          value: p.id,
        }));
      if (triggerMatch.query.trim().length >= 2) {
        const clean = triggerMatch.query.trim();
        existing.push({
          id: "create_project",
          label: `+ Új projekt létrehozása és csatolása: "${clean}"`,
          sublabel: "Azonnali ProjectPass projekt",
          isCreate: true,
          value: clean,
        });
      }
      return existing;
    }

    const taskPool = linkedProject ? linkedProject.tasks : projects.flatMap((p) => p.tasks);
    const existing: TriggerSuggestion[] = taskPool
      .filter((tsk) => tsk.title.toLowerCase().includes(q))
      .slice(0, 6)
      .map((tsk) => ({
        id: `tsk_${tsk.id}`,
        label: `#${tsk.title}`,
        sublabel: `${tsk.status}${tsk.assignee ? ` · @${tsk.assignee}` : ""}`,
        value: tsk.title,
      }));
    if (triggerMatch.query.trim().length >= 2) {
      const clean = triggerMatch.query.trim();
      existing.push({
        id: "create_task",
        label: `+ Új feladat létrehozása: "${clean}"`,
        sublabel: linkedProject ? `Projektbe: ${linkedProject.name}` : "Új / aktuális projektbe",
        isCreate: true,
        value: clean,
      });
    }
    return existing;
  }, [triggerMatch, directory?.users, directory?.agents, projects, linkedProject]);

  const invitePersonByName = async (name: string) => {
    if (!activeChannel) return;
    const clean = name.trim();
    if (!clean) return;
    if (!contacts.some((c) => c.name.toLowerCase() === clean.toLowerCase())) {
      const createdCnt = await api.upsertContact({
        name: clean,
        role_tag: "colleague",
        notes: `Meghívva TalkPass-ból (${activeChannel.name})`,
      });
      setContacts((prev) => [createdCnt, ...prev]);
    }
    if (!activeChannel.participants.includes(clean)) {
      const upd = await api.updateTalkChannel(activeChannel.id, {
        participants: [...activeChannel.participants, clean],
      });
      setChannels((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
    }
    onShowToast(isHu ? `Meghívva: @${clean}` : `Invited @${clean}`);
  };

  const ensureAndLinkProject = async (
    projectNameOrId: string,
    byId = false
  ): Promise<ProjectDto | null> => {
    if (!activeChannel) return null;
    let prj = byId
      ? projects.find((p) => p.id === projectNameOrId) || null
      : projects.find((p) => p.name.toLowerCase() === projectNameOrId.trim().toLowerCase()) || null;

    if (!prj && !byId && projectNameOrId.trim()) {
      prj = await api.createProject({
        name: projectNameOrId.trim(),
        description: `TalkPass szobából létrehozva: ${activeChannel.name}`,
        tags: ["talkpass"],
        members: activeChannel.participants,
      });
      setProjects((prev) => [prj!, ...prev]);
      onShowToast(isHu ? `Új projekt létrehozva: ${prj.name}` : `Created project ${prj.name}`);
    }
    if (prj && activeChannel.project_id !== prj.id) {
      const upd = await api.updateTalkChannel(activeChannel.id, { project_id: prj.id });
      setChannels((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
    }
    return prj;
  };

  const createTaskQuick = async (
    taskTitle: string,
    targetProject: ProjectDto | null,
    assigneeName?: string,
    dueDate?: string
  ) => {
    if (!activeChannel || !taskTitle.trim()) return null;
    let prj = targetProject;
    if (!prj) {
      prj = linkedProject || (await ensureAndLinkProject(`TalkPass · ${activeChannel.name}`, false));
    }
    if (!prj) return null;
    const tsk = await api.createProjectTask(prj.id, {
      title: taskTitle.trim(),
      assignee: assigneeName || "",
      due_date: dueDate || "",
      folder_uri: activeChannel.linked_folder_uri || "",
      source_ref: `talkpass:${activeChannel.id}`,
    });
    setProjects((prev) =>
      prev.map((p) => (p.id === prj!.id ? { ...p, tasks: [tsk, ...p.tasks] } : p))
    );
    onShowToast(isHu ? `Feladat létrehozva (#${tsk.title})` : `Created task #${tsk.title}`);
    return { project: prj, task: tsk };
  };

  const handleSelectSuggestion = async (item: TriggerSuggestion) => {
    if (!triggerMatch) return;
    const tokenText = item.value.includes(" ")
      ? `${triggerMatch.sigil}"${item.value}"`
      : `${triggerMatch.sigil}${item.value}`;

    try {
      if (triggerMatch.sigil === "@") {
        const matchedAgent = directory?.agents.find(
          (a) => a.name.toLowerCase() === item.value.toLowerCase()
        );
        if (matchedAgent) {
          setSelectedAgentId(matchedAgent.id);
        } else {
          await invitePersonByName(item.value);
        }
      } else if (triggerMatch.sigil === "+") {
        const prj = await ensureAndLinkProject(item.value, !item.isCreate);
        if (prj) {
          const cleanTok = prj.name.includes(" ") ? `+"${prj.name}"` : `+${prj.name}`;
          const next =
            msgInput.slice(0, triggerMatch.startIdx) +
            cleanTok +
            " " +
            msgInput.slice(triggerMatch.endIdx);
          setMsgInput(next);
          setTriggerMatch(null);
          inputRef.current?.focus();
          return;
        }
      } else if (triggerMatch.sigil === "#" && item.isCreate) {
        await createTaskQuick(item.value, linkedProject, activeChannel?.participants[0]);
      }
    } catch (e) {
      onShowToast(String(e));
    }

    const next =
      msgInput.slice(0, triggerMatch.startIdx) +
      tokenText +
      " " +
      msgInput.slice(triggerMatch.endIdx);
    setMsgInput(next);
    setTriggerMatch(null);
    inputRef.current?.focus();
  };

  const sendTalkMessage = async (
    bodyText: string,
    kind: "text" | "transcript" | "file" = "text"
  ) => {
    if (!activeChannel || sendingMsg) return;
    if (!bodyText.trim() && !attachUri.trim()) return;

    setSendingMsg(true);
    try {
      const parsedTokens = extractTalkTokens(bodyText);
      for (const person of parsedTokens.mentions) {
        const isAg = directory?.agents.some(
          (a) => a.name.toLowerCase() === person.toLowerCase()
        );
        if (!isAg) {
          await invitePersonByName(person).catch(() => {});
        }
      }
      let resolvedProject = linkedProject;
      for (const prjTok of parsedTokens.projects) {
        resolvedProject = await ensureAndLinkProject(prjTok, false).catch(() => resolvedProject);
      }
      for (const tskTok of parsedTokens.tasks) {
        await createTaskQuick(
          tskTok,
          resolvedProject,
          parsedTokens.mentions[0] || "",
          ""
        ).catch(() => {});
      }

      const translated = simpleTranslateSubtitle(bodyText, subtitleLang);
      if (translated) setLiveSubtitle(`${effectiveSenderLabel}: ${translated}`);

      const msg = await api.createTalkMessage(activeChannel.id, {
        sender: effectiveSenderLabel,
        kind,
        body: bodyText.trim() || attachName || attachUri,
        translated_body: translated,
        lang: isHu ? "hu" : "en",
        attachment_uri: attachUri.trim(),
        attachment_name: attachName.trim(),
        sender_type: "user",
      });
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));

      const targetAgent =
        selectedAgentId ||
        (activeChannel.target_type === "dm_agent" ? activeChannel.target_id || "" : "");

      setMsgInput("");
      setAttachUri("");
      setAttachName("");
      setTriggerMatch(null);

      if (targetAgent && bodyText.trim()) {
        api
          .sendTalkAgentReply(activeChannel.id, {
            agent_id: targetAgent,
            prompt: bodyText.trim(),
            execute_live: true,
          })
          .then(() => api.listTalkMessages(activeChannel.id))
          .then(setMessages)
          .catch((e) => onShowToast(String(e)));
      }

      const pred = await analyzeTalkIntent(bodyText, {
        currentProjectName: resolvedProject?.name || linkedProject?.name,
      });
      if (pred) {
        setTfPrediction(pred);
        setTfDraftProject(pred.projectName);
        setTfDraftTask(pred.taskTitle);
        setTfDraftAssignee(pred.people[0] || activeChannel.participants[0] || "");
        setTfDraftDue(pred.dueDate);
      }
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setSendingMsg(false);
    }
  };

  const handleExecuteTfSuggestion = async () => {
    if (!tfPrediction || !activeChannel || tfBusy) return;
    setTfBusy(true);
    try {
      let createdPrj: ProjectDto | null = linkedProject;
      if (
        tfPrediction.intent === "create_project_and_task" ||
        tfPrediction.intent === "create_project"
      ) {
        createdPrj = await ensureAndLinkProject(tfDraftProject || "Új Projekt", false);
      }
      if (tfDraftAssignee.trim()) {
        await invitePersonByName(tfDraftAssignee.trim());
      }
      if (
        tfPrediction.intent === "create_project_and_task" ||
        tfPrediction.intent === "create_task"
      ) {
        await createTaskQuick(
          tfDraftTask || "Új feladat",
          createdPrj,
          tfDraftAssignee.trim(),
          tfDraftDue
        );
      }

      const confirmText = `TensorFlow.js művelet végrehajtva: +${createdPrj?.name || tfDraftProject}${
        tfPrediction.intent !== "create_project" && tfPrediction.intent !== "invite_person"
          ? ` · #${tfDraftTask}`
          : ""
      }${tfDraftAssignee ? ` · @${tfDraftAssignee}` : ""}`;

      const sysMsg = await api.createTalkMessage(activeChannel.id, {
        sender: "TensorFlow.js AI",
        kind: "system",
        body: confirmText,
        lang: isHu ? "hu" : "en",
        sender_type: "agent",
      });
      setMessages((prev) => (prev.some((m) => m.id === sysMsg.id) ? prev : [...prev, sysMsg]));
      setTfPrediction(null);
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setTfBusy(false);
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
        onresult:
          | ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
          | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult:
          | ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
          | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      void handleToggleDictation("chat");
      return;
    }
    const rec = new Rec();
    rec.lang = bcp47;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev) => {
      const idx = ev.results.length - 1;
      if (idx < 0) return;
      const item = ev.results[idx];
      const text = item[0]?.transcript?.trim() || "";
      if (item.isFinal && text) {
        void sendTalkMessage(text, "transcript");
      } else if (text) {
        setLiveSubtitle(`${effectiveSenderLabel}: ${text}`);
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
    const activeStream = callEngineRef.current?.getActiveRecordableStream();
    if (!activeStream || typeof MediaRecorder === "undefined") {
      onShowToast(
        isHu
          ? "Felvételhez előbb indíts videó/hanghívást vagy képernyőmegosztást."
          : "Start a call or screen share before recording."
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

  const handleToggleDictation = async (target: "chat" | "notes") => {
    const ctrl = dictationRef.current;
    if (!ctrl) return;
    if (dictationState.phase === "transcribing" || dictationState.phase === "loading") {
      return;
    }
    if (dictationState.phase === "recording") {
      try {
        const res = await ctrl.stopAndTranscribe(dictationLang);
        const text = res.text.trim();
        if (!text) {
          onShowToast(isHu ? "Nem volt felismerhető beszéd a felvételben." : "No speech detected.");
          return;
        }
        if (target === "notes") {
          setNotesDraft((prev) => (prev ? `${prev}\n${text}` : text));
          setNotesDirty(true);
          onShowToast(
            isHu ? `Diktálás hozzáfűzve a jegyzethez (${res.elapsedMs} ms)` : "Dictation added to notes."
          );
        } else if (dictationAutoSend && activeChannel) {
          await sendTalkMessage(text, "transcript");
        } else {
          const next = msgInput.trim() ? `${msgInput.trimEnd()} ${text}` : text;
          setMsgInput(next);
          detectTrigger(next, next.length);
          inputRef.current?.focus();
          onShowToast(
            isHu ? `Diktált szöveg beillesztve (${res.elapsedMs} ms CPU)` : `Transcribed in ${res.elapsedMs} ms`
          );
        }
      } catch (err) {
        onShowToast(String(err));
      }
      return;
    }

    setDictationTarget(target);
    try {
      await ctrl.startRecording();
    } catch (err) {
      onShowToast(String(err));
    }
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
      .map((m) => `- **${m.sender}** [${m.kind}${m.sender_device_name ? ` · ${m.sender_device_name}` : ""}]: ${m.body}`)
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

  const saveWhiteboard = async (nextStrokes: TalkWhiteboardStroke[]) => {
    if (!activeChannel) return;
    setStrokes(nextStrokes);
    try {
      await api.updateTalkChannel(activeChannel.id, { whiteboard_strokes: nextStrokes });
    } catch {
      // non-fatal
    }
  };

  const insertSigil = (sigil: "@" | "+" | "#") => {
    const sep = msgInput && !msgInput.endsWith(" ") ? " " : "";
    const next = `${msgInput}${sep}${sigil}`;
    setMsgInput(next);
    detectTrigger(next, next.length);
    inputRef.current?.focus();
  };

  const qLower = dirSearch.trim().toLowerCase();
  const roomChannels = useMemo(
    () =>
      channels.filter(
        (c) =>
          (!c.target_type || c.target_type === "room") &&
          (!qLower ||
            c.name.toLowerCase().includes(qLower) ||
            c.topic.toLowerCase().includes(qLower))
      ),
    [channels, qLower]
  );

  const filteredMachines = useMemo(
    () =>
      (directory?.machines || []).filter(
        (m) =>
          !qLower ||
          m.name.toLowerCase().includes(qLower) ||
          m.os.toLowerCase().includes(qLower) ||
          m.logged_in_user_name.toLowerCase().includes(qLower)
      ),
    [directory?.machines, qLower]
  );

  const filteredUsers = useMemo(
    () =>
      (directory?.users || []).filter(
        (u) =>
          !qLower ||
          u.display_name.toLowerCase().includes(qLower) ||
          u.email.toLowerCase().includes(qLower)
      ),
    [directory?.users, qLower]
  );

  const filteredAgents = useMemo(
    () =>
      (directory?.agents || []).filter(
        (a) =>
          !qLower ||
          a.name.toLowerCase().includes(qLower) ||
          a.provider.toLowerCase().includes(qLower) ||
          a.model_name.toLowerCase().includes(qLower)
      ),
    [directory?.agents, qLower]
  );

  const visibleMessages = useMemo(() => {
    if (msgFilter === "all") return messages;
    return messages.filter((m) => {
      const cls = classifyMessageIdentity(m);
      if (msgFilter === "agents") return cls.role === "agent" || cls.role === "system";
      if (msgFilter === "humans") return cls.role === "user" || cls.role === "device";
      if (msgFilter === "files") return Boolean(m.attachment_uri);
      return true;
    });
  }, [messages, msgFilter]);

  const sharedFiles = messages.filter((m) => m.attachment_uri);
  const syncStatus = directory?.sync_status;
  const activeAgentObj = useMemo(
    () => (directory?.agents || []).find((a) => a.id === selectedAgentId) || null,
    [directory?.agents, selectedAgentId]
  );

  const activeChannelBadge = useMemo(() => {
    if (!activeChannel) return null;
    if (activeChannel.target_type === "dm_device") {
      return { cls: "device", label: "Közvetlen gép kapcsolat" };
    }
    if (activeChannel.target_type === "dm_user") {
      const verified = Boolean((activeChannel.target_meta as Record<string, unknown> | undefined)?.verified);
      return { cls: verified ? "verified" : "user", label: verified ? "SkillPass.ID DM" : "Privát beszélgetés" };
    }
    if (activeChannel.target_type === "dm_agent") {
      return { cls: "agent", label: "AI Agent csatorna" };
    }
    return { cls: "room", label: "Csapat szoba" };
  }, [activeChannel]);

  return (
    <div className="superapp-split talk-v2-shell">
      <aside className="superapp-sidebar talk-v2-sidebar">
        <div className="superapp-side-head">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <MessageSquare size={18} color="#7c3aed" />
            <strong>TalkPass</strong>
            {syncStatus && (
              <span
                className={`talk-v2-mesh-dot ${syncStatus.authorized_peers > 0 ? "online" : "idle"}`}
                title={
                  syncStatus.authorized_peers > 0
                    ? `${syncStatus.authorized_peers} gép online P2P hálózaton`
                    : "Várakozás más gépekre P2P-n"
                }
              />
            )}
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              className="btn-xs"
              onClick={() => void handleSyncNow()}
              disabled={syncingNow}
              title="P2P és szinkronmappa azonnali frissítése (Windows / Mac)"
            >
              <RefreshCw size={12} className={syncingNow ? "spin" : ""} />
            </button>
            <button
              type="button"
              className="btn-sm primary"
              onClick={() => setShowNewChannel((v) => !v)}
            >
              <Plus size={14} /> Szoba
            </button>
          </div>
        </div>

        {/* Self Identity & Cross-Machine Mesh Card */}
        <div className="talk-v2-self-card">
          <div className="talk-v2-self-row">
            {selfId?.verified ? (
              <span className="talk-v2-id-pill verified" title={`SkillPass.ID: ${selfId.skillpass_id}`}>
                <ShieldCheck size={12} /> SkillPass.ID ✓
              </span>
            ) : (
              <span className="talk-v2-id-pill local" title="Nincs aktív SkillPass.ID munkamenet">
                <ShieldAlert size={12} /> Helyi profil
              </span>
            )}
            <span
              className={`talk-v2-net-pill ${(syncStatus?.authorized_peers ?? 0) > 0 ? "online" : ""}`}
            >
              {(syncStatus?.authorized_peers ?? 0) > 0 ? (
                <>
                  <Wifi size={11} /> {syncStatus?.authorized_peers} gép P2P
                </>
              ) : (
                <>
                  <WifiOff size={11} /> P2P kész
                </>
              )}
            </span>
          </div>
          <div className="talk-v2-self-meta">
            <strong className="truncate">{effectiveSenderLabel}</strong>
            <span className="muted-sm truncate">
              <Laptop size={11} /> {selfId?.device_name || "Ez a gép"}
              {selfId?.device_os ? ` · ${formatShortOs(selfId.device_os)}` : ""}
            </span>
          </div>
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
                participants: [effectiveSenderLabel],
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
              placeholder={isHu ? "Szoba / meeting neve..." : "Channel name..."}
            />
            <input
              value={newChnTopic}
              onChange={(e) => setNewChnTopic(e.target.value)}
              placeholder={isHu ? "Téma..." : "Topic..."}
            />
            <button type="submit" className="btn-sm primary">
              Létrehozás
            </button>
          </form>
        )}

        {/* Search & Category Tabs */}
        <div className="talk-v2-search-box">
          <Search size={13} />
          <input
            value={dirSearch}
            onChange={(e) => setDirSearch(e.target.value)}
            placeholder="Keresés szobák, gépek, emberek..."
          />
          {dirSearch && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setDirSearch("")}
              aria-label="Törlés"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className="talk-v2-cat-pills">
          {(
            [
              ["all", "Mind"],
              ["rooms", "Szobák"],
              ["machines", `Gépek (${directory?.machines.length ?? 0})`],
              ["users", `Emberek (${directory?.users.length ?? 0})`],
              ["agents", `AI (${directory?.agents.length ?? 0})`],
            ] as const
          ).map(([key, lbl]) => (
            <button
              key={key}
              type="button"
              className={`talk-v2-cat-btn ${dirFilter === key ? "active" : ""}`}
              onClick={() => setDirFilter(key)}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="talk-v2-dir-scroll">
          {/* 1. SZOBÁK */}
          {(dirFilter === "all" || dirFilter === "rooms") && (
            <div className="talk-v2-section">
              <div className="talk-v2-section-title">
                <Hash size={12} />
                <span>Szobák & Csatornák</span>
                <span className="talk-v2-count">{roomChannels.length}</span>
              </div>
              {roomChannels.map((ch) => {
                const unread = unreadMap[ch.id] || 0;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    className={`talk-v2-item ${ch.id === selectedId ? "active" : ""}`}
                    onClick={() => setSelectedId(ch.id)}
                  >
                    <div className="talk-v2-item-icon room">
                      <Hash size={13} />
                    </div>
                    <div className="talk-v2-item-body">
                      <div className="talk-v2-item-top">
                        <strong className="truncate">{ch.name}</strong>
                        {unread > 0 && <span className="talk-v2-unread">{unread}</span>}
                      </div>
                      {ch.topic && <span className="muted-sm truncate">{ch.topic}</span>}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* 2. GÉPEK (Machines) */}
          {(dirFilter === "all" || dirFilter === "machines") && (
            <div className="talk-v2-section">
              <div className="talk-v2-section-title">
                <Monitor size={12} />
                <span>Gépek (Windows / Mac / Mobil)</span>
                <span className="talk-v2-count">{filteredMachines.length}</span>
              </div>
              {filteredMachines.length === 0 ? (
                <div className="muted-sm talk-v2-empty-hint">Nincs megjeleníthető gép.</div>
              ) : (
                filteredMachines.map((m) => {
                  const isActiveDm =
                    activeChannel?.target_type === "dm_device" &&
                    activeChannel?.target_label?.toLowerCase() === m.name.toLowerCase();
                  const osShort = formatShortOs(m.os);
                  return (
                    <button
                      key={`${m.id}-${m.name}`}
                      type="button"
                      className={`talk-v2-item ${isActiveDm ? "active" : ""}`}
                      onClick={() => void handleOpenMachineDm(m)}
                    >
                      <div className={`talk-v2-item-icon machine ${m.online ? "online" : ""}`}>
                        <Monitor size={13} />
                        <span className={`talk-v2-status-dot ${m.online ? "online" : "offline"}`} />
                      </div>
                      <div className="talk-v2-item-body">
                        <div className="talk-v2-item-top">
                          <strong className="truncate">
                            {m.name} {m.is_self ? "(Ez a gép)" : ""}
                          </strong>
                          <span className={`talk-v2-mini-tag ${m.online ? "ok" : ""}`}>
                            {formatTransportBadge(m.transport, m.online)}
                          </span>
                        </div>
                        <div className="talk-v2-item-sub">
                          {osShort && <span className="talk-v2-os-chip">{osShort}</span>}
                          {m.logged_in_user_name ? (
                            <span className="truncate">
                              {m.logged_in_verified ? "✓ " : ""}
                              {m.logged_in_user_name}
                            </span>
                          ) : (
                            <span className="muted-sm">Nincs bejelentkezve</span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* 3. FELHASZNÁLÓK (SkillPass.ID & Emberek) */}
          {(dirFilter === "all" || dirFilter === "users") && (
            <div className="talk-v2-section">
              <div className="talk-v2-section-title">
                <Users size={12} />
                <span>Felhasználók & SkillPass.ID</span>
                <span className="talk-v2-count">{filteredUsers.length}</span>
              </div>
              {filteredUsers.map((u) => {
                const isActiveDm =
                  activeChannel?.target_type === "dm_user" &&
                  activeChannel?.target_label?.toLowerCase() === u.display_name.toLowerCase();
                return (
                  <button
                    key={u.id}
                    type="button"
                    className={`talk-v2-item ${isActiveDm ? "active" : ""}`}
                    onClick={() => void handleOpenUserDm(u)}
                  >
                    <div className={`talk-v2-item-icon ${u.verified ? "verified" : "user"}`}>
                      {u.verified ? <ShieldCheck size={13} /> : <User size={13} />}
                      {u.online && <span className="talk-v2-status-dot online" />}
                    </div>
                    <div className="talk-v2-item-body">
                      <div className="talk-v2-item-top">
                        <strong className="truncate">
                          {u.display_name} {u.is_self ? "(Te)" : ""}
                        </strong>
                        {u.verified ? (
                          <span className="talk-v2-mini-tag verified">SkillPass.ID</span>
                        ) : (
                          <span className="talk-v2-mini-tag">Helyi</span>
                        )}
                      </div>
                      <div className="talk-v2-item-sub truncate">
                        {u.active_devices.length > 0
                          ? `🖥️ ${u.active_devices.join(", ")}`
                          : u.email || u.role_tag}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* 4. AI AGENTEK */}
          {(dirFilter === "all" || dirFilter === "agents") && (
            <div className="talk-v2-section">
              <div className="talk-v2-section-title">
                <Bot size={12} />
                <span>AI Agentek</span>
                <span className="talk-v2-count">{filteredAgents.length}</span>
              </div>
              {filteredAgents.length === 0 ? (
                <div className="muted-sm talk-v2-empty-hint">
                  Még nincs felvett AI agent az AgentPass-ban.
                </div>
              ) : (
                filteredAgents.map((a) => {
                  const isActiveDm =
                    activeChannel?.target_type === "dm_agent" && activeChannel?.target_id === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      className={`talk-v2-item ${isActiveDm ? "active" : ""}`}
                      onClick={() => void handleOpenAgentDm(a)}
                    >
                      <div className="talk-v2-item-icon agent">
                        <Bot size={13} />
                      </div>
                      <div className="talk-v2-item-body">
                        <div className="talk-v2-item-top">
                          <strong className="truncate">{a.name}</strong>
                          <span className="talk-v2-mini-tag agent">
                            {a.provider.toUpperCase()}
                          </span>
                        </div>
                        <div className="talk-v2-item-sub truncate">
                          {a.model_name || a.kind} · {a.machine_name}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>
      </aside>

      <section className="superapp-main">
        {!activeChannel ? (
          <div className="superapp-empty">
            <MessageSquare size={36} />
            <p>Válassz egy szobát, gépet, SkillPass.ID felhasználót vagy AI agentet.</p>
          </div>
        ) : (
          <>
            <div className="superapp-header">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h2>{activeChannel.name}</h2>
                  {activeChannelBadge && (
                    <span className={`talk-v2-header-badge ${activeChannelBadge.cls}`}>
                      {activeChannelBadge.label}
                    </span>
                  )}
                  <span className="pill-badge" title="Helyi TensorFlow.js szándékfelismerő motor">
                    <Brain size={11} /> {tfReady ? "TF.js AI Aktív" : "TF.js Indul…"}
                  </span>
                  {linkedProject && (
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => onOpenProjectPass?.(linkedProject.id)}
                    >
                      <FolderKanban size={11} /> +{linkedProject.name}
                    </button>
                  )}
                </div>
                <div className="muted-sm">{activeChannel.topic || "TalkPass P2P Csapatmunka"}</div>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => handleConvert("project")}
                >
                  <FolderKanban size={13} /> → Projekt
                </button>
                <button type="button" className="btn-sm" onClick={() => handleConvert("task")}>
                  <CheckSquare size={13} /> → Feladat
                </button>
                <div className="seg-group">
                  <button
                    type="button"
                    className={`seg-btn ${tab === "chat" ? "active" : ""}`}
                    onClick={() => setTab("chat")}
                  >
                    Hívás & Chat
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
                <TalkCallStage
                  channelId={activeChannel.id}
                  channelName={activeChannel.name}
                  currentUserLabel={effectiveSenderLabel}
                  syncStatus={syncStatus}
                  transcribing={transcribing}
                  recording={recording}
                  subtitleLang={subtitleLang}
                  onChangeSubtitleLang={setSubtitleLang}
                  onToggleTranscript={handleToggleTranscript}
                  onToggleRecord={handleToggleRecord}
                  engine={callEngineRef.current}
                  onShowToast={onShowToast}
                />

                {liveSubtitle && (
                  <div className="talk-subtitle-bar">
                    <Languages size={14} />
                    <span>{liveSubtitle}</span>
                  </div>
                )}

                <div className="talk-v2-feed-toolbar">
                  <div className="talk-v2-feed-filters">
                    {(
                      [
                        ["all", "Összes üzenet"],
                        ["humans", "Emberek & Gépek"],
                        ["agents", "AI Agentek"],
                        ["files", "Fájlok"],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        className={`talk-v2-cat-btn ${msgFilter === k ? "active" : ""}`}
                        onClick={() => setMsgFilter(k)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <span className="muted-sm">
                    {visibleMessages.length} üzenet
                  </span>
                </div>

                <div className="talk-messages-scroll" ref={messagesScrollRef}>
                  {visibleMessages.length === 0 ? (
                    <div className="muted-sm" style={{ padding: 16 }}>
                      Próbáld ki: írj <code>@</code>-ot ember/agent meghívásához, <code>+</code>-t
                      projekthez, <code>#</code>-ot feladathoz — vagy küldj üzenetet közvetlenül a
                      másik Windows / Mac gépre!
                    </div>
                  ) : (
                    visibleMessages.map((m) => {
                      const cls = classifyMessageIdentity(m);
                      const status = m.delivery_status || "local";
                      const deliveredCount = m.delivered_peers?.length || 0;
                      return (
                        <div
                          key={m.id}
                          className={`talk-v2-msg role-${cls.role} ${
                            m.kind === "transcript" ? "transcript" : ""
                          }`}
                        >
                          <div className={`talk-v2-avatar role-${cls.role} ${cls.verified ? "verified" : ""}`}>
                            {cls.role === "agent" ? (
                              <Bot size={15} />
                            ) : cls.role === "device" ? (
                              <Monitor size={15} />
                            ) : (
                              <span>{cls.initials}</span>
                            )}
                          </div>
                          <div className="talk-v2-msg-content">
                            <div className="talk-v2-msg-head">
                              <strong>{m.sender}</strong>

                              {cls.role === "agent" && (
                                <span className="talk-v2-id-pill agent">
                                  <Bot size={11} /> {cls.agentBadge}
                                </span>
                              )}
                              {cls.role === "user" && cls.verified && (
                                <span
                                  className="talk-v2-id-pill verified"
                                  title={m.sender_email || m.sender_skillpass_id}
                                >
                                  <ShieldCheck size={11} /> SkillPass.ID ✓
                                </span>
                              )}
                              {cls.role === "user" && !cls.verified && (
                                <span className="talk-v2-id-pill local">Helyi</span>
                              )}
                              {cls.role === "device" && (
                                <span className="talk-v2-id-pill device">Gép</span>
                              )}

                              {cls.deviceLabel && (
                                <span className="talk-v2-machine-chip">
                                  <Laptop size={10} /> {cls.deviceLabel}
                                  {cls.osLabel ? ` · ${cls.osLabel}` : ""}
                                </span>
                              )}

                              {m.kind !== "text" && (
                                <span className="pill-badge">{m.kind}</span>
                              )}

                              <span className="talk-v2-msg-time muted-sm">
                                {new Date(m.created_at_ms).toLocaleTimeString()}
                              </span>

                              {status === "p2p_delivered" && (
                                <span
                                  className="talk-v2-delivery ok"
                                  title={`Kézbesítve: ${m.delivered_peers?.join(", ")}`}
                                >
                                  <CheckCheck size={11} /> P2P ({deliveredCount})
                                </span>
                              )}
                              {status === "received_p2p" && (
                                <span className="talk-v2-delivery recv">
                                  <Check size={11} /> P2P érkezett
                                </span>
                              )}
                              {status === "mesh_synced" && (
                                <span className="talk-v2-delivery mesh">
                                  <Clock size={11} /> Sync
                                </span>
                              )}
                            </div>

                            <div className="talk-msg-body">{renderMessageWithChips(m.body)}</div>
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
                                <Paperclip size={11} /> {m.attachment_name || m.attachment_uri}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {tfPrediction && (
                  <div className="tf-intent-card">
                    <div className="tf-intent-head">
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <Brain size={16} color="#7c3aed" />
                        <strong>TensorFlow.js AI Javaslat: {tfPrediction.summaryHu}</strong>
                        <span className="pill-badge">
                          {Math.round(tfPrediction.confidence * 100)}%
                          {tfPrediction.usedTfModel ? " · NN" : ""}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setTfPrediction(null)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                    <div className="tf-intent-fields">
                      {(tfPrediction.intent === "create_project_and_task" ||
                        tfPrediction.intent === "create_project") && (
                        <input
                          value={tfDraftProject}
                          onChange={(e) => setTfDraftProject(e.target.value)}
                          placeholder="Projekt neve..."
                        />
                      )}
                      {(tfPrediction.intent === "create_project_and_task" ||
                        tfPrediction.intent === "create_task") && (
                        <input
                          value={tfDraftTask}
                          onChange={(e) => setTfDraftTask(e.target.value)}
                          placeholder="Feladat címe..."
                        />
                      )}
                      <input
                        value={tfDraftAssignee}
                        onChange={(e) => setTfDraftAssignee(e.target.value)}
                        placeholder="Felelős (@)"
                        style={{ width: 130 }}
                      />
                      <input
                        type="date"
                        value={tfDraftDue}
                        onChange={(e) => setTfDraftDue(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={tfBusy}
                        onClick={handleExecuteTfSuggestion}
                      >
                        <Sparkles size={13} />
                        <span>{tfBusy ? "Folyamatban…" : "Létrehozás 1 kattintással"}</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="talk-composer-wrap talk-v2-composer-box">
                  {triggerMatch && triggerSuggestions.length > 0 && (
                    <div className="talk-trigger-popover">
                      <div className="eco-section-title">
                        {triggerMatch.sigil === "@"
                          ? "Ember vagy AI Agent meghívása (@)"
                          : triggerMatch.sigil === "+"
                            ? "Projekt csatolása vagy létrehozása (+)"
                            : "Feladat kiválasztása vagy létrehozása (#)"}
                      </div>
                      {triggerSuggestions.map((item, idx) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`talk-trigger-item ${idx === triggerHighlight ? "active" : ""}`}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            void handleSelectSuggestion(item);
                          }}
                        >
                          <strong>{item.label}</strong>
                          <span className="muted-sm">{item.sublabel}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <TalkDictationPanel
                    isHu={isHu}
                    expanded={showDictationPanel}
                    state={dictationState}
                    language={dictationLang}
                    autoSend={dictationAutoSend}
                    onChangeModel={(id) => {
                      setDictationModel(id);
                      dictationRef.current?.setModel(id);
                      try {
                        window.localStorage.setItem("talkpass-whisper-model", id);
                      } catch {
                        // ignore
                      }
                    }}
                    onChangeLanguage={(code) => {
                      setDictationLang(code);
                      try {
                        window.localStorage.setItem("talkpass-whisper-lang", code);
                      } catch {
                        // ignore
                      }
                    }}
                    onToggleAutoSend={(val) => {
                      setDictationAutoSend(val);
                      try {
                        window.localStorage.setItem("talkpass-whisper-autosend", String(val));
                      } catch {
                        // ignore
                      }
                    }}
                    onPreload={() => {
                      dictationRef.current?.preload().catch((e) => onShowToast(String(e)));
                    }}
                    onToggleRecord={() => void handleToggleDictation(dictationTarget)}
                    onCancelRecord={() => dictationRef.current?.cancelRecording()}
                    onClosePanel={() => setShowDictationPanel(false)}
                  />

                  <div className="talk-v2-composer-identity">
                    <div className="talk-v2-identity-strip">
                      <span className="muted-sm">Küldő:</span>
                      <strong>{effectiveSenderLabel}</strong>
                      {selfId?.verified ? (
                        <span className="talk-v2-id-pill verified">
                          <ShieldCheck size={10} /> SkillPass.ID
                        </span>
                      ) : (
                        <span className="talk-v2-id-pill local">Helyi</span>
                      )}
                      {selfId?.device_name && (
                        <span className="talk-v2-machine-chip">
                          <Laptop size={10} /> {selfId.device_name}
                        </span>
                      )}
                    </div>

                    <div className="talk-helper-bar">
                      {(directory?.agents.length || 0) > 0 && (
                        <label className="talk-v2-agent-picker">
                          <Bot size={12} />
                          <select
                            value={selectedAgentId}
                            onChange={(e) => setSelectedAgentId(e.target.value)}
                            title="AI Agent válasz kérése az üzenetre"
                          >
                            <option value="">Normál üzenet (Emberek / Gépek)</option>
                            {directory?.agents.map((ag) => (
                              <option key={ag.id} value={ag.id}>
                                AI Agent: {ag.name} ({ag.provider})
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <button type="button" className="btn-xs" onClick={() => insertSigil("@")}>
                        <AtSign size={11} /> Említés
                      </button>
                      <button type="button" className="btn-xs" onClick={() => insertSigil("+")}>
                        <FolderKanban size={11} /> + Projekt
                      </button>
                      <button type="button" className="btn-xs" onClick={() => insertSigil("#")}>
                        <Hash size={11} /> # Feladat
                      </button>
                      <button
                        type="button"
                        className={`btn-xs ${showDictationPanel ? "primary" : ""}`}
                        onClick={() => setShowDictationPanel((v) => !v)}
                        title="Lokális CPU Whisper diktálási beállítások"
                      >
                        <Cpu size={11} /> Diktálás
                      </button>
                    </div>
                  </div>

                  <form
                    className="talk-composer"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void sendTalkMessage(msgInput, attachUri ? "file" : "text");
                    }}
                  >
                    <input
                      ref={inputRef}
                      value={msgInput}
                      onChange={(e) => {
                        setMsgInput(e.target.value);
                        detectTrigger(e.target.value, e.target.selectionStart);
                      }}
                      onKeyDown={(e) => {
                        if (triggerMatch && triggerSuggestions.length > 0) {
                          if (e.key === "ArrowDown") {
                            e.preventDefault();
                            setTriggerHighlight((i) => (i + 1) % triggerSuggestions.length);
                            return;
                          }
                          if (e.key === "ArrowUp") {
                            e.preventDefault();
                            setTriggerHighlight(
                              (i) =>
                                (i - 1 + triggerSuggestions.length) % triggerSuggestions.length
                            );
                            return;
                          }
                          if (e.key === "Tab" || e.key === "Enter") {
                            e.preventDefault();
                            void handleSelectSuggestion(triggerSuggestions[triggerHighlight]);
                            return;
                          }
                          if (e.key === "Escape") {
                            setTriggerMatch(null);
                            return;
                          }
                        }
                      }}
                      placeholder={
                        activeAgentObj
                          ? `Kérdezd ${activeAgentObj.name} AI agentet...`
                          : isHu
                            ? "Üzenet Windows/Mac gépekre (@ember, +projekt, #feladat)..."
                            : "Message across Windows/Mac (@person, +project, #task)..."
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
                        title="Aktív FilePass mappa csatolása"
                      >
                        <Paperclip size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      className={`btn-sm dictation-rec-btn ${
                        dictationState.phase === "recording" && dictationTarget === "chat"
                          ? "recording"
                          : ""
                      }`}
                      disabled={dictationState.phase === "transcribing" || dictationState.phase === "loading"}
                      onClick={() => void handleToggleDictation("chat")}
                      title={
                        dictationState.phase === "recording"
                          ? "Diktálás befejezése és átírás (Whisper CPU)"
                          : "Hangdiktálás helyi ingyenes CPU modellel (Whisper ONNX)"
                      }
                    >
                      {dictationState.phase === "transcribing" || dictationState.phase === "loading" ? (
                        <Loader2 size={14} className="spin" />
                      ) : dictationState.phase === "recording" && dictationTarget === "chat" ? (
                        <Square size={14} />
                      ) : (
                        <Mic size={14} />
                      )}
                      <span>
                        {dictationState.phase === "recording" && dictationTarget === "chat"
                          ? "Stop"
                          : "Diktál"}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      disabled={sendingMsg}
                      onClick={() => void sendTalkMessage(msgInput, "transcript")}
                      title="Küldés hangátiratként"
                    >
                      <Sparkles size={14} />
                    </button>
                    <button type="submit" className="btn-sm primary" disabled={sendingMsg}>
                      {sendingMsg ? <Loader2 size={14} className="spin" /> : <Send size={14} />}
                    </button>
                  </form>
                </div>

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
                  <strong>Közös megbeszélés-jegyzet (Markdown)</strong>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className={`btn-sm dictation-rec-btn ${
                        dictationState.phase === "recording" && dictationTarget === "notes"
                          ? "recording"
                          : ""
                      }`}
                      disabled={dictationState.phase === "transcribing" || dictationState.phase === "loading"}
                      onClick={() => void handleToggleDictation("notes")}
                    >
                      {dictationState.phase === "transcribing" || dictationState.phase === "loading" ? (
                        <Loader2 size={14} className="spin" />
                      ) : dictationState.phase === "recording" && dictationTarget === "notes" ? (
                        <Square size={14} />
                      ) : (
                        <Mic size={14} />
                      )}
                      <span>
                        {dictationState.phase === "recording" && dictationTarget === "notes"
                          ? "Stop & Átírás"
                          : "Diktálás jegyzetbe (CPU)"}
                      </span>
                    </button>
                    <button type="button" className="btn-sm" onClick={handleExportNotes}>
                      <Download size={14} /> Export .md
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
                        onShowToast("Jegyzet mentve.");
                      }}
                    >
                      Mentés
                    </button>
                  </div>
                </div>
                {dictationTarget === "notes" && (
                  <TalkDictationPanel
                    isHu={isHu}
                    expanded={showDictationPanel}
                    state={dictationState}
                    language={dictationLang}
                    autoSend={dictationAutoSend}
                    onChangeModel={(id) => {
                      setDictationModel(id);
                      dictationRef.current?.setModel(id);
                      try {
                        window.localStorage.setItem("talkpass-whisper-model", id);
                      } catch {
                        // ignore
                      }
                    }}
                    onChangeLanguage={(code) => {
                      setDictationLang(code);
                      try {
                        window.localStorage.setItem("talkpass-whisper-lang", code);
                      } catch {
                        // ignore
                      }
                    }}
                    onToggleAutoSend={(val) => {
                      setDictationAutoSend(val);
                      try {
                        window.localStorage.setItem("talkpass-whisper-autosend", String(val));
                      } catch {
                        // ignore
                      }
                    }}
                    onPreload={() => {
                      dictationRef.current?.preload().catch((e) => onShowToast(String(e)));
                    }}
                    onToggleRecord={() => void handleToggleDictation("notes")}
                    onCancelRecord={() => dictationRef.current?.cancelRecording()}
                  />
                )}
                <textarea
                  rows={10}
                  value={notesDraft}
                  onChange={(e) => {
                    setNotesDraft(e.target.value);
                    setNotesDirty(true);
                  }}
                />
                <strong style={{ marginTop: 8 }}>Beszélőkhöz kötött átirat & elhangzottak</strong>
                <div className="talk-transcript-box">
                  {messages.map((m) => (
                    <div key={m.id} className="talk-transcript-row">
                      <strong>
                        {m.sender}
                        {m.sender_device_name ? ` (${m.sender_device_name})` : ""}:
                      </strong>{" "}
                      <span>{m.body}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === "whiteboard" && (
              <TalkWhiteboard
                channelName={activeChannel.name}
                currentUserLabel={effectiveSenderLabel}
                strokes={strokes}
                onSaveStrokes={(next) => void saveWhiteboard(next)}
                onBroadcastStroke={(stroke) =>
                  wbSignalRef.current?.send({ type: "wb_stroke", stroke })
                }
                onBroadcastClear={() => wbSignalRef.current?.send({ type: "wb_clear" })}
              />
            )}

            {tab === "files" && (
              <div className="talk-files-panel">
                <div className="drive-detail-card">
                  <h4>Meghívott Projekt & Mappa</h4>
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
                      <option value="">Nincs projekt társítva</option>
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
                        <FolderKanban size={13} /> Megnyitás ProjectPass-ban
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
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => setFolderPickerOpen(true)}
                    >
                      <FolderOpen size={13} /> {t("picker.browse")}
                    </button>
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
                  <h4>Megosztott fájlok a beszélgetésben</h4>
                  {sharedFiles.length === 0 ? (
                    <div className="muted-sm">Még nincs megosztott fájl.</div>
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
      {folderPickerOpen && activeChannel && (
        <FolderPickerModal
          initialUri={activeChannel.linked_folder_uri || activeLocalUri || "local:///"}
          onSelect={async (uri) => {
            const upd = await api.updateTalkChannel(activeChannel.id, {
              linked_folder_uri: uri,
            });
            setChannels((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
            onShowToast(`${uri} — ${isHu ? "csatolva." : "attached."}`);
          }}
          onClose={() => setFolderPickerOpen(false)}
        />
      )}
    </div>
  );
};

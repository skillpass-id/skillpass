import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AtSign,
  Brain,
  CheckSquare,
  Cpu,
  Download,
  FileText,
  FolderKanban,
  FolderOpen,
  Hash,
  Languages,
  Loader2,
  MessageSquare,
  Mic,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Square,
  Users,
  X,
} from "lucide-react";
import { api, connectSignalSocket } from "../api/client";
import { FolderPickerModal } from "./FolderPickerModal";
import { useI18n } from "../i18n/I18nContext";
import type {
  ContactDto,
  ProjectDto,
  TalkChannelDto,
  TalkMessageDto,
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

export const TalkPassView: React.FC<TalkPassViewProps> = ({
  onOpenProjectPass,
  onOpenUriInFilePass,
  onShowToast,
  currentUserLabel = "Én",
  activeLocalUri,
  initialChannelId,
}) => {
  const { lang, bcp47, t } = useI18n();
  const isHu = lang === "hu";
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);

  const [channels, setChannels] = useState<TalkChannelDto[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [messages, setMessages] = useState<TalkMessageDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [tab, setTab] = useState<"chat" | "notes" | "whiteboard" | "files">("chat");

  const [showNewChannel, setShowNewChannel] = useState(false);
  const [newChnName, setNewChnName] = useState("");
  const [newChnTopic, setNewChnTopic] = useState("");
  const [msgInput, setMsgInput] = useState("");
  const [speakerName, setSpeakerName] = useState(currentUserLabel);
  const [attachUri, setAttachUri] = useState("");
  const [attachName, setAttachName] = useState("");
  const [subtitleLang, setSubtitleLang] = useState("en");
  const [liveSubtitle, setLiveSubtitle] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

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
  const signalRef = useRef<{ send: (p: Record<string, unknown>) => void; close: () => void } | null>(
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

  useEffect(() => {
    initTalkIntentModel().then((ok) => setTfReady(ok));
    const unsubDict = dictationRef.current?.subscribe(setDictationState);
    return () => {
      unsubDict?.();
      dictationRef.current?.dispose();
      void callEngineRef.current?.leave();
    };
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

  // Debounced TensorFlow.js intent detection as user types
  useEffect(() => {
    const trimmed = msgInput.trim();
    if (trimmed.length < 6) return;
    const t = window.setTimeout(async () => {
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
    return () => window.clearTimeout(t);
  }, [msgInput, linkedProject?.name, activeChannel?.participants]);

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
      const existing: TriggerSuggestion[] = contacts
        .filter((c) => c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q))
        .slice(0, 6)
        .map((c) => ({
          id: `cnt_${c.id}`,
          label: `@${c.name}`,
          sublabel: c.email || c.company || "Névjegy meghívása",
          value: c.name,
        }));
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
      .filter((t) => t.title.toLowerCase().includes(q))
      .slice(0, 6)
      .map((t) => ({
        id: `tsk_${t.id}`,
        label: `#${t.title}`,
        sublabel: `${t.status}${t.assignee ? ` · @${t.assignee}` : ""}`,
        value: t.title,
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
  }, [triggerMatch, contacts, projects, linkedProject]);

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
    const t = await api.createProjectTask(prj.id, {
      title: taskTitle.trim(),
      assignee: assigneeName || "",
      due_date: dueDate || "",
      folder_uri: activeChannel.linked_folder_uri || "",
      source_ref: `talkpass:${activeChannel.id}`,
    });
    setProjects((prev) =>
      prev.map((p) => (p.id === prj!.id ? { ...p, tasks: [t, ...p.tasks] } : p))
    );
    onShowToast(isHu ? `Feladat létrehozva (#${t.title})` : `Created task #${t.title}`);
    return { project: prj, task: t };
  };

  const handleSelectSuggestion = async (item: TriggerSuggestion) => {
    if (!triggerMatch) return;
    const tokenText = item.value.includes(" ")
      ? `${triggerMatch.sigil}"${item.value}"`
      : `${triggerMatch.sigil}${item.value}`;

    try {
      if (triggerMatch.sigil === "@") {
        await invitePersonByName(item.value);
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
    if (!activeChannel) return;
    if (!bodyText.trim() && !attachUri.trim()) return;

    const parsedTokens = extractTalkTokens(bodyText);
    for (const person of parsedTokens.mentions) {
      await invitePersonByName(person).catch(() => {});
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
      signalRef.current?.send({ type: "talk_message", payload: msg });
      setMsgInput("");
      setAttachUri("");
      setAttachName("");
      setTriggerMatch(null);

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
      });
      setMessages((prev) => [...prev, sysMsg]);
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
            <Plus size={14} /> Szoba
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
            <span>Résztvevők & Névjegyek</span>
          </div>
          <div className="talk-part-chips">
            {activeChannel?.participants.map((p) => (
              <button
                key={p}
                type="button"
                className={`pill-badge btn-pill ${speakerName === p ? "warn" : ""}`}
                onClick={() => setSpeakerName(p)}
                title="Aktív beszélő váltása"
              >
                {p}
              </button>
            ))}
            {contacts.slice(0, 6).map((c) => (
              <button
                key={c.id}
                type="button"
                className="pill-badge btn-pill"
                onClick={() => invitePersonByName(c.name)}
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
            <p>Válassz vagy hozz létre egy szobát.</p>
          </div>
        ) : (
          <>
            <div className="superapp-header">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h2>{activeChannel.name}</h2>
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
                <div className="muted-sm">{activeChannel.topic || "TalkPass Csapatmunka"}</div>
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
                  currentUserLabel={speakerName || currentUserLabel}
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

                <div className="talk-messages-scroll">
                  {messages.length === 0 ? (
                    <div className="muted-sm" style={{ padding: 16 }}>
                      Próbáld ki: írj <code>@</code>-ot ember meghívásához, <code>+</code>-t
                      projekthez, <code>#</code>-ot feladathoz — vagy indíts valódi több résztvevős
                      WebRTC videó/hanghívást fent!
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
                    ))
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

                <div className="talk-composer-wrap">
                  {triggerMatch && triggerSuggestions.length > 0 && (
                    <div className="talk-trigger-popover">
                      <div className="eco-section-title">
                        {triggerMatch.sigil === "@"
                          ? "Ember meghívása (@)"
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

                  <div className="talk-helper-bar">
                    <span className="muted-sm">Gyors parancsok:</span>
                    <button type="button" className="btn-xs" onClick={() => insertSigil("@")}>
                      <AtSign size={11} /> Ember meghívása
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
                      <Cpu size={11} /> Diktálás (CPU AI)
                    </button>
                  </div>

                  <form
                    className="talk-composer"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void sendTalkMessage(msgInput, attachUri ? "file" : "text");
                    }}
                  >
                    <select
                      className="lang-select"
                      value={speakerName}
                      onChange={(e) => setSpeakerName(e.target.value)}
                      title="Aktív beszélő"
                    >
                      <option value={currentUserLabel}>{currentUserLabel}</option>
                      {contacts.map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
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
                        isHu
                          ? "Üzenet (@ember, +projekt, #feladat — vagy írj szabadon projekt/feladat kérést)..."
                          : "Message (@person, +project, #task)..."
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
                      onClick={() => void sendTalkMessage(msgInput, "transcript")}
                      title="Küldés beszélőkhöz kötött hangátiratként"
                    >
                      <Sparkles size={14} />
                    </button>
                    <button type="submit" className="btn-sm primary">
                      <Send size={14} />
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
                      <strong>{m.sender}:</strong> <span>{m.body}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === "whiteboard" && (
              <TalkWhiteboard
                channelName={activeChannel.name}
                currentUserLabel={currentUserLabel}
                strokes={strokes}
                onSaveStrokes={(next) => void saveWhiteboard(next)}
                onBroadcastStroke={(stroke) =>
                  signalRef.current?.send({ type: "wb_stroke", stroke })
                }
                onBroadcastClear={() => signalRef.current?.send({ type: "wb_clear" })}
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

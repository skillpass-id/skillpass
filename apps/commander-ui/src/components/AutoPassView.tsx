import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Clock,
  Copy,
  Edit3,
  Eye,
  FolderOpen,
  Hand,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { FolderPickerModal } from "./FolderPickerModal";
import { useI18n } from "../i18n/I18nContext";
import type {
  AgentDto,
  AutomationActionStepDto,
  AutomationConditionDto,
  AutomationDto,
  AutomationRunDto,
  ProjectDto,
} from "../types/api";

interface AutoPassViewProps {
  onShowToast: (msg: string) => void;
}

type TriggerKind = "watch" | "event" | "schedule" | "manual";
type FilterMode = "all" | "active" | "paused" | TriggerKind;

const TRIGGER_OPTIONS: Array<{
  id: TriggerKind;
  titleHu: string;
  descHu: string;
  badge: string;
}> = [
  {
    id: "watch",
    titleHu: "Mappa / Tárhely figyelő",
    descHu: "Folyamatosan ellenőrzi a kijelölt mappát vagy szabad lemezhelyet (30 mp-ként).",
    badge: "👁️ Figyelő",
  },
  {
    id: "event",
    titleHu: "Esemény alapú",
    descHu: "Azonnal elindul, ha egy SafeCopy másolás vagy áthelyezés elkészül.",
    badge: "⚡ Esemény",
  },
  {
    id: "schedule",
    titleHu: "Időzített ismétlés",
    descHu: "Megadott percenként, óránként vagy naponta automatikusan lefut.",
    badge: "⏰ Időzített",
  },
  {
    id: "manual",
    titleHu: "Kézi gombnyomásra",
    descHu: "Akkor fut le, amikor a „Futtatás most” gombra kattintasz.",
    badge: "👆 Kézi",
  },
];

const INTERVAL_PRESETS = [
  { mins: 5, label: "5 perc" },
  { mins: 15, label: "15 perc" },
  { mins: 30, label: "30 perc" },
  { mins: 60, label: "Óránként" },
  { mins: 360, label: "6 óránként" },
  { mins: 720, label: "12 óránként" },
  { mins: 1440, label: "Naponta" },
  { mins: 10080, label: "Hetente" },
];

const COOLDOWN_PRESETS = [
  { mins: 5, label: "5 perc" },
  { mins: 15, label: "15 perc" },
  { mins: 60, label: "1 óra" },
  { mins: 360, label: "6 óra" },
  { mins: 1440, label: "1 nap" },
];

const CONDITION_TYPES = [
  {
    id: "folder_size_exceeds",
    labelHu: "Mappa mérete meghaladja",
    defaultOp: "gt",
    defaultVal: "500",
    unit: "MB",
  },
  {
    id: "folder_file_count",
    labelHu: "Fájlok száma a mappában",
    defaultOp: "gt",
    defaultVal: "100",
    unit: "db",
  },
  {
    id: "disk_low_space",
    labelHu: "Szabad lemezhely kevesebb mint",
    defaultOp: "lt",
    defaultVal: "15",
    unit: "GB",
  },
  {
    id: "path_exists",
    labelHu: "Útvonal / fájl létezik",
    defaultOp: "eq",
    defaultVal: "true",
    unit: "",
  },
  {
    id: "transfer_completed",
    labelHu: "Átvitel neve tartalmazza",
    defaultOp: "contains",
    defaultVal: "",
    unit: "szöveg",
  },
];

const ACTION_TYPES = [
  { id: "notify_in_app", labelHu: "🔔 Értesítés küldése", shortHu: "🔔 Értesítés" },
  { id: "talk_message", labelHu: "💬 TalkPass üzenet", shortHu: "💬 TalkPass" },
  { id: "create_task", labelHu: "📋 ProjectPass feladat", shortHu: "📋 Új feladat" },
  { id: "create_note", labelHu: "📝 NotesPass jegyzet", shortHu: "📝 Új jegyzet" },
  { id: "sync_now", labelHu: "🔄 Azonnali P2P Sync", shortHu: "🔄 P2P Sync" },
  { id: "queue_job", labelHu: "🕸️ QueuePass feladat", shortHu: "🕸️ QueuePass" },
  { id: "agent_prompt", labelHu: "🤖 AgentPass AI elemzés", shortHu: "🤖 AI Agent" },
  { id: "cloud_probe", labelHu: "☁️ CloudPass ellenőrzés", shortHu: "☁️ Cloud teszt" },
];

const TEMPLATE_VARS = [
  { token: "{{folder}}", label: "+ Mappa" },
  { token: "{{size_mb}}", label: "+ Méret (MB)" },
  { token: "{{file_count}}", label: "+ Fájlszám" },
  { token: "{{free_gb}}", label: "+ Szabad GB" },
  { token: "{{transfer_name}}", label: "+ Átvitel neve" },
];

function formatMinutesHu(mins: number): string {
  if (mins >= 10080 && mins % 10080 === 0) return `${mins / 10080} hetente`;
  if (mins >= 1440 && mins % 1440 === 0) return `${mins / 1440} naponta`;
  if (mins >= 60 && mins % 60 === 0) return `${mins / 60} óránként`;
  return `${mins} percenként`;
}

function shortConditionLabel(c: AutomationConditionDto): string {
  const ct = CONDITION_TYPES.find((x) => x.id === c.kind);
  const opSym =
    c.operator === "gt" ? ">" : c.operator === "lt" ? "<" : c.operator === "contains" ? "~" : "=";
  if (c.kind === "path_exists") return "Fájl/mappa létezik";
  if (c.kind === "transfer_completed") {
    return c.value ? `Átvitel ~ "${c.value}"` : "Bármely befejezett átvitel";
  }
  const unit = ct?.unit ? ` ${ct.unit}` : "";
  return `${ct?.labelHu || c.kind} ${opSym} ${c.value}${unit}`;
}

function shortActionLabel(a: AutomationActionStepDto): string {
  return ACTION_TYPES.find((x) => x.id === a.kind)?.shortHu || a.kind;
}

function describeSentence(params: {
  triggerKind: TriggerKind;
  watchPath: string;
  intervalMin: number;
  cooldownMin: number;
  conditionLogic: "all" | "any";
  conditions: AutomationConditionDto[];
  actions: AutomationActionStepDto[];
}): string {
  const whenPart =
    params.triggerKind === "watch"
      ? `30 másodpercenként figyeli a(z) „${params.watchPath.trim() || "kiválasztott"}” útvonalat (${params.cooldownMin}p türelmi idővel)`
      : params.triggerKind === "event"
        ? "Amikor egy SafeCopy másolás / átvitel befejeződik"
        : params.triggerKind === "schedule"
          ? `Időzítve: ${formatMinutesHu(Math.max(1, params.intervalMin))}`
          : "Kézi indításkor";

  const condPart =
    params.conditions.length > 0
      ? ` — HA ${params.conditions
          .map(shortConditionLabel)
          .join(params.conditionLogic === "any" ? " VAGY " : " ÉS ")}`
      : "";

  const actPart =
    params.actions.length > 0
      ? ` ➔ AKKOR: ${params.actions.map(shortActionLabel).join(" → ")}`
      : "";

  return `${whenPart}${condPart}${actPart}.`;
}

interface RecipePreset {
  id: string;
  emoji: string;
  title: string;
  desc: string;
  name: string;
  triggerKind: TriggerKind;
  eventType: string;
  intervalMin: number;
  cooldownMin: number;
  conditionLogic: "all" | "any";
  conditions: AutomationConditionDto[];
  actions: AutomationActionStepDto[];
}

const RECIPES: RecipePreset[] = [
  {
    id: "folder_size",
    emoji: "📁",
    title: "Nagy mappa figyelő",
    desc: "Szól és TalkPass-ba ír, ha egy mappa 500 MB fölé nő.",
    name: "Mappa méret riasztás (> 500 MB)",
    triggerKind: "watch",
    eventType: "folder_size_exceeds",
    intervalMin: 60,
    cooldownMin: 15,
    conditionLogic: "all",
    conditions: [{ kind: "folder_size_exceeds", path: "", operator: "gt", value: "500" }],
    actions: [
      {
        kind: "notify_in_app",
        config: { message: "Figyelem: {{folder}} mérete {{size_mb}} MB ({{file_count}} fájl)!" },
      },
      {
        kind: "talk_message",
        config: { message: "📦 AutoPass: {{folder}} elérte a(z) {{size_mb}} MB méretet." },
      },
    ],
  },
  {
    id: "transfer_done",
    emoji: "✅",
    title: "Másolás kész értesítő",
    desc: "Azonnal jelez, amint egy nagyobb SafeCopy másolás lefutott.",
    name: "Másolás elkészült ➔ Értesítés & TalkPass",
    triggerKind: "event",
    eventType: "transfer_completed",
    intervalMin: 60,
    cooldownMin: 5,
    conditionLogic: "all",
    conditions: [{ kind: "transfer_completed", path: "", operator: "contains", value: "" }],
    actions: [
      {
        kind: "notify_in_app",
        config: {
          message: "✅ Másolás kész: {{transfer_name}} ({{file_count}} fájl, {{size_mb}} MB)",
        },
      },
      {
        kind: "talk_message",
        config: { message: "✅ Átvitel befejezve: {{transfer_name}} ({{size_mb}} MB)" },
      },
    ],
  },
  {
    id: "disk_low",
    emoji: "💾",
    title: "Kevés tárhely riasztás",
    desc: "Figyelmeztet és ProjectPass teendőt nyit 15 GB szabad hely alatt.",
    name: "Kevés tárhely figyelmeztetés (< 15 GB)",
    triggerKind: "watch",
    eventType: "disk_low_space",
    intervalMin: 60,
    cooldownMin: 60,
    conditionLogic: "all",
    conditions: [{ kind: "disk_low_space", path: "/", operator: "lt", value: "15" }],
    actions: [
      { kind: "notify_in_app", config: { message: "⚠️ Kevés szabad hely ({{free_gb}} GB maradt)!" } },
      {
        kind: "create_task",
        config: { project_id: "", title: "Lemezterület felszabadítása ({{free_gb}} GB szabad)" },
      },
    ],
  },
  {
    id: "hourly_sync",
    emoji: "🔄",
    title: "Óránkénti P2P + Cloud",
    desc: "Minden órában lefuttatja a P2P szinkront és Cloud ellenőrzést.",
    name: "Óránkénti P2P Sync + Cloud próba",
    triggerKind: "schedule",
    eventType: "schedule",
    intervalMin: 60,
    cooldownMin: 15,
    conditionLogic: "all",
    conditions: [],
    actions: [
      { kind: "sync_now", config: {} },
      { kind: "cloud_probe", config: {} },
    ],
  },
  {
    id: "agent_audit",
    emoji: "🤖",
    title: "Napi AI Agent riport",
    desc: "12 óránként összefoglalót kér a választott AgentPass agenttől.",
    name: "Ütemezett AgentPass összefoglaló",
    triggerKind: "schedule",
    eventType: "schedule",
    intervalMin: 720,
    cooldownMin: 15,
    conditionLogic: "all",
    conditions: [],
    actions: [
      {
        kind: "agent_prompt",
        config: {
          agent_id: "",
          project_id: "",
          prompt:
            "Készíts rövid, lényegretörő összefoglalót a projektek aktuális állapotáról és a közelgő határidőkről!",
        },
      },
    ],
  },
  {
    id: "daily_note",
    emoji: "📝",
    title: "Napi jegyzet emlékeztető",
    desc: "Minden nap létrehoz egy tiszta napi fókusz jegyzetet NotesPass-ban.",
    name: "Napi NotesPass fókusz jegyzet",
    triggerKind: "schedule",
    eventType: "schedule",
    intervalMin: 1440,
    cooldownMin: 60,
    conditionLogic: "all",
    conditions: [],
    actions: [
      {
        kind: "create_note",
        config: { title: "Napi teendők & fókusz — {{folder}}" },
      },
    ],
  },
];

export const AutoPassView: React.FC<AutoPassViewProps> = ({ onShowToast }) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [items, setItems] = useState<AutomationDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [runsByAuto, setRunsByAuto] = useState<Record<string, AutomationRunDto[]>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningId, setRunningId] = useState<string | null>(null);

  // Dashboard navigation state
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [search, setSearch] = useState("");
  const [showRecipes, setShowRecipes] = useState(false);

  // Guided Builder Modal state
  const [builderOpen, setBuilderOpen] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState<number | "main" | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [triggerKind, setTriggerKind] = useState<TriggerKind>("watch");
  const [eventType, setEventType] = useState("folder_size_exceeds");
  const [intervalMin, setIntervalMin] = useState(60);
  const [cooldownMin, setCooldownMin] = useState(15);
  const [watchPath, setWatchPath] = useState("");
  const [thresholdMb, setThresholdMb] = useState(500);
  const [conditionLogic, setConditionLogic] = useState<"all" | "any">("all");
  const [conditions, setConditions] = useState<AutomationConditionDto[]>([
    { kind: "folder_size_exceeds", path: "", operator: "gt", value: "500" },
  ]);
  const [actions, setActions] = useState<AutomationActionStepDto[]>([
    {
      kind: "notify_in_app",
      config: { message: "Mappa méret túllépés: {{folder}} ({{size_mb}} MB)" },
    },
  ]);
  const [targetProjectId, setTargetProjectId] = useState("");
  const [targetAgentId, setTargetAgentId] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [autos, prjs, ags] = await Promise.all([
        api.listAutomations(),
        api.listProjects().catch(() => []),
        api.listAgents().catch(() => []),
      ]);
      setItems(autos);
      setProjects(prjs);
      setAgents(ags);
      if (prjs.length > 0 && !targetProjectId) setTargetProjectId(prjs[0].id);
      if (ags.length > 0 && !targetAgentId) setTargetAgentId(ags[0].id);
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setLoading(false);
    }
  }, [onShowToast, targetProjectId, targetAgentId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openBlankBuilder = () => {
    setEditingId(null);
    setName("");
    setDescription("");
    setTriggerKind("watch");
    setEventType("folder_size_exceeds");
    setIntervalMin(60);
    setCooldownMin(15);
    setWatchPath("");
    setThresholdMb(500);
    setConditionLogic("all");
    setConditions([{ kind: "folder_size_exceeds", path: "", operator: "gt", value: "500" }]);
    setActions([
      {
        kind: "notify_in_app",
        config: { message: "AutoPass riasztás: {{folder}} ({{size_mb}} MB)" },
      },
    ]);
    setBuilderOpen(true);
  };

  const openRecipeInBuilder = (r: RecipePreset) => {
    setEditingId(null);
    setName(r.name);
    setDescription(r.desc);
    setTriggerKind(r.triggerKind);
    setEventType(r.eventType);
    setIntervalMin(r.intervalMin);
    setCooldownMin(r.cooldownMin);
    setWatchPath("");
    setConditionLogic(r.conditionLogic);
    setConditions(r.conditions.map((c) => ({ ...c })));
    setActions(
      r.actions.map((a) => ({
        kind: a.kind,
        config: {
          ...a.config,
          ...(a.kind === "create_task" || a.kind === "agent_prompt"
            ? { project_id: a.config.project_id || targetProjectId }
            : {}),
          ...(a.kind === "agent_prompt"
            ? { agent_id: a.config.agent_id || targetAgentId }
            : {}),
        },
      }))
    );
    setBuilderOpen(true);
  };

  const populateBuilderFromDto = (a: AutomationDto, asCopy: boolean) => {
    setEditingId(asCopy ? null : a.id);
    setName(asCopy ? `${a.name} (másolat)` : a.name);
    setDescription(a.description);
    setTriggerKind((a.trigger_kind as TriggerKind) || "schedule");
    setEventType(a.event_type || "folder_size_exceeds");
    setIntervalMin(a.interval_minutes || 60);
    setCooldownMin(a.cooldown_minutes || 15);
    setWatchPath(a.watch_path || "");
    setThresholdMb(a.threshold_mb || 500);
    setConditionLogic(a.condition_logic === "any" ? "any" : "all");
    setConditions(
      a.conditions && a.conditions.length > 0
        ? a.conditions.map((c) => ({ ...c }))
        : a.trigger_kind === "watch"
          ? [
              {
                kind: a.event_type || "folder_size_exceeds",
                path: a.watch_path || "",
                operator: "gt",
                value: String(a.threshold_mb || 500),
              },
            ]
          : []
    );
    setActions(
      a.actions && a.actions.length > 0
        ? a.actions.map((x) => ({ kind: x.kind, config: { ...x.config } }))
        : [{ kind: a.action_kind || "notify_in_app", config: { ...(a.action_config || {}) } }]
    );
    setBuilderOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const normalizedConds = conditions.map((c) => ({
        ...c,
        path: c.path.trim() || watchPath.trim(),
      }));
      const firstAction = actions[0] || { kind: "notify_in_app", config: {} };
      const saved = await api.upsertAutomation({
        id: editingId || undefined,
        name: name.trim(),
        description: description.trim(),
        enabled: true,
        trigger_kind: triggerKind,
        schedule_kind: "interval",
        interval_minutes: Math.max(1, Number(intervalMin) || 60),
        event_type: eventType,
        action_kind: firstAction.kind,
        action_config: firstAction.config,
        watch_path: watchPath.trim(),
        threshold_mb: Number(thresholdMb) || 0,
        condition_logic: conditionLogic,
        conditions: normalizedConds,
        actions,
        cooldown_minutes: Math.max(1, Number(cooldownMin) || 15),
      });
      setItems((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)]);
      setBuilderOpen(false);
      onShowToast(editingId ? "Automatizmus frissítve." : "Új automatizmus elindítva!");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleRunNow = async (a: AutomationDto) => {
    setRunningId(a.id);
    try {
      const run = await api.runAutomationNow(a.id);
      onShowToast(`${a.name}: ${run.output}`);
      const [list, fresh] = await Promise.all([
        api.listAutomationRuns(a.id),
        api.listAutomations(),
      ]);
      setRunsByAuto((prev) => ({ ...prev, [a.id]: list }));
      setItems(fresh);
    } catch (err) {
      onShowToast(String(err));
    } finally {
      setRunningId(null);
    }
  };

  const handleToggleEnabled = async (a: AutomationDto) => {
    try {
      const saved = await api.updateAutomation(a.id, {
        ...a,
        enabled: !a.enabled,
      });
      setItems((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      onShowToast(saved.enabled ? `${saved.name} bekapcsolva.` : `${saved.name} szüneteltetve.`);
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const toggleHistory = async (id: string) => {
    if (expandedId === id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(id);
    try {
      const list = await api.listAutomationRuns(id);
      setRunsByAuto((prev) => ({ ...prev, [id]: list }));
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteAutomation(id);
      setItems((prev) => prev.filter((x) => x.id !== id));
      onShowToast("Automatizmus törölve.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const counts = useMemo(() => {
    return {
      all: items.length,
      active: items.filter((i) => i.enabled).length,
      paused: items.filter((i) => !i.enabled).length,
      watch: items.filter((i) => i.trigger_kind === "watch").length,
      event: items.filter((i) => i.trigger_kind === "event").length,
      schedule: items.filter((i) => i.trigger_kind === "schedule").length,
      manual: items.filter((i) => i.trigger_kind === "manual").length,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((a) => {
      if (filterMode === "active" && !a.enabled) return false;
      if (filterMode === "paused" && a.enabled) return false;
      if (
        (filterMode === "watch" ||
          filterMode === "event" ||
          filterMode === "schedule" ||
          filterMode === "manual") &&
        a.trigger_kind !== filterMode
      ) {
        return false;
      }
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        (a.watch_path || "").toLowerCase().includes(q) ||
        a.action_kind.toLowerCase().includes(q)
      );
    });
  }, [items, filterMode, search]);

  const moveStep = (idx: number, delta: -1 | 1) => {
    setActions((prev) => {
      const nextIdx = idx + delta;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const clone = [...prev];
      const [item] = clone.splice(idx, 1);
      clone.splice(nextIdx, 0, item);
      return clone;
    });
  };

  const appendVarToStep = (idx: number, token: string) => {
    setActions((prev) =>
      prev.map((a, i) => {
        if (i !== idx) return a;
        const key =
          a.kind === "create_task" || a.kind === "create_note" || a.kind === "queue_job"
            ? "title"
            : a.kind === "agent_prompt"
              ? "prompt"
              : "message";
        const cur = String(a.config[key] ?? "");
        const sep = cur && !cur.endsWith(" ") ? " " : "";
        return { ...a, config: { ...a.config, [key]: `${cur}${sep}${token}` } };
      })
    );
  };

  const liveSentence = useMemo(
    () =>
      describeSentence({
        triggerKind,
        watchPath,
        intervalMin,
        cooldownMin,
        conditionLogic,
        conditions,
        actions,
      }),
    [triggerKind, watchPath, intervalMin, cooldownMin, conditionLogic, conditions, actions]
  );

  return (
    <div className="suite-page">
      {/* Clean Header */}
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div className="auto-brand-icon">
            <Zap size={20} color="#fff" />
          </div>
          <div>
            <h2 style={{ margin: 0 }}>AutoPass — Automatizmus Stúdió</h2>
            <div className="muted-sm">
              {isHu
                ? "Átlátható MIKOR → HA → AKKOR szabályok független háttérfutással, sablonokkal és 1-kattintásos kapcsolóval"
                : "Visual WHEN → IF → THEN automation studio with independent background execution"}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <div className="superapp-search" style={{ minWidth: 200 }}>
            <Search size={14} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isHu ? "Keresés a szabályok közt..." : "Search rules..."}
            />
          </div>
          <button
            type="button"
            className={`btn-sm ${showRecipes ? "primary" : ""}`}
            onClick={() => setShowRecipes((v) => !v)}
          >
            <Sparkles size={14} /> Kész sablonok
          </button>
          <button type="button" className="btn-primary btn-sm" onClick={openBlankBuilder}>
            <Plus size={14} /> + Új automatizmus
          </button>
          <button type="button" className="icon-btn" onClick={loadAll} title="Frissítés">
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {/* Filter & Status Bar */}
      <div className="auto-filter-strip">
        {(
          [
            { id: "all", label: `Összes (${counts.all})` },
            { id: "active", label: `● Aktív (${counts.active})` },
            { id: "paused", label: `⏸ Szünetel (${counts.paused})` },
            { id: "watch", label: `👁️ Figyelők (${counts.watch})` },
            { id: "event", label: `⚡ Események (${counts.event})` },
            { id: "schedule", label: `⏰ Időzítettek (${counts.schedule})` },
            { id: "manual", label: `👆 Kézi (${counts.manual})` },
          ] as Array<{ id: FilterMode; label: string }>
        ).map((f) => (
          <button
            key={f.id}
            type="button"
            className={`crm-kpi-pill ${filterMode === f.id ? "active" : ""}`}
            onClick={() => setFilterMode(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Visual Recipe Gallery (shown when toggled or when user has 0 rules) */}
      {(showRecipes || (!loading && items.length === 0)) && (
        <section className="drive-detail-card" style={{ gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ fontSize: 13.5 }}>
              ✨ Válassz egy kész receptet — egy kattintással testreszabhatod
            </strong>
            {items.length > 0 && (
              <button
                type="button"
                className="btn-xs"
                onClick={() => setShowRecipes(false)}
              >
                Elrejtés
              </button>
            )}
          </div>
          <div className="auto-recipe-grid">
            {RECIPES.map((r) => (
              <button
                key={r.id}
                type="button"
                className="auto-recipe-card"
                onClick={() => openRecipeInBuilder(r)}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 20 }}>{r.emoji}</span>
                  <strong style={{ fontSize: 13.5 }}>{r.title}</strong>
                </div>
                <div className="muted-sm">{r.desc}</div>
                <div className="auto-recipe-flow">
                  <span className="auto-flow-pill trigger">
                    {TRIGGER_OPTIONS.find((t) => t.id === r.triggerKind)?.badge}
                  </span>
                  <span className="auto-flow-arrow">→</span>
                  {r.actions.map((act, i) => (
                    <span key={i} className="auto-flow-pill action">
                      {shortActionLabel(act)}
                    </span>
                  ))}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Rules List (Clean Visual Flow Cards) */}
      {loading ? (
        <div className="superapp-empty">Automatizmusok betöltése...</div>
      ) : filteredItems.length === 0 ? (
        <div className="superapp-empty">
          Nincs szabály ebben a nézetben. Kattints felül a „+ Új automatizmus” gombra vagy válassz
          egy sablont!
        </div>
      ) : (
        <div className="suite-card-list">
          {filteredItems.map((a) => {
            const runs = runsByAuto[a.id] || [];
            const conds = a.conditions || [];
            const acts =
              a.actions && a.actions.length > 0
                ? a.actions
                : [{ kind: a.action_kind || "notify_in_app", config: a.action_config || {} }];
            const tKind = (a.trigger_kind as TriggerKind) || "schedule";
            const triggerLabel =
              tKind === "watch"
                ? `👁️ Figyelő${a.watch_path ? ` · ${a.watch_path.split("/").filter(Boolean).pop() || a.watch_path}` : ""}`
                : tKind === "event"
                  ? "⚡ SafeCopy átvitel kész"
                  : tKind === "schedule"
                    ? `⏰ ${formatMinutesHu(a.interval_minutes || 60)}`
                    : "👆 Kézi indítás";

            return (
              <article
                key={a.id}
                className={`auto-flow-card ${a.enabled ? "" : "disabled"}`}
              >
                <div className="auto-flow-head">
                  <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={a.enabled}
                      className={`auto-switch ${a.enabled ? "on" : ""}`}
                      onClick={() => void handleToggleEnabled(a)}
                      title={a.enabled ? "Szüneteltetés" : "Bekapcsolás"}
                    >
                      <span className="auto-switch-thumb" />
                    </button>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <strong style={{ fontSize: 15 }}>{a.name}</strong>
                        <span className={`pill-badge ${a.enabled ? "online" : ""}`}>
                          {a.enabled ? "Aktív" : "Szünetel"}
                        </span>
                      </div>
                      {a.description && (
                        <div className="muted-sm" style={{ marginTop: 2 }}>
                          {a.description}
                        </div>
                      )}
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <button
                      type="button"
                      className="btn-sm primary"
                      disabled={runningId === a.id}
                      onClick={() => void handleRunNow(a)}
                    >
                      {runningId === a.id ? (
                        <Loader2 size={13} className="spin" />
                      ) : (
                        <Play size={13} />
                      )}{" "}
                      Futtatás
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => populateBuilderFromDto(a, false)}
                    >
                      <Edit3 size={13} /> Szerkesztés
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => populateBuilderFromDto(a, true)}
                      title="Szabály duplikálása"
                    >
                      <Copy size={14} />
                    </button>
                    <button
                      type="button"
                      className={`btn-sm ${expandedId === a.id ? "primary" : ""}`}
                      onClick={() => void toggleHistory(a.id)}
                    >
                      <Clock size={13} /> Napló ({a.run_count})
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => void handleDelete(a.id)}
                      title="Törlés"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {/* Visual MIKOR -> HA -> AKKOR Flow Strip */}
                <div className="auto-flow-strip">
                  <span className="auto-flow-pill trigger">{triggerLabel}</span>
                  {conds.length > 0 && (
                    <>
                      <span className="auto-flow-arrow">→</span>
                      {conds.map((c, ci) => (
                        <React.Fragment key={ci}>
                          {ci > 0 && (
                            <span className="muted-sm" style={{ fontWeight: 700 }}>
                              {a.condition_logic === "any" ? "VAGY" : "ÉS"}
                            </span>
                          )}
                          <span className="auto-flow-pill cond">{shortConditionLabel(c)}</span>
                        </React.Fragment>
                      ))}
                    </>
                  )}
                  <span className="auto-flow-arrow">→</span>
                  {acts.map((act, ai) => (
                    <React.Fragment key={ai}>
                      {ai > 0 && <span className="auto-flow-arrow">→</span>}
                      <span className="auto-flow-pill action">{shortActionLabel(act)}</span>
                    </React.Fragment>
                  ))}
                </div>

                {/* Quiet Status Metadata Line */}
                <div className="muted-sm" style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                  {a.watch_path && <span>📁 {a.watch_path}</span>}
                  <span>Utolsó állapot: <strong>{a.last_status}</strong></span>
                  {a.last_run_ms > 0 && (
                    <span>🕒 {new Date(a.last_run_ms).toLocaleString()}</span>
                  )}
                </div>

                {/* Expandable Run Timeline */}
                {expandedId === a.id && (
                  <div className="auto-run-log-list">
                    {runs.length === 0 ? (
                      <div className="muted-sm">Még nem futott ez az automatizmus.</div>
                    ) : (
                      runs.map((r) => (
                        <div
                          key={r.id}
                          className={`auto-run-log-row ${
                            r.status === "ok" || r.status === "success" ? "ok" : "err"
                          }`}
                        >
                          <span style={{ minWidth: 0 }}>
                            <strong>{r.status}</strong> ({r.trigger_source}) — {r.output}
                          </span>
                          <span className="muted-sm" style={{ flexShrink: 0 }}>
                            {r.duration_ms} ms · {new Date(r.started_at_ms).toLocaleTimeString()}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Guided 3-Step Rule Builder Modal */}
      {builderOpen && (
        <div className="modal-backdrop" onClick={() => setBuilderOpen(false)}>
          <div
            className="modal-box auto-builder-modal"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") setBuilderOpen(false);
            }}
          >
            <div className="modal-head">
              <h3>
                {editingId
                  ? "⚡ Automatizmus szerkesztése"
                  : "✨ Új automatizmus összeállítása"}
              </h3>
              <button type="button" className="icon-btn" onClick={() => setBuilderOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSave} className="task-modal-form" style={{ overflowY: "auto" }}>
              {/* Live Plain-Hungarian Summary */}
              <div className="auto-sentence-preview">
                <Bell size={15} style={{ flexShrink: 0, color: "#f59e0b" }} />
                <span>{liveSentence}</span>
              </div>

              <div className="task-meta-grid">
                <label className="task-modal-field">
                  <span>Szabály neve *</span>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="pl. Letöltések mappa figyelése"
                  />
                </label>
                <label className="task-modal-field">
                  <span>Rövid megjegyzés (opcionális)</span>
                  <input
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Mire szolgál ez a szabály?"
                  />
                </label>
              </div>

              {/* STEP 1: WHEN (Trigger Picker Cards) */}
              <div className="auto-step-box">
                <div className="auto-step-title">
                  <span className="auto-step-num">1</span>
                  <strong>MIKOR induljon el?</strong>
                </div>

                <div className="auto-trigger-grid">
                  {TRIGGER_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`auto-trigger-card ${triggerKind === opt.id ? "active" : ""}`}
                      onClick={() => {
                        setTriggerKind(opt.id);
                        if (opt.id === "event") setEventType("transfer_completed");
                        if (opt.id === "watch") setEventType("folder_size_exceeds");
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700 }}>
                        {opt.id === "watch" && <Eye size={14} />}
                        {opt.id === "event" && <Zap size={14} />}
                        {opt.id === "schedule" && <Clock size={14} />}
                        {opt.id === "manual" && <Hand size={14} />}
                        <span>{opt.titleHu}</span>
                      </div>
                      <span className="muted-sm">{opt.descHu}</span>
                    </button>
                  ))}
                </div>

                {triggerKind === "watch" && (
                  <div className="task-meta-grid" style={{ marginTop: 6 }}>
                    <label className="task-modal-field">
                      <span>Figyelt mappa vagy lemez</span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <input
                          value={watchPath}
                          onChange={(e) => setWatchPath(e.target.value)}
                          placeholder="/Users/... vagy válassz tallózóval"
                          style={{ flex: 1 }}
                        />
                        <button
                          type="button"
                          className="btn-sm"
                          onClick={() => setShowFolderPicker("main")}
                        >
                          <FolderOpen size={13} /> Tallózás
                        </button>
                      </div>
                    </label>
                    <div className="task-modal-field">
                      <span>Türelmi idő két riasztás közt</span>
                      <div className="auto-preset-pills">
                        {COOLDOWN_PRESETS.map((cp) => (
                          <button
                            key={cp.mins}
                            type="button"
                            className={`auto-preset-pill ${cooldownMin === cp.mins ? "active" : ""}`}
                            onClick={() => setCooldownMin(cp.mins)}
                          >
                            {cp.label}
                          </button>
                        ))}
                        <input
                          type="number"
                          min={1}
                          value={cooldownMin}
                          onChange={(e) => setCooldownMin(Number(e.target.value) || 15)}
                          style={{ width: 68 }}
                          title="Egyéni perc"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {triggerKind === "schedule" && (
                  <div className="task-modal-field" style={{ marginTop: 6 }}>
                    <span>Milyen gyakran fusson?</span>
                    <div className="auto-preset-pills">
                      {INTERVAL_PRESETS.map((ip) => (
                        <button
                          key={ip.mins}
                          type="button"
                          className={`auto-preset-pill ${intervalMin === ip.mins ? "active" : ""}`}
                          onClick={() => setIntervalMin(ip.mins)}
                        >
                          {ip.label}
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        value={intervalMin}
                        onChange={(e) => setIntervalMin(Number(e.target.value) || 60)}
                        style={{ width: 72 }}
                        title="Egyéni perc"
                      />
                    </div>
                  </div>
                )}

                {triggerKind === "event" && (
                  <label className="task-modal-field" style={{ marginTop: 6 }}>
                    <span>Esemény forrása</span>
                    <select value={eventType} onChange={(e) => setEventType(e.target.value)}>
                      <option value="transfer_completed">
                        FilePass SafeCopy másolás / áthelyezés elkészült
                      </option>
                    </select>
                  </label>
                )}
              </div>

              {/* STEP 2: IF (Conditions) */}
              <div className="auto-step-box">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div className="auto-step-title">
                    <span className="auto-step-num">2</span>
                    <strong>HA milyen feltétel teljesül? (opcionális)</strong>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <div className="seg-group">
                      <button
                        type="button"
                        className={`seg-btn ${conditionLogic === "all" ? "active" : ""}`}
                        onClick={() => setConditionLogic("all")}
                      >
                        Mind (ÉS)
                      </button>
                      <button
                        type="button"
                        className={`seg-btn ${conditionLogic === "any" ? "active" : ""}`}
                        onClick={() => setConditionLogic("any")}
                      >
                        Bármely (VAGY)
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() =>
                        setConditions((prev) => [
                          ...prev,
                          { kind: "folder_size_exceeds", path: watchPath, operator: "gt", value: "500" },
                        ])
                      }
                    >
                      <Plus size={12} /> Feltétel
                    </button>
                  </div>
                </div>

                {conditions.length === 0 ? (
                  <div className="muted-sm">Nincs feltétel megadva — az indítás után rögtön fut.</div>
                ) : (
                  conditions.map((cond, idx) => {
                    const ct = CONDITION_TYPES.find((x) => x.id === cond.kind);
                    return (
                      <div key={idx} className="auto-rule-row">
                        <select
                          value={cond.kind}
                          onChange={(e) => {
                            const nextKind = e.target.value;
                            const found = CONDITION_TYPES.find((t) => t.id === nextKind);
                            setConditions((prev) =>
                              prev.map((c, i) =>
                                i === idx
                                  ? {
                                      ...c,
                                      kind: nextKind,
                                      operator: found?.defaultOp || "gt",
                                      value: found?.defaultVal ?? "",
                                    }
                                  : c
                              )
                            );
                          }}
                        >
                          {CONDITION_TYPES.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.labelHu}
                            </option>
                          ))}
                        </select>

                        {cond.kind !== "transfer_completed" && (
                          <div style={{ display: "flex", gap: 4, flex: 1, minWidth: 160 }}>
                            <input
                              value={cond.path}
                              onChange={(e) =>
                                setConditions((prev) =>
                                  prev.map((c, i) => (i === idx ? { ...c, path: e.target.value } : c))
                                )
                              }
                              placeholder="Útvonal (üres = fenti mappa)"
                              style={{ flex: 1 }}
                            />
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => setShowFolderPicker(idx)}
                            >
                              <FolderOpen size={12} />
                            </button>
                          </div>
                        )}

                        <select
                          value={cond.operator}
                          onChange={(e) =>
                            setConditions((prev) =>
                              prev.map((c, i) => (i === idx ? { ...c, operator: e.target.value } : c))
                            )
                          }
                          style={{ width: 96 }}
                        >
                          <option value="gt">&gt; nagyobb</option>
                          <option value="lt">&lt; kisebb</option>
                          <option value="eq">= egyenlő</option>
                          <option value="contains">tartalmazza</option>
                        </select>

                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <input
                            value={cond.value}
                            onChange={(e) =>
                              setConditions((prev) =>
                                prev.map((c, i) => (i === idx ? { ...c, value: e.target.value } : c))
                              )
                            }
                            placeholder="Érték"
                            style={{ width: 95 }}
                          />
                          {ct?.unit && <span className="muted-sm">{ct.unit}</span>}
                        </div>

                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => setConditions((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* STEP 3: THEN (Ordered Action Chain + Variable Chips) */}
              <div className="auto-step-box">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div className="auto-step-title">
                    <span className="auto-step-num">3</span>
                    <strong>AKKOR mit csináljon? (lépésről lépésre)</strong>
                  </div>
                  <button
                    type="button"
                    className="btn-xs"
                    onClick={() =>
                      setActions((prev) => [
                        ...prev,
                        {
                          kind: "talk_message",
                          config: { message: "AutoPass értesítés: {{folder}}" },
                        },
                      ])
                    }
                  >
                    <Plus size={12} /> Lépés hozzáadása
                  </button>
                </div>

                {actions.map((act, idx) => (
                  <div key={idx} className="auto-step-card">
                    <div className="auto-rule-row">
                      <span className="pill-badge">#{idx + 1}</span>
                      <select
                        value={act.kind}
                        onChange={(e) =>
                          setActions((prev) =>
                            prev.map((a, i) => (i === idx ? { ...a, kind: e.target.value } : a))
                          )
                        }
                      >
                        {ACTION_TYPES.map((at) => (
                          <option key={at.id} value={at.id}>
                            {at.labelHu}
                          </option>
                        ))}
                      </select>

                      {(act.kind === "create_task" || act.kind === "agent_prompt") &&
                        projects.length > 0 && (
                          <select
                            value={String(act.config.project_id || targetProjectId)}
                            onChange={(e) =>
                              setActions((prev) =>
                                prev.map((a, i) =>
                                  i === idx
                                    ? { ...a, config: { ...a.config, project_id: e.target.value } }
                                    : a
                                )
                              )
                            }
                          >
                            {projects.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        )}

                      {act.kind === "agent_prompt" && agents.length > 0 && (
                        <select
                          value={String(act.config.agent_id || targetAgentId)}
                          onChange={(e) =>
                            setActions((prev) =>
                              prev.map((a, i) =>
                                i === idx
                                  ? { ...a, config: { ...a.config, agent_id: e.target.value } }
                                  : a
                              )
                            )
                          }
                        >
                          {agents.map((ag) => (
                            <option key={ag.id} value={ag.id}>
                              {ag.name}
                            </option>
                          ))}
                        </select>
                      )}

                      <div style={{ marginLeft: "auto", display: "flex", gap: 2 }}>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={idx === 0}
                          onClick={() => moveStep(idx, -1)}
                          title="Feljebb"
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          disabled={idx === actions.length - 1}
                          onClick={() => moveStep(idx, 1)}
                          title="Lejjebb"
                        >
                          <ArrowDown size={12} />
                        </button>
                        {actions.length > 1 && (
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() =>
                              setActions((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {act.kind !== "sync_now" && act.kind !== "cloud_probe" && (
                      <>
                        <input
                          value={String(
                            act.config.message ?? act.config.title ?? act.config.prompt ?? ""
                          )}
                          onChange={(e) => {
                            const key =
                              act.kind === "create_task" ||
                              act.kind === "create_note" ||
                              act.kind === "queue_job"
                                ? "title"
                                : act.kind === "agent_prompt"
                                  ? "prompt"
                                  : "message";
                            setActions((prev) =>
                              prev.map((a, i) =>
                                i === idx
                                  ? { ...a, config: { ...a.config, [key]: e.target.value } }
                                  : a
                              )
                            );
                          }}
                          placeholder="Üzenet, feladat címe vagy AI prompt..."
                        />
                        <div className="auto-var-chips">
                          <span className="muted-sm">Beszúrás:</span>
                          {TEMPLATE_VARS.map((v) => (
                            <button
                              key={v.token}
                              type="button"
                              className="auto-var-chip"
                              onClick={() => appendVarToStep(idx, v.token)}
                            >
                              {v.label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => setBuilderOpen(false)}
                >
                  Mégse
                </button>
                <button type="submit" className="btn-primary">
                  <Zap size={14} />{" "}
                  {editingId ? "Módosítások mentése" : "Automatizmus aktiválása"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showFolderPicker !== null && (
        <FolderPickerModal
          title="Mappa kiválasztása AutoPass figyeléshez"
          initialUri={watchPath || undefined}
          returnFormat="path"
          onSelect={(chosen) => {
            if (showFolderPicker === "main") {
              setWatchPath(chosen);
              setConditions((prev) =>
                prev.map((c, i) => (i === 0 && !c.path ? { ...c, path: chosen } : c))
              );
            } else if (typeof showFolderPicker === "number") {
              const targetIdx = showFolderPicker;
              setConditions((prev) =>
                prev.map((c, i) => (i === targetIdx ? { ...c, path: chosen } : c))
              );
            }
            setShowFolderPicker(null);
          }}
          onClose={() => setShowFolderPicker(null)}
        />
      )}
    </div>
  );
};

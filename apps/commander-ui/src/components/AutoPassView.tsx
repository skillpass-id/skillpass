import React, { useCallback, useEffect, useState } from "react";
import {
  Clock,
  Edit3,
  FolderOpen,
  Pause,
  Play,
  Plus,
  RefreshCw,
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

const CONDITION_TYPES = [
  { id: "folder_size_exceeds", labelHu: "Mappa mérete nagyobb mint (MB)", defaultVal: "500" },
  { id: "folder_file_count", labelHu: "Mappa fájlszáma nagyobb mint (db)", defaultVal: "100" },
  { id: "disk_low_space", labelHu: "Szabad lemezterület kisebb mint (GB)", defaultVal: "15" },
  { id: "path_exists", labelHu: "Útvonal / fájl létezik", defaultVal: "true" },
  { id: "transfer_completed", labelHu: "Másolás / Átvitel neve tartalmazza", defaultVal: "" },
];

const ACTION_TYPES = [
  { id: "notify_in_app", labelHu: "Riasztás & értesítés küldése" },
  { id: "talk_message", labelHu: "TalkPass üzenet posztolása" },
  { id: "create_task", labelHu: "ProjectPass feladat létrehozása" },
  { id: "create_note", labelHu: "NotesPass jegyzet létrehozása" },
  { id: "sync_now", labelHu: "P2P Sync azonnali indítása" },
  { id: "queue_job", labelHu: "QueuePass gépközi feladat indítása" },
  { id: "agent_prompt", labelHu: "AgentPass AI elemzés futtatása" },
  { id: "cloud_probe", labelHu: "CloudPass kapcsolat ellenőrzés" },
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
  const [showFolderPicker, setShowFolderPicker] = useState<number | "main" | null>(null);

  // Rule builder state (supports both create & edit!)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [triggerKind, setTriggerKind] = useState<"watch" | "event" | "schedule" | "manual">("watch");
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
    { kind: "notify_in_app", config: { message: "Mappa méret átlépte a limitet: {{folder}} ({{size_mb}} MB)" } },
    { kind: "talk_message", config: { message: "AutoPass riasztás: {{folder}} elérte a(z) {{size_mb}} MB méretet ({{file_count}} fájl)." } },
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
    loadAll();
  }, [loadAll]);

  const resetForm = () => {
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
      { kind: "notify_in_app", config: { message: "Mappa méret túllépés: {{folder}} ({{size_mb}} MB)" } },
    ]);
  };

  const applyPreset = (preset: "folder_size" | "transfer_done" | "disk_low" | "hourly_sync" | "agent_audit") => {
    setEditingId(null);
    if (preset === "folder_size") {
      setName("Mappa méret riasztás (> 500 MB)");
      setDescription("Ha a figyelt mappa mérete meghaladja a limitet, azonnal értesít és rögzíti TalkPass-ban.");
      setTriggerKind("watch");
      setEventType("folder_size_exceeds");
      setThresholdMb(500);
      setConditionLogic("all");
      setConditions([{ kind: "folder_size_exceeds", path: watchPath, operator: "gt", value: "500" }]);
      setActions([
        { kind: "notify_in_app", config: { message: "Figyelem: {{folder}} mérete már {{size_mb}} MB ({{file_count}} fájl)!" } },
        { kind: "talk_message", config: { message: "📦 AutoPass Mappa Riasztás: {{folder}} = {{size_mb}} MB" } },
      ]);
    } else if (preset === "transfer_done") {
      setName("Másolás elkészült ➔ Értesítés & Jegyzet");
      setDescription("Amikor bármely FilePass SafeCopy másolás / mozgatás végez, üzenetet küld és naplózza.");
      setTriggerKind("event");
      setEventType("transfer_completed");
      setConditionLogic("all");
      setConditions([{ kind: "transfer_completed", path: "", operator: "contains", value: "" }]);
      setActions([
        { kind: "notify_in_app", config: { message: "✅ Másolás elkészült: {{transfer_name}} ({{file_count}} fájl, {{size_mb}} MB)" } },
        { kind: "talk_message", config: { message: "✅ Átvitel kész: {{transfer_name}} ({{size_mb}} MB)" } },
      ]);
    } else if (preset === "disk_low") {
      setName("Kevés tárhely riasztás (< 15 GB)");
      setDescription("Ha a lemezen kevesebb mint 15 GB marad, feladatot nyit és figyelmeztet.");
      setTriggerKind("watch");
      setEventType("disk_low_space");
      setConditionLogic("all");
      setConditions([{ kind: "disk_low_space", path: "/", operator: "lt", value: "15" }]);
      setActions([
        { kind: "notify_in_app", config: { message: "⚠️ Kevés szabad hely ({{free_gb}} GB maradt)!" } },
        { kind: "create_task", config: { project_id: targetProjectId, title: "Lemezterület takarítás ({{free_gb}} GB szabad)" } },
      ]);
    } else if (preset === "hourly_sync") {
      setName("Óránkénti P2P Sync + Cloud ellenőrzés");
      setDescription("Minden órában szinkronizálja a P2P csomópontokat.");
      setTriggerKind("schedule");
      setIntervalMin(60);
      setConditions([]);
      setActions([{ kind: "sync_now", config: {} }]);
    } else {
      setName("Ütemezett AgentPass riport");
      setDescription("12 óránként lefuttatja a választott Agentet.");
      setTriggerKind("schedule");
      setIntervalMin(720);
      setConditions([]);
      setActions([
        {
          kind: "agent_prompt",
          config: {
            agent_id: targetAgentId,
            project_id: targetProjectId,
            prompt: "Készíts rövid összefoglalót a projektek aktuális állapotáról és a közelgő határidőkről!",
          },
        },
      ]);
    }
  };

  const loadForEdit = (a: AutomationDto) => {
    setEditingId(a.id);
    setName(a.name);
    setDescription(a.description);
    setTriggerKind((a.trigger_kind as "watch" | "event" | "schedule" | "manual") || "schedule");
    setEventType(a.event_type || "folder_size_exceeds");
    setIntervalMin(a.interval_minutes || 60);
    setCooldownMin(a.cooldown_minutes || 15);
    setWatchPath(a.watch_path || "");
    setThresholdMb(a.threshold_mb || 500);
    setConditionLogic(a.condition_logic === "any" ? "any" : "all");
    setConditions(
      a.conditions && a.conditions.length > 0
        ? a.conditions
        : a.trigger_kind === "watch"
          ? [{ kind: a.event_type || "folder_size_exceeds", path: a.watch_path || "", operator: "gt", value: String(a.threshold_mb || 500) }]
          : []
    );
    setActions(
      a.actions && a.actions.length > 0
        ? a.actions
        : [{ kind: a.action_kind || "notify_in_app", config: a.action_config || {} }]
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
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
      onShowToast(editingId ? "Automatizmus frissítve." : "Új automatizmus létrehozva.");
      resetForm();
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleRunNow = async (a: AutomationDto) => {
    try {
      const run = await api.runAutomationNow(a.id);
      onShowToast(`${a.name}: ${run.output}`);
      const list = await api.listAutomationRuns(a.id);
      setRunsByAuto((prev) => ({ ...prev, [a.id]: list }));
      setItems(await api.listAutomations());
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleToggleEnabled = async (a: AutomationDto) => {
    try {
      const saved = await api.updateAutomation(a.id, {
        ...a,
        enabled: !a.enabled,
      });
      setItems((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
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
      if (editingId === id) resetForm();
    } catch (err) {
      onShowToast(String(err));
    }
  };

  return (
    <div className="suite-page">
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Zap size={22} color="#f59e0b" />
          <div>
            <h2 style={{ margin: 0 }}>AutoPass — Okos Szabályok & Automatizmusok</h2>
            <div className="muted-sm">
              {isHu
                ? "Minden szabály független háttérszálon fut: mappaméret figyelés, másolás-vége triggerek, összetett ÉS/VAGY feltételek és több lépcsős akciók."
                : "Independent background rule engine with folder watchers, transfer events, AND/OR conditions and multi-step actions."}
            </div>
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={loadAll} title="Frissítés">
          <RefreshCw size={15} />
        </button>
      </div>

      {/* Quick Recipes */}
      <div className="prj-preset-chips">
        <span className="muted-sm">Gyors sablonok:</span>
        <button type="button" className="btn-xs" onClick={() => applyPreset("folder_size")}>
          📁 Ha mappa &gt; 500 MB ➔ Üzenj
        </button>
        <button type="button" className="btn-xs" onClick={() => applyPreset("transfer_done")}>
          ✅ Ha másolás kész ➔ Értesíts
        </button>
        <button type="button" className="btn-xs" onClick={() => applyPreset("disk_low")}>
          💾 Kevés tárhely ➔ Riasztás
        </button>
        <button type="button" className="btn-xs" onClick={() => applyPreset("hourly_sync")}>
          🔄 Óránkénti P2P Sync
        </button>
        <button type="button" className="btn-xs" onClick={() => applyPreset("agent_audit")}>
          🤖 Ütemezett Agent Riport
        </button>
      </div>

      {/* Complex Rule Builder (Create & Edit) */}
      <form className="drive-detail-card" onSubmit={handleSave}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <strong>
            {editingId
              ? isHu ? `Szabály szerkesztése (${editingId})` : "Edit Rule"
              : isHu ? "Új független automatizmus építése" : "New Automation Builder"}
          </strong>
          {editingId && (
            <button type="button" className="btn-xs" onClick={resetForm}>
              <X size={12} /> Mégse / Új szabály
            </button>
          )}
        </div>

        <div className="prj-datasheet-grid">
          <label className="task-modal-field">
            <span>Szabály neve *</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="pl. Letöltések mappa méret figyelő"
              required
            />
          </label>
          <label className="task-modal-field">
            <span>Indítás módja (Trigger)</span>
            <select
              value={triggerKind}
              onChange={(e) => {
                const k = e.target.value as "watch" | "event" | "schedule" | "manual";
                setTriggerKind(k);
                if (k === "event") setEventType("transfer_completed");
                if (k === "watch") setEventType("folder_size_exceeds");
              }}
            >
              <option value="watch">👁️ Mappa / Lemez figyelő (30mp-ként)</option>
              <option value="event">⚡ Esemény (Ha másolás / SafeCopy elkészül)</option>
              <option value="schedule">⏰ Időzített (percenként / óránként / naponta)</option>
              <option value="manual">👆 Csak kézi indítás</option>
            </select>
          </label>

          {triggerKind === "schedule" && (
            <label className="task-modal-field">
              <span>Ismétlési időköz (perc)</span>
              <input
                type="number"
                min={1}
                value={intervalMin}
                onChange={(e) => setIntervalMin(Number(e.target.value) || 1)}
              />
            </label>
          )}

          {triggerKind === "event" && (
            <label className="task-modal-field">
              <span>Esemény típusa</span>
              <select value={eventType} onChange={(e) => setEventType(e.target.value)}>
                <option value="transfer_completed">Másolás / Átvitel (SafeCopy) elkészült</option>
              </select>
            </label>
          )}

          {triggerKind === "watch" && (
            <>
              <label className="task-modal-field">
                <span>Figyelt mappa / meghajtó</span>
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
                    <FolderOpen size={13} />
                  </button>
                </div>
              </label>
              <label className="task-modal-field">
                <span>Lehűlési idő két riasztás közt (perc)</span>
                <input
                  type="number"
                  min={1}
                  value={cooldownMin}
                  onChange={(e) => setCooldownMin(Number(e.target.value) || 15)}
                />
              </label>
            </>
          )}

          <label className="task-modal-field">
            <span>Rövid leírás</span>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Mit figyel és mit hajt végre?"
            />
          </label>
        </div>

        {/* Multi-Condition Builder */}
        <div className="auto-logic-section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <strong style={{ fontSize: 12.5 }}>1. HA (Feltételek)</strong>
              <select
                className="lang-select"
                value={conditionLogic}
                onChange={(e) => setConditionLogic(e.target.value === "any" ? "any" : "all")}
              >
                <option value="all">Minden feltétel teljesüljön (ÉS)</option>
                <option value="any">Bármely feltétel teljesüljön (VAGY)</option>
              </select>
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
              <Plus size={12} /> + Feltétel
            </button>
          </div>

          {conditions.map((cond, idx) => (
            <div key={idx} className="auto-rule-row">
              <select
                value={cond.kind}
                onChange={(e) => {
                  const nextKind = e.target.value;
                  const defVal = CONDITION_TYPES.find((t) => t.id === nextKind)?.defaultVal ?? "";
                  setConditions((prev) =>
                    prev.map((c, i) => (i === idx ? { ...c, kind: nextKind, value: defVal } : c))
                  );
                }}
              >
                {CONDITION_TYPES.map((ct) => (
                  <option key={ct.id} value={ct.id}>
                    {ct.labelHu}
                  </option>
                ))}
              </select>
              {cond.kind !== "transfer_completed" && (
                <div style={{ display: "flex", gap: 4, flex: 1 }}>
                  <input
                    value={cond.path}
                    onChange={(e) =>
                      setConditions((prev) =>
                        prev.map((c, i) => (i === idx ? { ...c, path: e.target.value } : c))
                      )
                    }
                    placeholder="Mappa útvonal (üres = fő figyelt mappa)"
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
                style={{ width: 92 }}
              >
                <option value="gt">&gt;= nagyobb</option>
                <option value="lt">&lt; kisebb</option>
                <option value="eq">= egyenlő</option>
                <option value="contains">tartalmazza</option>
              </select>
              <input
                value={cond.value}
                onChange={(e) =>
                  setConditions((prev) =>
                    prev.map((c, i) => (i === idx ? { ...c, value: e.target.value } : c))
                  )
                }
                placeholder="Érték (pl. 500)"
                style={{ width: 120 }}
              />
              <button
                type="button"
                className="icon-btn"
                onClick={() => setConditions((prev) => prev.filter((_, i) => i !== idx))}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>

        {/* Multi-Step Actions Builder */}
        <div className="auto-logic-section">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div>
              <strong style={{ fontSize: 12.5 }}>2. AKKOR (Futtatandó akciók egymás után)</strong>
              <span className="muted-sm" style={{ marginLeft: 8 }}>
                Használható változók: <code>{"{{folder}}"}</code> <code>{"{{size_mb}}"}</code>{" "}
                <code>{"{{file_count}}"}</code> <code>{"{{transfer_name}}"}</code>{" "}
                <code>{"{{free_gb}}"}</code>
              </span>
            </div>
            <button
              type="button"
              className="btn-xs"
              onClick={() =>
                setActions((prev) => [
                  ...prev,
                  { kind: "talk_message", config: { message: "AutoPass riasztás: {{folder}}" } },
                ])
              }
            >
              <Plus size={12} /> + Lépés hozzáadása
            </button>
          </div>

          {actions.map((act, idx) => (
            <div key={idx} className="auto-rule-row">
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

              {(act.kind === "create_task" || act.kind === "agent_prompt") && projects.length > 0 && (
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
                        i === idx ? { ...a, config: { ...a.config, agent_id: e.target.value } } : a
                      )
                    )
                  }
                >
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              )}

              {act.kind !== "sync_now" && act.kind !== "cloud_probe" && (
                <input
                  value={String(
                    act.config.message ??
                      act.config.title ??
                      act.config.prompt ??
                      ""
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
                        i === idx ? { ...a, config: { ...a.config, [key]: e.target.value } } : a
                      )
                    );
                  }}
                  placeholder="Üzenet / Cím / Prompt..."
                  style={{ flex: 1, minWidth: 200 }}
                />
              )}

              {actions.length > 1 && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setActions((prev) => prev.filter((_, i) => i !== idx))}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="submit" className="btn-primary">
            <Plus size={14} /> {editingId ? "Módosítások mentése" : "Szabály aktiválása"}
          </button>
        </div>
      </form>

      {/* Independent Automation Cards */}
      {loading ? (
        <div className="superapp-empty">Betöltés...</div>
      ) : items.length === 0 ? (
        <div className="superapp-empty">
          Még nincs AutoPass automatizmus. Válassz egy fenti sablont vagy építs egyedi szabályt!
        </div>
      ) : (
        <div className="suite-card-list">
          {items.map((a) => {
            const runs = runsByAuto[a.id] || [];
            const condCount = a.conditions?.length || 0;
            const actCount = a.actions?.length || 1;
            return (
              <div key={a.id} className="drive-detail-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <strong>{a.name}</strong>
                    <span className={`pill-badge ${a.enabled ? "online" : ""}`}>
                      {a.enabled ? "Fut (független)" : "Szünetel"}
                    </span>
                    <span className="pill-badge">
                      {a.trigger_kind === "watch"
                        ? "👁️ Figyelő"
                        : a.trigger_kind === "event"
                          ? "⚡ Esemény"
                          : a.trigger_kind === "schedule"
                            ? `⏰ ${a.interval_minutes}p`
                            : "👆 Kézi"}
                    </span>
                    <span className="pill-badge">
                      {condCount} feltétel ➔ {actCount} lépés
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn-sm primary"
                      onClick={() => void handleRunNow(a)}
                    >
                      <Play size={13} /> Futtatás
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => loadForEdit(a)}
                      title="Szabály módosítása"
                    >
                      <Edit3 size={13} /> Szerkesztés
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void handleToggleEnabled(a)}
                    >
                      <Pause size={13} /> {a.enabled ? "Szünet" : "Aktív"}
                    </button>
                    <button type="button" className="btn-sm" onClick={() => void toggleHistory(a.id)}>
                      <Clock size={13} /> Napló ({a.run_count})
                    </button>
                    <button type="button" className="icon-btn" onClick={() => void handleDelete(a.id)}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                {a.description && <div className="muted-sm">{a.description}</div>}
                <div className="muted-sm" style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                  {a.watch_path && <span>Mappa: {a.watch_path}</span>}
                  <span>Utolsó státusz: {a.last_status}</span>
                  {a.last_run_ms > 0 && (
                    <span>Utolsó futás: {new Date(a.last_run_ms).toLocaleString()}</span>
                  )}
                </div>

                {expandedId === a.id && (
                  <div style={{ borderTop: "1px solid var(--border)", paddingTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                    {runs.length === 0 ? (
                      <div className="muted-sm">Még nem futott ez az automatizmus.</div>
                    ) : (
                      runs.map((r) => (
                        <div
                          key={r.id}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            gap: 10,
                            fontSize: 12,
                            padding: "4px 6px",
                            borderRadius: 6,
                            background: "var(--bg-soft, rgba(128,128,128,0.06))",
                          }}
                        >
                          <span>
                            <strong>{r.status}</strong> ({r.trigger_source}) — {r.output}
                          </span>
                          <span className="muted-sm">
                            {r.duration_ms} ms · {new Date(r.started_at_ms).toLocaleTimeString()}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })}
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

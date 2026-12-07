import React, { useCallback, useEffect, useState } from "react";
import {
  Clock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { AgentDto, AutomationDto, AutomationRunDto, ProjectDto } from "../types/api";

interface AutoPassViewProps {
  onShowToast: (msg: string) => void;
}

const AUTO_RECIPES = [
  {
    nameHu: "Óránkénti P2P Sync ellenőrzés",
    nameEn: "Hourly P2P Sync",
    descHu: "Automatikusan szinkronizálja a megosztott mappákat minden órában.",
    interval: 60,
    action: "sync_now",
  },
  {
    nameHu: "Napi projekt riport feladat",
    nameEn: "Daily Project Summary Task",
    descHu: "Naponta létrehoz egy ellenőrző feladatot az aktív projektben.",
    interval: 1440,
    action: "create_task",
  },
  {
    nameHu: "Napi TalkPass státusz üzenet",
    nameEn: "Daily TalkPass Digest",
    descHu: "Automatikus emlékeztető bejegyzés a TalkPass csapatcsatornában.",
    interval: 1440,
    action: "talk_message",
  },
  {
    nameHu: "Ütemezett Agent Pass elemzés",
    nameEn: "Scheduled Agent Audit",
    descHu: "Futtatja a kijelölt Agentet előre beállított prompttal.",
    interval: 720,
    action: "agent_prompt",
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

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [triggerKind, setTriggerKind] = useState<"schedule" | "event" | "manual">("schedule");
  const [intervalMin, setIntervalMin] = useState(60);
  const [scheduleExpr, setScheduleExpr] = useState("0 * * * *");
  const [eventType, setEventType] = useState("file_changed");
  const [actionKind, setActionKind] = useState<
    "create_task" | "talk_message" | "sync_now" | "queue_job" | "agent_prompt"
  >("create_task");
  const [targetProjectId, setTargetProjectId] = useState("");
  const [targetAgentId, setTargetAgentId] = useState("");
  const [actionParam, setActionParam] = useState("");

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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const cfg: Record<string, unknown> = {};
      if (actionKind === "create_task") {
        cfg.project_id = targetProjectId;
        cfg.title = actionParam.trim() || name.trim();
      } else if (actionKind === "talk_message") {
        cfg.message = actionParam.trim() || description.trim() || name.trim();
      } else if (actionKind === "agent_prompt") {
        cfg.agent_id = targetAgentId;
        cfg.project_id = targetProjectId;
        cfg.prompt = actionParam.trim() || description.trim() || name.trim();
      } else if (actionKind === "queue_job") {
        cfg.title = actionParam.trim() || name.trim();
      }
      const created = await api.upsertAutomation({
        name: name.trim(),
        description: description.trim(),
        enabled: true,
        trigger_kind: triggerKind,
        schedule_kind: "interval",
        schedule_expr: scheduleExpr.trim(),
        interval_minutes: Math.max(1, Number(intervalMin) || 60),
        event_type: eventType,
        action_kind: actionKind,
        action_config: cfg,
      });
      setItems((prev) => [created, ...prev.filter((x) => x.id !== created.id)]);
      setName("");
      setDescription("");
      setActionParam("");
      onShowToast(isHu ? "Automatizmus elmentve." : "Automation saved.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleRunNow = async (a: AutomationDto) => {
    try {
      const run = await api.runAutomationNow(a.id);
      onShowToast(
        run.status === "ok"
          ? `${a.name}: ${run.output}`
          : `${a.name} (${run.status}): ${run.output}`
      );
      await loadAll();
      const runs = await api.listAutomationRuns(a.id);
      setRunsByAuto((prev) => ({ ...prev, [a.id]: runs }));
      setExpandedId(a.id);
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const activeCount = items.filter((i) => i.enabled).length;

  return (
    <div className="suite-page">
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Zap size={22} color="#2563eb" />
          <div>
            <h2 style={{ margin: 0 }}>AutoPass</h2>
            <div className="muted-sm">
              {isHu
                ? "Ütemezett háttérfeladatok, esemény-vezérelt automatizmusok és végrehajtási napló."
                : "Scheduled background jobs, event triggers & automation execution history."}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span className="pill-badge">
            {activeCount}/{items.length} {isHu ? "aktív" : "active"}
          </span>
          <button type="button" className="icon-btn" onClick={loadAll}>
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* Quick recipe pills */}
      <div className="prj-preset-chips">
        {AUTO_RECIPES.map((r, i) => (
          <button
            key={i}
            type="button"
            className="prj-preset-chip"
            onClick={() => {
              setName(isHu ? r.nameHu : r.nameEn);
              setDescription(r.descHu);
              setTriggerKind("schedule");
              setIntervalMin(r.interval);
              setActionKind(r.action as typeof actionKind);
            }}
          >
            <Clock size={12} />
            <span>{isHu ? r.nameHu : r.nameEn}</span>
          </button>
        ))}
      </div>

      {/* Automation Builder */}
      <form className="drive-detail-card" onSubmit={handleSave}>
        <h4 style={{ margin: "0 0 10px" }}>
          {isHu ? "Új automatizmus vagy ütemezés" : "New Automation Rule"}
        </h4>
        <div className="prj-datasheet-grid">
          <div className="task-modal-field">
            <label>{isHu ? "Név*" : "Name*"}</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isHu ? "Pl. Reggeli ProjectPass riport" : "Automation name"}
            />
          </div>
          <div className="task-modal-field">
            <label>{isHu ? "Indítás típusa" : "Trigger"}</label>
            <select
              value={triggerKind}
              onChange={(e) => setTriggerKind(e.target.value as typeof triggerKind)}
            >
              <option value="schedule">{isHu ? "Ütemezett (időzítő)" : "Scheduled"}</option>
              <option value="event">{isHu ? "Esemény alapú" : "Event-driven"}</option>
              <option value="manual">{isHu ? "Kézi futtatás" : "Manual"}</option>
            </select>
          </div>
          {triggerKind === "schedule" ? (
            <>
              <div className="task-modal-field">
                <label>{isHu ? "Gyakoriság (perc)" : "Interval (minutes)"}</label>
                <input
                  type="number"
                  min={1}
                  max={43200}
                  value={intervalMin}
                  onChange={(e) => setIntervalMin(Number(e.target.value))}
                />
              </div>
              <div className="task-modal-field">
                <label>{isHu ? "Cron / Időpont megjegyzés" : "Cron / Schedule"}</label>
                <input
                  value={scheduleExpr}
                  onChange={(e) => setScheduleExpr(e.target.value)}
                  placeholder="0 * * * *"
                />
              </div>
            </>
          ) : triggerKind === "event" ? (
            <div className="task-modal-field">
              <label>{isHu ? "Figyelt esemény" : "Event"}</label>
              <select value={eventType} onChange={(e) => setEventType(e.target.value)}>
                <option value="file_changed">{isHu ? "Fájl módosítás / érkezés" : "File changed"}</option>
                <option value="task_done">{isHu ? "Projekt feladat elkészült" : "Task done"}</option>
                <option value="drive_mounted">{isHu ? "Meghajtó csatlakoztatva" : "Drive mounted"}</option>
                <option value="agent_finished">{isHu ? "Agent session lezárult" : "Agent finished"}</option>
              </select>
            </div>
          ) : null}

          <div className="task-modal-field">
            <label>{isHu ? "Végrehajtandó művelet" : "Action"}</label>
            <select
              value={actionKind}
              onChange={(e) => setActionKind(e.target.value as typeof actionKind)}
            >
              <option value="create_task">{isHu ? "Új feladat a ProjectPass-ban" : "Create Project Task"}</option>
              <option value="talk_message">{isHu ? "TalkPass értesítő üzenet" : "Send TalkPass Message"}</option>
              <option value="sync_now">{isHu ? "FilePass P2P Sync futtatása" : "Run P2P Sync"}</option>
              <option value="agent_prompt">{isHu ? "AgentPass futtatása" : "Run Agent Session"}</option>
              <option value="queue_job">{isHu ? "QueuePass köteg indítása" : "Enqueue QueuePass Job"}</option>
            </select>
          </div>

          {(actionKind === "create_task" || actionKind === "agent_prompt") && (
            <div className="task-modal-field">
              <label>{isHu ? "Cél projekt" : "Target Project"}</label>
              <select value={targetProjectId} onChange={(e) => setTargetProjectId(e.target.value)}>
                <option value="">{isHu ? "Első aktív projekt" : "First active"}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {actionKind === "agent_prompt" && (
            <div className="task-modal-field">
              <label>Agent</label>
              <select value={targetAgentId} onChange={(e) => setTargetAgentId(e.target.value)}>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="task-modal-field">
            <label>{isHu ? "Paraméter / Üzenet / Prompt" : "Action Payload"}</label>
            <input
              value={actionParam}
              onChange={(e) => setActionParam(e.target.value)}
              placeholder={isHu ? "Feladat címe, Talk üzenet vagy Agent prompt..." : "Title / prompt..."}
            />
          </div>
          <div className="task-modal-field">
            <label>{isHu ? "Leírás" : "Description"}</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={isHu ? "Rövid leírás..." : "Description..."}
            />
          </div>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
          <button type="submit" className="btn-primary">
            <Plus size={14} /> {isHu ? "Automatizmus mentése" : "Save Automation"}
          </button>
        </div>
      </form>

      {/* Automations list */}
      {loading && items.length === 0 ? (
        <div className="muted-sm">{isHu ? "Betöltés..." : "Loading..."}</div>
      ) : items.length === 0 ? (
        <div className="superapp-empty">
          <Clock size={36} strokeWidth={1.4} />
          <h3>{isHu ? "Még nincs beállított automatizmus" : "No automations yet"}</h3>
          <p>
            {isHu
              ? "Válassz egy sablont felül, vagy állíts be saját időzítést (pl. óránkénti szinkron, napi feladat, Agent elemzés)."
              : "Pick a recipe above or create your own schedule/event rule."}
          </p>
        </div>
      ) : (
        <div className="suite-card-list">
          {items.map((a) => {
            const runs = runsByAuto[a.id] || [];
            const isExpanded = expandedId === a.id;
            return (
              <div key={a.id} className="drive-detail-card">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className={`auth-pill-dot ${a.enabled ? "online" : ""}`} />
                    <strong>{a.name}</strong>
                    <span className="pill-badge">
                      {a.trigger_kind === "schedule"
                        ? `${a.interval_minutes} min`
                        : a.trigger_kind}
                    </span>
                    <span className="pill-badge">{a.action_kind}</span>
                    <span className="muted-sm">
                      {a.run_count} {isHu ? "futás" : "runs"} · {a.last_status}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn-sm primary"
                      onClick={() => handleRunNow(a)}
                    >
                      <Play size={12} /> {isHu ? "Futtatás most" : "Run now"}
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={async () => {
                        const upd = await api.upsertAutomation({
                          id: a.id,
                          name: a.name,
                          description: a.description,
                          enabled: !a.enabled,
                          trigger_kind: a.trigger_kind,
                          schedule_kind: a.schedule_kind,
                          schedule_expr: a.schedule_expr,
                          interval_minutes: a.interval_minutes,
                          event_type: a.event_type,
                          action_kind: a.action_kind,
                          action_config: a.action_config,
                        });
                        setItems((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                      }}
                    >
                      {a.enabled ? <Pause size={12} /> : <Play size={12} />}
                      <span>{a.enabled ? (isHu ? "Szünet" : "Pause") : (isHu ? "Aktív" : "Enable")}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={async () => {
                        if (isExpanded) {
                          setExpandedId(null);
                        } else {
                          const list = await api.listAutomationRuns(a.id);
                          setRunsByAuto((prev) => ({ ...prev, [a.id]: list }));
                          setExpandedId(a.id);
                        }
                      }}
                    >
                      {isHu ? "Napló" : "History"}
                    </button>
                    <button
                      type="button"
                      className="btn-sm danger"
                      onClick={async () => {
                        await api.deleteAutomation(a.id);
                        setItems((prev) => prev.filter((x) => x.id !== a.id));
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                {a.description && (
                  <div className="muted-sm" style={{ marginTop: 4 }}>
                    {a.description}
                  </div>
                )}
                {isExpanded && (
                  <div style={{ marginTop: 10, borderTop: "1px solid var(--border)", paddingTop: 8, display: "grid", gap: 4 }}>
                    {runs.length === 0 ? (
                      <span className="muted-sm">{isHu ? "Még nincs futási napló." : "No run history yet."}</span>
                    ) : (
                      runs.map((r) => (
                        <div key={r.id} style={{ display: "flex", gap: 8, fontSize: 12, alignItems: "center" }}>
                          <span className="pill-badge">{r.status}</span>
                          <span className="muted-sm">{r.trigger_source} · {r.duration_ms}ms</span>
                          <span style={{ flex: 1 }}>{r.output}</span>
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
    </div>
  );
};

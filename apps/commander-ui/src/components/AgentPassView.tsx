import React, { useCallback, useEffect, useState } from "react";
import {
  Bot,
  Check,
  CheckSquare,
  Copy,
  Cpu,
  FolderKanban,
  KeyRound,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  Terminal,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  AgentDto,
  AgentSessionDto,
  McpConfigSnippetsDto,
  ProjectDto,
} from "../types/api";

interface AgentPassViewProps {
  onOpenProjectPass?: (projectId?: string) => void;
  onOpenTalkPass?: () => void;
  onShowToast: (msg: string) => void;
}

const PROVIDER_META: Record<
  string,
  { label: string; kindLabelHu: string; color: string }
> = {
  codex: { label: "OpenAI Codex", kindLabelHu: "CLI Agent", color: "#10a37f" },
  claude: { label: "Anthropic Claude", kindLabelHu: "CLI / Desktop", color: "#d97706" },
  antigravity: { label: "Antigravity IDE", kindLabelHu: "AI IDE Agent", color: "#2563eb" },
  gemini: { label: "Google Gemini", kindLabelHu: "CLI / API Agent", color: "#4285f4" },
  ollama: { label: "Ollama (Helyi)", kindLabelHu: "Helyi LLM", color: "#0f766e" },
  mlx: { label: "Apple MLX (Helyi)", kindLabelHu: "Apple Silicon LLM", color: "#7c3aed" },
  perplexity: { label: "Perplexity", kindLabelHu: "AI Kereső / MCP", color: "#0891b2" },
  grok: { label: "xAI Grok", kindLabelHu: "LLM / MCP", color: "#64748b" },
};

export const AgentPassView: React.FC<AgentPassViewProps> = ({
  onOpenProjectPass,
  onOpenTalkPass,
  onShowToast,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [tab, setTab] = useState<"agents" | "sessions" | "mcp">("agents");
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [sessions, setSessions] = useState<AgentSessionDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [mcpConfig, setMcpConfig] = useState<McpConfigSnippetsDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);

  const [ollamaUrl, setOllamaUrl] = useState("http://127.0.0.1:11434");
  const [mlxUrl, setMlxUrl] = useState("http://127.0.0.1:8080");
  const [search, setSearch] = useState("");
  const [providerFilter, setProviderFilter] = useState("all");

  // Add / register custom agent form
  const [showAddAgent, setShowAddAgent] = useState(false);
  const [newName, setNewName] = useState("");
  const [newProvider, setNewProvider] = useState("ollama");
  const [newKind, setNewKind] = useState("local_llm");
  const [newModel, setNewModel] = useState("");
  const [newEndpoint, setNewEndpoint] = useState("http://127.0.0.1:11434");
  const [newCommand, setNewCommand] = useState("");
  const [newProjectId, setNewProjectId] = useState("");
  const [newNotes, setNewNotes] = useState("");

  // Dispatch form
  const [dispatchAgentId, setDispatchAgentId] = useState("");
  const [dispatchProjectId, setDispatchProjectId] = useState("");
  const [dispatchTitle, setDispatchTitle] = useState("");
  const [dispatchPrompt, setDispatchPrompt] = useState("");
  const [dispatchLive, setDispatchLive] = useState(true);
  const [dispatching, setDispatching] = useState(false);

  // Ingest dialog per session
  const [ingestTexts, setIngestTexts] = useState<Record<string, string>>({});

  // MCP copy feedback & active client
  const [selectedClientId, setSelectedClientId] = useState("antigravity");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ags, sess, prjs, mcp] = await Promise.all([
        api.listAgents(),
        api.listAgentSessions(),
        api.listProjects().catch(() => []),
        api.mcpConfig().catch(() => null),
      ]);
      setAgents(ags);
      setSessions(sess);
      setProjects(prjs);
      if (mcp) {
        setMcpConfig(mcp);
        if (mcp.clients.length > 0 && !mcp.clients.some((c) => c.id === selectedClientId)) {
          setSelectedClientId(mcp.clients[0].id);
        }
      }
      if (ags.length > 0 && !dispatchAgentId) {
        setDispatchAgentId(ags[0].id);
      }
      if (prjs.length > 0 && !dispatchProjectId) {
        setDispatchProjectId(prjs[0].id);
      }
    } catch (err) {
      onShowToast(String(err));
    } finally {
      setLoading(false);
    }
  }, [dispatchAgentId, dispatchProjectId, onShowToast, selectedClientId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleDiscover = async () => {
    setDiscovering(true);
    try {
      const updated = await api.discoverAgents({
        ollama_url: ollamaUrl.trim() || undefined,
        mlx_url: mlxUrl.trim() || undefined,
      });
      setAgents(updated);
      onShowToast(
        isHu
          ? `Felderítés kész: ${updated.length} agent és lokális modell naprakész.`
          : `Discovered ${updated.length} agents & local models.`
      );
    } catch (err) {
      onShowToast(String(err));
    } finally {
      setDiscovering(false);
    }
  };

  const handleAddAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const saved = await api.upsertAgent({
        name: newName.trim(),
        provider: newProvider,
        kind: newKind,
        model: newModel.trim(),
        endpoint_url: newEndpoint.trim(),
        command: newCommand.trim(),
        project_id: newProjectId,
        status: "available",
        notes: newNotes.trim(),
      });
      setAgents((prev) => [saved, ...prev.filter((a) => a.id !== saved.id)]);
      setShowAddAgent(false);
      setNewName("");
      setNewModel("");
      setNewCommand("");
      setNewNotes("");
      onShowToast(isHu ? `Agent mentve: ${saved.name}` : `Saved agent: ${saved.name}`);
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleDeleteAgent = async (a: AgentDto) => {
    if (!window.confirm(isHu ? `Törlöd a(z) "${a.name}" agentet?` : `Delete agent "${a.name}"?`)) {
      return;
    }
    try {
      await api.deleteAgent(a.id);
      setAgents((prev) => prev.filter((x) => x.id !== a.id));
      onShowToast(isHu ? "Agent eltávolítva." : "Agent deleted.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchAgentId || !dispatchPrompt.trim()) return;
    setDispatching(true);
    try {
      const res = await api.dispatchAgentSession({
        agent_id: dispatchAgentId,
        project_id: dispatchProjectId || undefined,
        title: dispatchTitle.trim() || undefined,
        prompt: dispatchPrompt.trim(),
        execute_live: dispatchLive,
      });
      setSessions((prev) => [res.session, ...prev]);
      setDispatchTitle("");
      setDispatchPrompt("");
      setTab("sessions");
      onShowToast(
        isHu
          ? `Session rögzítve (${res.session.status}) és naplózva a TalkPass-ban!`
          : `Session dispatched (${res.session.status}) and logged in TalkPass!`
      );
    } catch (err) {
      onShowToast(String(err));
    } finally {
      setDispatching(false);
    }
  };

  const handleIngestTasks = async (sess: AgentSessionDto) => {
    const raw = (ingestTexts[sess.id] ?? sess.response) || "";
    if (!raw.trim()) {
      onShowToast(isHu ? "Adj meg legalább egy feladat-sort a bevételhez." : "Enter at least one line.");
      return;
    }
    try {
      const res = await api.ingestAgentTasks(sess.id, { raw_text: raw });
      setSessions((prev) => prev.map((s) => (s.id === sess.id ? res.session : s)));
      onShowToast(
        isHu
          ? `${res.created_tasks.length} feladat bevéve a ProjectPass-ba és rögzítve a TalkPass-ban!`
          : `${res.created_tasks.length} tasks ingested into ProjectPass!`
      );
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const copyText = async (id: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedId(id);
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
      onShowToast(isHu ? "Vágólapra másolva." : "Copied to clipboard.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const filteredAgents = agents.filter((a) => {
    if (providerFilter !== "all" && a.provider !== providerFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      a.name.toLowerCase().includes(q) ||
      a.provider.toLowerCase().includes(q) ||
      a.model.toLowerCase().includes(q) ||
      a.endpoint_url.toLowerCase().includes(q)
    );
  });

  const activeClient =
    mcpConfig?.clients.find((c) => c.id === selectedClientId) || mcpConfig?.clients[0];

  const projectNameById = (pid: string) =>
    projects.find((p) => p.id === pid)?.name || (pid ? pid : isHu ? "Általános" : "General");

  return (
    <div className="superapp-view" style={{ flexDirection: "column" }}>
      {/* Top Toolbar */}
      <div
        className="superapp-header"
        style={{
          padding: "12px 18px",
          borderBottom: "1px solid var(--border)",
          marginBottom: 0,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Bot size={22} />
            <h2 style={{ margin: 0 }}>AgentPass & MCP Központ</h2>
            <span className="pill-badge">{agents.length} agent</span>
            <span className="pill-badge">{sessions.length} session</span>
            {mcpConfig && <span className="pill-badge">{mcpConfig.tool_count} MCP tool</span>}
          </div>
          <p className="muted-sm" style={{ margin: "4px 0 0" }}>
            {isHu
              ? "CLI agentek (Codex, Claude, Antigravity, Gemini), lokális Ollama & Apple MLX modellek és Perplexity / Grok MCP összekapcsolása a ProjectPass & TalkPass munkamenetekkel."
              : "Unified hub for Codex, Claude, Antigravity, Gemini, local Ollama/MLX models, and Perplexity/Grok via built-in MCP server."}
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${tab === "agents" ? "active" : ""}`}
              onClick={() => setTab("agents")}
            >
              <Cpu size={14} /> {isHu ? "Agentek & Lokális LLM" : "Agents & Local LLMs"}
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "sessions" ? "active" : ""}`}
              onClick={() => setTab("sessions")}
            >
              <MessageSquare size={14} /> {isHu ? "Sessionök & TalkPass" : "Sessions & TalkPass"}
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "mcp" ? "active" : ""}`}
              onClick={() => setTab("mcp")}
            >
              <Server size={14} /> {isHu ? "MCP Szerver & Kliensek" : "MCP Server & Configs"}
            </button>
          </div>
          <button type="button" className="btn-sm" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div style={{ flex: 1, overflowY: "auto", padding: 18 }}>
        {tab === "agents" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {/* Discovery & Quick Filter Bar */}
            <div className="prj-overview-card" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
              <div style={{ flex: "1 1 180px" }}>
                <label className="muted-sm" style={{ display: "block", marginBottom: 4 }}>
                  Keresés (név, provider, modell)
                </label>
                <div className="superapp-search">
                  <Search size={14} />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="codex, claude, ollama, mlx..."
                  />
                </div>
              </div>
              <div style={{ width: 170 }}>
                <label className="muted-sm" style={{ display: "block", marginBottom: 4 }}>
                  Típus / Provider
                </label>
                <select
                  className="lang-select"
                  style={{ width: "100%" }}
                  value={providerFilter}
                  onChange={(e) => setProviderFilter(e.target.value)}
                >
                  <option value="all">Mind ({agents.length})</option>
                  {Object.entries(PROVIDER_META).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ width: 200 }}>
                <label className="muted-sm" style={{ display: "block", marginBottom: 4 }}>
                  Ollama API URL
                </label>
                <input
                  value={ollamaUrl}
                  onChange={(e) => setOllamaUrl(e.target.value)}
                  placeholder="http://127.0.0.1:11434"
                />
              </div>
              <div style={{ width: 200 }}>
                <label className="muted-sm" style={{ display: "block", marginBottom: 4 }}>
                  Apple MLX Server URL
                </label>
                <input
                  value={mlxUrl}
                  onChange={(e) => setMlxUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8080"
                />
              </div>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void handleDiscover()}
                disabled={discovering}
              >
                <RefreshCw size={14} />
                <span>{discovering ? "Felderítés..." : "CLI + Ollama / MLX felderítése"}</span>
              </button>
              <button
                type="button"
                className="btn-sm"
                onClick={() => setShowAddAgent((v) => !v)}
              >
                <Plus size={14} />
                <span>{isHu ? "Egyéni Agent" : "Add Agent"}</span>
              </button>
            </div>

            {showAddAgent && (
              <form className="prj-overview-card" onSubmit={handleAddAgent}>
                <strong style={{ display: "block", marginBottom: 10 }}>
                  {isHu ? "Új agent vagy lokális modell felvétele" : "Register Agent or Local Model"}
                </strong>
                <div className="prj-datasheet-grid">
                  <div className="task-modal-field">
                    <label>Név *</label>
                    <input
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="pl. Ollama Qwen3 Coder / Claude Code"
                      required
                    />
                  </div>
                  <div className="task-modal-field">
                    <label>Provider</label>
                    <select
                      value={newProvider}
                      onChange={(e) => setNewProvider(e.target.value)}
                    >
                      {Object.entries(PROVIDER_META).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="task-modal-field">
                    <label>Kategória</label>
                    <select value={newKind} onChange={(e) => setNewKind(e.target.value)}>
                      <option value="local_llm">Helyi LLM (Ollama / MLX)</option>
                      <option value="cli">CLI Agent</option>
                      <option value="mcp_client">MCP Kliens</option>
                    </select>
                  </div>
                  <div className="task-modal-field">
                    <label>Modell azonosító</label>
                    <input
                      value={newModel}
                      onChange={(e) => setNewModel(e.target.value)}
                      placeholder="pl. qwen2.5-coder:32b vagy mlx-community/Llama-3.3"
                    />
                  </div>
                  <div className="task-modal-field">
                    <label>Endpoint URL</label>
                    <input
                      value={newEndpoint}
                      onChange={(e) => setNewEndpoint(e.target.value)}
                      placeholder="http://127.0.0.1:11434"
                    />
                  </div>
                  <div className="task-modal-field">
                    <label>CLI parancs (opcionális)</label>
                    <input
                      value={newCommand}
                      onChange={(e) => setNewCommand(e.target.value)}
                      placeholder="codex / claude / gemini / mlx_lm.server"
                    />
                  </div>
                  <div className="task-modal-field">
                    <label>Alapértelmezett Projekt</label>
                    <select
                      value={newProjectId}
                      onChange={(e) => setNewProjectId(e.target.value)}
                    >
                      <option value="">Nincs kijelölve</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="task-modal-field">
                    <label>Megjegyzés</label>
                    <input
                      value={newNotes}
                      onChange={(e) => setNewNotes(e.target.value)}
                      placeholder="Szerepkör, context ablak..."
                    />
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
                  <button type="button" className="btn-sm" onClick={() => setShowAddAgent(false)}>
                    Mégse
                  </button>
                  <button type="submit" className="btn-primary">
                    Mentés
                  </button>
                </div>
              </form>
            )}

            {/* Agent Grid */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(310px, 1fr))",
                gap: 12,
              }}
            >
              {filteredAgents.map((agent) => {
                const meta = PROVIDER_META[agent.provider] || {
                  label: agent.provider,
                  kindLabelHu: agent.kind,
                  color: "#475569",
                };
                const isOnline = agent.status === "online" || agent.status === "available";
                return (
                  <div
                    key={agent.id}
                    className="prj-overview-card"
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                      marginBottom: 0,
                      borderTop: `3px solid ${meta.color}`,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                      <div>
                        <strong style={{ fontSize: 14 }}>{agent.name}</strong>
                        <div className="muted-sm" style={{ display: "flex", gap: 6, marginTop: 2, flexWrap: "wrap" }}>
                          <span className="pill-badge">{meta.label}</span>
                          <span className="pill-badge">{meta.kindLabelHu}</span>
                        </div>
                      </div>
                      <span
                        className="pill-badge"
                        style={{
                          background: isOnline ? "rgba(16,185,129,0.16)" : "rgba(100,116,139,0.15)",
                          color: isOnline ? "#10b981" : "var(--text-muted)",
                        }}
                      >
                        {agent.status}
                      </span>
                    </div>

                    {agent.model && (
                      <div className="muted-sm">
                        <Cpu size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                        Modell: <code>{agent.model}</code>
                      </div>
                    )}
                    {(agent.endpoint_url || agent.command) && (
                      <div className="muted-sm" style={{ wordBreak: "break-all" }}>
                        <Terminal size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                        <code>{agent.endpoint_url || agent.command}</code>
                      </div>
                    )}
                    {agent.notes && <div className="muted-sm">{agent.notes}</div>}

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: "auto", paddingTop: 6 }}>
                      <button
                        type="button"
                        className="btn-sm primary"
                        onClick={() => {
                          setDispatchAgentId(agent.id);
                          setTab("sessions");
                        }}
                      >
                        <Play size={12} /> {isHu ? "Feladat / Prompt" : "Dispatch"}
                      </button>
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={() => setTab("mcp")}
                      >
                        <Server size={12} /> MCP Config
                      </button>
                      <button
                        type="button"
                        className="btn-xs danger"
                        style={{ marginLeft: "auto" }}
                        onClick={() => void handleDeleteAgent(agent)}
                        title={isHu ? "Törlés" : "Delete"}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === "sessions" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <form className="prj-overview-card" onSubmit={handleDispatch}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                <Send size={15} />
                <strong>
                  {isHu
                    ? "Feladat / Prompt kiosztása Agentnek (automatikus TalkPass naplózással)"
                    : "Dispatch Task to Agent (Auto-logged to TalkPass)"}
                </strong>
              </div>
              <div className="prj-datasheet-grid">
                <div className="task-modal-field">
                  <label>Cél Agent / Modell</label>
                  <select
                    value={dispatchAgentId}
                    onChange={(e) => setDispatchAgentId(e.target.value)}
                    required
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.provider} · {a.status})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="task-modal-field">
                  <label>ProjectPass Projekt</label>
                  <select
                    value={dispatchProjectId}
                    onChange={(e) => setDispatchProjectId(e.target.value)}
                  >
                    <option value="">Általános / Projekt nélkül</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="task-modal-field">
                  <label>Munkamenet címe (opcionális)</label>
                  <input
                    value={dispatchTitle}
                    onChange={(e) => setDispatchTitle(e.target.value)}
                    placeholder="pl. API refactor és tesztek generálása"
                  />
                </div>
              </div>
              <div className="task-modal-field" style={{ marginTop: 8 }}>
                <label>Utasítás / Prompt az Agent számára</label>
                <textarea
                  rows={4}
                  value={dispatchPrompt}
                  onChange={(e) => setDispatchPrompt(e.target.value)}
                  placeholder={
                    isHu
                      ? "Írd le mit végezzen el az agent, vagy kérd meg hogy készítsen feladatlistát (- [ ] ... formátumban), amit aztán egy kattintással bevehetsz a ProjectPass-ba!"
                      : "Enter instructions for the agent..."
                  }
                  required
                />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 10, flexWrap: "wrap" }}>
                <label className="checkbox-inline" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={dispatchLive}
                    onChange={(e) => setDispatchLive(e.target.checked)}
                  />
                  <span>
                    {isHu
                      ? "Élő végrehajtás (Ollama / Apple MLX esetén azonnali válasz generálása; CLI/MCP agentnél MCP várólistára teszi)"
                      : "Execute live when supported (Ollama/MLX); otherwise queue for MCP"}
                  </span>
                </label>
                <button type="submit" className="btn-primary" disabled={dispatching}>
                  <Send size={14} />
                  <span>{dispatching ? "Futtatás..." : "Kiosztás + TalkPass rögzítés"}</span>
                </button>
              </div>
            </form>

            {sessions.length === 0 ? (
              <div className="superapp-empty">
                <Bot size={36} strokeWidth={1.4} />
                <h3>Még nincs agent munkamenet</h3>
                <p>Küldj feladatot feljebb egy lokális modellnek vagy csatlakoztass egy AI klienst MCP-n keresztül.</p>
              </div>
            ) : (
              sessions.map((sess) => {
                const draftText = ingestTexts[sess.id] ?? sess.response;
                return (
                  <div key={sess.id} className="prj-overview-card">
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                      <div>
                        <strong style={{ fontSize: 15 }}>{sess.title}</strong>
                        <div className="muted-sm" style={{ display: "flex", gap: 8, marginTop: 3, flexWrap: "wrap" }}>
                          <span className="pill-badge">{sess.agent_name}</span>
                          <span className="pill-badge">{sess.status}</span>
                          <span className="pill-badge">
                            Projekt: {projectNameById(sess.project_id)}
                          </span>
                          {sess.extracted_task_ids.length > 0 && (
                            <span className="pill-badge">
                              {sess.extracted_task_ids.length} bevett feladat
                            </span>
                          )}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6 }}>
                        {sess.project_id && onOpenProjectPass && (
                          <button
                            type="button"
                            className="btn-sm"
                            onClick={() => onOpenProjectPass(sess.project_id)}
                          >
                            <FolderKanban size={13} /> ProjectPass
                          </button>
                        )}
                        {onOpenTalkPass && (
                          <button type="button" className="btn-sm" onClick={onOpenTalkPass}>
                            <MessageSquare size={13} /> TalkPass Napló
                          </button>
                        )}
                      </div>
                    </div>

                    <div style={{ marginTop: 10 }}>
                      <span className="muted-sm">Kiosztott Prompt:</span>
                      <pre
                        style={{
                          margin: "4px 0 8px",
                          padding: 10,
                          borderRadius: 8,
                          background: "var(--bg-elevated)",
                          whiteSpace: "pre-wrap",
                          fontSize: 12,
                        }}
                      >
                        {sess.prompt}
                      </pre>
                    </div>

                    <div>
                      <span className="muted-sm">
                        Agent válasza / Visszaérkezett feladat-javaslatok (minden sorból új feladat készíthető a ProjectPass-ban):
                      </span>
                      <textarea
                        rows={4}
                        style={{ width: "100%", marginTop: 4 }}
                        value={draftText}
                        onChange={(e) =>
                          setIngestTexts((prev) => ({ ...prev, [sess.id]: e.target.value }))
                        }
                        placeholder="- [ ] Példa feladat 1&#10;- [ ] Példa feladat 2"
                      />
                      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}>
                        <button
                          type="button"
                          className="btn-sm primary"
                          onClick={() => void handleIngestTasks(sess)}
                        >
                          <CheckSquare size={13} />
                          <span>
                            {isHu
                              ? "Feladatok bevétele ProjectPass-ba (+ TalkPass log)"
                              : "Ingest Tasks into ProjectPass"}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === "mcp" && mcpConfig && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="prj-overview-card">
              <strong style={{ display: "block", marginBottom: 8 }}>
                {isHu
                  ? "SkillPass Space Beépített MCP Szerver — 1 kattintásos AI összekapcsolás"
                  : "Built-in MCP Server Connection Details"}
              </strong>
              <p className="muted-sm" style={{ marginTop: 0 }}>
                {isHu
                  ? `Az alábbi ${mcpConfig.tool_count} MCP tool segítségével bármelyik külső AI vagy lokális modell közvetlenül olvassa/írja a FilePass fájlokat, kezeli a ProjectPass feladatokat, naplóz a TalkPass csatornákba és eléri az AgentPass-t.`
                  : `Connect any MCP-compatible LLM or CLI agent to access ${mcpConfig.tool_count} SkillPass Space tools.`}
              </p>
              <div className="prj-datasheet-grid">
                <div className="task-modal-field">
                  <label>HTTP MCP Endpoint (Streamable / JSON-RPC)</label>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input value={mcpConfig.http_url} readOnly />
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void copyText("http", mcpConfig.http_url)}
                    >
                      {copiedId === "http" ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                </div>
                <div className="task-modal-field">
                  <label>Stdio CLI parancs (Claude / Codex / Gemini / Antigravity)</label>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input value={`${mcpConfig.stdio_command} mcp`} readOnly />
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void copyText("stdio", `${mcpConfig.stdio_command} mcp`)}
                    >
                      {copiedId === "stdio" ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                </div>
                <div className="task-modal-field">
                  <label>
                    <KeyRound size={12} /> Bearer Token (HTTP kliensekhez)
                  </label>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input type="password" value={mcpConfig.bearer_token} readOnly />
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void copyText("tok", mcpConfig.bearer_token)}
                    >
                      {copiedId === "tok" ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="prj-overview-card">
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
                {mcpConfig.clients.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`seg-btn ${activeClient?.id === c.id ? "active" : ""}`}
                    onClick={() => setSelectedClientId(c.id)}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
              {activeClient && (
                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 8 }}>
                    <div>
                      <strong>{activeClient.name}</strong>
                      <div className="muted-sm">{activeClient.description}</div>
                    </div>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => void copyText(activeClient.id, activeClient.config_json)}
                    >
                      {copiedId === activeClient.id ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedId === activeClient.id ? "Másolva!" : "Konfiguráció másolása"}</span>
                    </button>
                  </div>
                  <pre
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      background: "var(--bg-elevated)",
                      border: "1px solid var(--border)",
                      overflowX: "auto",
                      fontSize: 12,
                      lineHeight: 1.45,
                      margin: 0,
                    }}
                  >
                    {activeClient.config_json}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Plug as SuitePlugIcon,
  Layers as SuiteLayersIcon,
  Users as SuiteUsersIcon,
  Workflow as SuiteWorkflowIcon,
} from "lucide-react";
import {
  AgentProvidersPanel,
  AgentStudioPanel,
  AgentSquadsPanel,
  AgentWorkflowsProtocolsPanel,
} from "./AgentPassProTabs";
import {
  AppWindow,
  Bot,
  Check,
  CheckSquare,
  Copy,
  Cpu,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  Folder,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  HardDrive,
  KeyRound,
  MessageSquare,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  AgentDto,
  AgentSessionDto,
  MachineAgentScanDto,
  McpConfigSnippetsDto,
  ProjectDto,
  ScannedLocalModelDto,
} from "../types/api";
import { fmtBytes } from "./FilePane";
import { FolderPickerModal, normalizeToLocalUri } from "./FolderPickerModal";

interface AgentPassViewProps {
  onOpenProjectPass?: (projectId?: string) => void;
  onOpenTalkPass?: () => void;
  onOpenUriInFilePass?: (uri: string) => void;
  onOpenUriInEditPass?: (uri: string, name?: string) => void;
  onShowToast: (msg: string) => void;
}

type AgentPassTab =
  | "overview"
  | "providers"
  | "studio"
  | "squads"
  | "workflows"
  | "models"
  | "files"
  | "sessions"
  | "mcp";

const CUSTOM_ROOTS_STORAGE_KEY = "skillpass.agentpass.scanRoots";

const PROVIDER_META: Record<
  string,
  { label: string; kindLabelHu: string; color: string; short: string }
> = {
  codex: { label: "OpenAI Codex", kindLabelHu: "CLI & Desktop", color: "#10a37f", short: "CX" },
  claude: { label: "Anthropic Claude", kindLabelHu: "CLI & Desktop", color: "#d97706", short: "CL" },
  antigravity: { label: "Antigravity IDE", kindLabelHu: "AI IDE Agent", color: "#2563eb", short: "AG" },
  gemini: { label: "Google Gemini", kindLabelHu: "App / CLI", color: "#4285f4", short: "GM" },
  ollama: { label: "Ollama", kindLabelHu: "Helyi LLM", color: "#0f766e", short: "OL" },
  mlx: { label: "Apple MLX", kindLabelHu: "Apple Silicon", color: "#7c3aed", short: "MX" },
  lmstudio: { label: "LM Studio", kindLabelHu: "Helyi GGUF", color: "#4f46e5", short: "LM" },
  huggingface: { label: "HuggingFace Cache", kindLabelHu: "Modell cache", color: "#ca8a04", short: "HF" },
  perplexity: { label: "Perplexity", kindLabelHu: "AI Kereső / MCP", color: "#0891b2", short: "PX" },
  grok: { label: "xAI Grok", kindLabelHu: "LLM / MCP", color: "#64748b", short: "GK" },
  pinokio: { label: "Pinokio AI", kindLabelHu: "Local Launcher", color: "#ec4899", short: "PK" },
  agents: { label: "Global Skills", kindLabelHu: ".agents", color: "#0ea5e9", short: "SK" },
  cursor: { label: "Cursor", kindLabelHu: "AI IDE", color: "#334155", short: "CU" },
  windsurf: { label: "Windsurf", kindLabelHu: "AI IDE", color: "#06b6d4", short: "WS" },
};

function statusStyle(status: string): { labelHu: string; dot: string; bg: string; fg: string } {
  switch (status) {
    case "online":
    case "available":
      return { labelHu: "Aktív (Live)", dot: "online", bg: "rgba(16,185,129,0.14)", fg: "#10b981" };
    case "detected":
    case "installed":
      return { labelHu: "Telepítve a gépen", dot: "detected", bg: "rgba(59,130,246,0.14)", fg: "#3b82f6" };
    case "cached":
      return { labelHu: "Lemezre töltve", dot: "cached", bg: "rgba(139,92,246,0.14)", fg: "#8b5cf6" };
    case "mcp_ready":
      return { labelHu: "MCP Kész", dot: "muted", bg: "rgba(14,165,233,0.12)", fg: "#0ea5e9" };
    default:
      return { labelHu: status || "Offline", dot: "muted", bg: "rgba(100,116,139,0.14)", fg: "var(--text-muted)" };
  }
}

function parentDirPath(filePath: string): string {
  const norm = filePath.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  if (idx <= 0) return "/";
  return norm.slice(0, idx);
}

function fileNameFromPath(filePath: string): string {
  const norm = filePath.replace(/\\/g, "/");
  return norm.split("/").pop() || norm;
}

export const AgentPassView: React.FC<AgentPassViewProps> = ({
  onOpenProjectPass,
  onOpenTalkPass,
  onOpenUriInFilePass,
  onOpenUriInEditPass,
  onShowToast,
}) => {
  const { lang, t } = useI18n();
  const isHu = lang === "hu";

  const [tab, setTab] = useState<AgentPassTab>("overview");
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [sessions, setSessions] = useState<AgentSessionDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [mcpConfig, setMcpConfig] = useState<McpConfigSnippetsDto | null>(null);
  const [machineScan, setMachineScan] = useState<MachineAgentScanDto | null>(null);

  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);

  const [ollamaUrl, setOllamaUrl] = useState("http://127.0.0.1:11434");
  const [mlxUrl, setMlxUrl] = useState("http://127.0.0.1:8080");
  const [lmstudioUrl, setLmstudioUrl] = useState("http://127.0.0.1:1234");

  const [customScanRoots, setCustomScanRoots] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_ROOTS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const [showFolderPicker, setShowFolderPicker] = useState(false);

  // Overview filters
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<
    "all" | "ready" | "cli" | "local_llm" | "mcp_client"
  >("all");
  const [providerFilter, setProviderFilter] = useState("all");

  // Models filters
  const [modelSearch, setModelSearch] = useState("");
  const [modelCatFilter, setModelCatFilter] = useState<
    "all" | "llm" | "vision" | "audio" | "image_video"
  >("all");
  const [modelRuntimeFilter, setModelRuntimeFilter] = useState("all");

  // Files filters
  const [fileSearch, setFileSearch] = useState("");
  const [fileKindFilter, setFileKindFilter] = useState<
    "all" | "instructions" | "skill" | "mcp_config" | "agent_dir"
  >("all");

  // Add custom agent drawer
  const [showAddAgent, setShowAddAgent] = useState(false);
  const [newName, setNewName] = useState("");
  const [newProvider, setNewProvider] = useState("ollama");
  const [newKind, setNewKind] = useState("local_llm");
  const [newModelName, setNewModelName] = useState("");
  const [newEndpoint, setNewEndpoint] = useState("http://127.0.0.1:11434");
  const [newBinaryPath, setNewBinaryPath] = useState("");
  const [newNotes, setNewNotes] = useState("");

  // Dispatch form
  const [dispatchAgentId, setDispatchAgentId] = useState("");
  const [dispatchProjectId, setDispatchProjectId] = useState("");
  const [dispatchTitle, setDispatchTitle] = useState("");
  const [dispatchPrompt, setDispatchPrompt] = useState("");
  const [dispatchLive, setDispatchLive] = useState(true);
  const [dispatching, setDispatching] = useState(false);
  const [ingestTexts, setIngestTexts] = useState<Record<string, string>>({});

  // MCP
  const [selectedClientId, setSelectedClientId] = useState("antigravity");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);

  const persistCustomRoots = useCallback((next: string[]) => {
    setCustomScanRoots(next);
    try {
      localStorage.setItem(CUSTOM_ROOTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const runMachineScan = useCallback(
    async (rootsOverride?: string[], silent = false) => {
      setScanning(true);
      try {
        const res = await api.scanMachineAgents({
          ollama_url: ollamaUrl.trim() || undefined,
          mlx_url: mlxUrl.trim() || undefined,
          lmstudio_url: lmstudioUrl.trim() || undefined,
          scan_roots: rootsOverride ?? customScanRoots,
        });
        setMachineScan(res);
        setAgents(res.agents);
        setDispatchAgentId((cur) => {
          if (cur && res.agents.some((a) => a.id === cur)) return cur;
          const preferred =
            res.agents.find((a) => a.status === "online" || a.status === "detected") ||
            res.agents[0];
          return preferred?.id || "";
        });
        if (!silent) {
          onShowToast(
            isHu
              ? `Gép szkennelve: ${res.agents.length} agent, ${res.local_models.length} helyi modell, ${res.workspace_files.length} agent fájl.`
              : `Scan complete: ${res.agents.length} agents, ${res.local_models.length} models.`
          );
        }
      } catch (err) {
        if (!silent) onShowToast(String(err));
      } finally {
        setScanning(false);
      }
    },
    [customScanRoots, isHu, lmstudioUrl, mlxUrl, ollamaUrl, onShowToast]
  );

  const loadInitial = useCallback(async () => {
    setLoading(true);
    try {
      const [scanRes, sess, prjs, mcp] = await Promise.all([
        api
          .scanMachineAgents({
            ollama_url: ollamaUrl.trim() || undefined,
            mlx_url: mlxUrl.trim() || undefined,
            lmstudio_url: lmstudioUrl.trim() || undefined,
            scan_roots: customScanRoots,
          })
          .catch(() => null),
        api.listAgentSessions().catch(() => []),
        api.listProjects().catch(() => []),
        api.mcpConfig().catch(() => null),
      ]);
      if (scanRes) {
        setMachineScan(scanRes);
        setAgents(scanRes.agents);
        if (scanRes.agents.length > 0) {
          const preferred =
            scanRes.agents.find((a) => a.status === "online" || a.status === "detected") ||
            scanRes.agents[0];
          setDispatchAgentId((cur) => cur || preferred.id);
        }
      } else {
        const ags = await api.listAgents().catch(() => []);
        setAgents(ags);
        if (ags.length > 0) setDispatchAgentId((cur) => cur || ags[0].id);
      }
      setSessions(sess);
      setProjects(prjs);
      if (prjs.length > 0) {
        setDispatchProjectId((cur) => cur || prjs[0].id);
      }
      if (mcp) {
        setMcpConfig(mcp);
        if (mcp.clients.length > 0 && !mcp.clients.some((c) => c.id === selectedClientId)) {
          setSelectedClientId(mcp.clients[0].id);
        }
      }
    } catch (err) {
      onShowToast(String(err));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const handleAddAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const saved = await api.upsertAgent({
        name: newName.trim(),
        provider: newProvider,
        kind: newKind,
        model_name: newModelName.trim(),
        endpoint_url: newEndpoint.trim(),
        binary_path: newBinaryPath.trim(),
        status: "available",
        notes: newNotes.trim(),
      });
      setAgents((prev) => [saved, ...prev.filter((a) => a.id !== saved.id)]);
      setShowAddAgent(false);
      setNewName("");
      setNewModelName("");
      setNewBinaryPath("");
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
    const raw = (ingestTexts[sess.id] ?? sess.response_text) || "";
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

  const dispatchWithLocalModel = async (m: ScannedLocalModelDto) => {
    const existing = agents.find(
      (a) =>
        a.model_name === m.name ||
        (m.runtime === "mlx" && a.provider === "mlx" && a.name.includes(m.name))
    );
    if (existing) {
      setDispatchAgentId(existing.id);
      setTab("sessions");
      return;
    }
    try {
      const created = await api.upsertAgent({
        id: `agent_${m.runtime}_${m.name.replace(/[^a-zA-Z0-9]/g, "_")}`,
        name: `${m.runtime.toUpperCase()} · ${fileNameFromPath(m.name)}`,
        provider: m.runtime === "huggingface" ? "mlx" : m.runtime,
        kind: "local_llm",
        model_name: m.name,
        endpoint_url: m.endpoint_url || (m.runtime === "ollama" ? ollamaUrl : mlxUrl),
        status: m.is_running ? "online" : "cached",
        notes: `Lokális ${m.runtime} modell (${m.category})`,
      });
      setAgents((prev) => [created, ...prev.filter((x) => x.id !== created.id)]);
      setDispatchAgentId(created.id);
      setTab("sessions");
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

  const openFolderInFilePass = (path: string) => {
    if (!onOpenUriInFilePass || !path) return;
    onOpenUriInFilePass(normalizeToLocalUri(path));
  };

  const openFileInEditPass = (path: string) => {
    if (!onOpenUriInEditPass || !path) return;
    onOpenUriInEditPass(normalizeToLocalUri(path), fileNameFromPath(path));
  };

  const filteredAgents = useMemo(() => {
    return agents
      .filter((a) => {
        if (providerFilter !== "all" && a.provider !== providerFilter) return false;
        if (categoryFilter === "ready") {
          if (!["online", "detected", "installed", "cached", "available"].includes(a.status)) {
            return false;
          }
        } else if (categoryFilter !== "all" && a.kind !== categoryFilter) {
          return false;
        }
        if (!search.trim()) return true;
        const q = search.toLowerCase();
        return (
          a.name.toLowerCase().includes(q) ||
          a.provider.toLowerCase().includes(q) ||
          (a.model_name || "").toLowerCase().includes(q) ||
          (a.binary_path || "").toLowerCase().includes(q) ||
          a.endpoint_url.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const rank = (s: string) =>
          s === "online" ? 0 : s === "detected" || s === "installed" ? 1 : s === "cached" ? 2 : 3;
        return rank(a.status) - rank(b.status) || a.name.localeCompare(b.name);
      });
  }, [agents, categoryFilter, providerFilter, search]);

  const filteredModels = useMemo(() => {
    const list = machineScan?.local_models || [];
    return list.filter((m) => {
      if (modelCatFilter !== "all" && m.category !== modelCatFilter) return false;
      if (modelRuntimeFilter !== "all" && m.runtime !== modelRuntimeFilter) return false;
      if (!modelSearch.trim()) return true;
      const q = modelSearch.toLowerCase();
      return m.name.toLowerCase().includes(q) || m.path.toLowerCase().includes(q);
    });
  }, [machineScan, modelCatFilter, modelRuntimeFilter, modelSearch]);

  const filteredFiles = useMemo(() => {
    const list = machineScan?.workspace_files || [];
    return list.filter((f) => {
      if (fileKindFilter !== "all" && f.kind !== fileKindFilter) return false;
      if (!fileSearch.trim()) return true;
      const q = fileSearch.toLowerCase();
      return (
        f.name.toLowerCase().includes(q) ||
        f.path.toLowerCase().includes(q) ||
        f.parent_project.toLowerCase().includes(q)
      );
    });
  }, [fileKindFilter, fileSearch, machineScan]);

  const readyAgentsCount = useMemo(
    () =>
      agents.filter((a) =>
        ["online", "detected", "installed", "cached", "available"].includes(a.status)
      ).length,
    [agents]
  );

  const totalModelBytes = useMemo(
    () => (machineScan?.local_models || []).reduce((acc, m) => acc + (m.size_bytes || 0), 0),
    [machineScan]
  );

  const activeClient =
    mcpConfig?.clients.find((c) => c.id === selectedClientId) || mcpConfig?.clients[0];

  const projectNameById = (pid: string) =>
    projects.find((p) => p.id === pid)?.name || (pid ? pid : isHu ? "Általános" : "General");

  return (
    <div className="superapp-view" style={{ flexDirection: "column" }}>
      {/* Header */}
      <div
        className="superapp-header"
        style={{
          padding: "12px 20px",
          borderBottom: "1px solid var(--border)",
          marginBottom: 0,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <Bot size={22} />
            <h2 style={{ margin: 0 }}>{t("agentpass.title")}</h2>
            <span className="pill-badge ok">{readyAgentsCount} elérhető</span>
            {machineScan && (
              <>
                <span className="pill-badge">{machineScan.local_models.length} helyi modell</span>
                <span className="pill-badge">{machineScan.workspace_files.length} fájl</span>
              </>
            )}
            {mcpConfig && <span className="pill-badge">{mcpConfig.tool_count} MCP tool</span>}
          </div>
          <p className="muted-sm" style={{ margin: "4px 0 0" }}>
            {machineScan
              ? `Lokális rendszer-leltár (${machineScan.host_os.toUpperCase()} · ${machineScan.home_dir}) — CLI agentek, asztali AI appok, MLX/Ollama modellek, mappák és MCP`
              : t("agentpass.subtitle")}
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${tab === "overview" ? "active" : ""}`}
              onClick={() => setTab("overview")}
            >
              <Sparkles size={14} /> Gépen elérhető
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "models" ? "active" : ""}`}
              onClick={() => setTab("models")}
            >
              <Cpu size={14} /> Helyi Modellek ({machineScan?.local_models.length ?? 0})
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "files" ? "active" : ""}`}
              onClick={() => setTab("files")}
            >
              <FolderOpen size={14} /> Mappák & Fájlok ({machineScan?.workspace_files.length ?? 0})
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "sessions" ? "active" : ""}`}
              onClick={() => setTab("sessions")}
            >
              <MessageSquare size={14} /> {t("agentpass.tab_sessions")} ({sessions.length})
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "mcp" ? "active" : ""}`}
              onClick={() => setTab("mcp")}
            >
              <Server size={14} /> {t("agentpass.tab_mcp")}
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "providers" ? "active" : ""}`}
              onClick={() => setTab("providers")}
            >
              <SuitePlugIcon size={14} /> Free & API
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "studio" ? "active" : ""}`}
              onClick={() => setTab("studio")}
            >
              <SuiteLayersIcon size={14} /> Studio & Piactér
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "squads" ? "active" : ""}`}
              onClick={() => setTab("squads")}
            >
              <SuiteUsersIcon size={14} /> Csapatok
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "workflows" ? "active" : ""}`}
              onClick={() => setTab("workflows")}
            >
              <SuiteWorkflowIcon size={14} /> Workflow & Protokol
            </button>
          </div>
          <button
            type="button"
            className="btn-primary"
            onClick={() => void runMachineScan()}
            disabled={scanning || loading}
          >
            <RefreshCw size={14} className={scanning ? "spin" : ""} />
            <span>{scanning ? "Szkennelés…" : "Teljes gép szkennelése"}</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="agp-scroll">
        {loading && !machineScan && (
          <div className="prj-overview-card" style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <RefreshCw size={16} className="spin" />
            <span>Gépen lévő AI agentek, helyi MLX/Ollama modellek, alkalmazások és mappák feltérképezése…</span>
          </div>
        )}

        {/* ===== TAB 1: OVERVIEW (ON THIS MACHINE) ===== */}
        {tab === "overview" && (
          <>
            {/* Visual 4-Step AgentPass Architecture Flow */}
            <div className="agent-flow-diagram">
              <button
                type="button"
                className="agent-flow-step active"
                onClick={() => void runMachineScan()}
              >
                <span className="agent-flow-num">1</span>
                <div>
                  <strong>Felfedezés a gépen</strong>
                  <span className="muted-sm">{agents.length} agent · {machineScan?.local_models.length ?? 0} modell</span>
                </div>
              </button>
              <span className="agent-flow-arrow">→</span>
              <button
                type="button"
                className="agent-flow-step"
                onClick={() => setTab("providers")}
              >
                <span className="agent-flow-num">2</span>
                <div>
                  <strong>Free &amp; API Modellek</strong>
                  <span className="muted-sm">OpenRouter :free, Fal.ai, Gemini</span>
                </div>
              </button>
              <span className="agent-flow-arrow">→</span>
              <button
                type="button"
                className="agent-flow-step"
                onClick={() => setTab("studio")}
              >
                <span className="agent-flow-num">3</span>
                <div>
                  <strong>12 Pillér Studio</strong>
                  <span className="muted-sm">Memória, Gráf, MCP, Skillek, Guardrails</span>
                </div>
              </button>
              <span className="agent-flow-arrow">→</span>
              <button
                type="button"
                className="agent-flow-step"
                onClick={() => setTab("squads")}
              >
                <span className="agent-flow-num">4</span>
                <div>
                  <strong>Csapatok &amp; Workflow</strong>
                  <span className="muted-sm">Squadok, Folyamatok, Protokollok</span>
                </div>
              </button>
            </div>

            {/* KPI Summary Row */}
            <div className="agp-kpi-grid">
              <button
                type="button"
                className="agp-kpi-card"
                onClick={() => setCategoryFilter("ready")}
              >
                <div
                  className="agp-kpi-icon"
                  style={{ background: "rgba(16,185,129,0.14)", color: "#10b981" }}
                >
                  <Bot size={19} />
                </div>
                <div>
                  <div className="agp-kpi-val">{readyAgentsCount} / {agents.length}</div>
                  <div className="agp-kpi-label">Elérhető Agent & Runtime</div>
                  <div className="agp-kpi-sub">Codex, Claude, Antigravity, MLX, Ollama</div>
                </div>
              </button>

              <button
                type="button"
                className="agp-kpi-card"
                onClick={() => setTab("models")}
              >
                <div
                  className="agp-kpi-icon"
                  style={{ background: "rgba(124,58,237,0.14)", color: "#7c3aed" }}
                >
                  <HardDrive size={19} />
                </div>
                <div>
                  <div className="agp-kpi-val">{machineScan?.local_models.length ?? 0}</div>
                  <div className="agp-kpi-label">Helyi Modellek a lemezen</div>
                  <div className="agp-kpi-sub">
                    {totalModelBytes > 0 ? `${fmtBytes(totalModelBytes)} gyorsítótárazva` : "MLX / Ollama / GGUF"}
                  </div>
                </div>
              </button>

              <button
                type="button"
                className="agp-kpi-card"
                onClick={() => setTab("files")}
              >
                <div
                  className="agp-kpi-icon"
                  style={{ background: "rgba(37,99,235,0.14)", color: "#2563eb" }}
                >
                  <AppWindow size={19} />
                </div>
                <div>
                  <div className="agp-kpi-val">
                    {machineScan?.installed_apps.length ?? 0} App · {machineScan?.agent_homes.length ?? 0} Home
                  </div>
                  <div className="agp-kpi-label">Asztali Appok & Mappák</div>
                  <div className="agp-kpi-sub">Telepített IDE-k, .claude, .codex, .gemini</div>
                </div>
              </button>

              <button
                type="button"
                className="agp-kpi-card"
                onClick={() => setTab("files")}
              >
                <div
                  className="agp-kpi-icon"
                  style={{ background: "rgba(217,119,6,0.14)", color: "#d97706" }}
                >
                  <FileCode2 size={19} />
                </div>
                <div>
                  <div className="agp-kpi-val">{machineScan?.workspace_files.length ?? 0}</div>
                  <div className="agp-kpi-label">Projekt & Skill Fájlok</div>
                  <div className="agp-kpi-sub">AGENTS.md, CLAUDE.md, GEMINI.md, SKILL.md</div>
                </div>
              </button>
            </div>

            {/* Live Servers Strip */}
            {machineScan && (
              <div className="agp-srv-strip">
                {machineScan.live_servers.map((srv) => (
                  <div key={srv.id} className="agp-srv-pill">
                    <span className={`agp-dot ${srv.online ? "online" : "muted"}`} />
                    <strong>{srv.name}</strong>
                    <span className="muted-sm" style={{ fontFamily: "monospace" }}>
                      {srv.url}
                    </span>
                    <span className={`pill-badge ${srv.online ? "ok" : ""}`}>
                      {srv.online ? `Fut · ${srv.model_count} modell` : `Áll · ${srv.model_count} lemezen`}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Filter & Quick Search Toolbar */}
            <div className="agp-toolbar">
              <div className="agp-chips">
                {(
                  [
                    ["all", `Összes (${agents.length})`],
                    ["ready", `Gépen elérhető (${readyAgentsCount})`],
                    ["cli", "CLI & IDE"],
                    ["local_llm", "Helyi MLX / Ollama"],
                    ["mcp_client", "MCP Kliensek"],
                  ] as const
                ).map(([key, lbl]) => (
                  <button
                    key={key}
                    type="button"
                    className={`agp-chip ${categoryFilter === key ? "active" : ""}`}
                    onClick={() => setCategoryFilter(key)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div style={{ display: "flex", gap: 8, marginLeft: "auto", flexWrap: "wrap", alignItems: "center" }}>
                <div className="superapp-search agp-search-field">
                  <Search size={14} />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Keresés (codex, claude, qwen...)"
                  />
                </div>
                <select
                  className="lang-select"
                  value={providerFilter}
                  onChange={(e) => setProviderFilter(e.target.value)}
                >
                  <option value="all">Minden provider</option>
                  {Object.entries(PROVIDER_META).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => setShowAddAgent((v) => !v)}
                >
                  <Plus size={14} />
                  <span>{t("agentpass.add_agent")}</span>
                </button>
              </div>
            </div>

            {showAddAgent && (
              <form className="prj-overview-card" onSubmit={handleAddAgent}>
                <strong style={{ display: "block", marginBottom: 10 }}>
                  Új egyéni agent vagy lokális modell felvétele
                </strong>
                <div className="prj-datasheet-grid">
                  <div className="task-modal-field">
                    <label>Név *</label>
                    <input
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      placeholder="pl. Ollama Qwen3 Coder"
                      required
                    />
                  </div>
                  <div className="task-modal-field">
                    <label>Provider</label>
                    <select value={newProvider} onChange={(e) => setNewProvider(e.target.value)}>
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
                      <option value="cli">CLI / Desktop Agent</option>
                      <option value="mcp_client">MCP Kliens</option>
                    </select>
                  </div>
                  <div className="task-modal-field">
                    <label>Modell azonosító</label>
                    <input
                      value={newModelName}
                      onChange={(e) => setNewModelName(e.target.value)}
                      placeholder="pl. mlx-community/Qwen3-14B-4bit"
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
                    <label>Bináris / App útvonal (opcionális)</label>
                    <input
                      value={newBinaryPath}
                      onChange={(e) => setNewBinaryPath(e.target.value)}
                      placeholder="/Users/.../.local/bin/codex"
                    />
                  </div>
                  <div className="task-modal-field" style={{ gridColumn: "1 / -1" }}>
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

            {/* Agent Cards */}
            <div className="agp-grid">
              {filteredAgents.map((agent) => {
                const meta = PROVIDER_META[agent.provider] || {
                  label: agent.provider,
                  kindLabelHu: agent.kind,
                  color: "#475569",
                  short: agent.provider.slice(0, 2).toUpperCase(),
                };
                const st = statusStyle(agent.status);
                const modelVal = agent.model_name || agent.model || "";
                const binVal = agent.binary_path || agent.command || "";
                return (
                  <div
                    key={agent.id}
                    className="agp-card"
                    style={{ borderTop: `3px solid ${meta.color}` }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                      <div style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}>
                        <div
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 9,
                            background: `${meta.color}20`,
                            color: meta.color,
                            fontWeight: 700,
                            fontSize: 12,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          {meta.short}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {agent.name}
                          </div>
                          <div className="muted-sm" style={{ display: "flex", gap: 5, marginTop: 2, flexWrap: "wrap" }}>
                            <span>{meta.label}</span>
                            <span>·</span>
                            <span>{meta.kindLabelHu}</span>
                          </div>
                        </div>
                      </div>
                      <span
                        className="pill-badge"
                        style={{ background: st.bg, color: st.fg, display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0 }}
                      >
                        <span className={`agp-dot ${st.dot}`} />
                        {st.labelHu}
                      </span>
                    </div>

                    {modelVal && (
                      <div className="agp-path-chip" title={modelVal}>
                        <Cpu size={12} style={{ flexShrink: 0 }} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{modelVal}</span>
                      </div>
                    )}

                    {(binVal || agent.endpoint_url) && (
                      <div className="agp-path-chip" title={binVal || agent.endpoint_url}>
                        <Terminal size={12} style={{ flexShrink: 0 }} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                          {binVal || agent.endpoint_url}
                        </span>
                      </div>
                    )}

                    {agent.capabilities.length > 0 && (
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                        {agent.capabilities.map((cap) => (
                          <span key={cap} className="pill-badge" style={{ fontSize: 10.5 }}>
                            {cap}
                          </span>
                        ))}
                      </div>
                    )}

                    {agent.notes && <div className="muted-sm">{agent.notes}</div>}

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: "auto", paddingTop: 4 }}>
                      <button
                        type="button"
                        className="btn-sm primary"
                        onClick={() => {
                          setDispatchAgentId(agent.id);
                          setTab("sessions");
                        }}
                      >
                        <Play size={12} /> {t("agentpass.dispatch")}
                      </button>
                      {binVal && binVal.startsWith("/") && onOpenUriInFilePass && (
                        <button
                          type="button"
                          className="btn-xs"
                          onClick={() => openFolderInFilePass(parentDirPath(binVal))}
                        >
                          <Folder size={12} /> Mappa
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-xs"
                        onClick={() => setTab("mcp")}
                      >
                        <Server size={12} /> MCP
                      </button>
                      <button
                        type="button"
                        className="btn-xs danger"
                        style={{ marginLeft: "auto" }}
                        onClick={() => void handleDeleteAgent(agent)}
                        title="Törlés"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Installed Desktop AI Apps Section */}
            {machineScan && machineScan.installed_apps.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
                <div className="agp-section-head">
                  <h3>
                    <AppWindow size={16} /> Telepített Asztali AI Alkalmazások ({machineScan.installed_apps.length})
                  </h3>
                  <span className="muted-sm">/Applications &amp; ~/Applications</span>
                </div>
                <div className="agp-app-grid">
                  {machineScan.installed_apps.map((app) => {
                    const meta = PROVIDER_META[app.provider] || {
                      label: app.provider,
                      color: "#475569",
                      short: "AI",
                    };
                    return (
                      <div key={app.path} className="agp-app-tile">
                        <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
                          <span
                            style={{
                              width: 28,
                              height: 28,
                              borderRadius: 7,
                              background: `${meta.color}20`,
                              color: meta.color,
                              fontWeight: 700,
                              fontSize: 11,
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                            }}
                          >
                            {meta.short}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {app.name}
                            </div>
                            <div className="muted-sm" style={{ fontSize: 11 }}>
                              {app.category}
                            </div>
                          </div>
                        </div>
                        {onOpenUriInFilePass && (
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() => openFolderInFilePass(parentDirPath(app.path))}
                            title={app.path}
                          >
                            <Folder size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {/* ===== TAB 2: LOCAL MODELS ===== */}
        {tab === "models" && (
          <>
            <div className="agp-toolbar">
              <div className="agp-endpoint-field">
                <label className="muted-sm" style={{ display: "block", marginBottom: 3 }}>Ollama URL</label>
                <input value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} />
              </div>
              <div className="agp-endpoint-field">
                <label className="muted-sm" style={{ display: "block", marginBottom: 3 }}>Apple MLX URL</label>
                <input value={mlxUrl} onChange={(e) => setMlxUrl(e.target.value)} />
              </div>
              <div className="agp-endpoint-field">
                <label className="muted-sm" style={{ display: "block", marginBottom: 3 }}>LM Studio URL</label>
                <input value={lmstudioUrl} onChange={(e) => setLmstudioUrl(e.target.value)} />
              </div>
              <button
                type="button"
                className="btn-primary"
                style={{ alignSelf: "flex-end" }}
                onClick={() => void runMachineScan()}
                disabled={scanning}
              >
                <RefreshCw size={14} /> Tesztelés &amp; Szkennelés
              </button>
            </div>

            <div className="agp-toolbar">
              <div className="agp-chips">
                {(
                  [
                    ["all", "Összes kategória"],
                    ["llm", "LLM Szöveges"],
                    ["vision", "Vision (VLM)"],
                    ["audio", "Hang / TTS / STT"],
                    ["image_video", "Kép / Videó"],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    className={`agp-chip ${modelCatFilter === k ? "active" : ""}`}
                    onClick={() => setModelCatFilter(k)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8, marginLeft: "auto", flexWrap: "wrap" }}>
                <select
                  className="lang-select"
                  value={modelRuntimeFilter}
                  onChange={(e) => setModelRuntimeFilter(e.target.value)}
                >
                  <option value="all">Minden runtime</option>
                  <option value="mlx">Apple MLX</option>
                  <option value="ollama">Ollama</option>
                  <option value="lmstudio">LM Studio</option>
                  <option value="huggingface">HuggingFace</option>
                </select>
                <div className="superapp-search agp-search-field">
                  <Search size={14} />
                  <input
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                    placeholder="Modell név (Qwen, DeepSeek...)"
                  />
                </div>
              </div>
            </div>

            {filteredModels.length === 0 ? (
              <div className="superapp-empty">
                <Cpu size={34} strokeWidth={1.4} />
                <h3>Nincs a szűrésnek megfelelő helyi modell</h3>
                <p className="muted-sm">
                  Tölts le MLX vagy Ollama modelleket, vagy futtass újra szkennelést.
                </p>
              </div>
            ) : (
              <div className="sync-table-wrap">
                <table className="sync-table">
                  <thead>
                    <tr>
                      <th>Modell</th>
                      <th>Runtime</th>
                      <th>Kategória</th>
                      <th>Méret a lemezen</th>
                      <th>Állapot</th>
                      <th>Művelet</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredModels.map((m) => (
                      <tr key={m.id}>
                        <td>
                          <strong>{m.name}</strong>
                          <div className="muted-sm" style={{ fontFamily: "monospace", fontSize: 11 }}>
                            {m.path}
                          </div>
                        </td>
                        <td>
                          <span className="pill-badge">{m.runtime.toUpperCase()}</span>
                        </td>
                        <td>
                          <span className="pill-badge">{m.category}</span>
                        </td>
                        <td className="mono-num">{m.size_bytes > 0 ? fmtBytes(m.size_bytes) : "—"}</td>
                        <td>
                          <span
                            className="pill-badge"
                            style={{
                              background: m.is_running ? "rgba(16,185,129,0.14)" : "rgba(139,92,246,0.14)",
                              color: m.is_running ? "#10b981" : "#8b5cf6",
                            }}
                          >
                            {m.is_running ? "Aktív (Live)" : "Lemezre töltve"}
                          </span>
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {(m.category === "llm" || m.category === "vision") && (
                              <button
                                type="button"
                                className="btn-xs primary"
                                onClick={() => void dispatchWithLocalModel(m)}
                              >
                                <Play size={11} /> Kiosztás
                              </button>
                            )}
                            {onOpenUriInFilePass && m.path && (
                              <button
                                type="button"
                                className="btn-xs"
                                onClick={() => openFolderInFilePass(m.path)}
                              >
                                <Folder size={11} /> Mappa
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {/* ===== TAB 3: FOLDERS & FILES ===== */}
        {tab === "files" && (
          <>
            {/* Scanned Roots + Folder Picker */}
            <div className="prj-overview-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="agp-section-head">
                <h3>
                  <FolderOpen size={16} /> Szkennelt mappák ({machineScan?.scan_roots.length ?? 0})
                </h3>
                <button
                  type="button"
                  className="btn-sm primary"
                  onClick={() => setShowFolderPicker(true)}
                >
                  <FolderPlus size={14} /> + Mappa hozzáadása…
                </button>
              </div>
              <div className="agp-chips">
                {(machineScan?.scan_roots || []).map((root) => {
                  const isCustom = customScanRoots.includes(root);
                  return (
                    <span key={root} className="agp-path-chip" style={{ paddingRight: isCustom ? 5 : 8 }}>
                      <Folder size={12} />
                      <span>{root}</span>
                      {isCustom && (
                        <button
                          type="button"
                          className="btn-xs"
                          style={{ padding: "1px 4px", border: "none", background: "transparent" }}
                          onClick={() => {
                            const next = customScanRoots.filter((r) => r !== root);
                            persistCustomRoots(next);
                            void runMachineScan(next);
                          }}
                          title="Eltávolítás"
                        >
                          <X size={11} />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Agent Config Homes */}
            {machineScan && machineScan.agent_homes.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className="agp-section-head">
                  <h3>
                    <Bot size={16} /> Gépen talált Agent Konfigurációs Mappák ({machineScan.agent_homes.length})
                  </h3>
                  <span className="muted-sm">Skillek, sessionök és biztonságos MCP szerver nevek</span>
                </div>
                <div className="agp-grid">
                  {machineScan.agent_homes.map((hm) => {
                    const meta = PROVIDER_META[hm.provider] || {
                      label: hm.provider,
                      color: "#475569",
                      short: hm.provider.slice(0, 2).toUpperCase(),
                    };
                    return (
                      <div
                        key={hm.path}
                        className="agp-card"
                        style={{ borderLeft: `3px solid ${meta.color}`, gap: 8 }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                          <strong style={{ fontSize: 13.5 }}>{hm.name}</strong>
                          <span className="pill-badge">{hm.entry_count} elem</span>
                        </div>
                        <div className="agp-path-chip" title={hm.path}>
                          <Folder size={12} />
                          <span>{hm.path}</span>
                        </div>
                        <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                          {hm.skills_count > 0 && (
                            <span className="pill-badge ok">{hm.skills_count} skill</span>
                          )}
                          {hm.sessions_count > 0 && (
                            <span className="pill-badge">{hm.sessions_count} session/log</span>
                          )}
                          {hm.mcp_servers.map((srv) => (
                            <span key={srv} className="pill-badge" style={{ background: "rgba(37,99,235,0.12)", color: "#2563eb" }}>
                              MCP: {srv}
                            </span>
                          ))}
                        </div>
                        {hm.config_files.length > 0 && (
                          <div className="muted-sm" style={{ fontSize: 11 }}>
                            Konfigok: {hm.config_files.join(", ")}
                          </div>
                        )}
                        {onOpenUriInFilePass && (
                          <div style={{ marginTop: "auto", paddingTop: 4 }}>
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => openFolderInFilePass(hm.path)}
                            >
                              <FolderOpen size={12} /> Megnyitás FilePass-ban
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Workspace Agent Files Table */}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="agp-toolbar">
                <div className="agp-chips">
                  {(
                    [
                      ["all", `Összes (${machineScan?.workspace_files.length ?? 0})`],
                      ["instructions", "Utasítások (AGENTS/CLAUDE/GEMINI.md)"],
                      ["skill", "Skillek (SKILL.md)"],
                      ["mcp_config", "MCP Konfigok"],
                      ["agent_dir", ".agent / .claude / .codex mappák"],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      className={`agp-chip ${fileKindFilter === k ? "active" : ""}`}
                      onClick={() => setFileKindFilter(k)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="superapp-search agp-search-field" style={{ marginLeft: "auto" }}>
                  <Search size={14} />
                  <input
                    value={fileSearch}
                    onChange={(e) => setFileSearch(e.target.value)}
                    placeholder="Keresés projekt vagy fájl nevére..."
                  />
                </div>
              </div>

              <div className="sync-table-wrap" style={{ maxHeight: 420, overflowY: "auto" }}>
                <table className="sync-table">
                  <thead>
                    <tr>
                      <th>Fájl / Mappa</th>
                      <th>Típus</th>
                      <th>Projekt / Gyökér</th>
                      <th>Méret</th>
                      <th>Művelet</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredFiles.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="muted-sm">
                          Nincs találat ebben a szűrésben. Adj hozzá projektmappát a „+ Mappa hozzáadása…” gombbal!
                        </td>
                      </tr>
                    ) : (
                      filteredFiles.map((f) => (
                        <tr key={f.path}>
                          <td>
                            <strong>{f.name}</strong>
                            <div className="muted-sm" style={{ fontFamily: "monospace", fontSize: 11 }}>
                              {f.path}
                            </div>
                          </td>
                          <td>
                            <span className="pill-badge">{f.kind}</span>
                          </td>
                          <td>{f.parent_project}</td>
                          <td className="mono-num">
                            {f.kind === "agent_dir" ? "Mappa" : fmtBytes(f.size_bytes)}
                          </td>
                          <td>
                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                              {f.kind !== "agent_dir" && onOpenUriInEditPass && (
                                <button
                                  type="button"
                                  className="btn-xs primary"
                                  onClick={() => openFileInEditPass(f.path)}
                                >
                                  <Edit3 size={11} /> EditPass
                                </button>
                              )}
                              {onOpenUriInFilePass && (
                                <button
                                  type="button"
                                  className="btn-xs"
                                  onClick={() =>
                                    openFolderInFilePass(
                                      f.kind === "agent_dir" ? f.path : parentDirPath(f.path)
                                    )
                                  }
                                >
                                  <Folder size={11} /> FilePass
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* ===== TAB 4: SESSIONS & DISPATCH ===== */}
        {tab === "sessions" && (
          <div className="agp-split">
            {/* Left: Composer */}
            <form className="prj-overview-card" style={{ marginBottom: 0 }} onSubmit={handleDispatch}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                <Send size={16} />
                <strong style={{ fontSize: 14.5 }}>Feladat / Prompt kiosztása Agentnek</strong>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className="task-modal-field">
                  <label>Cél Agent / Modell</label>
                  <select
                    value={dispatchAgentId}
                    onChange={(e) => setDispatchAgentId(e.target.value)}
                    required
                  >
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({statusStyle(a.status).labelHu})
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
                    placeholder="pl. Architektúra áttekintés & teendők"
                  />
                </div>

                <div>
                  <span className="muted-sm" style={{ display: "block", marginBottom: 5 }}>
                    Gyors sablonok:
                  </span>
                  <div className="agp-chips">
                    {[
                      [
                        "Feladatlista (- [ ])",
                        "Elemezd a projektet és adj vissza végrehajtható - [ ] feladatlistát prioritás szerint.",
                      ],
                      [
                        "Kód audit",
                        "Vizsgáld át a legutóbbi változásokat biztonsági és teljesítmény szempontból, majd sorold fel a teendőket (- [ ]).",
                      ],
                      [
                        "Összefoglaló + Teszt terv",
                        "Készíts rövid technikai összefoglalót és - [ ] formátumú teszttervet.",
                      ],
                    ].map(([lbl, promptTpl]) => (
                      <button
                        key={lbl}
                        type="button"
                        className="agp-chip"
                        onClick={() => setDispatchPrompt(promptTpl)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="task-modal-field">
                  <label>Utasítás / Prompt</label>
                  <textarea
                    rows={5}
                    value={dispatchPrompt}
                    onChange={(e) => setDispatchPrompt(e.target.value)}
                    placeholder="Írd le mit végezzen el az agent (- [ ] sorokkal közvetlenül bevehető a ProjectPass-ba)..."
                    required
                  />
                </div>

                <label className="checkbox-inline" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={dispatchLive}
                    onChange={(e) => setDispatchLive(e.target.checked)}
                  />
                  <span>
                    Élő végrehajtás (Ollama / MLX élő válasz, CLI agentnél MCP várólista)
                  </span>
                </label>

                <button type="submit" className="btn-primary" disabled={dispatching}>
                  <Send size={14} />
                  <span>{dispatching ? "Küldés…" : "Kiosztás + TalkPass rögzítés"}</span>
                </button>
              </div>
            </form>

            {/* Right: Timeline */}
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {sessions.length === 0 ? (
                <div className="superapp-empty">
                  <Bot size={36} strokeWidth={1.4} />
                  <h3>Még nincs agent munkamenet</h3>
                  <p className="muted-sm">
                    Küldj egy feladatot bal oldalon, vagy csatlakozz külső AI kliensből MCP-n át!
                  </p>
                </div>
              ) : (
                sessions.map((sess) => {
                  const draftText = ingestTexts[sess.id] ?? (sess.response_text || "");
                  const ingestedCount = sess.ingested_tasks?.length ?? 0;
                  return (
                    <div key={sess.id} className="prj-overview-card" style={{ marginBottom: 0 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                        <div>
                          <strong style={{ fontSize: 14.5 }}>{sess.title}</strong>
                          <div className="muted-sm" style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
                            <span className="pill-badge">{sess.agent_name}</span>
                            <span className="pill-badge">{sess.status}</span>
                            <span className="pill-badge">Projekt: {projectNameById(sess.project_id)}</span>
                            {ingestedCount > 0 && (
                              <span className="pill-badge ok">{ingestedCount} bevett feladat</span>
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
                              <MessageSquare size={13} /> TalkPass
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
                          Válasz / Feladatlisták (- [ ] sorok 1 kattintással bevehetők):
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
                            <span>{t("agentpass.ingest_tasks")}</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* ===== TAB 5: MCP SERVER ===== */}
        {tab === "mcp" && mcpConfig && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="prj-overview-card" style={{ marginBottom: 0 }}>
              <strong style={{ display: "block", marginBottom: 6, fontSize: 14.5 }}>
                SkillPass Space Beépített MCP Szerver — 1 kattintásos összekapcsolás ({mcpConfig.tool_count} tool)
              </strong>
              <p className="muted-sm" style={{ marginTop: 0 }}>
                Bármelyik külső AI vagy lokális modell közvetlenül eléri a FilePass fájlokat, ProjectPass feladatokat, TalkPass csatornákat és az AgentPass-t.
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
                  <label>Stdio CLI parancs</label>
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
                    <KeyRound size={12} /> Bearer Token
                  </label>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type={showToken ? "text" : "password"}
                      value={mcpConfig.bearer_token}
                      readOnly
                    />
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => setShowToken((v) => !v)}
                      title={showToken ? "Elrejtés" : "Mutatás"}
                    >
                      {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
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

            <div className="prj-overview-card" style={{ marginBottom: 0 }}>
              <div className="agp-chips" style={{ marginBottom: 12 }}>
                {mcpConfig.clients.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`agp-chip ${activeClient?.id === c.id ? "active" : ""}`}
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
                      <span>{copiedId === activeClient.id ? t("agentpass.copied") : t("agentpass.copy_config")}</span>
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

        {tab === "providers" && (
          <AgentProvidersPanel
            onAgentConnected={(agent) =>
              setAgents((prev) => [agent, ...prev.filter((a) => a.id !== agent.id)])
            }
            onShowToast={onShowToast}
          />
        )}

        {tab === "studio" && (
          <AgentStudioPanel
            agents={agents}
            onShowToast={onShowToast}
          />
        )}

        {tab === "squads" && (
          <AgentSquadsPanel agents={agents} onShowToast={onShowToast} />
        )}

        {tab === "workflows" && (
          <AgentWorkflowsProtocolsPanel onShowToast={onShowToast} />
        )}
      </div>

      {showFolderPicker && (
        <FolderPickerModal
          title="Agent / Projekt mappa hozzáadása a szkenneléshez"
          initialUri={machineScan?.home_dir || "/"}
          returnFormat="path"
          onSelect={(chosenPath) => {
            setShowFolderPicker(false);
            const clean = chosenPath.trim();
            if (!clean) return;
            const next = customScanRoots.includes(clean)
              ? customScanRoots
              : [...customScanRoots, clean];
            persistCustomRoots(next);
            void runMachineScan(next);
          }}
          onClose={() => setShowFolderPicker(false)}
        />
      )}
    </div>
  );
};

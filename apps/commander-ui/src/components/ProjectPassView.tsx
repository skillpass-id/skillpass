import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Circle,
  Cloud,
  Disc3,
  Edit3,
  ExternalLink,
  FilePlus2,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  LayoutList,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Table,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  AgentDto,
  AgentSessionDto,
  ContactDto,
  DriveSummaryDto,
  ProjectDto,
  ProjectTaskDto,
  VolumeInfo,
} from "../types/api";
import { SharedMarkdownPreview } from "../utils/markdown";
import { FolderPickerModal } from "./FolderPickerModal";
import { TaskDetailModal, type TaskDetailSavePayload } from "./TaskDetailModal";

export interface PendingProjectAttachment {
  name: string;
  uri: string;
  isDir?: boolean;
  contentPreview?: string;
}

interface ProjectPassViewProps {
  pendingAttachment?: PendingProjectAttachment | null;
  onClearPendingAttachment?: () => void;
  initialProjectId?: string | null;
  activeLocalUri?: string;
  onOpenUriInFilePass: (uri: string) => void;
  onOpenUriInEditPass?: (uri: string, name: string) => void;
  onOpenTalkPass?: () => void;
  onShowToast: (msg: string) => void;
}

const COLORS = ["#2563eb", "#7c3aed", "#059669", "#d97706", "#db2777", "#0891b2"];

const KANBAN_COLS: Array<{
  id: "todo" | "in_progress" | "review" | "done";
  labelKey:
    | "projectpass.col_todo"
    | "projectpass.col_in_progress"
    | "projectpass.col_review"
    | "projectpass.col_done";
}> = [
  { id: "todo", labelKey: "projectpass.col_todo" },
  { id: "in_progress", labelKey: "projectpass.col_in_progress" },
  { id: "review", labelKey: "projectpass.col_review" },
  { id: "done", labelKey: "projectpass.col_done" },
];

export const ProjectPassView: React.FC<ProjectPassViewProps> = ({
  pendingAttachment,
  onClearPendingAttachment,
  initialProjectId,
  activeLocalUri,
  onOpenUriInFilePass,
  onOpenUriInEditPass,
  onOpenTalkPass,
  onShowToast,
}) => {
  const { lang, t: tr } = useI18n();
  const isHu = lang === "hu";

  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [drives, setDrives] = useState<DriveSummaryDto[]>([]);
  const [volumes, setVolumes] = useState<VolumeInfo[]>([]);
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [agentSessions, setAgentSessions] = useState<AgentSessionDto[]>([]);
  const [agentSelectId, setAgentSelectId] = useState("");
  const [agentPrompt, setAgentPrompt] = useState("");
  const [agentTitle, setAgentTitle] = useState("");
  const [agentExecLive, setAgentExecLive] = useState(true);
  const [agentBusy, setAgentBusy] = useState(false);
  const [ingestDrafts, setIngestDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"tasks" | "folders" | "agents" | "overview">("tasks");
  const [taskLayout, setTaskLayout] = useState<"kanban" | "list" | "table" | "timeline">("kanban");

  // Task filters & Popup modal
  const [taskSearch, setTaskSearch] = useState("");
  const [filterAssignee, setFilterAssignee] = useState("all");
  const [filterPrio, setFilterPrio] = useState("all");
  const [taskModalState, setTaskModalState] = useState<{
    open: boolean;
    task: ProjectTaskDto | null;
  }>({ open: false, task: null });

  // Quick-add task bar
  const [taskTitle, setTaskTitle] = useState("");
  const [taskPriority, setTaskPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [taskAssignee, setTaskAssignee] = useState("");
  const [taskDue, setTaskDue] = useState("");

  // New project form
  const [showNewProject, setShowNewProject] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newClient, setNewClient] = useState("");
  const [newDue, setNewDue] = useState("");
  const [newColor, setNewColor] = useState(COLORS[0]);
  const [newTags, setNewTags] = useState("");

  // Editable project datasheet & description
  const [dsDirty, setDsDirty] = useState(false);
  const [dsDesc, setDsDesc] = useState("");
  const [dsClient, setDsClient] = useState("");
  const [dsOwner, setDsOwner] = useState("");
  const [dsPriority, setDsPriority] = useState("medium");
  const [dsStart, setDsStart] = useState("");
  const [dsDue, setDsDue] = useState("");
  const [dsBudget, setDsBudget] = useState("");
  const [dsRepoUrl, setDsRepoUrl] = useState("");
  const [dsTagsText, setDsTagsText] = useState("");
  const [dsMembers, setDsMembers] = useState<string[]>([]);
  const [newMemberInput, setNewMemberInput] = useState("");

  // Add folder form
  const [folderLabel, setFolderLabel] = useState("");
  const [folderUri, setFolderUri] = useState("");
  const [folderKind, setFolderKind] = useState<"local" | "drive" | "p2p" | "cloud">("local");
  const [folderMachine, setFolderMachine] = useState("");
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [prjs, cnts, drvs, vols, ags, sess] = await Promise.all([
        api.listProjects(),
        api.listContacts().catch(() => []),
        api.drivesList().catch(() => []),
        api.listVolumes().catch(() => []),
        api.listAgents().catch(() => []),
        api.listAgentSessions().catch(() => []),
      ]);
      setProjects(prjs);
      setContacts(cnts);
      setDrives(drvs);
      setVolumes(vols);
      setAgents(ags);
      setAgentSessions(sess);
      if (ags.length > 0 && !agentSelectId) {
        setAgentSelectId(ags[0].id);
      }
      if (initialProjectId && prjs.some((p) => p.id === initialProjectId)) {
        setSelectedId(initialProjectId);
      } else if (prjs.length > 0 && (!selectedId || !prjs.some((p) => p.id === selectedId))) {
        setSelectedId(prjs[0].id);
      }
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setLoading(false);
    }
  }, [agentSelectId, initialProjectId, onShowToast, selectedId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedId) || null,
    [projects, selectedId]
  );

  useEffect(() => {
    if (activeProject) {
      setDsDesc(activeProject.description || "");
      setDsClient(activeProject.client_name || "");
      setDsOwner(activeProject.owner_name || "");
      setDsPriority(activeProject.priority || "medium");
      setDsStart(activeProject.start_date || "");
      setDsDue(activeProject.due_date || "");
      setDsBudget(activeProject.budget || "");
      setDsRepoUrl(activeProject.repository_url || "");
      setDsTagsText((activeProject.tags || []).join(", "));
      setDsMembers(activeProject.members || []);
      setDsDirty(false);
    }
  }, [activeProject]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.client_name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [projects, search]);

  const filteredTasks = useMemo(() => {
    if (!activeProject) return [];
    const q = taskSearch.trim().toLowerCase();
    return activeProject.tasks.filter((t) => {
      if (filterAssignee !== "all" && t.assignee !== filterAssignee) return false;
      if (filterPrio !== "all" && t.priority !== filterPrio) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.assignee.toLowerCase().includes(q)
      );
    });
  }, [activeProject, taskSearch, filterAssignee, filterPrio]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const created = await api.createProject({
        name: newName.trim(),
        description: newDesc,
        client_name: newClient.trim(),
        due_date: newDue,
        color: newColor,
        tags: newTags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setProjects((prev) => [created, ...prev]);
      setSelectedId(created.id);
      setNewName("");
      setNewDesc("");
      setNewClient("");
      setNewDue("");
      setNewTags("");
      setShowNewProject(false);
      onShowToast(isHu ? `Projekt létrehozva: ${created.name}` : `Created: ${created.name}`);
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleDeleteProject = async (prj: ProjectDto) => {
    if (
      !window.confirm(
        isHu
          ? `Biztosan törlöd a(z) "${prj.name}" projektet az összes feladatával együtt?`
          : `Delete project "${prj.name}" and all its tasks?`
      )
    ) {
      return;
    }
    try {
      await api.deleteProject(prj.id);
      const next = projects.filter((p) => p.id !== prj.id);
      setProjects(next);
      setSelectedId(next[0]?.id || "");
      onShowToast(isHu ? "Projekt törölve." : "Project deleted.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleQuickCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !taskTitle.trim()) return;
    try {
      const t = await api.createProjectTask(activeProject.id, {
        title: taskTitle.trim(),
        priority: taskPriority,
        assignee: taskAssignee,
        due_date: taskDue,
      });
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...p, tasks: [t, ...p.tasks] } : p))
      );
      setTaskTitle("");
      setTaskDue("");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleSaveTaskDetail = async (payload: TaskDetailSavePayload, existingId?: string) => {
    if (!activeProject) return;
    if (existingId) {
      const updated = await api.updateProjectTask(activeProject.id, existingId, payload);
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id
            ? { ...p, tasks: p.tasks.map((x) => (x.id === existingId ? updated : x)) }
            : p
        )
      );
      onShowToast(isHu ? "Feladat frissítve." : "Task updated.");
    } else {
      const created = await api.createProjectTask(activeProject.id, {
        ...payload,
        source_ref: "projectpass-modal",
      });
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...p, tasks: [created, ...p.tasks] } : p))
      );
      onShowToast(isHu ? "Részletes feladat létrehozva." : "Task created.");
    }
  };

  const handleTaskStatus = async (task: ProjectTaskDto, nextStatus: string) => {
    if (!activeProject) return;
    try {
      const updated = await api.updateProjectTask(activeProject.id, task.id, {
        status: nextStatus,
      });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id
            ? { ...p, tasks: p.tasks.map((x) => (x.id === task.id ? updated : x)) }
            : p
        )
      );
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!activeProject) return;
    try {
      await api.deleteProjectTask(activeProject.id, taskId);
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id
            ? { ...p, tasks: p.tasks.filter((x) => x.id !== taskId) }
            : p
        )
      );
      onShowToast(isHu ? "Feladat törölve." : "Task deleted.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleAddFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !folderUri.trim()) return;
    try {
      const created = await api.addProjectFolder(activeProject.id, {
        label: folderLabel.trim() || folderUri.trim(),
        uri: folderUri.trim(),
        kind: folderKind,
        machine_name: folderMachine.trim(),
      });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id ? { ...p, folders: [...p.folders, created] } : p
        )
      );
      setFolderLabel("");
      setFolderUri("");
      setFolderMachine("");
      onShowToast(isHu ? "Mappa csatolva a projekthez." : "Folder linked to project.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleDeleteFolder = async (folderId: string) => {
    if (!activeProject) return;
    try {
      await api.deleteProjectFolder(activeProject.id, folderId);
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id
            ? { ...p, folders: p.folders.filter((f) => f.id !== folderId) }
            : p
        )
      );
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleSaveDatasheet = async () => {
    if (!activeProject) return;
    try {
      const updated = await api.updateProject(activeProject.id, {
        description: dsDesc,
        client_name: dsClient.trim(),
        owner_name: dsOwner.trim(),
        priority: dsPriority,
        start_date: dsStart,
        due_date: dsDue,
        budget: dsBudget.trim(),
        repository_url: dsRepoUrl.trim(),
        tags: dsTagsText
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        members: dsMembers,
      });
      setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? updated : p)));
      setDsDirty(false);
      onShowToast(isHu ? "Projekt adatlap elmentve." : "Project datasheet saved.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleApplyPending = async (action: "task" | "folder" | "description") => {
    if (!pendingAttachment || !activeProject) return;
    try {
      if (action === "folder") {
        const created = await api.addProjectFolder(activeProject.id, {
          label: pendingAttachment.name,
          uri: pendingAttachment.uri,
          kind: "local",
        });
        setProjects((prev) =>
          prev.map((p) =>
            p.id === activeProject.id ? { ...p, folders: [...p.folders, created] } : p
          )
        );
        setTab("folders");
        onShowToast(isHu ? "Mappa/útvonal csatolva." : "Linked to project folders.");
      } else if (action === "description") {
        const appended = `${activeProject.description ? `${activeProject.description}\n\n` : ""}### Csatolt tartalom: ${pendingAttachment.name}\nÚtvonal: \`${pendingAttachment.uri}\`\n${pendingAttachment.contentPreview ? `\n\`\`\`\n${pendingAttachment.contentPreview.slice(0, 1500)}\n\`\`\`\n` : ""}`;
        const updated = await api.updateProject(activeProject.id, { description: appended });
        setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? updated : p)));
        setTab("overview");
        onShowToast(isHu ? "Tartalom hozzáadva a projektleíráshoz." : "Added to overview.");
      } else {
        const t = await api.createProjectTask(activeProject.id, {
          title: pendingAttachment.name,
          description: pendingAttachment.contentPreview
            ? pendingAttachment.contentPreview.slice(0, 1000)
            : `Forrás: ${pendingAttachment.uri}`,
          folder_uri: pendingAttachment.isDir ? pendingAttachment.uri : "",
          attachments: [
            { name: pendingAttachment.name, uri: pendingAttachment.uri, kind: "filepass" },
          ],
          source_ref: "filepass",
        });
        setProjects((prev) =>
          prev.map((p) => (p.id === activeProject.id ? { ...p, tasks: [t, ...p.tasks] } : p))
        );
        setTab("tasks");
        onShowToast(isHu ? "Új feladat létrehozva csatolmánnyal." : "Task created with attachment.");
      }
      onClearPendingAttachment?.();
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const doneCount = activeProject ? activeProject.tasks.filter((t) => t.status === "done").length : 0;
  const totalTasks = activeProject ? activeProject.tasks.length : 0;
  const pct = totalTasks ? Math.round((doneCount / totalTasks) * 100) : 0;

  return (
    <div className="superapp-split">
      <aside className="superapp-sidebar">
        <div className="superapp-side-head">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <FolderKanban size={18} color="#2563eb" />
            <strong>ProjectPass</strong>
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              className="icon-btn"
              onClick={() => loadAll()}
              title={isHu ? "Frissítés" : "Refresh"}
            >
              <RefreshCw size={14} />
            </button>
            <button
              type="button"
              className="btn-sm primary"
              onClick={() => setShowNewProject((v) => !v)}
            >
              <Plus size={14} />
              <span>{isHu ? "Új" : "New"}</span>
            </button>
          </div>
        </div>

        <div className="superapp-search">
          <Search size={13} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isHu ? "Projekt vagy ügyfél keresése..." : "Search projects..."}
          />
        </div>

        {showNewProject && (
          <form className="superapp-inline-form" onSubmit={handleCreateProject}>
            <input
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={isHu ? "Projekt neve*" : "Project name*"}
            />
            <input
              value={newClient}
              onChange={(e) => setNewClient(e.target.value)}
              placeholder={isHu ? "Ügyfél / Megrendelő" : "Client"}
            />
            <input
              type="date"
              value={newDue}
              onChange={(e) => setNewDue(e.target.value)}
              title={isHu ? "Határidő" : "Due date"}
            />
            <textarea
              rows={2}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder={isHu ? "Rövid leírás (opcionális)" : "Description"}
            />
            <input
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              placeholder={isHu ? "Címkék (vesszővel)" : "Tags"}
            />
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewColor(c)}
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: "50%",
                    background: c,
                    border: newColor === c ? "2px solid var(--text)" : "none",
                    cursor: "pointer",
                  }}
                />
              ))}
              <div style={{ flex: 1 }} />
              <button type="submit" className="btn-sm primary">
                {isHu ? "Létrehozás" : "Create"}
              </button>
            </div>
          </form>
        )}

        <div className="superapp-list">
          {loading && projects.length === 0 ? (
            <div className="muted-sm" style={{ padding: 12 }}>
              {isHu ? "Betöltés..." : "Loading..."}
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="muted-sm" style={{ padding: 12 }}>
              {isHu
                ? "Még nincs projekt. Kattints az „+ Új” gombra!"
                : "No projects yet."}
            </div>
          ) : (
            filteredProjects.map((p) => {
              const done = p.tasks.filter((t) => t.status === "done").length;
              const pPct = p.tasks.length ? Math.round((done / p.tasks.length) * 100) : 0;
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`superapp-list-item ${p.id === selectedId ? "active" : ""}`}
                  onClick={() => setSelectedId(p.id)}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: "50%",
                        background: p.color,
                        flexShrink: 0,
                      }}
                    />
                    <strong className="truncate" style={{ flex: 1, textAlign: "left" }}>
                      {p.name}
                    </strong>
                    <span className="pill-badge">
                      {done}/{p.tasks.length}
                    </span>
                  </div>
                  {p.client_name && (
                    <span className="muted-sm truncate">{p.client_name}</span>
                  )}
                  <div className="prj-progress-track">
                    <div className="prj-progress-fill" style={{ width: `${pPct}%`, background: p.color }} />
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      <section className="superapp-main">
        {pendingAttachment && (
          <div className="pending-attach-banner">
            <div>
              <strong>{isHu ? "Beérkező fájl/mappa küldés:" : "Incoming attachment:"}</strong>{" "}
              <code>{pendingAttachment.name}</code>
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {activeProject ? (
                <>
                  <button
                    type="button"
                    className="btn-sm primary"
                    onClick={() => handleApplyPending("task")}
                  >
                    <FilePlus2 size={13} />
                    <span>{isHu ? "Új feladatként csatol" : "Attach as Task"}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => handleApplyPending("folder")}
                  >
                    <FolderPlus size={13} />
                    <span>{isHu ? "Projekt mappákhoz ad" : "Add to Folders"}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => handleApplyPending("description")}
                  >
                    <Edit3 size={13} />
                    <span>{isHu ? "Leírásba másol" : "Append to Overview"}</span>
                  </button>
                </>
              ) : (
                <span className="muted-sm">Előbb hozz létre egy projektet!</span>
              )}
              <button
                type="button"
                className="icon-btn"
                onClick={() => onClearPendingAttachment?.()}
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {!activeProject ? (
          <div className="superapp-empty">
            <FolderKanban size={40} strokeWidth={1.4} />
            <h3>{isHu ? "Üdvözlünk a ProjectPass-ban!" : "Welcome to ProjectPass"}</h3>
            <p>
              {isHu
                ? "Részletes projekt adatlapok, többféle feladatnézet (Kanban, Lista, Táblázat, Határidők), feladatonként csatolható mappák és TalkPass integráció."
                : "Detailed project datasheets, Kanban/List/Table/Timeline views and folder-linked tasks."}
            </p>
            <button
              type="button"
              className="btn-primary"
              onClick={() => setShowNewProject(true)}
            >
              <Plus size={15} />
              <span>{isHu ? "Első projekt létrehozása" : "Create First Project"}</span>
            </button>
          </div>
        ) : (
          <>
            <div className="superapp-header">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: "50%",
                      background: activeProject.color,
                    }}
                  />
                  <h2>{activeProject.name}</h2>
                  <select
                    className="lang-select"
                    value={activeProject.status}
                    onChange={async (e) => {
                      const upd = await api.updateProject(activeProject.id, {
                        status: e.target.value,
                      });
                      setProjects((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                    }}
                  >
                    <option value="active">{isHu ? "Aktív" : "Active"}</option>
                    <option value="paused">{isHu ? "Szünetel" : "Paused"}</option>
                    <option value="archived">{isHu ? "Archivált" : "Archived"}</option>
                  </select>
                  <span className="pill-badge">{pct}% kész</span>
                </div>
                {activeProject.tags.length > 0 && (
                  <div style={{ display: "flex", gap: 4, marginTop: 4, flexWrap: "wrap" }}>
                    {activeProject.tags.map((t) => (
                      <span key={t} className="pill-badge">
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <div className="seg-group">
                  <button
                    type="button"
                    className={`seg-btn ${tab === "tasks" ? "active" : ""}`}
                    onClick={() => setTab("tasks")}
                  >
                    {tr("projectpass.tab_tasks")} ({totalTasks})
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${tab === "overview" ? "active" : ""}`}
                    onClick={() => setTab("overview")}
                  >
                    {tr("projectpass.tab_overview")}
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${tab === "folders" ? "active" : ""}`}
                    onClick={() => setTab("folders")}
                  >
                    {tr("projectpass.tab_folders")} ({activeProject.folders.length})
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${tab === "agents" ? "active" : ""}`}
                    onClick={() => setTab("agents")}
                  >
                    {tr("projectpass.tab_agents")} ({agentSessions.filter((s) => s.project_id === activeProject.id).length})
                  </button>
                </div>
                <button
                  type="button"
                  className="btn-sm danger"
                  onClick={() => handleDeleteProject(activeProject)}
                  title={isHu ? "Projekt törlése" : "Delete Project"}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>

            {/* Project Datasheet KPI Summary Strip */}
            <div className="prj-kpi-strip">
              <div className="prj-kpi-chip">
                <span className="muted-sm">Ügyfél</span>
                <strong>{activeProject.client_name || "—"}</strong>
              </div>
              <div className="prj-kpi-chip">
                <span className="muted-sm">Projektvezető</span>
                <strong>{activeProject.owner_name || activeProject.owner_email || "—"}</strong>
              </div>
              <div className="prj-kpi-chip">
                <span className="muted-sm">Határidő</span>
                <strong>{activeProject.due_date || "Nincs megadva"}</strong>
              </div>
              <div className="prj-kpi-chip">
                <span className="muted-sm">Prioritás</span>
                <strong>{activeProject.priority}</strong>
              </div>
              <div className="prj-kpi-chip">
                <span className="muted-sm">Csapat</span>
                <strong>{activeProject.members.length} fő</strong>
              </div>
              <button
                type="button"
                className="btn-xs"
                onClick={() => setTab("overview")}
              >
                Adatlap szerkesztése →
              </button>
            </div>

            {tab === "tasks" && (
              <div className="prj-tasks-panel">
                <div className="prj-view-toolbar">
                  <div className="seg-group">
                    <button
                      type="button"
                      className={`seg-btn ${taskLayout === "kanban" ? "active" : ""}`}
                      onClick={() => setTaskLayout("kanban")}
                    >
                      <LayoutGrid size={13} /> Kanban
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${taskLayout === "list" ? "active" : ""}`}
                      onClick={() => setTaskLayout("list")}
                    >
                      <LayoutList size={13} /> Lista
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${taskLayout === "table" ? "active" : ""}`}
                      onClick={() => setTaskLayout("table")}
                    >
                      <Table size={13} /> Táblázat
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${taskLayout === "timeline" ? "active" : ""}`}
                      onClick={() => setTaskLayout("timeline")}
                    >
                      <Calendar size={13} /> Határidők
                    </button>
                  </div>

                  <input
                    value={taskSearch}
                    onChange={(e) => setTaskSearch(e.target.value)}
                    placeholder={isHu ? "Feladat szűrése..." : "Filter tasks..."}
                    style={{ width: 170 }}
                  />
                  <select
                    value={filterAssignee}
                    onChange={(e) => setFilterAssignee(e.target.value)}
                  >
                    <option value="all">{isHu ? "Minden felelős" : "All assignees"}</option>
                    {Array.from(new Set(activeProject.tasks.map((t) => t.assignee).filter(Boolean))).map(
                      (a) => (
                        <option key={a} value={a}>
                          @{a}
                        </option>
                      )
                    )}
                  </select>
                  <select
                    value={filterPrio}
                    onChange={(e) => setFilterPrio(e.target.value)}
                  >
                    <option value="all">{isHu ? "Minden prioritás" : "All priorities"}</option>
                    <option value="urgent">Sürgős</option>
                    <option value="high">Magas</option>
                    <option value="medium">Közepes</option>
                    <option value="low">Alacsony</option>
                  </select>
                  <div style={{ flex: 1 }} />
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => setTaskModalState({ open: true, task: null })}
                  >
                    <Plus size={14} /> Részletes feladat
                  </button>
                </div>

                <form className="prj-task-composer" onSubmit={handleQuickCreateTask}>
                  <input
                    required
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder={isHu ? "+ Gyors feladat hozzáadása..." : "+ Quick task..."}
                    style={{ flex: 2, minWidth: 180 }}
                  />
                  <select
                    value={taskPriority}
                    onChange={(e) =>
                      setTaskPriority(e.target.value as "low" | "medium" | "high" | "urgent")
                    }
                  >
                    <option value="low">Alacsony</option>
                    <option value="medium">Közepes</option>
                    <option value="high">Magas</option>
                    <option value="urgent">Sürgős</option>
                  </select>
                  <select
                    value={taskAssignee}
                    onChange={(e) => setTaskAssignee(e.target.value)}
                  >
                    <option value="">Felelős…</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={taskDue}
                    onChange={(e) => setTaskDue(e.target.value)}
                  />
                  <button type="submit" className="btn-sm primary">
                    <Plus size={14} /> Gyors hozzáadás
                  </button>
                </form>

                {taskLayout === "kanban" && (
                  <div className="kanban-board">
                    {KANBAN_COLS.map((col) => {
                      const colTasks = filteredTasks.filter((t) => t.status === col.id);
                      return (
                        <div key={col.id} className="kanban-col">
                          <div className="kanban-col-head">
                            <strong>{tr(col.labelKey)}</strong>
                            <span className="pill-badge">{colTasks.length}</span>
                          </div>
                          <div className="kanban-cards">
                            {colTasks.map((t) => (
                              <div
                                key={t.id}
                                className={`kanban-card prio-${t.priority}`}
                                style={{ cursor: "pointer" }}
                                onClick={() => setTaskModalState({ open: true, task: t })}
                              >
                                <div className="kanban-card-top">
                                  <strong>{t.title}</strong>
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteTask(t.id);
                                    }}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                                {t.description && (
                                  <div className="kanban-card-desc">{t.description}</div>
                                )}
                                <div className="kanban-card-meta">
                                  <span className="pill-badge">{t.priority}</span>
                                  {t.assignee && (
                                    <span className="pill-badge">
                                      <User size={10} /> {t.assignee}
                                    </span>
                                  )}
                                  {t.due_date && (
                                    <span className="pill-badge">
                                      <Calendar size={10} /> {t.due_date}
                                    </span>
                                  )}
                                  {t.checklist.length > 0 && (
                                    <span className="pill-badge">
                                      <CheckSquare size={10} />{" "}
                                      {t.checklist.filter((c) => c.done).length}/{t.checklist.length}
                                    </span>
                                  )}
                                  {t.folder_uri && (
                                    <button
                                      type="button"
                                      className="btn-xs"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onOpenUriInFilePass(t.folder_uri);
                                      }}
                                    >
                                      <FolderOpen size={10} /> Mappa
                                    </button>
                                  )}
                                </div>
                                {t.attachments.length > 0 && (
                                  <div className="kanban-atts">
                                    {t.attachments.map((att, ai) => (
                                      <button
                                        key={ai}
                                        type="button"
                                        className="btn-xs"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onOpenUriInEditPass
                                            ? onOpenUriInEditPass(att.uri, att.name)
                                            : onOpenUriInFilePass(att.uri);
                                        }}
                                      >
                                        {att.name}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                <div className="kanban-move-row" onClick={(e) => e.stopPropagation()}>
                                  <select
                                    className="lang-select"
                                    value={t.status}
                                    onChange={(e) => handleTaskStatus(t, e.target.value)}
                                  >
                                    {KANBAN_COLS.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {tr(c.labelKey)}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {taskLayout === "list" && (
                  <div className="prj-list-table">
                    {filteredTasks.map((t) => (
                      <div
                        key={t.id}
                        className="prj-list-row"
                        style={{ cursor: "pointer" }}
                        onClick={() => setTaskModalState({ open: true, task: t })}
                      >
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleTaskStatus(t, t.status === "done" ? "todo" : "done");
                          }}
                        >
                          {t.status === "done" ? (
                            <CheckCircle2 size={16} color="#16a34a" />
                          ) : (
                            <Circle size={16} />
                          )}
                        </button>
                        <div style={{ flex: 1, minWidth: 160 }}>
                          <strong
                            style={{
                              textDecoration: t.status === "done" ? "line-through" : undefined,
                            }}
                          >
                            {t.title}
                          </strong>
                          {t.description && (
                            <div className="muted-sm truncate">{t.description}</div>
                          )}
                        </div>
                        {t.folder_uri && (
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenUriInFilePass(t.folder_uri);
                            }}
                          >
                            <FolderOpen size={11} /> Mappa
                          </button>
                        )}
                        <span className="pill-badge">{t.priority}</span>
                        {t.assignee && <span className="pill-badge">@{t.assignee}</span>}
                        {t.due_date && <span className="pill-badge">{t.due_date}</span>}
                        <select
                          className="lang-select"
                          value={t.status}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => handleTaskStatus(t, e.target.value)}
                        >
                          {KANBAN_COLS.map((c) => (
                            <option key={c.id} value={c.id}>
                              {tr(c.labelKey)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteTask(t.id);
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {taskLayout === "table" && (
                  <div className="prj-table-wrap">
                    <table className="prj-data-table">
                      <thead>
                        <tr>
                          <th>Feladat</th>
                          <th>Állapot</th>
                          <th>Prioritás</th>
                          <th>Felelős</th>
                          <th>Határidő</th>
                          <th>Mappa / Checklist</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredTasks.map((t) => (
                          <tr
                            key={t.id}
                            onClick={() => setTaskModalState({ open: true, task: t })}
                          >
                            <td>
                              <strong>{t.title}</strong>
                            </td>
                            <td onClick={(e) => e.stopPropagation()}>
                              <select
                                className="lang-select"
                                value={t.status}
                                onChange={(e) => handleTaskStatus(t, e.target.value)}
                              >
                                {KANBAN_COLS.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {tr(c.labelKey)}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <span className="pill-badge">{t.priority}</span>
                            </td>
                            <td>{t.assignee || "—"}</td>
                            <td>{t.due_date || "—"}</td>
                            <td>
                              <div style={{ display: "flex", gap: 4 }}>
                                {t.folder_uri && (
                                  <button
                                    type="button"
                                    className="btn-xs"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onOpenUriInFilePass(t.folder_uri);
                                    }}
                                  >
                                    Mappa
                                  </button>
                                )}
                                {t.checklist.length > 0 && (
                                  <span className="pill-badge">
                                    {t.checklist.filter((c) => c.done).length}/{t.checklist.length}
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {taskLayout === "timeline" && (
                  <div className="prj-timeline-list">
                    {[...filteredTasks]
                      .sort((a, b) =>
                        (a.due_date || "9999-99-99").localeCompare(b.due_date || "9999-99-99")
                      )
                      .map((t) => (
                        <div
                          key={t.id}
                          className="prj-timeline-row"
                          onClick={() => setTaskModalState({ open: true, task: t })}
                        >
                          <div className="prj-timeline-date">
                            <Calendar size={13} />
                            <strong>{t.due_date || "Határidő nélkül"}</strong>
                          </div>
                          <div className="prj-timeline-card">
                            <strong>{t.title}</strong>
                            <div className="muted-sm">
                              {t.status} · {t.priority}
                              {t.assignee ? ` · @${t.assignee}` : ""}
                            </div>
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            {tab === "folders" && (
              <div className="prj-folders-panel">
                <form className="prj-folder-form" onSubmit={handleAddFolder}>
                  <input
                    value={folderLabel}
                    onChange={(e) => setFolderLabel(e.target.value)}
                    placeholder={isHu ? "Megjelenő név (pl. Grafika USB)" : "Label"}
                  />
                  <input
                    required
                    value={folderUri}
                    onChange={(e) => setFolderUri(e.target.value)}
                    placeholder="local:///..., /Volumes/..., https://drive.google.com/..."
                    style={{ flex: 2 }}
                  />
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => setFolderPickerOpen(true)}
                  >
                    <FolderOpen size={13} /> {tr("picker.browse")}
                  </button>
                  <select
                    value={folderKind}
                    onChange={(e) =>
                      setFolderKind(e.target.value as "local" | "drive" | "p2p" | "cloud")
                    }
                  >
                    <option value="local">Helyi mappa</option>
                    <option value="drive">Külső meghajtó / Pendrive</option>
                    <option value="p2p">P2P Sync</option>
                    <option value="cloud">Google Drive / Felhő / S3</option>
                  </select>
                  <input
                    value={folderMachine}
                    onChange={(e) => setFolderMachine(e.target.value)}
                    placeholder={isHu ? "Gép neve (opcionális)" : "Machine name"}
                  />
                  <button type="submit" className="btn-sm primary">
                    <FolderPlus size={14} /> Csatolás
                  </button>
                </form>

                <div className="quick-pick-row">
                  <span className="muted-sm">Gyors csatolás:</span>
                  {activeLocalUri && (
                    <button
                      type="button"
                      className="btn-xs"
                      onClick={() => {
                        setFolderUri(activeLocalUri);
                        setFolderLabel("Aktív FilePass mappa");
                        setFolderKind("local");
                      }}
                    >
                      + Aktív FilePass panel
                    </button>
                  )}
                  {volumes.slice(0, 4).map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      className="btn-xs"
                      onClick={() => {
                        setFolderUri(v.uri);
                        setFolderLabel(v.label);
                        setFolderKind(v.is_removable ? "drive" : "local");
                      }}
                    >
                      + {v.label}
                    </button>
                  ))}
                  {drives.slice(0, 3).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className="btn-xs"
                      onClick={() => {
                        setFolderUri(
                          d.last_mount_path
                            ? `local://${d.last_mount_path.replace(/\\/g, "/")}`
                            : d.id
                        );
                        setFolderLabel(`${d.label} (${d.last_device_name})`);
                        setFolderKind("drive");
                        setFolderMachine(d.last_device_name);
                      }}
                    >
                      <Disc3 size={11} /> {d.label}
                    </button>
                  ))}
                </div>

                <div className="prj-folder-grid">
                  {activeProject.folders.length === 0 ? (
                    <div className="muted-sm">Nincs még csatolt mappa ehhez a projekthez.</div>
                  ) : (
                    activeProject.folders.map((f) => (
                      <div key={f.id} className="prj-folder-card">
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          {f.kind === "cloud" ? (
                            <Cloud size={18} color="#2563eb" />
                          ) : f.kind === "drive" ? (
                            <Disc3 size={18} color="#059669" />
                          ) : (
                            <FolderOpen size={18} color="#d97706" />
                          )}
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <strong className="truncate">{f.label}</strong>
                            <div className="muted-sm truncate">{f.uri}</div>
                          </div>
                          <span className="pill-badge">{f.kind}</span>
                        </div>
                        {f.machine_name && <div className="muted-sm">Gép: {f.machine_name}</div>}
                        <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                          {f.uri.startsWith("http") ? (
                            <a
                              href={f.uri}
                              target="_blank"
                              rel="noreferrer"
                              className="btn-sm"
                            >
                              <ExternalLink size={13} /> Megnyitás
                            </a>
                          ) : (
                            <button
                              type="button"
                              className="btn-sm primary"
                              onClick={() => onOpenUriInFilePass(f.uri)}
                            >
                              <FolderOpen size={13} /> Megnyitás FilePass-ban
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-sm danger"
                            onClick={() => handleDeleteFolder(f.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {tab === "overview" && (
              <div className="prj-datasheet-container">
                <div className="drive-detail-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                    <h4>Projekt Adatlap</h4>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={!dsDirty}
                      onClick={handleSaveDatasheet}
                    >
                      <Save size={14} /> Adatlap mentése
                    </button>
                  </div>
                  <div className="prj-datasheet-grid">
                    <div className="task-modal-field">
                      <label>Ügyfél / Megrendelő</label>
                      <input
                        value={dsClient}
                        onChange={(e) => {
                          setDsClient(e.target.value);
                          setDsDirty(true);
                        }}
                        placeholder="Cégnév vagy partner"
                      />
                    </div>
                    <div className="task-modal-field">
                      <label>Projektvezető / Felelős</label>
                      <input
                        value={dsOwner}
                        onChange={(e) => {
                          setDsOwner(e.target.value);
                          setDsDirty(true);
                        }}
                        placeholder="Projektvezető neve"
                      />
                    </div>
                    <div className="task-modal-field">
                      <label>Prioritás</label>
                      <select
                        value={dsPriority}
                        onChange={(e) => {
                          setDsPriority(e.target.value);
                          setDsDirty(true);
                        }}
                      >
                        <option value="low">Alacsony</option>
                        <option value="medium">Közepes</option>
                        <option value="high">Magas</option>
                        <option value="urgent">Sürgős</option>
                      </select>
                    </div>
                    <div className="task-modal-field">
                      <label>Kezdés dátuma</label>
                      <input
                        type="date"
                        value={dsStart}
                        onChange={(e) => {
                          setDsStart(e.target.value);
                          setDsDirty(true);
                        }}
                      />
                    </div>
                    <div className="task-modal-field">
                      <label>Határidő</label>
                      <input
                        type="date"
                        value={dsDue}
                        onChange={(e) => {
                          setDsDue(e.target.value);
                          setDsDirty(true);
                        }}
                      />
                    </div>
                    <div className="task-modal-field">
                      <label>Költségkeret / Órakeret</label>
                      <input
                        value={dsBudget}
                        onChange={(e) => {
                          setDsBudget(e.target.value);
                          setDsDirty(true);
                        }}
                        placeholder="pl. 40 óra / 1.2M Ft"
                      />
                    </div>
                    <div className="task-modal-field">
                      <label>Git / Munkatér URL</label>
                      <input
                        value={dsRepoUrl}
                        onChange={(e) => {
                          setDsRepoUrl(e.target.value);
                          setDsDirty(true);
                        }}
                        placeholder="https://github.com/..."
                      />
                    </div>
                    <div className="task-modal-field">
                      <label>Címkék (vesszővel)</label>
                      <input
                        value={dsTagsText}
                        onChange={(e) => {
                          setDsTagsText(e.target.value);
                          setDsDirty(true);
                        }}
                        placeholder="ai, ügyfél, Q4"
                      />
                    </div>
                  </div>

                  <div className="task-modal-field" style={{ marginTop: 10 }}>
                    <label>
                      <Users size={12} /> Csapattagok ({dsMembers.length})
                    </label>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      {dsMembers.map((m) => (
                        <span key={m} className="pill-badge" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                          @{m}
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => {
                              setDsMembers((prev) => prev.filter((x) => x !== m));
                              setDsDirty(true);
                            }}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                      <select
                        value=""
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v && !dsMembers.includes(v)) {
                            setDsMembers((prev) => [...prev, v]);
                            setDsDirty(true);
                          }
                        }}
                      >
                        <option value="">+ Névjegyekből…</option>
                        {contacts.map((c) => (
                          <option key={c.id} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <input
                        value={newMemberInput}
                        onChange={(e) => setNewMemberInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && newMemberInput.trim()) {
                            e.preventDefault();
                            if (!dsMembers.includes(newMemberInput.trim())) {
                              setDsMembers((prev) => [...prev, newMemberInput.trim()]);
                              setDsDirty(true);
                            }
                            setNewMemberInput("");
                          }
                        }}
                        placeholder="Tag hozzáadása + Enter"
                        style={{ width: 160 }}
                      />
                    </div>
                  </div>
                </div>

                <div className="prj-overview-split">
                  <div className="prj-overview-editor">
                    <strong style={{ display: "block", marginBottom: 6 }}>
                      {isHu ? "Projekt leírás (Markdown)" : "Project Description (Markdown)"}
                    </strong>
                    <textarea
                      value={dsDesc}
                      onChange={(e) => {
                        setDsDesc(e.target.value);
                        setDsDirty(true);
                      }}
                      rows={13}
                      placeholder={
                        isHu
                          ? "Írd le a projekt céljait, mérföldköveit..."
                          : "Write project goals..."
                      }
                    />
                  </div>
                  <div className="prj-overview-preview">
                    <strong style={{ display: "block", marginBottom: 6 }}>
                      {isHu ? "Előnézet" : "Preview"}
                    </strong>
                    <SharedMarkdownPreview
                      content={
                        dsDesc || (isHu ? "_Még nincs projektleírás._" : "_No description yet._")
                      }
                    />
                  </div>
                </div>
              </div>
            )}

            {tab === "agents" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <form
                  className="prj-overview-card"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!agentSelectId || !agentPrompt.trim()) return;
                    setAgentBusy(true);
                    try {
                      const res = await api.dispatchAgentSession({
                        agent_id: agentSelectId,
                        project_id: activeProject.id,
                        title: agentTitle.trim() || `${activeProject.name} · Agent feladat`,
                        prompt: agentPrompt.trim(),
                        execute_live: agentExecLive,
                      });
                      setAgentSessions((prev) => [res.session, ...prev]);
                      setAgentTitle("");
                      setAgentPrompt("");
                      onShowToast(
                        isHu
                          ? "Agent Session elindítva és rögzítve a TalkPass-ban!"
                          : "Agent session dispatched & recorded in TalkPass!"
                      );
                    } catch (err) {
                      onShowToast(String(err));
                    } finally {
                      setAgentBusy(false);
                    }
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                    <Bot size={16} />
                    <strong>
                      {isHu
                        ? "Kétirányú Agent kommunikáció — Feladat kiosztása + TalkPass naplózás"
                        : "Two-way Agent Dispatch & TalkPass Logging"}
                    </strong>
                  </div>
                  <div className="prj-datasheet-grid">
                    <div className="task-modal-field">
                      <label>Agent / Lokális modell</label>
                      <select
                        value={agentSelectId}
                        onChange={(e) => setAgentSelectId(e.target.value)}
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
                      <label>Session címe</label>
                      <input
                        value={agentTitle}
                        onChange={(e) => setAgentTitle(e.target.value)}
                        placeholder={`pl. ${activeProject.name} backlog feldolgozás`}
                      />
                    </div>
                  </div>
                  <div className="task-modal-field" style={{ marginTop: 8 }}>
                    <label>Utasítás / Prompt az Agentnek</label>
                    <textarea
                      rows={3}
                      value={agentPrompt}
                      onChange={(e) => setAgentPrompt(e.target.value)}
                      placeholder="- [ ] Készíts unit tesztet... vagy kérj elemzést a projekthez"
                      required
                    />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, gap: 10, flexWrap: "wrap" }}>
                    <label className="checkbox-inline" style={{ margin: 0 }}>
                      <input
                        type="checkbox"
                        checked={agentExecLive}
                        onChange={(e) => setAgentExecLive(e.target.checked)}
                      />
                      <span>Élő futtatás (Ollama / MLX esetén; egyébként MCP várólista)</span>
                    </label>
                    <button type="submit" className="btn-primary" disabled={agentBusy || !agentSelectId}>
                      <Send size={14} />
                      <span>{agentBusy ? "Küldés..." : "Kiosztás Agentnek (+ TalkPass)"}</span>
                    </button>
                  </div>
                </form>

                {agentSessions
                  .filter((s) => s.project_id === activeProject.id)
                  .map((sess) => {
                    const draft = ingestDrafts[sess.id] ?? (sess.response_text || "");
                    return (
                      <div key={sess.id} className="prj-overview-card">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <div>
                            <strong>{sess.title}</strong>
                            <div className="muted-sm" style={{ display: "flex", gap: 6, marginTop: 3 }}>
                              <span className="pill-badge">{sess.agent_name}</span>
                              <span className="pill-badge">{sess.status}</span>
                              {(sess.ingested_tasks?.length ?? 0) > 0 && (
                                <span className="pill-badge">
                                  {sess.ingested_tasks.length} bevett feladat
                                </span>
                              )}
                            </div>
                          </div>
                          {onOpenTalkPass && (
                            <button type="button" className="btn-sm" onClick={onOpenTalkPass}>
                              <MessageSquare size={13} /> TalkPass Session
                            </button>
                          )}
                        </div>
                        <pre
                          style={{
                            margin: "8px 0",
                            padding: 8,
                            borderRadius: 8,
                            background: "var(--bg-elevated)",
                            whiteSpace: "pre-wrap",
                            fontSize: 12,
                          }}
                        >
                          {sess.prompt}
                        </pre>
                        <textarea
                          rows={3}
                          style={{ width: "100%" }}
                          value={draft}
                          onChange={(e) =>
                            setIngestDrafts((prev) => ({ ...prev, [sess.id]: e.target.value }))
                          }
                          placeholder="- [ ] Agent javasolt feladat bevétele..."
                        />
                        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}>
                          <button
                            type="button"
                            className="btn-sm primary"
                            onClick={async () => {
                              if (!draft.trim()) return;
                              const res = await api.ingestAgentTasks(sess.id, { raw_text: draft });
                              setAgentSessions((prev) =>
                                prev.map((x) => (x.id === sess.id ? res.session : x))
                              );
                              setProjects((prev) =>
                                prev.map((p) =>
                                  p.id === activeProject.id
                                    ? { ...p, tasks: [...res.created_tasks, ...p.tasks] }
                                    : p
                                )
                              );
                              onShowToast(
                                isHu
                                  ? `${res.created_tasks.length} feladat bevéve és TalkPass-ban rögzítve!`
                                  : `Ingested ${res.created_tasks.length} tasks!`
                              );
                            }}
                          >
                            <CheckSquare size={13} />
                            <span>Feladatok bevétele ebbe a projektbe (+ TalkPass)</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </>
        )}
      </section>

      {taskModalState.open && activeProject && (
        <TaskDetailModal
          project={activeProject}
          task={taskModalState.task}
          contacts={contacts}
          volumes={volumes}
          drives={drives}
          activeLocalUri={activeLocalUri}
          onOpenUriInFilePass={onOpenUriInFilePass}
          onOpenUriInEditPass={onOpenUriInEditPass}
          onSave={handleSaveTaskDetail}
          onDelete={handleDeleteTask}
          onDispatchedToAgent={() => {
            void loadAll();
            setTab("agents");
            onShowToast(isHu ? "Feladat kiosztva Agentnek és rögzítve a TalkPass-ban!" : "Dispatched!");
          }}
          onClose={() => setTaskModalState({ open: false, task: null })}
        />
      )}
      {folderPickerOpen && activeProject && (
        <FolderPickerModal
          multiple
          initialUri={folderUri || activeLocalUri || "local:///"}
          onSelect={(uri) => {
            setFolderUri(uri);
            if (!folderLabel.trim()) {
              setFolderLabel(uri.replace(/\/+$/, "").split("/").pop() || "Mappa");
            }
          }}
          onSelectMultiple={async (uris) => {
            if (uris.length === 1) {
              setFolderUri(uris[0]);
              if (!folderLabel.trim()) {
                setFolderLabel(uris[0].replace(/\/+$/, "").split("/").pop() || "Mappa");
              }
              return;
            }
            for (const uri of uris) {
              const label = uri.replace(/\/+$/, "").split("/").pop() || uri;
              const added = await api.addProjectFolder(activeProject.id, {
                label,
                uri,
                kind: "local",
              });
              setProjects((prev) =>
                prev.map((p) =>
                  p.id === activeProject.id ? { ...p, folders: [...p.folders, added] } : p
                )
              );
            }
            onShowToast(`${uris.length} ${isHu ? "mappa csatolva." : "folders attached."}`);
          }}
          onClose={() => setFolderPickerOpen(false)}
        />
      )}
    </div>
  );
};

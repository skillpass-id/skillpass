import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Circle,
  Cloud,
  Disc3,
  Edit3,
  ExternalLink,
  FilePlus2,
  FolderKanban,
  FolderOpen,
  FolderPlus,
  LayoutList,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  ContactDto,
  DriveSummaryDto,
  ProjectDto,
  ProjectTaskDto,
  TaskAttachmentDto,
  VolumeInfo,
} from "../types/api";
import { SharedMarkdownPreview } from "../utils/markdown";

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
  onShowToast: (msg: string) => void;
}

const COLORS = ["#2563eb", "#7c3aed", "#059669", "#d97706", "#db2777", "#0891b2"];

const KANBAN_COLS: Array<{
  id: "todo" | "in_progress" | "review" | "done";
  labelHu: string;
  labelEn: string;
}> = [
  { id: "todo", labelHu: "Teendő", labelEn: "To Do" },
  { id: "in_progress", labelHu: "Folyamatban", labelEn: "In Progress" },
  { id: "review", labelHu: "Ellenőrzés", labelEn: "Review" },
  { id: "done", labelHu: "Kész", labelEn: "Done" },
];

export const ProjectPassView: React.FC<ProjectPassViewProps> = ({
  pendingAttachment,
  onClearPendingAttachment,
  initialProjectId,
  activeLocalUri,
  onOpenUriInFilePass,
  onOpenUriInEditPass,
  onShowToast,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [drives, setDrives] = useState<DriveSummaryDto[]>([]);
  const [volumes, setVolumes] = useState<VolumeInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string>("");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"tasks" | "folders" | "overview">("tasks");
  const [taskLayout, setTaskLayout] = useState<"kanban" | "list">("kanban");

  // New project form
  const [showNewProject, setShowNewProject] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newColor, setNewColor] = useState(COLORS[0]);
  const [newTags, setNewTags] = useState("");

  // Edit overview
  const [editDesc, setEditDesc] = useState("");
  const [editDescDirty, setEditDescDirty] = useState(false);

  // Add task form
  const [taskTitle, setTaskTitle] = useState("");
  const [taskPriority, setTaskPriority] = useState<"low" | "medium" | "high" | "urgent">("medium");
  const [taskAssignee, setTaskAssignee] = useState("");
  const [taskDue, setTaskDue] = useState("");
  const [taskDesc, setTaskDesc] = useState("");

  // Add folder form
  const [folderLabel, setFolderLabel] = useState("");
  const [folderUri, setFolderUri] = useState("");
  const [folderKind, setFolderKind] = useState<"local" | "drive" | "p2p" | "cloud">("local");
  const [folderMachine, setFolderMachine] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [prjs, cnts, drvs, vols] = await Promise.all([
        api.listProjects(),
        api.listContacts().catch(() => []),
        api.drivesList().catch(() => []),
        api.listVolumes().catch(() => []),
      ]);
      setProjects(prjs);
      setContacts(cnts);
      setDrives(drvs);
      setVolumes(vols);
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
  }, [initialProjectId, onShowToast, selectedId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedId) || null,
    [projects, selectedId]
  );

  useEffect(() => {
    if (activeProject) {
      setEditDesc(activeProject.description || "");
      setEditDescDirty(false);
    }
  }, [activeProject]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [projects, search]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const created = await api.createProject({
        name: newName.trim(),
        description: newDesc,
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

  const handleCreateTask = async (e: React.FormEvent, extraAttachments: TaskAttachmentDto[] = []) => {
    e.preventDefault();
    if (!activeProject || !taskTitle.trim()) return;
    try {
      const t = await api.createProjectTask(activeProject.id, {
        title: taskTitle.trim(),
        description: taskDesc,
        priority: taskPriority,
        assignee: taskAssignee,
        due_date: taskDue,
        attachments: extraAttachments,
      });
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...p, tasks: [t, ...p.tasks] } : p))
      );
      setTaskTitle("");
      setTaskDesc("");
      setTaskDue("");
    } catch (err) {
      onShowToast(String(err));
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

  const handleSaveDescription = async () => {
    if (!activeProject) return;
    try {
      const updated = await api.updateProject(activeProject.id, { description: editDesc });
      setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? updated : p)));
      setEditDescDirty(false);
      onShowToast(isHu ? "Projektleírás elmentve." : "Project overview saved.");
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
            placeholder={isHu ? "Projekt keresése..." : "Search projects..."}
          />
        </div>

        {showNewProject && (
          <form className="superapp-inline-form" onSubmit={handleCreateProject}>
            <input
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={isHu ? "Projekt neve..." : "Project name..."}
            />
            <textarea
              rows={2}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder={isHu ? "Rövid leírás (opcionális)" : "Description (optional)"}
            />
            <input
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              placeholder={isHu ? "Címkék (vesszővel: ai, ügyfél)" : "Tags (comma separated)"}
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
                : "No projects yet. Click New to start."}
            </div>
          ) : (
            filteredProjects.map((p) => {
              const done = p.tasks.filter((t) => t.status === "done").length;
              const pct = p.tasks.length ? Math.round((done / p.tasks.length) * 100) : 0;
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
                  <div className="prj-progress-track">
                    <div className="prj-progress-fill" style={{ width: `${pct}%`, background: p.color }} />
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
              <strong>
                {isHu ? "Beérkező fájl/mappa küldés:" : "Incoming file/folder:"}
              </strong>{" "}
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
                <span className="muted-sm">
                  {isHu ? "Előbb hozz létre vagy válassz egy projektet!" : "Create/select a project first."}
                </span>
              )}
              <button
                type="button"
                className="icon-btn"
                onClick={() => onClearPendingAttachment?.()}
                title={isHu ? "Elvetés" : "Dismiss"}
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
                ? "Szervezd projektjeidet gépeken, USB/külső meghajtókon és felhő mappákon átívelő Kanban feladatokkal."
                : "Organize projects across machines, USB drives and cloud folders with integrated Kanban tasks."}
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
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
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
                    {isHu ? `Feladatok (${activeProject.tasks.length})` : `Tasks (${activeProject.tasks.length})`}
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${tab === "folders" ? "active" : ""}`}
                    onClick={() => setTab("folders")}
                  >
                    {isHu ? `Mappák & Meghajtók (${activeProject.folders.length})` : `Folders (${activeProject.folders.length})`}
                  </button>
                  <button
                    type="button"
                    className={`seg-btn ${tab === "overview" ? "active" : ""}`}
                    onClick={() => setTab("overview")}
                  >
                    {isHu ? "Leírás" : "Overview"}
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

            {tab === "tasks" && (
              <div className="prj-tasks-panel">
                <form className="prj-task-composer" onSubmit={(e) => handleCreateTask(e)}>
                  <input
                    required
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder={isHu ? "+ Új feladat címe..." : "+ New task title..."}
                    style={{ flex: 2, minWidth: 180 }}
                  />
                  <select
                    value={taskPriority}
                    onChange={(e) =>
                      setTaskPriority(e.target.value as "low" | "medium" | "high" | "urgent")
                    }
                  >
                    <option value="low">{isHu ? "Alacsony" : "Low"}</option>
                    <option value="medium">{isHu ? "Közepes" : "Medium"}</option>
                    <option value="high">{isHu ? "Magas" : "High"}</option>
                    <option value="urgent">{isHu ? "Sürgős" : "Urgent"}</option>
                  </select>
                  <select
                    value={taskAssignee}
                    onChange={(e) => setTaskAssignee(e.target.value)}
                  >
                    <option value="">{isHu ? "Felelős…" : "Assignee…"}</option>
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
                    <Plus size={14} />
                    <span>{isHu ? "Hozzáadás" : "Add"}</span>
                  </button>
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => setTaskLayout((l) => (l === "kanban" ? "list" : "kanban"))}
                    title={isHu ? "Nézet váltása" : "Toggle Kanban/List"}
                  >
                    {taskLayout === "kanban" ? <LayoutList size={14} /> : <FolderKanban size={14} />}
                  </button>
                </form>

                {taskLayout === "kanban" ? (
                  <div className="kanban-board">
                    {KANBAN_COLS.map((col) => {
                      const colTasks = activeProject.tasks.filter((t) => t.status === col.id);
                      return (
                        <div key={col.id} className="kanban-col">
                          <div className="kanban-col-head">
                            <strong>{isHu ? col.labelHu : col.labelEn}</strong>
                            <span className="pill-badge">{colTasks.length}</span>
                          </div>
                          <div className="kanban-cards">
                            {colTasks.map((t) => (
                              <div key={t.id} className={`kanban-card prio-${t.priority}`}>
                                <div className="kanban-card-top">
                                  <strong>{t.title}</strong>
                                  <button
                                    type="button"
                                    className="icon-btn"
                                    onClick={() => handleDeleteTask(t.id)}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </div>
                                {t.description && (
                                  <div className="kanban-card-desc">{t.description}</div>
                                )}
                                <div className="kanban-card-meta">
                                  <span className="pill-badge">{t.priority}</span>
                                  {t.assignee && <span className="pill-badge">@{t.assignee}</span>}
                                  {t.due_date && <span className="pill-badge">{t.due_date}</span>}
                                </div>
                                {t.attachments.length > 0 && (
                                  <div className="kanban-atts">
                                    {t.attachments.map((att, ai) => (
                                      <button
                                        key={ai}
                                        type="button"
                                        className="btn-xs"
                                        onClick={() =>
                                          onOpenUriInEditPass
                                            ? onOpenUriInEditPass(att.uri, att.name)
                                            : onOpenUriInFilePass(att.uri)
                                        }
                                      >
                                        {att.name}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                <div className="kanban-move-row">
                                  <select
                                    className="lang-select"
                                    value={t.status}
                                    onChange={(e) => handleTaskStatus(t, e.target.value)}
                                  >
                                    {KANBAN_COLS.map((c) => (
                                      <option key={c.id} value={c.id}>
                                        {isHu ? c.labelHu : c.labelEn}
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
                ) : (
                  <div className="prj-list-table">
                    {activeProject.tasks.map((t) => (
                      <div key={t.id} className="prj-list-row">
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() =>
                            handleTaskStatus(t, t.status === "done" ? "todo" : "done")
                          }
                        >
                          {t.status === "done" ? (
                            <CheckCircle2 size={16} color="#16a34a" />
                          ) : (
                            <Circle size={16} />
                          )}
                        </button>
                        <div style={{ flex: 1 }}>
                          <strong
                            style={{
                              textDecoration: t.status === "done" ? "line-through" : undefined,
                            }}
                          >
                            {t.title}
                          </strong>
                          {t.attachments.length > 0 && (
                            <div className="muted-sm">
                              {t.attachments.map((a) => a.name).join(", ")}
                            </div>
                          )}
                        </div>
                        <span className="pill-badge">{t.priority}</span>
                        {t.assignee && <span className="pill-badge">@{t.assignee}</span>}
                        <select
                          className="lang-select"
                          value={t.status}
                          onChange={(e) => handleTaskStatus(t, e.target.value)}
                        >
                          {KANBAN_COLS.map((c) => (
                            <option key={c.id} value={c.id}>
                              {isHu ? c.labelHu : c.labelEn}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => handleDeleteTask(t.id)}
                        >
                          <Trash2 size={14} />
                        </button>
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
                  <select
                    value={folderKind}
                    onChange={(e) =>
                      setFolderKind(e.target.value as "local" | "drive" | "p2p" | "cloud")
                    }
                  >
                    <option value="local">{isHu ? "Helyi mappa" : "Local Folder"}</option>
                    <option value="drive">{isHu ? "Külső meghajtó / Pendrive" : "USB / External Drive"}</option>
                    <option value="p2p">P2P Sync</option>
                    <option value="cloud">Google Drive / Felhő / S3</option>
                  </select>
                  <input
                    value={folderMachine}
                    onChange={(e) => setFolderMachine(e.target.value)}
                    placeholder={isHu ? "Gép neve (opcionális)" : "Machine name"}
                  />
                  <button type="submit" className="btn-sm primary">
                    <FolderPlus size={14} />
                    <span>{isHu ? "Csatolás" : "Link Folder"}</span>
                  </button>
                </form>

                <div className="quick-pick-row">
                  <span className="muted-sm">{isHu ? "Gyors csatolás:" : "Quick attach:"}</span>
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
                    <div className="muted-sm">
                      {isHu
                        ? "Nincs még csatolt mappa ehhez a projekthez."
                        : "No linked folders yet."}
                    </div>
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
                        {f.machine_name && (
                          <div className="muted-sm">Gép: {f.machine_name}</div>
                        )}
                        <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                          {f.uri.startsWith("http") ? (
                            <a
                              href={f.uri}
                              target="_blank"
                              rel="noreferrer"
                              className="btn-sm"
                            >
                              <ExternalLink size={13} />
                              <span>{isHu ? "Megnyitás" : "Open"}</span>
                            </a>
                          ) : (
                            <button
                              type="button"
                              className="btn-sm primary"
                              onClick={() => onOpenUriInFilePass(f.uri)}
                            >
                              <FolderOpen size={13} />
                              <span>{isHu ? "Megnyitás FilePass-ban" : "Open in FilePass"}</span>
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
              <div className="prj-overview-split">
                <div className="prj-overview-editor">
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                    <strong>{isHu ? "Projekt leírás (Markdown)" : "Project Description (Markdown)"}</strong>
                    <button
                      type="button"
                      className="btn-sm primary"
                      disabled={!editDescDirty}
                      onClick={handleSaveDescription}
                    >
                      {isHu ? "Mentés" : "Save"}
                    </button>
                  </div>
                  <textarea
                    value={editDesc}
                    onChange={(e) => {
                      setEditDesc(e.target.value);
                      setEditDescDirty(true);
                    }}
                    rows={16}
                    placeholder={
                      isHu
                        ? "Írd le a projekt céljait, mérföldköveit és csatolt linkjeit Markdownban..."
                        : "Write project goals and milestones in Markdown..."
                    }
                  />
                </div>
                <div className="prj-overview-preview">
                  <strong style={{ display: "block", marginBottom: 6 }}>
                    {isHu ? "Előnézet" : "Preview"}
                  </strong>
                  <SharedMarkdownPreview
                    content={
                      editDesc ||
                      (isHu ? "_Még nincs projektleírás._" : "_No description yet._")
                    }
                  />
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};

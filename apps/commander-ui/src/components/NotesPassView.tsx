import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  Check,
  CheckSquare,
  FolderKanban,
  Pin,
  Plus,
  RefreshCw,
  Search,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { NoteChecklistItemDto, NoteDto, ProjectDto } from "../types/api";

interface NotesPassViewProps {
  onOpenProjectPass: (projectId?: string) => void;
  onShowToast: (msg: string) => void;
}

const NOTE_COLORS: Array<{ id: string; hex: string; tint: string }> = [
  { id: "default", hex: "#64748b", tint: "var(--surface)" },
  { id: "amber", hex: "#d97706", tint: "rgba(245, 158, 11, 0.12)" },
  { id: "emerald", hex: "#059669", tint: "rgba(16, 185, 129, 0.12)" },
  { id: "blue", hex: "#2563eb", tint: "rgba(37, 99, 235, 0.12)" },
  { id: "violet", hex: "#7c3aed", tint: "rgba(124, 58, 237, 0.12)" },
  { id: "rose", hex: "#db2777", tint: "rgba(219, 39, 119, 0.12)" },
];

function tintForColor(id: string): string {
  return NOTE_COLORS.find((c) => c.id === id)?.tint || "var(--surface)";
}

export const NotesPassView: React.FC<NotesPassViewProps> = ({
  onOpenProjectPass,
  onShowToast,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [notes, setNotes] = useState<NoteDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [labelFilter, setLabelFilter] = useState("all");
  const [showArchived, setShowArchived] = useState(false);

  // Google Keep style composer state
  const [composerTitle, setComposerTitle] = useState("");
  const [composerBody, setComposerBody] = useState("");
  const [composerColor, setComposerColor] = useState("default");
  const [composerPinned, setComposerPinned] = useState(false);
  const [composerLabels, setComposerLabels] = useState("");
  const [composerMode, setComposerMode] = useState<"text" | "checklist">("text");
  const [composerChecklist, setComposerChecklist] = useState<NoteChecklistItemDto[]>([]);
  const [newCheckLine, setNewCheckLine] = useState("");

  // Edit modal + Promote to project modal
  const [editingNote, setEditingNote] = useState<NoteDto | null>(null);
  const [promoteNote, setPromoteNote] = useState<NoteDto | null>(null);
  const [promoteProjectId, setPromoteProjectId] = useState("");
  const [promoteBoardId, setPromoteBoardId] = useState("default");
  const [promoteStatus, setPromoteStatus] = useState("todo");
  const [promotePriority, setPromotePriority] = useState("medium");

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [nList, pList] = await Promise.all([
        api.listNotes(),
        api.listProjects().catch(() => []),
      ]);
      setNotes(nList);
      setProjects(pList);
      if (pList.length > 0 && !promoteProjectId) {
        setPromoteProjectId(pList[0].id);
        const firstBoard = pList[0].boards?.[0];
        if (firstBoard) {
          setPromoteBoardId(firstBoard.id);
          setPromoteStatus(firstBoard.columns?.[0]?.id || "todo");
        }
      }
    } catch (e) {
      onShowToast(String(e));
    } finally {
      setLoading(false);
    }
  }, [onShowToast, promoteProjectId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const allLabels = useMemo(() => {
    const s = new Set<string>();
    for (const n of notes) {
      for (const l of n.labels) s.add(l);
    }
    return Array.from(s).sort();
  }, [notes]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((n) => {
      if (n.archived !== showArchived) return false;
      if (labelFilter !== "all" && !n.labels.includes(labelFilter)) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.body.toLowerCase().includes(q) ||
        n.labels.some((l) => l.toLowerCase().includes(q)) ||
        n.checklist.some((c) => c.text.toLowerCase().includes(q))
      );
    });
  }, [notes, search, labelFilter, showArchived]);

  const pinnedNotes = useMemo(() => filtered.filter((n) => n.pinned), [filtered]);
  const otherNotes = useMemo(() => filtered.filter((n) => !n.pinned), [filtered]);

  const addComposerCheck = () => {
    const txt = newCheckLine.trim();
    if (!txt) return;
    setComposerChecklist((prev) => [
      ...prev,
      { id: `nc_${Date.now()}_${prev.length}`, text: txt, done: false },
    ]);
    setNewCheckLine("");
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const pendingList = [...composerChecklist];
    if (newCheckLine.trim()) {
      pendingList.push({
        id: `nc_${Date.now()}`,
        text: newCheckLine.trim(),
        done: false,
      });
    }
    if (!composerTitle.trim() && !composerBody.trim() && pendingList.length === 0) return;
    try {
      const created = await api.createNote({
        title: composerTitle.trim(),
        body: composerBody,
        color: composerColor,
        pinned: composerPinned,
        labels: composerLabels
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        checklist: pendingList,
      });
      setNotes((prev) => [created, ...prev]);
      setComposerTitle("");
      setComposerBody("");
      setComposerColor("default");
      setComposerPinned(false);
      setComposerLabels("");
      setComposerChecklist([]);
      setNewCheckLine("");
      onShowToast(isHu ? "Jegyzet elmentve." : "Note saved.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const toggleChecklistOnCard = async (note: NoteDto, itemId: string) => {
    const nextChecklist = note.checklist.map((c) =>
      c.id === itemId ? { ...c, done: !c.done } : c
    );
    try {
      const upd = await api.updateNote(note.id, { checklist: nextChecklist });
      setNotes((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const openPromoteModal = (note: NoteDto) => {
    setPromoteNote(note);
    const targetPrj = projects.find((p) => p.id === promoteProjectId) || projects[0];
    if (targetPrj) {
      setPromoteProjectId(targetPrj.id);
      const b = targetPrj.boards?.[0];
      setPromoteBoardId(b?.id || "default");
      setPromoteStatus(b?.columns?.[0]?.id || "todo");
    }
  };

  const handlePromoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoteNote || !promoteProjectId) return;
    try {
      const res = await api.promoteNoteToTask(promoteNote.id, {
        project_id: promoteProjectId,
        board_id: promoteBoardId,
        status: promoteStatus,
        priority: promotePriority,
      });
      setNotes((prev) => prev.map((x) => (x.id === res.note.id ? res.note : x)));
      const targetPrjId = promoteProjectId;
      setPromoteNote(null);
      onShowToast(
        isHu
          ? `Átadva a ProjectPass feladatlistába: ${res.task.title}`
          : `Promoted to project task: ${res.task.title}`
      );
      onOpenProjectPass(targetPrjId);
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const renderCard = (n: NoteDto) => (
    <div
      key={n.id}
      className="keep-card"
      style={{
        background: tintForColor(n.color),
        borderTop: `3px solid ${NOTE_COLORS.find((c) => c.id === n.color)?.hex || "#64748b"}`,
      }}
    >
      <div className="keep-card-head">
        <strong
          style={{ cursor: "pointer", flex: 1 }}
          onClick={() => setEditingNote({ ...n })}
        >
          {n.title || (isHu ? "Cím nélküli jegyzet" : "Untitled note")}
        </strong>
        <button
          type="button"
          className={`icon-btn ${n.pinned ? "active" : ""}`}
          title={isHu ? "Kitűzés" : "Pin"}
          onClick={async () => {
            const upd = await api.updateNote(n.id, { pinned: !n.pinned });
            setNotes((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
          }}
        >
          <Pin size={13} />
        </button>
      </div>

      {n.body && (
        <div
          className="keep-card-body"
          onClick={() => setEditingNote({ ...n })}
          style={{ cursor: "pointer" }}
        >
          {n.body}
        </div>
      )}

      {n.checklist.length > 0 && (
        <div className="keep-checklist">
          {n.checklist.map((item) => (
            <label key={item.id} className="keep-check-item">
              <input
                type="checkbox"
                checked={item.done}
                onChange={() => toggleChecklistOnCard(n, item.id)}
              />
              <span style={{ textDecoration: item.done ? "line-through" : undefined, opacity: item.done ? 0.65 : 1 }}>
                {item.text}
              </span>
            </label>
          ))}
        </div>
      )}

      {(n.labels.length > 0 || n.linked_project_id) && (
        <div className="keep-labels">
          {n.labels.map((l) => (
            <span key={l} className="pill-badge">
              #{l}
            </span>
          ))}
          {n.linked_project_id && (
            <button
              type="button"
              className="btn-xs"
              onClick={() => onOpenProjectPass(n.linked_project_id)}
              title={isHu ? "Ugrás a létrehozott projekt feladathoz" : "Open linked project"}
            >
              <FolderKanban size={11} /> {isHu ? "Projekt feladat ✓" : "In Project ✓"}
            </button>
          )}
        </div>
      )}

      <div className="keep-card-actions">
        <button
          type="button"
          className="btn-xs primary"
          onClick={() => openPromoteModal(n)}
          title={isHu ? "Jegyzet vagy lista átadása ProjectPass feladatba" : "Send to ProjectPass task"}
        >
          <FolderKanban size={11} />
          <span>{isHu ? "→ Projekt feladat" : "→ Project Task"}</span>
        </button>
        <div style={{ display: "flex", gap: 3 }}>
          <button
            type="button"
            className="icon-btn"
            title={n.archived ? (isHu ? "Visszaállítás" : "Unarchive") : (isHu ? "Archiválás" : "Archive")}
            onClick={async () => {
              const upd = await api.updateNote(n.id, { archived: !n.archived });
              setNotes((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
            }}
          >
            <Archive size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={isHu ? "Törlés" : "Delete"}
            onClick={async () => {
              await api.deleteNote(n.id);
              setNotes((prev) => prev.filter((x) => x.id !== n.id));
            }}
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>
    </div>
  );

  const selectedPromoteProject = projects.find((p) => p.id === promoteProjectId);
  const selectedPromoteBoards = selectedPromoteProject?.boards || [];
  const selectedPromoteBoard =
    selectedPromoteBoards.find((b) => b.id === promoteBoardId) || selectedPromoteBoards[0];

  return (
    <div className="suite-page">
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <StickyNote size={22} color="#d97706" />
          <div>
            <h2 style={{ margin: 0 }}>NotesPass</h2>
            <div className="muted-sm">
              {isHu
                ? "Google Keep stílusú jegyzetek és feladatlisták — 1 kattintással átadhatóak ProjectPass feladatba."
                : "Keep-style notes & checklists with 1-click promotion into ProjectPass tasks."}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <div className="superapp-search" style={{ width: 220 }}>
            <Search size={13} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isHu ? "Jegyzet keresése..." : "Search notes..."}
            />
          </div>
          <select
            className="lang-select"
            value={labelFilter}
            onChange={(e) => setLabelFilter(e.target.value)}
          >
            <option value="all">{isHu ? "Minden címke" : "All labels"}</option>
            {allLabels.map((l) => (
              <option key={l} value={l}>
                #{l}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`btn-sm ${showArchived ? "primary" : ""}`}
            onClick={() => setShowArchived((v) => !v)}
          >
            <Archive size={13} />
            <span>{showArchived ? (isHu ? "Archívum" : "Archived") : (isHu ? "Aktívak" : "Active")}</span>
          </button>
          <button type="button" className="icon-btn" onClick={loadAll}>
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* Keep-style quick composer */}
      <form
        className="keep-composer"
        style={{ background: tintForColor(composerColor) }}
        onSubmit={handleCreate}
      >
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input
            value={composerTitle}
            onChange={(e) => setComposerTitle(e.target.value)}
            placeholder={isHu ? "Jegyzet címe..." : "Note title..."}
            style={{ flex: 1, fontWeight: 600 }}
          />
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${composerMode === "text" ? "active" : ""}`}
              onClick={() => setComposerMode("text")}
            >
              {isHu ? "Szöveg" : "Note"}
            </button>
            <button
              type="button"
              className={`seg-btn ${composerMode === "checklist" ? "active" : ""}`}
              onClick={() => setComposerMode("checklist")}
            >
              <CheckSquare size={12} /> {isHu ? "Feladatlista" : "Checklist"}
            </button>
          </div>
          <button
            type="button"
            className={`icon-btn ${composerPinned ? "active" : ""}`}
            onClick={() => setComposerPinned((v) => !v)}
            title={isHu ? "Kitűzés" : "Pin"}
          >
            <Pin size={14} />
          </button>
        </div>

        {composerMode === "text" ? (
          <textarea
            rows={2}
            value={composerBody}
            onChange={(e) => setComposerBody(e.target.value)}
            placeholder={isHu ? "Írj jegyzetet vagy ötletet..." : "Take a note..."}
          />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {composerChecklist.map((c) => (
              <div key={c.id} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <CheckSquare size={13} color="var(--brand)" />
                <span style={{ flex: 1 }}>{c.text}</span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() =>
                    setComposerChecklist((prev) => prev.filter((x) => x.id !== c.id))
                  }
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            <div style={{ display: "flex", gap: 6 }}>
              <input
                value={newCheckLine}
                onChange={(e) => setNewCheckLine(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addComposerCheck();
                  }
                }}
                placeholder={isHu ? "+ Lista elem hozzáadása + Enter..." : "+ List item..."}
                style={{ flex: 1 }}
              />
              <button type="button" className="btn-sm" onClick={addComposerCheck}>
                <Plus size={13} />
              </button>
            </div>
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {NOTE_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setComposerColor(c.id)}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: "50%",
                  background: c.hex,
                  border: composerColor === c.id ? "2px solid var(--text)" : "none",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#fff",
                }}
              >
                {composerColor === c.id && <Check size={10} />}
              </button>
            ))}
            <input
              value={composerLabels}
              onChange={(e) => setComposerLabels(e.target.value)}
              placeholder={isHu ? "Címkék (vesszővel)..." : "Labels..."}
              style={{ width: 160 }}
            />
          </div>
          <button type="submit" className="btn-primary">
            <Plus size={14} /> {isHu ? "Jegyzet mentése" : "Save Note"}
          </button>
        </div>
      </form>

      {loading && notes.length === 0 ? (
        <div className="muted-sm">{isHu ? "Betöltés..." : "Loading..."}</div>
      ) : filtered.length === 0 ? (
        <div className="superapp-empty">
          <StickyNote size={36} strokeWidth={1.4} />
          <h3>{isHu ? "Nincs még jegyzet ebben a nézetben" : "No notes yet"}</h3>
          <p>
            {isHu
              ? "Hozz létre gyors jegyzetet vagy feladatlistát felül — bármelyiket egy kattintással ProjectPass feladattá alakíthatod."
              : "Create a quick note or checklist above and send it to any ProjectPass board in one click."}
          </p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {pinnedNotes.length > 0 && (
            <div>
              <div className="muted-sm" style={{ marginBottom: 8, fontWeight: 600 }}>
                {isHu ? "KITŰZÖTT JEGYZETEK" : "PINNED"}
              </div>
              <div className="keep-grid">{pinnedNotes.map(renderCard)}</div>
            </div>
          )}
          {otherNotes.length > 0 && (
            <div>
              {pinnedNotes.length > 0 && (
                <div className="muted-sm" style={{ marginBottom: 8, fontWeight: 600 }}>
                  {isHu ? "EGYÉB JEGYZETEK" : "OTHERS"}
                </div>
              )}
              <div className="keep-grid">{otherNotes.map(renderCard)}</div>
            </div>
          )}
        </div>
      )}

      {/* Edit Note Modal */}
      {editingNote && (
        <div className="modal-backdrop" onClick={() => setEditingNote(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{isHu ? "Jegyzet szerkesztése" : "Edit Note"}</h3>
              <button type="button" className="icon-btn" onClick={() => setEditingNote(null)}>
                <X size={16} />
              </button>
            </div>
            <form
              className="task-modal-form"
              onSubmit={async (e) => {
                e.preventDefault();
                const upd = await api.updateNote(editingNote.id, {
                  title: editingNote.title,
                  body: editingNote.body,
                  color: editingNote.color,
                  labels: editingNote.labels,
                  checklist: editingNote.checklist,
                });
                setNotes((prev) => prev.map((x) => (x.id === upd.id ? upd : x)));
                setEditingNote(null);
              }}
            >
              <input
                value={editingNote.title}
                onChange={(e) => setEditingNote({ ...editingNote, title: e.target.value })}
                placeholder={isHu ? "Cím..." : "Title..."}
              />
              <textarea
                rows={4}
                value={editingNote.body}
                onChange={(e) => setEditingNote({ ...editingNote, body: e.target.value })}
                placeholder={isHu ? "Tartalom..." : "Body..."}
              />
              <div className="modal-actions">
                <button type="button" className="btn-sm" onClick={() => setEditingNote(null)}>
                  {isHu ? "Mégse" : "Cancel"}
                </button>
                <button type="submit" className="btn-primary">
                  {isHu ? "Mentés" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Promote Note to ProjectPass Task Modal */}
      {promoteNote && (
        <div className="modal-backdrop" onClick={() => setPromoteNote(null)}>
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>
                <FolderKanban size={16} />{" "}
                {isHu ? "Átadás Projekt Feladatba" : "Send Note to Project Task"}
              </h3>
              <button type="button" className="icon-btn" onClick={() => setPromoteNote(null)}>
                <X size={16} />
              </button>
            </div>
            {projects.length === 0 ? (
              <div className="task-modal-form">
                <p>
                  {isHu
                    ? "Még nincs projekt a ProjectPass-ban. Hozz létre egyet először!"
                    : "No projects in ProjectPass yet."}
                </p>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    setPromoteNote(null);
                    onOpenProjectPass();
                  }}
                >
                  {isHu ? "ProjectPass megnyitása" : "Open ProjectPass"}
                </button>
              </div>
            ) : (
              <form className="task-modal-form" onSubmit={handlePromoteSubmit}>
                <div className="task-modal-field">
                  <label>{isHu ? "Cél projekt*" : "Target Project*"}</label>
                  <select
                    value={promoteProjectId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setPromoteProjectId(pid);
                      const p = projects.find((x) => x.id === pid);
                      const b = p?.boards?.[0];
                      setPromoteBoardId(b?.id || "default");
                      setPromoteStatus(b?.columns?.[0]?.id || "todo");
                    }}
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                {selectedPromoteBoards.length > 0 && (
                  <div className="task-meta-grid">
                    <div className="task-modal-field">
                      <label>{isHu ? "Kanban board" : "Kanban Board"}</label>
                      <select
                        value={selectedPromoteBoard?.id || promoteBoardId}
                        onChange={(e) => {
                          const bid = e.target.value;
                          setPromoteBoardId(bid);
                          const brd = selectedPromoteBoards.find((b) => b.id === bid);
                          setPromoteStatus(brd?.columns?.[0]?.id || "todo");
                        }}
                      >
                        {selectedPromoteBoards.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="task-modal-field">
                      <label>{isHu ? "Oszlop" : "Column"}</label>
                      <select
                        value={promoteStatus}
                        onChange={(e) => setPromoteStatus(e.target.value)}
                      >
                        {(selectedPromoteBoard?.columns || []).map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
                <div className="task-modal-field">
                  <label>{isHu ? "Prioritás" : "Priority"}</label>
                  <select
                    value={promotePriority}
                    onChange={(e) => setPromotePriority(e.target.value)}
                  >
                    <option value="low">{isHu ? "Alacsony" : "Low"}</option>
                    <option value="medium">{isHu ? "Közepes" : "Medium"}</option>
                    <option value="high">{isHu ? "Magas" : "High"}</option>
                    <option value="urgent">{isHu ? "Sürgős" : "Urgent"}</option>
                  </select>
                </div>
                <div className="modal-actions">
                  <button type="button" className="btn-sm" onClick={() => setPromoteNote(null)}>
                    {isHu ? "Mégse" : "Cancel"}
                  </button>
                  <button type="submit" className="btn-primary">
                    {isHu ? "Létrehozás feladatként" : "Create Task"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

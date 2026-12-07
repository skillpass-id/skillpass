import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  Check,
  CheckSquare,
  FolderKanban,
  ListPlus,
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

const KEEP_COLORS: Array<{ id: string; labelHu: string; dot: string }> = [
  { id: "default", labelHu: "Alap", dot: "#94a3b8" },
  { id: "amber", labelHu: "Méz", dot: "#f59e0b" },
  { id: "emerald", labelHu: "Menta", dot: "#10b981" },
  { id: "sky", labelHu: "Ég", dot: "#0ea5e9" },
  { id: "violet", labelHu: "Levendula", dot: "#8b5cf6" },
  { id: "rose", labelHu: "Korall", dot: "#f43f5e" },
];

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

  // Keep-style centered expandable composer
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [composerTitle, setComposerTitle] = useState("");
  const [composerBody, setComposerBody] = useState("");
  const [composerColor, setComposerColor] = useState("default");
  const [composerPinned, setComposerPinned] = useState(false);
  const [composerLabels, setComposerLabels] = useState("");
  const [showComposerChecklist, setShowComposerChecklist] = useState(false);
  const [composerChecklist, setComposerChecklist] = useState<NoteChecklistItemDto[]>([]);
  const [newCheckLine, setNewCheckLine] = useState("");

  // Inline retroactive checklist adder per card
  const [inlineAddNoteId, setInlineAddNoteId] = useState<string | null>(null);
  const [inlineTaskText, setInlineTaskText] = useState("");

  // Edit modal & Promote to ProjectPass modal
  const [editingNote, setEditingNote] = useState<NoteDto | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [editColor, setEditColor] = useState("default");
  const [editPinned, setEditPinned] = useState(false);
  const [editLabels, setEditLabels] = useState("");
  const [editChecklist, setEditChecklist] = useState<NoteChecklistItemDto[]>([]);
  const [editNewCheck, setEditNewCheck] = useState("");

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

  const handleCreate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const pendingList = [...composerChecklist];
    if (newCheckLine.trim()) {
      pendingList.push({
        id: `nc_${Date.now()}`,
        text: newCheckLine.trim(),
        done: false,
      });
    }
    if (!composerTitle.trim() && !composerBody.trim() && pendingList.length === 0) {
      setComposerExpanded(false);
      return;
    }
    try {
      const labels = composerLabels
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const created = await api.createNote({
        title: composerTitle.trim(),
        body: composerBody.trim(),
        color: composerColor,
        pinned: composerPinned,
        labels,
        checklist: pendingList,
      });
      setNotes((prev) => [created, ...prev]);
      setComposerTitle("");
      setComposerBody("");
      setComposerColor("default");
      setComposerPinned(false);
      setComposerLabels("");
      setShowComposerChecklist(false);
      setComposerChecklist([]);
      setNewCheckLine("");
      setComposerExpanded(false);
      onShowToast(isHu ? "Jegyzet mentve." : "Note saved.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const toggleCheckItem = async (note: NoteDto, itemId: string) => {
    const updatedChecklist = note.checklist.map((c) =>
      c.id === itemId ? { ...c, done: !c.done } : c
    );
    try {
      const saved = await api.updateNote(note.id, { checklist: updatedChecklist });
      setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const appendTaskToNote = async (note: NoteDto, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const nextChecklist = [
      ...note.checklist,
      { id: `nc_${Date.now()}_${note.checklist.length}`, text: clean, done: false },
    ];
    try {
      const saved = await api.updateNote(note.id, { checklist: nextChecklist });
      setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      setInlineTaskText("");
      onShowToast(isHu ? "Feladat hozzáadva a jegyzethez." : "Task added to note.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const openEditModal = (note: NoteDto) => {
    setEditingNote(note);
    setEditTitle(note.title);
    setEditBody(note.body);
    setEditColor(note.color || "default");
    setEditPinned(note.pinned);
    setEditLabels(note.labels.join(", "));
    setEditChecklist(note.checklist.map((c) => ({ ...c })));
    setEditNewCheck("");
  };

  const saveEditModal = async () => {
    if (!editingNote) return;
    const nextChecklist = [...editChecklist];
    if (editNewCheck.trim()) {
      nextChecklist.push({
        id: `nc_${Date.now()}`,
        text: editNewCheck.trim(),
        done: false,
      });
    }
    try {
      const saved = await api.updateNote(editingNote.id, {
        title: editTitle.trim(),
        body: editBody.trim(),
        color: editColor,
        pinned: editPinned,
        labels: editLabels
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        checklist: nextChecklist,
      });
      setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      setEditingNote(null);
      onShowToast(isHu ? "Jegyzet frissítve." : "Note updated.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const togglePin = async (note: NoteDto) => {
    try {
      const saved = await api.updateNote(note.id, { pinned: !note.pinned });
      setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const cycleColor = async (note: NoteDto, colorId: string) => {
    try {
      const saved = await api.updateNote(note.id, { color: colorId });
      setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const toggleArchive = async (note: NoteDto) => {
    try {
      const saved = await api.updateNote(note.id, { archived: !note.archived });
      setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteNote(id);
      setNotes((prev) => prev.filter((x) => x.id !== id));
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const openPromoteModal = (note: NoteDto) => {
    setPromoteNote(note);
    if (projects.length > 0) {
      const prj = projects.find((p) => p.id === promoteProjectId) || projects[0];
      setPromoteProjectId(prj.id);
      const b = prj.boards?.[0];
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
      setPromoteNote(null);
      onShowToast(
        isHu
          ? `Átadva a ProjectPass feladatlistába: ${res.task.title}`
          : `Promoted to task: ${res.task.title}`
      );
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const selectedPromoteProject = projects.find((p) => p.id === promoteProjectId);
  const selectedPromoteBoards = selectedPromoteProject?.boards || [];
  const selectedPromoteBoard =
    selectedPromoteBoards.find((b) => b.id === promoteBoardId) || selectedPromoteBoards[0];

  const renderCard = (n: NoteDto) => {
    const isAddingInline = inlineAddNoteId === n.id;
    const doneCount = n.checklist.filter((c) => c.done).length;
    return (
      <article
        key={n.id}
        className="keep-card friendly"
        data-color={n.color || "default"}
      >
        <div
          className="keep-card-clickable"
          onClick={() => openEditModal(n)}
          title={isHu ? "Kattints a szerkesztéshez" : "Click to edit"}
        >
          <div className="keep-card-head">
            <strong>{n.title || (isHu ? "Jegyzet" : "Note")}</strong>
            <button
              type="button"
              className={`icon-btn keep-pin-btn ${n.pinned ? "pinned" : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                void togglePin(n);
              }}
              title={n.pinned ? "Kitűzés levétele" : "Kitűzés felülre"}
            >
              <Pin size={14} />
            </button>
          </div>

          {n.body && <p className="keep-card-body">{n.body}</p>}

          {n.checklist.length > 0 && (
            <div className="keep-checklist" onClick={(e) => e.stopPropagation()}>
              <div className="keep-checklist-progress">
                <span>
                  {doneCount}/{n.checklist.length} {isHu ? "kész" : "done"}
                </span>
              </div>
              {n.checklist.map((item) => (
                <label
                  key={item.id}
                  className={`keep-check-item ${item.done ? "done" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={() => void toggleCheckItem(n, item.id)}
                  />
                  <span>{item.text}</span>
                </label>
              ))}
            </div>
          )}

          {n.labels.length > 0 && (
            <div className="keep-labels">
              {n.labels.map((l) => (
                <span key={l} className="keep-chip">
                  {l}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Retroactive inline task adder */}
        {isAddingInline && (
          <div
            className="keep-inline-add"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              autoFocus
              value={inlineTaskText}
              onChange={(e) => setInlineTaskText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void appendTaskToNote(n, inlineTaskText);
                } else if (e.key === "Escape") {
                  setInlineAddNoteId(null);
                  setInlineTaskText("");
                }
              }}
              placeholder={isHu ? "Új feladat ehhez a jegyzethez..." : "New task for this note..."}
            />
            <button
              type="button"
              className="btn-xs primary"
              onClick={() => void appendTaskToNote(n, inlineTaskText)}
            >
              <Plus size={12} />
            </button>
            <button
              type="button"
              className="btn-xs"
              onClick={() => {
                setInlineAddNoteId(null);
                setInlineTaskText("");
              }}
            >
              <X size={12} />
            </button>
          </div>
        )}

        <div className="keep-card-actions" onClick={(e) => e.stopPropagation()}>
          <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              className={`btn-xs ${isAddingInline ? "primary" : ""}`}
              onClick={() => {
                setInlineAddNoteId(isAddingInline ? null : n.id);
                setInlineTaskText("");
              }}
              title={isHu ? "Feladat / pipa hozzáadása ehhez a jegyzethez" : "Add task item"}
            >
              <ListPlus size={12} /> + Feladat
            </button>
            {n.linked_project_id ? (
              <button
                type="button"
                className="btn-xs primary"
                onClick={() => onOpenProjectPass(n.linked_project_id)}
              >
                <FolderKanban size={12} /> ProjectPass ↗
              </button>
            ) : (
              <button
                type="button"
                className="btn-xs"
                onClick={() => openPromoteModal(n)}
                title={isHu ? "Átadás projekt feladatba" : "Send to ProjectPass"}
              >
                <FolderKanban size={12} /> Projektbe
              </button>
            )}
          </div>
          <div style={{ display: "flex", gap: 3, alignItems: "center" }}>
            {KEEP_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`keep-dot-mini ${n.color === c.id ? "active" : ""}`}
                style={{ background: c.dot }}
                title={c.labelHu}
                onClick={() => void cycleColor(n, c.id)}
              />
            ))}
            <button
              type="button"
              className="icon-btn"
              onClick={() => void toggleArchive(n)}
              title={n.archived ? "Visszaállítás" : "Archiválás"}
            >
              <Archive size={13} />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void handleDelete(n.id)}
              title={isHu ? "Törlés" : "Delete"}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="suite-page">
      <div className="suite-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div className="keep-brand-badge">
            <StickyNote size={20} color="#fff" />
          </div>
          <div>
            <h2 style={{ margin: 0 }}>NotesPass</h2>
            <div className="muted-sm">
              {isHu
                ? "Google Keep stílusú jegyzetek és teendőlisták · bármely jegyzethez utólag is adhatsz feladatot"
                : "Google Keep style notes & checklists · add tasks anytime and promote to ProjectPass"}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div className="superapp-search" style={{ minWidth: 220 }}>
            <Search size={14} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isHu ? "Keresés a jegyzeteidben..." : "Search notes..."}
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
            <Archive size={14} /> {showArchived ? "Archívum" : "Aktívak"}
          </button>
          <button type="button" className="icon-btn" onClick={loadAll}>
            <RefreshCw size={15} />
          </button>
        </div>
      </div>

      {/* Centered Google Keep Quick Bar -> Expanded Composer */}
      {!composerExpanded ? (
        <div className="keep-composer-pill" data-color="default">
          <button
            type="button"
            className="keep-composer-pill-main"
            onClick={() => {
              setComposerExpanded(true);
              setShowComposerChecklist(false);
            }}
          >
            {isHu ? "Jegyzet írása..." : "Take a note..."}
          </button>
          <button
            type="button"
            className="icon-btn"
            title={isHu ? "Új feladatlista" : "New list"}
            onClick={() => {
              setComposerExpanded(true);
              setShowComposerChecklist(true);
            }}
          >
            <CheckSquare size={18} />
          </button>
        </div>
      ) : (
        <form
          className="keep-composer keep-composer-centered"
          data-color={composerColor}
          onSubmit={handleCreate}
        >
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              value={composerTitle}
              onChange={(e) => setComposerTitle(e.target.value)}
              placeholder={isHu ? "Cím..." : "Title..."}
              style={{ flex: 1, fontWeight: 700, fontSize: 15, border: "none", background: "transparent" }}
            />
            <button
              type="button"
              className={`icon-btn ${composerPinned ? "pinned" : ""}`}
              onClick={() => setComposerPinned((p) => !p)}
              title="Kitűzés"
            >
              <Pin size={16} />
            </button>
          </div>

          <textarea
            rows={2}
            value={composerBody}
            onChange={(e) => setComposerBody(e.target.value)}
            placeholder={isHu ? "Írj egy jegyzetet, ötletet vagy emlékeztetőt..." : "Write a note..."}
            style={{ border: "none", background: "transparent", resize: "vertical" }}
          />

          {showComposerChecklist && (
            <div className="keep-checklist" style={{ padding: "4px 2px" }}>
              {composerChecklist.map((item) => (
                <div key={item.id} className="keep-check-item">
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={() =>
                      setComposerChecklist((prev) =>
                        prev.map((x) => (x.id === item.id ? { ...x, done: !x.done } : x))
                      )
                    }
                  />
                  <span style={{ flex: 1 }}>{item.text}</span>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() =>
                      setComposerChecklist((prev) => prev.filter((x) => x.id !== item.id))
                    }
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
              <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                <input
                  value={newCheckLine}
                  onChange={(e) => setNewCheckLine(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addComposerCheck();
                    }
                  }}
                  placeholder="+ Új teendő elem... (Enter)"
                  style={{ flex: 1 }}
                />
                <button type="button" className="btn-sm" onClick={addComposerCheck}>
                  <Plus size={13} />
                </button>
              </div>
            </div>
          )}

          <div className="keep-composer-footer">
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              {KEEP_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`keep-dot ${composerColor === c.id ? "active" : ""}`}
                  style={{ background: c.dot }}
                  title={c.labelHu}
                  onClick={() => setComposerColor(c.id)}
                />
              ))}
              <button
                type="button"
                className={`btn-xs ${showComposerChecklist ? "primary" : ""}`}
                onClick={() => setShowComposerChecklist((v) => !v)}
              >
                <CheckSquare size={12} /> {isHu ? "Lista / Feladatok" : "Checklist"}
              </button>
              <input
                value={composerLabels}
                onChange={(e) => setComposerLabels(e.target.value)}
                placeholder={isHu ? "Címkék (pl. ötlet, fontos)" : "Labels..."}
                style={{ width: 170 }}
              />
            </div>

            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="btn-sm"
                onClick={() => setComposerExpanded(false)}
              >
                {isHu ? "Bezárás" : "Close"}
              </button>
              <button type="submit" className="btn-primary">
                <Check size={14} /> {isHu ? "Mentés" : "Save"}
              </button>
            </div>
          </div>
        </form>
      )}

      {loading ? (
        <div className="superapp-empty">Betöltés...</div>
      ) : filtered.length === 0 ? (
        <div className="superapp-empty">
          {isHu
            ? "Itt jelennek meg a NotesPass jegyzeteid. Kattints felülre az íráshoz!"
            : "No notes yet."}
        </div>
      ) : (
        <>
          {pinnedNotes.length > 0 && (
            <section>
              <div className="keep-section-label">KITŰZÖTT</div>
              <div className="keep-masonry">{pinnedNotes.map(renderCard)}</div>
            </section>
          )}
          {otherNotes.length > 0 && (
            <section>
              {pinnedNotes.length > 0 && <div className="keep-section-label">EGYÉB JEGYZETEK</div>}
              <div className="keep-masonry">{otherNotes.map(renderCard)}</div>
            </section>
          )}
        </>
      )}

      {/* Keep Click-to-Edit Modal (with retroactive task builder) */}
      {editingNote && (
        <div className="modal-backdrop" onClick={() => setEditingNote(null)}>
          <div
            className="modal-box keep-modal"
            data-color={editColor}
            style={{ maxWidth: 540 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder={isHu ? "Jegyzet címe" : "Note title"}
                style={{ flex: 1, fontWeight: 700, fontSize: 16 }}
              />
              <button
                type="button"
                className={`icon-btn ${editPinned ? "pinned" : ""}`}
                onClick={() => setEditPinned((p) => !p)}
                title="Kitűzés"
              >
                <Pin size={16} />
              </button>
              <button type="button" className="icon-btn" onClick={() => setEditingNote(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="task-modal-form">
              <textarea
                rows={4}
                value={editBody}
                onChange={(e) => setEditBody(e.target.value)}
                placeholder={isHu ? "Jegyzet tartalma..." : "Note content..."}
              />

              <div className="keep-edit-tasks-box">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: 12.5 }}>
                    <ListPlus size={13} style={{ verticalAlign: "middle" }} />{" "}
                    {isHu ? "Jegyzethez tartozó feladatok / pipa-lista" : "Tasks on this note"}
                  </strong>
                  <span className="muted-sm">{editChecklist.length} elem</span>
                </div>
                {editChecklist.map((item) => (
                  <div key={item.id} className="keep-check-item">
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={() =>
                        setEditChecklist((prev) =>
                          prev.map((x) => (x.id === item.id ? { ...x, done: !x.done } : x))
                        )
                      }
                    />
                    <input
                      value={item.text}
                      onChange={(e) =>
                        setEditChecklist((prev) =>
                          prev.map((x) =>
                            x.id === item.id ? { ...x, text: e.target.value } : x
                          )
                        )
                      }
                      style={{ flex: 1 }}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() =>
                        setEditChecklist((prev) => prev.filter((x) => x.id !== item.id))
                      }
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
                <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                  <input
                    value={editNewCheck}
                    onChange={(e) => setEditNewCheck(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && editNewCheck.trim()) {
                        e.preventDefault();
                        setEditChecklist((prev) => [
                          ...prev,
                          { id: `nc_${Date.now()}`, text: editNewCheck.trim(), done: false },
                        ]);
                        setEditNewCheck("");
                      }
                    }}
                    placeholder={isHu ? "+ Új feladat hozzáadása utólag... (Enter)" : "+ Add task..."}
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => {
                      if (!editNewCheck.trim()) return;
                      setEditChecklist((prev) => [
                        ...prev,
                        { id: `nc_${Date.now()}`, text: editNewCheck.trim(), done: false },
                      ]);
                      setEditNewCheck("");
                    }}
                  >
                    <Plus size={13} /> Hozzáadás
                  </button>
                </div>
              </div>

              <div className="task-meta-grid">
                <label className="task-modal-field">
                  <span>Címkék</span>
                  <input
                    value={editLabels}
                    onChange={(e) => setEditLabels(e.target.value)}
                    placeholder="pl. ötlet, projekt"
                  />
                </label>
                <div className="task-modal-field">
                  <span>Szín</span>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", paddingTop: 6 }}>
                    {KEEP_COLORS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={`keep-dot ${editColor === c.id ? "active" : ""}`}
                        style={{ background: c.dot }}
                        onClick={() => setEditColor(c.id)}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="modal-actions" style={{ justifyContent: "space-between" }}>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() => {
                    const target = editingNote;
                    void saveEditModal().then(() => openPromoteModal(target));
                  }}
                >
                  <FolderKanban size={14} /> Átadás ProjectPass feladatba
                </button>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn-sm" onClick={() => setEditingNote(null)}>
                    Mégse
                  </button>
                  <button type="button" className="btn-primary" onClick={() => void saveEditModal()}>
                    <Check size={14} /> Kész & Mentés
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Promote Note -> ProjectPass Task Modal */}
      {promoteNote && (
        <div className="modal-backdrop" onClick={() => setPromoteNote(null)}>
          <div
            className="modal-box"
            style={{ maxWidth: 460 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h3>Átadás ProjectPass feladatba</h3>
              <button type="button" className="icon-btn" onClick={() => setPromoteNote(null)}>
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handlePromoteSubmit} className="task-modal-form">
              <div className="muted-sm">
                Jegyzet: <strong>{promoteNote.title || "Névtelen jegyzet"}</strong> (
                {promoteNote.checklist.length} feladat-elem átvételre kerül)
              </div>
              <label className="task-modal-field">
                <span>Projekt</span>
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
                  required
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              {selectedPromoteBoards.length > 0 && (
                <label className="task-modal-field">
                  <span>Kanban Board</span>
                  <select
                    value={promoteBoardId}
                    onChange={(e) => {
                      const bid = e.target.value;
                      setPromoteBoardId(bid);
                      const b = selectedPromoteBoards.find((x) => x.id === bid);
                      if (b?.columns?.[0]) setPromoteStatus(b.columns[0].id);
                    }}
                  >
                    {selectedPromoteBoards.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div className="task-meta-grid">
                <label className="task-modal-field">
                  <span>Oszlop / Státusz</span>
                  <select
                    value={promoteStatus}
                    onChange={(e) => setPromoteStatus(e.target.value)}
                  >
                    {(selectedPromoteBoard?.columns || [
                      { id: "todo", name: "Teendő" },
                      { id: "in_progress", name: "Folyamatban" },
                      { id: "done", name: "Kész" },
                    ]).map((col) => (
                      <option key={col.id} value={col.id}>
                        {col.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="task-modal-field">
                  <span>Prioritás</span>
                  <select
                    value={promotePriority}
                    onChange={(e) => setPromotePriority(e.target.value)}
                  >
                    <option value="low">Alacsony</option>
                    <option value="medium">Közepes</option>
                    <option value="high">Magas</option>
                    <option value="urgent">Sürgős</option>
                  </select>
                </label>
              </div>

              <div className="modal-actions">
                <button type="button" className="btn-sm" onClick={() => setPromoteNote(null)}>
                  Mégse
                </button>
                <button type="submit" className="btn-primary" disabled={!promoteProjectId}>
                  <FolderKanban size={14} /> Feladat létrehozása
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

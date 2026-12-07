import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  Bold,
  Check,
  CheckCircle2,
  CheckSquare,
  Code,
  Columns2,
  Edit3,
  ExternalLink,
  Eye,
  FolderKanban,
  Heading1,
  Heading2,
  Italic,
  Link2,
  List,
  ListPlus,
  Loader2,
  Pin,
  Plus,
  Quote,
  RefreshCw,
  Search,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { api, openNoteWindow } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { NoteChecklistItemDto, NoteDto, ProjectDto } from "../types/api";
import { SharedMarkdownPreview } from "../utils/markdown";

interface NotesPassViewProps {
  standaloneNoteId?: string;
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
  standaloneNoteId,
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

  // Keep-style centered expandable composer (with instant autosave)
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [composerTitle, setComposerTitle] = useState("");
  const [composerBody, setComposerBody] = useState("");
  const [composerColor, setComposerColor] = useState("default");
  const [composerPinned, setComposerPinned] = useState(false);
  const [composerLabels, setComposerLabels] = useState("");
  const [showComposerChecklist, setShowComposerChecklist] = useState(false);
  const [composerChecklist, setComposerChecklist] = useState<NoteChecklistItemDto[]>([]);
  const [newCheckLine, setNewCheckLine] = useState("");
  const [composerSaveState, setComposerSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const composerRef = useRef<HTMLFormElement | null>(null);
  const composerNoteIdRef = useRef<string | null>(null);
  const composerLastSnapRef = useRef<string>("");
  const composerTimerRef = useRef<number | null>(null);
  const composerInFlightRef = useRef<Promise<NoteDto | null> | null>(null);
  const composerPendingRef = useRef<boolean>(false);
  const composerDraftRef = useRef<{
    expanded: boolean;
    title: string;
    body: string;
    color: string;
    pinned: boolean;
    labels: string;
    checklist: NoteChecklistItemDto[];
    newCheck: string;
  }>({
    expanded: false,
    title: "",
    body: "",
    color: "default",
    pinned: false,
    labels: "",
    checklist: [],
    newCheck: "",
  });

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
  const [editViewMode, setEditViewMode] = useState<"edit" | "preview" | "split">("edit");
  const [autosaveStatus, setAutosaveStatus] = useState<"idle" | "saving" | "saved" | "error">(
    "idle"
  );
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [backdropNudge, setBackdropNudge] = useState(false);
  const nudgeTimerRef = useRef<number | null>(null);
  const standaloneInitRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastSavedSnapRef = useRef<string>("");
  const autosaveTimerRef = useRef<number | null>(null);
  const editInFlightRef = useRef<Promise<NoteDto | null> | null>(null);
  const editPendingRef = useRef<boolean>(false);
  const latestDraftRef = useRef<{
    id: string;
    title: string;
    body: string;
    color: string;
    pinned: boolean;
    labels: string;
    checklist: NoteChecklistItemDto[];
    newCheck: string;
  } | null>(null);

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

  const notifyNotesChanged = useCallback((noteId: string) => {
    try {
      const bc = new BroadcastChannel("skillpass-notes-sync");
      bc.postMessage({ type: "note-updated", noteId, ts: Date.now() });
      bc.close();
    } catch {
      // BroadcastChannel unavailable
    }
    try {
      window.localStorage.setItem(
        "skillpass_notes_sync_ping",
        `${noteId}:${Date.now()}`
      );
    } catch {
      // ignore storage quota errors
    }
  }, []);

  useEffect(() => {
    if (standaloneNoteId) return;
    let disposed = false;
    const refreshSilently = () => {
      api
        .listNotes()
        .then((nList) => {
          if (!disposed) setNotes(nList);
        })
        .catch(() => {});
    };

    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel("skillpass-notes-sync");
      bc.onmessage = () => refreshSilently();
    } catch {
      // BroadcastChannel unavailable
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === "skillpass_notes_sync_ping") refreshSilently();
    };
    const onFocus = () => refreshSilently();

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    return () => {
      disposed = true;
      try {
        bc?.close();
      } catch {
        // ignore
      }
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
    };
  }, [standaloneNoteId]);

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

  useEffect(() => {
    composerDraftRef.current = {
      expanded: composerExpanded,
      title: composerTitle,
      body: composerBody,
      color: composerColor,
      pinned: composerPinned,
      labels: composerLabels,
      checklist: composerChecklist,
      newCheck: newCheckLine,
    };
  }, [
    composerExpanded,
    composerTitle,
    composerBody,
    composerColor,
    composerPinned,
    composerLabels,
    composerChecklist,
    newCheckLine,
  ]);

  const flushComposerAutosave = useCallback(
    async (includePendingCheck = false): Promise<NoteDto | null> => {
      if (composerInFlightRef.current) {
        composerPendingRef.current = true;
        await composerInFlightRef.current;
      }

      const draft = composerDraftRef.current;
      let pendingList = [...draft.checklist];
      if (includePendingCheck && draft.newCheck.trim()) {
        pendingList = [
          ...pendingList,
          { id: `nc_${Date.now()}`, text: draft.newCheck.trim(), done: false },
        ];
        setComposerChecklist(pendingList);
        setNewCheckLine("");
      }

      const hasContent = Boolean(
        draft.title.trim() || draft.body.trim() || pendingList.length > 0
      );
      const existingId = composerNoteIdRef.current;
      if (!hasContent && !existingId) {
        return null;
      }

      const labelsArr = composerLabels
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const snap = JSON.stringify({
        id: existingId || "",
        title: draft.title,
        body: draft.body,
        color: draft.color,
        pinned: draft.pinned,
        labels: labelsArr,
        checklist: pendingList,
      });
      if (snap === composerLastSnapRef.current) {
        return null;
      }

      const run = (async (): Promise<NoteDto | null> => {
        setComposerSaveState("saving");
        try {
          let saved: NoteDto;
          if (!existingId) {
            saved = await api.createNote({
              title: draft.title.trim(),
              body: draft.body,
              color: draft.color,
              pinned: draft.pinned,
              labels: labelsArr,
              checklist: pendingList,
            });
            composerNoteIdRef.current = saved.id;
            setNotes((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)]);
          } else {
            saved = await api.updateNote(existingId, {
              title: draft.title.trim(),
              body: draft.body,
              color: draft.color,
              pinned: draft.pinned,
              labels: labelsArr,
              checklist: pendingList,
            });
            setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
          }
          composerLastSnapRef.current = JSON.stringify({
            id: saved.id,
            title: draft.title,
            body: draft.body,
            color: draft.color,
            pinned: draft.pinned,
            labels: labelsArr,
            checklist: pendingList,
          });
          setComposerSaveState("saved");
          notifyNotesChanged(saved.id);
          return saved;
        } catch (err) {
          setComposerSaveState("error");
          if (includePendingCheck) {
            onShowToast(String(err));
          }
          return null;
        } finally {
          composerInFlightRef.current = null;
        }
      })();

      composerInFlightRef.current = run;
      const result = await run;
      if (composerPendingRef.current) {
        composerPendingRef.current = false;
        await flushComposerAutosave(false);
      }
      return result;
    },
    [composerLabels, onShowToast]
  );

  // Instant 300ms debounced autosave for quick composer as soon as anything is typed
  useEffect(() => {
    if (!composerExpanded) return;
    const hasContent = Boolean(
      composerTitle.trim() || composerBody.trim() || composerChecklist.length > 0
    );
    if (!hasContent && !composerNoteIdRef.current) return;

    if (composerTimerRef.current !== null) {
      window.clearTimeout(composerTimerRef.current);
    }
    composerTimerRef.current = window.setTimeout(() => {
      composerTimerRef.current = null;
      void flushComposerAutosave(false);
    }, 300);

    return () => {
      if (composerTimerRef.current !== null) {
        window.clearTimeout(composerTimerRef.current);
        composerTimerRef.current = null;
      }
    };
  }, [
    composerExpanded,
    composerTitle,
    composerBody,
    composerColor,
    composerPinned,
    composerLabels,
    composerChecklist,
    flushComposerAutosave,
  ]);

  const closeComposer = useCallback(async () => {
    if (composerTimerRef.current !== null) {
      window.clearTimeout(composerTimerRef.current);
      composerTimerRef.current = null;
    }
    await flushComposerAutosave(true);
    composerNoteIdRef.current = null;
    composerLastSnapRef.current = "";
    composerPendingRef.current = false;
    setComposerTitle("");
    setComposerBody("");
    setComposerColor("default");
    setComposerPinned(false);
    setComposerLabels("");
    setShowComposerChecklist(false);
    setComposerChecklist([]);
    setNewCheckLine("");
    setComposerSaveState("idle");
    setComposerExpanded(false);
  }, [flushComposerAutosave]);

  // Save composer automatically when clicking outside (Google Keep style)
  useEffect(() => {
    if (!composerExpanded) return;
    const onMouseDown = (e: MouseEvent) => {
      const targetEl = e.target as Node | null;
      if (composerRef.current && targetEl && !composerRef.current.contains(targetEl)) {
        void closeComposer();
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [composerExpanded, closeComposer]);

  const handleCreate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await closeComposer();
  };

  const toggleCheckItem = async (note: NoteDto, itemId: string) => {
    const updatedChecklist = note.checklist.map((c) =>
      c.id === itemId ? { ...c, done: !c.done } : c
    );
    try {
      const saved = await api.updateNote(note.id, { checklist: updatedChecklist });
      setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      notifyNotesChanged(saved.id);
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
      notifyNotesChanged(saved.id);
      onShowToast(isHu ? "Feladat hozzáadva a jegyzethez." : "Task added to note.");
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const parseLabelsCsv = (raw: string) =>
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  const makeNoteSnap = (payload: {
    id: string;
    title: string;
    body: string;
    color: string;
    pinned: boolean;
    labels: string[];
    checklist: NoteChecklistItemDto[];
  }) => JSON.stringify(payload);

  useEffect(() => {
    if (!editingNote) {
      latestDraftRef.current = null;
      return;
    }
    latestDraftRef.current = {
      id: editingNote.id,
      title: editTitle,
      body: editBody,
      color: editColor,
      pinned: editPinned,
      labels: editLabels,
      checklist: editChecklist,
      newCheck: editNewCheck,
    };
  }, [editingNote, editTitle, editBody, editColor, editPinned, editLabels, editChecklist, editNewCheck]);

  const flushEditAutosave = useCallback(
    async (includePendingCheck = false): Promise<NoteDto | null> => {
      if (editInFlightRef.current) {
        editPendingRef.current = true;
        await editInFlightRef.current;
      }

      const draft = latestDraftRef.current;
      if (!draft) return null;

      let nextChecklist = draft.checklist;
      if (includePendingCheck && draft.newCheck.trim()) {
        nextChecklist = [
          ...draft.checklist,
          { id: `nc_${Date.now()}`, text: draft.newCheck.trim(), done: false },
        ];
        setEditChecklist(nextChecklist);
        setEditNewCheck("");
      }

      const labelsArr = parseLabelsCsv(draft.labels);
      const snap = makeNoteSnap({
        id: draft.id,
        title: draft.title,
        body: draft.body,
        color: draft.color,
        pinned: draft.pinned,
        labels: labelsArr,
        checklist: nextChecklist,
      });

      if (snap === lastSavedSnapRef.current) {
        return null;
      }

      const run = (async (): Promise<NoteDto | null> => {
        setAutosaveStatus("saving");
        try {
          const saved = await api.updateNote(draft.id, {
            title: draft.title.trim(),
            body: draft.body,
            color: draft.color,
            pinned: draft.pinned,
            labels: labelsArr,
            checklist: nextChecklist,
          });
          lastSavedSnapRef.current = snap;
          setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
          setAutosaveStatus("saved");
          setLastSavedAt(Date.now());
          notifyNotesChanged(saved.id);
          return saved;
        } catch (err) {
          setAutosaveStatus("error");
          if (includePendingCheck) {
            onShowToast(String(err));
          }
          return null;
        } finally {
          editInFlightRef.current = null;
        }
      })();

      editInFlightRef.current = run;
      const result = await run;
      if (editPendingRef.current) {
        editPendingRef.current = false;
        await flushEditAutosave(false);
      }
      return result;
    },
    [onShowToast]
  );

  // Instant 300ms debounced autosave while editing in the popup modal
  useEffect(() => {
    if (!editingNote) return;
    const snap = makeNoteSnap({
      id: editingNote.id,
      title: editTitle,
      body: editBody,
      color: editColor,
      pinned: editPinned,
      labels: parseLabelsCsv(editLabels),
      checklist: editChecklist,
    });
    if (snap === lastSavedSnapRef.current) return;

    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      void flushEditAutosave(false);
    }, 300);

    return () => {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
  }, [
    editingNote,
    editTitle,
    editBody,
    editColor,
    editPinned,
    editLabels,
    editChecklist,
    flushEditAutosave,
  ]);

  // Flush any pending unsaved composer/modal note when switching away from NotesPass
  useEffect(() => {
    return () => {
      if (composerTimerRef.current !== null) {
        window.clearTimeout(composerTimerRef.current);
      }
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
      }
      void flushComposerAutosave(true);
      void flushEditAutosave(true);
    };
  }, [flushComposerAutosave, flushEditAutosave]);

  const openEditModal = useCallback((note: NoteDto) => {
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    setBackdropNudge(false);
    setEditingNote(note);
    setEditTitle(note.title);
    setEditBody(note.body);
    setEditColor(note.color || "default");
    setEditPinned(note.pinned);
    setEditLabels(note.labels.join(", "));
    const clonedList = note.checklist.map((c) => ({ ...c }));
    setEditChecklist(clonedList);
    setEditNewCheck("");
    setEditViewMode("edit");
    setAutosaveStatus("idle");
    setLastSavedAt(note.updated_at_ms || null);
    lastSavedSnapRef.current = makeNoteSnap({
      id: note.id,
      title: note.title,
      body: note.body,
      color: note.color || "default",
      pinned: note.pinned,
      labels: note.labels,
      checklist: clonedList,
    });
    window.setTimeout(() => textareaRef.current?.focus(), 40);
  }, []);

  useEffect(() => {
    if (!standaloneNoteId || standaloneInitRef.current) return;
    const found = notes.find((n) => n.id === standaloneNoteId);
    if (found) {
      standaloneInitRef.current = true;
      openEditModal(found);
    }
  }, [notes, openEditModal, standaloneNoteId]);

  useEffect(() => {
    if (!standaloneNoteId || !editingNote) return;
    const label = editTitle.trim() || (isHu ? "Jegyzet" : "Note");
    document.title = `${label} — NotesPass`;
  }, [editTitle, editingNote, isHu, standaloneNoteId]);

  useEffect(() => {
    return () => {
      if (nudgeTimerRef.current !== null) {
        window.clearTimeout(nudgeTimerRef.current);
      }
    };
  }, []);

  const triggerBackdropNudge = useCallback(() => {
    setBackdropNudge(true);
    if (nudgeTimerRef.current !== null) {
      window.clearTimeout(nudgeTimerRef.current);
    }
    nudgeTimerRef.current = window.setTimeout(() => {
      setBackdropNudge(false);
      nudgeTimerRef.current = null;
    }, 450);
  }, []);

  const closeEditModal = useCallback(
    async (closeWindow = false) => {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      await flushEditAutosave(true);
      if (closeWindow) {
        window.close();
        return;
      }
      setEditingNote(null);
    },
    [flushEditAutosave]
  );

  const handlePopOutNote = useCallback(
    async (note: NoteDto, closeModalFirst = false) => {
      try {
        let titleForWin = note.title;
        if (closeModalFirst) {
          if (autosaveTimerRef.current !== null) {
            window.clearTimeout(autosaveTimerRef.current);
            autosaveTimerRef.current = null;
          }
          const saved = await flushEditAutosave(true);
          titleForWin = (saved?.title ?? editTitle).trim();
          setEditingNote(null);
        }
        await openNoteWindow(
          note.id,
          titleForWin || (isHu ? "Jegyzet" : "Note")
        );
      } catch (err) {
        onShowToast(String(err));
      }
    },
    [editTitle, flushEditAutosave, isHu, onShowToast]
  );

  const applyMarkdown = (prefix: string, suffix = "", placeholder = "") => {
    const el = textareaRef.current;
    if (!el) {
      setEditBody((prev) => `${prev}${prev && !prev.endsWith("\n") ? "\n" : ""}${prefix}${placeholder}${suffix}`);
      return;
    }
    const start = el.selectionStart ?? editBody.length;
    const end = el.selectionEnd ?? editBody.length;
    const selected = editBody.slice(start, end) || placeholder;
    const next = `${editBody.slice(0, start)}${prefix}${selected}${suffix}${editBody.slice(end)}`;
    setEditBody(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const selStart = start + prefix.length;
      const selEnd = selStart + selected.length;
      el.setSelectionRange(selStart, selEnd);
    });
  };

  const togglePin = async (note: NoteDto) => {
    try {
      const saved = await api.updateNote(note.id, { pinned: !note.pinned });
      setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      notifyNotesChanged(saved.id);
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const cycleColor = async (note: NoteDto, colorId: string) => {
    try {
      const saved = await api.updateNote(note.id, { color: colorId });
      setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      notifyNotesChanged(saved.id);
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const toggleArchive = async (note: NoteDto) => {
    try {
      const saved = await api.updateNote(note.id, { archived: !note.archived });
      setNotes((prev) => prev.map((x) => (x.id === saved.id ? saved : x)));
      notifyNotesChanged(saved.id);
    } catch (err) {
      onShowToast(String(err));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteNote(id);
      setNotes((prev) => prev.filter((x) => x.id !== id));
      notifyNotesChanged(id);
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

          {n.body && (
            <div className="keep-card-body keep-card-body-md">
              <SharedMarkdownPreview content={n.body} />
            </div>
          )}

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
              onClick={() => void handlePopOutNote(n, false)}
              title={isHu ? "Megnyitás külön ablakban" : "Open in separate window"}
            >
              <ExternalLink size={13} />
            </button>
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
    <div className={standaloneNoteId ? "keep-standalone-root" : "suite-page"}>
      {!standaloneNoteId && (
        <>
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
          ref={composerRef}
          className="keep-composer keep-composer-centered"
          data-color={composerColor}
          onSubmit={handleCreate}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              void closeComposer();
            }
          }}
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

            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              {composerSaveState === "saving" && (
                <span className="keep-autosave-pill">
                  <Loader2 size={11} className="spin" /> {isHu ? "Mentés..." : "Saving..."}
                </span>
              )}
              {composerSaveState === "saved" && (
                <span className="keep-autosave-pill saved">
                  <CheckCircle2 size={11} /> {isHu ? "Mentve" : "Saved"}
                </span>
              )}
              <button
                type="button"
                className="btn-sm"
                onClick={() => void closeComposer()}
              >
                {isHu ? "Bezárás" : "Close"}
              </button>
              <button type="submit" className="btn-primary">
                <Check size={14} /> {isHu ? "Kész" : "Done"}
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
        </>
      )}

      {standaloneNoteId && !editingNote && (
        <div className="keep-standalone-empty">
          {loading ? (
            <span className="muted-sm">
              <Loader2 size={14} className="spin" style={{ verticalAlign: "middle" }} />{" "}
              {isHu ? "Jegyzet betöltése..." : "Loading note..."}
            </span>
          ) : (
            <>
              <div className="muted-sm">
                {isHu
                  ? "Ez a jegyzet nem található vagy már törölve lett."
                  : "This note was not found or has been deleted."}
              </div>
              <button type="button" className="btn-sm" onClick={() => window.close()}>
                <X size={13} /> {isHu ? "Ablak bezárása" : "Close window"}
              </button>
            </>
          )}
        </div>
      )}

      {/* Keep Click-to-Edit Modal (backdrop-locked) OR Standalone Pop-Out Window */}
      {editingNote &&
        (() => {
          const isStandalone = Boolean(standaloneNoteId);
          const editorInner = (
            <>
            <div className="keep-modal-topbar">
              <div className="keep-mode-switch" role="tablist" aria-label="Nézet">
                <button
                  type="button"
                  role="tab"
                  aria-selected={editViewMode === "edit"}
                  className={`keep-mode-btn ${editViewMode === "edit" ? "active" : ""}`}
                  onClick={() => {
                    setEditViewMode("edit");
                    window.setTimeout(() => textareaRef.current?.focus(), 20);
                  }}
                >
                  <Edit3 size={13} /> {isHu ? "Szerkesztés" : "Edit"}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={editViewMode === "preview"}
                  className={`keep-mode-btn ${editViewMode === "preview" ? "active" : ""}`}
                  onClick={() => setEditViewMode("preview")}
                >
                  <Eye size={13} /> {isHu ? "Megtekintés" : "Preview"}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={editViewMode === "split"}
                  className={`keep-mode-btn ${editViewMode === "split" ? "active" : ""}`}
                  onClick={() => setEditViewMode("split")}
                >
                  <Columns2 size={13} /> {isHu ? "Osztott" : "Split"}
                </button>
              </div>

              <div className="keep-modal-top-actions">
                <span
                  className={`keep-autosave-pill ${autosaveStatus}`}
                  title={
                    lastSavedAt
                      ? new Date(lastSavedAt).toLocaleTimeString()
                      : undefined
                  }
                >
                  {autosaveStatus === "saving" ? (
                    <>
                      <Loader2 size={12} className="spin" /> {isHu ? "Mentés..." : "Saving..."}
                    </>
                  ) : autosaveStatus === "error" ? (
                    <button
                      type="button"
                      className="keep-autosave-retry"
                      onClick={() => void flushEditAutosave(false)}
                    >
                      <AlertCircle size={12} /> {isHu ? "Mentési hiba · Újra" : "Save error · Retry"}
                    </button>
                  ) : (
                    <>
                      <CheckCircle2 size={12} />{" "}
                      {autosaveStatus === "saved"
                        ? isHu
                          ? "Automatikusan mentve"
                          : "Saved automatically"
                        : isHu
                        ? "Automatikus mentés aktív"
                        : "Autosave on"}
                    </>
                  )}
                </span>

                {!isStandalone && editingNote && (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void handlePopOutNote(editingNote, true)}
                    title={
                      isHu
                        ? "Külön ablakba szervezés"
                        : "Pop out to separate window"
                    }
                  >
                    <ExternalLink size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className={`icon-btn ${editPinned ? "pinned" : ""}`}
                  onClick={() => setEditPinned((p) => !p)}
                  title={isHu ? "Kitűzés" : "Pin"}
                >
                  <Pin size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => void closeEditModal(isStandalone)}
                  title={
                    isStandalone
                      ? isHu
                        ? "Ablak bezárása (automatikusan ment)"
                        : "Close window (autosaves)"
                      : isHu
                        ? "Bezárás (automatikusan ment)"
                        : "Close (autosaves)"
                  }
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {editViewMode === "preview" ? (
              editTitle.trim() ? (
                <h2 className="keep-modal-title-preview">{editTitle}</h2>
              ) : null
            ) : (
              <input
                className="keep-modal-title-input"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder={isHu ? "Jegyzet címe..." : "Note title..."}
              />
            )}

            {editViewMode !== "preview" && (
              <div className="keep-md-toolbar">
                <button
                  type="button"
                  className="keep-md-btn"
                  title="Főcím (#)"
                  onClick={() => applyMarkdown("# ", "", isHu ? "Főcím" : "Heading")}
                >
                  <Heading1 size={13} />
                </button>
                <button
                  type="button"
                  className="keep-md-btn"
                  title="Alcím (##)"
                  onClick={() => applyMarkdown("## ", "", isHu ? "Alcím" : "Subheading")}
                >
                  <Heading2 size={13} />
                </button>
                <button
                  type="button"
                  className="keep-md-btn"
                  title="Félkövér (**szöveg**)"
                  onClick={() => applyMarkdown("**", "**", isHu ? "kiemelt" : "bold")}
                >
                  <Bold size={13} />
                </button>
                <button
                  type="button"
                  className="keep-md-btn"
                  title="Dőlt (*szöveg*)"
                  onClick={() => applyMarkdown("*", "*", isHu ? "dőlt" : "italic")}
                >
                  <Italic size={13} />
                </button>
                <button
                  type="button"
                  className="keep-md-btn"
                  title="Lista (- )"
                  onClick={() => applyMarkdown("- ", "", isHu ? "Elem" : "Item")}
                >
                  <List size={13} />
                </button>
                <button
                  type="button"
                  className="keep-md-btn"
                  title="Jelölőlista (- [ ] )"
                  onClick={() => applyMarkdown("- [ ] ", "", isHu ? "Teendő" : "Task")}
                >
                  <CheckSquare size={13} />
                </button>
                <button
                  type="button"
                  className="keep-md-btn"
                  title="Idézet (> )"
                  onClick={() => applyMarkdown("> ", "", isHu ? "Idézet" : "Quote")}
                >
                  <Quote size={13} />
                </button>
                <button
                  type="button"
                  className="keep-md-btn"
                  title="Kód (`kód`)"
                  onClick={() => applyMarkdown("`", "`", "code")}
                >
                  <Code size={13} />
                </button>
                <button
                  type="button"
                  className="keep-md-btn"
                  title="Link ([szöveg](url))"
                  onClick={() => applyMarkdown("[", "](https://)", isHu ? "link" : "link")}
                >
                  <Link2 size={13} />
                </button>
              </div>
            )}

            <div className="keep-modal-canvas">
              {editViewMode === "edit" && (
                <textarea
                  ref={textareaRef}
                  className="keep-modal-editor-textarea"
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Tab") {
                      e.preventDefault();
                      applyMarkdown("  ", "", "");
                    }
                  }}
                  placeholder={
                    isHu
                      ? "Írj szabadon Markdown-ban (# Címsor, **félkövér**, - lista, - [ ] pipa, `kód`)... A mentés automatikus."
                      : "Write freely in Markdown... Autosaves automatically."
                  }
                />
              )}

              {editViewMode === "preview" && (
                <div
                  className="keep-modal-md-preview"
                  onDoubleClick={() => {
                    setEditViewMode("edit");
                    window.setTimeout(() => textareaRef.current?.focus(), 20);
                  }}
                  title={isHu ? "Dupla kattintás a szerkesztéshez" : "Double click to edit"}
                >
                  <SharedMarkdownPreview
                    content={
                      editBody.trim()
                        ? editBody
                        : isHu
                        ? "*Még nincs leírt szöveg — válts Szerkesztés nézetre vagy kattints duplán az íráshoz.*"
                        : "*Empty note — switch to Edit or double-click to write.*"
                    }
                  />
                </div>
              )}

              {editViewMode === "split" && (
                <div className="keep-modal-split-grid">
                  <textarea
                    ref={textareaRef}
                    className="keep-modal-editor-textarea"
                    value={editBody}
                    onChange={(e) => setEditBody(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Tab") {
                        e.preventDefault();
                        applyMarkdown("  ", "", "");
                      }
                    }}
                    placeholder={
                      isHu
                        ? "Markdown forrás (# Címsor, **kiemelt**, - lista)..."
                        : "Markdown source..."
                    }
                  />
                  <div className="keep-modal-md-preview keep-modal-split-preview">
                    <SharedMarkdownPreview
                      content={
                        editBody.trim()
                          ? editBody
                          : isHu
                          ? "*Élő Markdown előnézet...*"
                          : "*Live Markdown preview...*"
                      }
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="keep-modal-divider" />

            <div className="keep-edit-tasks-box subtle">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: 12, color: "var(--muted)" }}>
                  <ListPlus size={12} style={{ verticalAlign: "middle" }} />{" "}
                  {isHu ? "Jegyzethez tartozó feladatok" : "Tasks on this note"}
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
                    className="keep-modal-inline-input"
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
              <div style={{ display: "flex", gap: 6, marginTop: 2 }}>
                <input
                  className="keep-modal-inline-input"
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
                  placeholder={isHu ? "+ Új feladat hozzáadása... (Enter)" : "+ Add task..."}
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="btn-xs"
                  onClick={() => {
                    if (!editNewCheck.trim()) return;
                    setEditChecklist((prev) => [
                      ...prev,
                      { id: `nc_${Date.now()}`, text: editNewCheck.trim(), done: false },
                    ]);
                    setEditNewCheck("");
                  }}
                >
                  <Plus size={12} />
                </button>
              </div>
            </div>

            <div className="keep-modal-meta-row">
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", flex: 1 }}>
                <input
                  className="keep-modal-inline-input keep-modal-labels-input"
                  value={editLabels}
                  onChange={(e) => setEditLabels(e.target.value)}
                  placeholder={isHu ? "# Címkék (vesszővel)..." : "# Labels..."}
                />
                <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
                  {KEEP_COLORS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`keep-dot ${editColor === c.id ? "active" : ""}`}
                      style={{ background: c.dot }}
                      title={c.labelHu}
                      onClick={() => setEditColor(c.id)}
                    />
                  ))}
                </div>
              </div>

              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                {!isStandalone && backdropNudge && (
                  <span className="keep-nudge-hint">
                    {isHu
                      ? "Véletlen bezárás védve · Használd a Kész / X gombot"
                      : "Click-out protected · Use Done / X"}
                  </span>
                )}
                {!isStandalone && (
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={async () => {
                      const target = editingNote;
                      const saved = await flushEditAutosave(true);
                      setEditingNote(null);
                      openPromoteModal(saved || target);
                    }}
                  >
                    <FolderKanban size={13} /> {isHu ? "Projektbe" : "To Project"}
                  </button>
                )}
                <button
                  type="button"
                  className={`btn-primary btn-sm keep-modal-close-done ${
                    backdropNudge ? "pulse" : ""
                  }`}
                  onClick={() => void closeEditModal(isStandalone)}
                >
                  <Check size={13} />{" "}
                  {isStandalone
                    ? isHu
                      ? "Ablak bezárása"
                      : "Close window"
                    : isHu
                      ? "Kész"
                      : "Done"}
                </button>
              </div>
            </div>
            </>
          );

          if (isStandalone) {
            return (
              <div className="keep-standalone-shell" data-color={editColor}>
                {editorInner}
              </div>
            );
          }

          return (
            <div className="modal-backdrop" onClick={triggerBackdropNudge}>
              <div
                className={`modal-box keep-modal ${
                  editViewMode === "split" ? "keep-modal-split" : ""
                } ${backdropNudge ? "keep-modal-nudge" : ""}`}
                data-color={editColor}
                onClick={(e) => e.stopPropagation()}
              >
                {editorInner}
              </div>
            </div>
          );
        })()}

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

import React, { useCallback, useEffect, useState } from "react";
import { Moon, Shield, Sun } from "lucide-react";
import { api, subscribeTransferEvents } from "./api/client";
import { FilePane, type PaneTab } from "./components/FilePane";
import { QuickView } from "./components/QuickView";
import { TransferBar } from "./components/TransferBar";
import type {
  ConflictPolicy,
  FileEntry,
  PreviewPayload,
  TransferJob,
  TransferMode,
  VolumeInfo,
} from "./types/api";

interface PaneState {
  tabs: PaneTab[];
  activeTabId: string;
  entries: FileEntry[];
  parentUri?: string | null;
  loading: boolean;
  error?: string | null;
  cursor: number;
  selected: Set<string>;
}

function emptyPane(initialUri: string): PaneState {
  return {
    tabs: [{ id: "tab-1", title: "Kezdő", uri: initialUri }],
    activeTabId: "tab-1",
    entries: [],
    parentUri: null,
    loading: false,
    error: null,
    cursor: 0,
    selected: new Set(),
  };
}

function tabTitleFromUri(uri: string): string {
  const clean = uri.replace(/\/+$/, "");
  const last = clean.split("/").pop() || clean;
  return last.length > 18 ? last.slice(0, 17) + "…" : last || "/";
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [volumes, setVolumes] = useState<VolumeInfo[]>([]);
  const [activeSide, setActiveSide] = useState<"left" | "right">("left");
  const [left, setLeft] = useState<PaneState>(() => emptyPane("local:///"));
  const [right, setRight] = useState<PaneState>(() => emptyPane("local:///"));
  const [jobs, setJobs] = useState<TransferJob[]>([]);
  const [quickOpen, setQuickOpen] = useState(false);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [transferModal, setTransferModal] = useState<{
    mode: TransferMode;
    sources: string[];
    destDir: string;
    verify: boolean;
    conflict: ConflictPolicy;
  } | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const loadDir = useCallback(
    async (side: "left" | "right", uri: string) => {
      const setter = side === "left" ? setLeft : setRight;
      setter((prev) => ({
        ...prev,
        loading: true,
        error: null,
        tabs: prev.tabs.map((t) =>
          t.id === prev.activeTabId
            ? { ...t, uri, title: tabTitleFromUri(uri) }
            : t
        ),
      }));

      try {
        const res = await api.listDir(uri);
        setter((prev) => ({
          ...prev,
          entries: res.entries,
          parentUri: res.parent_uri,
          loading: false,
          cursor: 0,
          selected: new Set(),
          tabs: prev.tabs.map((t) =>
            t.id === prev.activeTabId
              ? { ...t, uri: res.uri, title: tabTitleFromUri(res.uri) }
              : t
          ),
        }));
      } catch (e) {
        setter((prev) => ({
          ...prev,
          loading: false,
          error: e instanceof Error ? e.message : String(e),
        }));
      }
    },
    []
  );

  // Initial volumes, directories, transfers, and WebSocket stream
  useEffect(() => {
    let cleanupWs: (() => void) | undefined;
    (async () => {
      try {
        const vols = await api.listVolumes();
        setVolumes(vols);
        const startUri = vols[0]?.uri || "local:///";
        const secondUri = vols[1]?.uri || startUri;
        await Promise.all([loadDir("left", startUri), loadDir("right", secondUri)]);
        const existingJobs = await api.listTransfers();
        setJobs(existingJobs);
        cleanupWs = await subscribeTransferEvents((ev) => {
          if (ev.type === "job_updated") {
            setJobs((prev) => {
              const idx = prev.findIndex((j) => j.id === ev.job.id);
              if (idx >= 0) {
                const next = [...prev];
                next[idx] = ev.job;
                return next;
              }
              return [ev.job, ...prev];
            });
            if (
              ev.job.status === "completed" ||
              ev.job.status === "completed_with_errors"
            ) {
              // Refresh both panes when a job completes
              setLeft((l) => {
                const u = l.tabs.find((t) => t.id === l.activeTabId)?.uri;
                if (u) loadDir("left", u);
                return l;
              });
              setRight((r) => {
                const u = r.tabs.find((t) => t.id === r.activeTabId)?.uri;
                if (u) loadDir("right", u);
                return r;
              });
            }
          }
        });
      } catch (e) {
        console.error("Bootstrap error:", e);
      }
    })();

    return () => {
      cleanupWs?.();
    };
  }, [loadDir]);

  const activePane = activeSide === "left" ? left : right;
  const oppositePane = activeSide === "left" ? right : left;
  const activeUri =
    activePane.tabs.find((t) => t.id === activePane.activeTabId)?.uri || "local:///";
  const oppositeUri =
    oppositePane.tabs.find((t) => t.id === oppositePane.activeTabId)?.uri || "local:///";

  const selectedOrCursorUris = useCallback((): string[] => {
    if (activePane.selected.size > 0) {
      return Array.from(activePane.selected);
    }
    const item = activePane.entries[activePane.cursor];
    return item ? [item.uri] : [];
  }, [activePane]);

  const handleOpenPreview = useCallback(async () => {
    const item = activePane.entries[activePane.cursor];
    if (!item) return;
    setQuickOpen(true);
    setPreviewLoading(true);
    try {
      const p = await api.preview(item.uri);
      setPreview(p);
    } catch {
      setPreview(null);
    } finally {
      setPreviewLoading(false);
    }
  }, [activePane]);

  const handleOpenTransfer = useCallback(
    (mode: TransferMode) => {
      const uris = selectedOrCursorUris();
      if (uris.length === 0) return;
      setTransferModal({
        mode,
        sources: uris,
        destDir: oppositeUri,
        verify: true,
        conflict: "overwrite_newer",
      });
    },
    [oppositeUri, selectedOrCursorUris]
  );

  const handleMkdir = useCallback(async () => {
    const name = window.prompt("Új mappa neve:");
    if (!name || !name.trim()) return;
    await api.mkdir(activeUri, name.trim());
    await loadDir(activeSide, activeUri);
  }, [activeSide, activeUri, loadDir]);

  const handleDelete = useCallback(async () => {
    const uris = selectedOrCursorUris();
    if (uris.length === 0) return;
    if (!window.confirm(`Biztosan törlöd a kijelölt ${uris.length} elemet?`)) {
      return;
    }
    await api.deleteUris(uris);
    await loadDir(activeSide, activeUri);
  }, [activeSide, activeUri, loadDir, selectedOrCursorUris]);

  const handlePackZip = useCallback(async () => {
    const uris = selectedOrCursorUris();
    if (uris.length === 0) return;
    const defaultName = `archive-${new Date().toISOString().slice(0, 10)}.zip`;
    const zipName = window.prompt("ZIP fájl neve a túloldali panelben:", defaultName);
    if (!zipName || !zipName.trim()) return;
    const destZip = oppositeUri.replace(/\/+$/, "") + "/" + zipName.trim();
    await api.packZip(uris, destZip);
    await loadDir(activeSide === "left" ? "right" : "left", oppositeUri);
  }, [activeSide, loadDir, oppositeUri, selectedOrCursorUris]);

  // Global Commander Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return;
      }

      if (e.key === "Tab") {
        e.preventDefault();
        setActiveSide((s) => (s === "left" ? "right" : "left"));
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const setter = activeSide === "left" ? setLeft : setRight;
        setter((p) => ({
          ...p,
          cursor: Math.min(Math.max(0, p.entries.length - 1), p.cursor + 1),
        }));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const setter = activeSide === "left" ? setLeft : setRight;
        setter((p) => ({ ...p, cursor: Math.max(0, p.cursor - 1) }));
      } else if (e.key === " ") {
        e.preventDefault();
        const entry = activePane.entries[activePane.cursor];
        if (!entry) return;
        const setter = activeSide === "left" ? setLeft : setRight;
        setter((p) => {
          const next = new Set(p.selected);
          if (next.has(entry.uri)) next.delete(entry.uri);
          else next.add(entry.uri);
          return {
            ...p,
            selected: next,
            cursor: Math.min(Math.max(0, p.entries.length - 1), p.cursor + 1),
          };
        });
      } else if (e.key === "Enter") {
        const entry = activePane.entries[activePane.cursor];
        if (!entry) return;
        if (entry.is_dir) {
          loadDir(activeSide, entry.uri);
        } else if (entry.is_archive) {
          const norm = entry.path.replace(/\\/g, "/");
          loadDir(activeSide, `archive://${norm}!/`);
        }
      } else if (e.key === "Backspace") {
        if (activePane.parentUri) {
          e.preventDefault();
          loadDir(activeSide, activePane.parentUri);
        }
      } else if (e.key === "F3" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "q")) {
        e.preventDefault();
        handleOpenPreview();
      } else if (e.key === "F5" && e.altKey) {
        e.preventDefault();
        handlePackZip();
      } else if (e.key === "F5") {
        e.preventDefault();
        handleOpenTransfer("copy");
      } else if (e.key === "F6") {
        e.preventDefault();
        handleOpenTransfer("move");
      } else if (e.key === "F7") {
        e.preventDefault();
        handleMkdir();
      } else if (e.key === "F8") {
        e.preventDefault();
        handleDelete();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r") {
        e.preventDefault();
        loadDir(activeSide, activeUri);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activePane,
    activeSide,
    activeUri,
    handleDelete,
    handleMkdir,
    handleOpenPreview,
    handleOpenTransfer,
    handlePackZip,
    loadDir,
  ]);

  const makeTabHandlers = (side: "left" | "right", state: PaneState) => {
    const setter = side === "left" ? setLeft : setRight;
    return {
      onSelectTab: (tabId: string) => {
        const found = state.tabs.find((t) => t.id === tabId);
        setter((p) => ({ ...p, activeTabId: tabId }));
        if (found) loadDir(side, found.uri);
      },
      onNewTab: () => {
        const cur =
          state.tabs.find((t) => t.id === state.activeTabId)?.uri || "local:///";
        const id = `tab-${Date.now()}`;
        setter((p) => ({
          ...p,
          tabs: [...p.tabs, { id, title: tabTitleFromUri(cur), uri: cur }],
          activeTabId: id,
        }));
      },
      onCloseTab: (tabId: string) => {
        setter((p) => {
          const remaining = p.tabs.filter((t) => t.id !== tabId);
          const nextActive =
            p.activeTabId === tabId ? remaining[0]?.id || "tab-1" : p.activeTabId;
          const nextUri = remaining.find((t) => t.id === nextActive)?.uri;
          if (nextUri) loadDir(side, nextUri);
          return { ...p, tabs: remaining, activeTabId: nextActive };
        });
      },
      onCursorChange: (idx: number) => setter((p) => ({ ...p, cursor: idx })),
      onToggleSelect: (uri: string) =>
        setter((p) => {
          const next = new Set(p.selected);
          if (next.has(uri)) next.delete(uri);
          else next.add(uri);
          return { ...p, selected: next };
        }),
    };
  };

  const leftHandlers = makeTabHandlers("left", left);
  const rightHandlers = makeTabHandlers("right", right);

  return (
    <div className="app-shell">
      {/* Top Toolbar */}
      <header className="app-topbar">
        <div className="app-brand">
          <Shield size={18} className="brand-ico" />
          <strong>FilePass 2.0 Commander</strong>
          <span className="pill-badge">SkillPass.ID</span>
          <span className="pill-badge muted">Phase 1 MVP · TeraCopy + VFS</span>
        </div>

        <div className="app-topbar-actions">
          <button
            className="btn-sm"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? <Sun size={13} /> : <Moon size={13} />}
            <span>{theme === "dark" ? "Világos" : "Sötét"}</span>
          </button>
        </div>
      </header>

      {/* Dual-Pane Workspace + Optional Quick View */}
      <main className="commander-main">
        <FilePane
          side="left"
          active={activeSide === "left"}
          onActivate={() => setActiveSide("left")}
          volumes={volumes}
          tabs={left.tabs}
          activeTabId={left.activeTabId}
          currentUri={
            left.tabs.find((t) => t.id === left.activeTabId)?.uri || "local:///"
          }
          parentUri={left.parentUri}
          entries={left.entries}
          loading={left.loading}
          error={left.error}
          cursorIndex={left.cursor}
          selectedUris={left.selected}
          onNavigate={(u) => loadDir("left", u)}
          onRefresh={() =>
            loadDir(
              "left",
              left.tabs.find((t) => t.id === left.activeTabId)?.uri || "local:///"
            )
          }
          onDropFromOtherPane={(sources, destDir) =>
            setTransferModal({
              mode: "copy",
              sources,
              destDir,
              verify: true,
              conflict: "overwrite_newer",
            })
          }
          {...leftHandlers}
        />

        <FilePane
          side="right"
          active={activeSide === "right"}
          onActivate={() => setActiveSide("right")}
          volumes={volumes}
          tabs={right.tabs}
          activeTabId={right.activeTabId}
          currentUri={
            right.tabs.find((t) => t.id === right.activeTabId)?.uri || "local:///"
          }
          parentUri={right.parentUri}
          entries={right.entries}
          loading={right.loading}
          error={right.error}
          cursorIndex={right.cursor}
          selectedUris={right.selected}
          onNavigate={(u) => loadDir("right", u)}
          onRefresh={() =>
            loadDir(
              "right",
              right.tabs.find((t) => t.id === right.activeTabId)?.uri || "local:///"
            )
          }
          onDropFromOtherPane={(sources, destDir) =>
            setTransferModal({
              mode: "copy",
              sources,
              destDir,
              verify: true,
              conflict: "overwrite_newer",
            })
          }
          {...rightHandlers}
        />

        {quickOpen && (
          <QuickView
            preview={preview}
            loading={previewLoading}
            onClose={() => setQuickOpen(false)}
          />
        )}
      </main>

      {/* TeraCopy-Style Transfer Bar */}
      <TransferBar
        jobs={jobs}
        onPause={(id) => api.pauseTransfer(id)}
        onResume={(id) => api.resumeTransfer(id)}
        onCancel={(id) => api.cancelTransfer(id)}
        onRetryFailed={(id) => api.retryFailed(id)}
      />

      {/* Classic Midnight/Total Commander Bottom F-Key Bar */}
      <footer className="fkey-bar">
        <button onClick={handleOpenPreview}>
          <kbd>F3</kbd> Megnéz
        </button>
        <button onClick={() => handleOpenTransfer("copy")}>
          <kbd>F5</kbd> Másolás
        </button>
        <button onClick={() => handleOpenTransfer("move")}>
          <kbd>F6</kbd> Áthelyezés
        </button>
        <button onClick={handleMkdir}>
          <kbd>F7</kbd> Új mappa
        </button>
        <button onClick={handleDelete}>
          <kbd>F8</kbd> Törlés
        </button>
        <button onClick={handlePackZip}>
          <kbd>Alt+F5</kbd> ZIP csomagolás
        </button>
      </footer>

      {/* TeraCopy Copy/Move Confirmation Modal */}
      {transferModal && (
        <div
          className="modal-backdrop"
          onClick={() => setTransferModal(null)}
        >
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <h3>
              {transferModal.mode === "move"
                ? "Áthelyezés a másik panelbe"
                : "Másolás a másik panelbe (TeraCopy motor)"}
            </h3>
            <p className="modal-sub">
              {transferModal.sources.length} kijelölt forrás →{" "}
              <code>{transferModal.destDir}</code>
            </p>

            <label className="modal-check">
              <input
                type="checkbox"
                checked={transferModal.verify}
                onChange={(e) =>
                  setTransferModal({ ...transferModal, verify: e.target.checked })
                }
              />
              <span>Utólagos BLAKE3 visszaolvasásos ellenőrzés (Verify after copy)</span>
            </label>

            <label className="modal-field">
              <span>Ütközéskezelés:</span>
              <select
                value={transferModal.conflict}
                onChange={(e) =>
                  setTransferModal({
                    ...transferModal,
                    conflict: e.target.value as ConflictPolicy,
                  })
                }
              >
                <option value="overwrite_newer">Csak ha újabb / eltérő méret</option>
                <option value="overwrite">Mindig felülír</option>
                <option value="skip">Meglévők átugrása</option>
                <option value="rename">Automatikus átnevezés (1)</option>
              </select>
            </label>

            <div className="modal-actions">
              <button className="btn-sm" onClick={() => setTransferModal(null)}>
                Mégse
              </button>
              <button
                className="btn-sm primary"
                onClick={async () => {
                  const req = transferModal;
                  setTransferModal(null);
                  const job = await api.createTransfer({
                    sources: req.sources,
                    dest_dir: req.destDir,
                    mode: req.mode,
                    verify_after_copy: req.verify,
                    conflict_policy: req.conflict,
                  });
                  setJobs((prev) => [job, ...prev]);
                }}
              >
                Indítás
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Copy,
  FileDiff,
  FolderGit2,
  GitCompare,
  Layers,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type {
  CompareMode,
  DirCompareItem,
  DirCompareResponse,
  DuplicateScanResponse,
  FileDiffResponse,
} from "../types/api";
import { fmtBytes } from "./FilePane";

interface CompareModalProps {
  leftUri: string;
  rightUri: string;
  leftSelected: string[];
  rightSelected: string[];
  showHidden: boolean;
  onClose: () => void;
  onRefreshBoth: () => void;
}

type CompareTab = "dirs" | "files" | "duplicates";

export const CompareModal: React.FC<CompareModalProps> = ({
  leftUri,
  rightUri,
  leftSelected,
  rightSelected,
  showHidden,
  onClose,
  onRefreshBoth,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";
  const defaultTab: CompareTab =
    leftSelected.length === 1 && rightSelected.length === 1 ? "files" : "dirs";
  const [tab, setTab] = useState<CompareTab>(defaultTab);

  // Dir Compare state
  const [mode, setMode] = useState<CompareMode>("metadata");
  const [recursive, setRecursive] = useState(true);
  const [dirFilter, setDirFilter] = useState<"all" | "diff" | "equal">("diff");
  const [dirRes, setDirRes] = useState<DirCompareResponse | null>(null);
  const [syncSet, setSyncSet] = useState<Set<string>>(new Set());

  // File Diff state
  const [leftFileUri, setLeftFileUri] = useState(leftSelected[0] || "");
  const [rightFileUri, setRightFileUri] = useState(rightSelected[0] || "");
  const [forceHex, setForceHex] = useState(false);
  const [fileDiff, setFileDiff] = useState<FileDiffResponse | null>(null);

  // Duplicates state
  const [dupRes, setDupRes] = useState<DuplicateScanResponse | null>(null);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const runDirCompare = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api.opsCompareDirs({
        left_uri: leftUri,
        right_uri: rightUri,
        mode,
        recursive,
        show_hidden: showHidden,
      });
      setDirRes(res);
      const candidates = new Set<string>();
      for (const it of res.items) {
        if (!it.is_dir && (it.status === "only_left" || it.status === "newer_left")) {
          candidates.add(it.rel_path);
        }
      }
      setSyncSet(candidates);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [leftUri, rightUri, mode, recursive, showHidden]);

  const runFileDiff = useCallback(async () => {
    if (!leftFileUri || !rightFileUri) return;
    setBusy(true);
    setErr(null);
    try {
      setFileDiff(
        await api.opsCompareFiles({
          left_uri: leftFileUri,
          right_uri: rightFileUri,
          force_hex: forceHex,
        })
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [leftFileUri, rightFileUri, forceHex]);

  const runDupScan = async () => {
    setBusy(true);
    setErr(null);
    try {
      setDupRes(
        await api.opsCompareDuplicates({
          root_uri: leftUri,
          min_size: 1,
          show_hidden: showHidden,
        })
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (tab === "dirs" && !dirRes) runDirCompare();
    if (tab === "files" && leftFileUri && rightFileUri) runFileDiff();
  }, [tab, dirRes, runDirCompare, leftFileUri, rightFileUri, runFileDiff]);

  const handleSyncSelectedLeftToRight = async () => {
    if (!dirRes) return;
    const sources = dirRes.items
      .filter((it) => !it.is_dir && syncSet.has(it.rel_path) && it.left_uri && it.status !== "only_right")
      .map((it) => it.left_uri!);
    if (sources.length === 0) return;
    setBusy(true);
    setErr(null);
    try {
      await api.createTransfer({
        sources,
        dest_dir: rightUri,
        mode: "copy",
        verify_after_copy: true,
        conflict_policy: "overwrite_newer",
      });
      setMsg(
        isHu
          ? `Szinkron elindítva: ${sources.length} fájl átvitele a SafeCopy motorral.`
          : `Started verified SafeCopy sync for ${sources.length} files.`
      );
      onRefreshBoth();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const visibleDirItems: DirCompareItem[] = (dirRes?.items ?? []).filter((it) => {
    if (dirFilter === "diff") return it.status !== "equal";
    if (dirFilter === "equal") return it.status === "equal";
    return true;
  });

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="modal-box modal-xl" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <GitCompare size={18} />
            <h3 style={{ margin: 0 }}>
              {isHu ? "Összehasonlító, Diff & Duplikátum-kereső" : "Compare, Diff & Duplicate Finder"}
            </h3>
          </div>
          <button className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="settings-tabs" style={{ marginTop: 10 }}>
          <button className={tab === "dirs" ? "active" : ""} onClick={() => setTab("dirs")}>
            <FolderGit2 size={13} /> {isHu ? "Könyvtár-összehasonlítás" : "Compare Dirs"}
          </button>
          <button className={tab === "files" ? "active" : ""} onClick={() => setTab("files")}>
            <FileDiff size={13} /> {isHu ? "Fájl Diff / Hex" : "File Diff / Hex"}
          </button>
          <button className={tab === "duplicates" ? "active" : ""} onClick={() => setTab("duplicates")}>
            <Layers size={13} /> {isHu ? "Duplikátumok (BLAKE3)" : "Duplicates (BLAKE3)"}
          </button>
        </div>

        {err && <div className="viewer-warn" style={{ marginBottom: 8 }}>{err}</div>}
        {msg && <div className="dict-status" style={{ marginBottom: 8 }}>{msg}</div>}

        {tab === "dirs" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, minHeight: 0 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select
                className="lang-select"
                value={mode}
                onChange={(e) => setMode(e.target.value as CompareMode)}
              >
                <option value="metadata">{isHu ? "Gyors (Méret + Dátum)" : "Fast (Size + Date)"}</option>
                <option value="blake3">BLAKE3 Hash</option>
                <option value="byte_exact">{isHu ? "Byte-pontos" : "Byte-Exact"}</option>
              </select>
              <label className="modal-check" style={{ margin: 0 }}>
                <input
                  type="checkbox"
                  checked={recursive}
                  onChange={(e) => setRecursive(e.target.checked)}
                />
                <span>{isHu ? "Alkönyvtárakkal" : "Recursive"}</span>
              </label>
              <button className="btn-sm primary" disabled={busy} onClick={runDirCompare}>
                {isHu ? "Összehasonlítás" : "Compare"}
              </button>
              <div style={{ flex: 1 }} />
              {dirRes && (
                <>
                  <button className={`btn-sm ${dirFilter === "diff" ? "primary" : ""}`} onClick={() => setDirFilter("diff")}>
                    Eltérő ({dirRes.summary.only_left + dirRes.summary.only_right + dirRes.summary.different})
                  </button>
                  <button className={`btn-sm ${dirFilter === "equal" ? "primary" : ""}`} onClick={() => setDirFilter("equal")}>
                    Azonos ({dirRes.summary.equal})
                  </button>
                  <button className={`btn-sm ${dirFilter === "all" ? "primary" : ""}`} onClick={() => setDirFilter("all")}>
                    Mind ({dirRes.items.length})
                  </button>
                </>
              )}
            </div>

            <div className="sync-table-wrap" style={{ maxHeight: 330, overflowY: "auto" }}>
              <table className="sync-table">
                <thead>
                  <tr>
                    <th style={{ width: 28 }}>✓</th>
                    <th>{isHu ? "Relatív útvonal" : "Relative Path"}</th>
                    <th>{isHu ? "Bal" : "Left"}</th>
                    <th>{isHu ? "Állapot" : "Status"}</th>
                    <th>{isHu ? "Jobb" : "Right"}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {visibleDirItems.slice(0, 300).map((it) => (
                    <tr key={it.rel_path}>
                      <td>
                        {!it.is_dir && it.status !== "equal" && (
                          <input
                            type="checkbox"
                            checked={syncSet.has(it.rel_path)}
                            onChange={() => {
                              setSyncSet((prev) => {
                                const next = new Set(prev);
                                if (next.has(it.rel_path)) next.delete(it.rel_path);
                                else next.add(it.rel_path);
                                return next;
                              });
                            }}
                          />
                        )}
                      </td>
                      <td><code>{it.rel_path}</code></td>
                      <td className="mono-num">
                        {it.left_size !== null && it.left_size !== undefined
                          ? fmtBytes(it.left_size)
                          : "—"}
                      </td>
                      <td>
                        <span className={`pill-badge ${it.status === "equal" ? "" : "warn"}`}>
                          {it.status}
                        </span>
                      </td>
                      <td className="mono-num">
                        {it.right_size !== null && it.right_size !== undefined
                          ? fmtBytes(it.right_size)
                          : "—"}
                      </td>
                      <td>
                        {!it.is_dir && it.left_uri && it.right_uri && it.status !== "only_left" && it.status !== "only_right" && (
                          <button
                            className="btn-sm"
                            onClick={() => {
                              setLeftFileUri(it.left_uri!);
                              setRightFileUri(it.right_uri!);
                              setTab("files");
                            }}
                          >
                            Diff
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="modal-actions">
              <button className="btn-sm" onClick={onClose}>
                {isHu ? "Bezárás" : "Close"}
              </button>
              <button
                className="btn-sm primary"
                disabled={busy || syncSet.size === 0}
                onClick={handleSyncSelectedLeftToRight}
              >
                <Copy size={13} />
                <ArrowRight size={13} />
                <span>
                  {isHu
                    ? `Kijelöltek másolása Bal → Jobb (${syncSet.size})`
                    : `Sync Selected Left → Right (${syncSet.size})`}
                </span>
              </button>
            </div>
          </div>
        )}

        {tab === "files" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <input
                className="path-input"
                placeholder="Bal fájl URI (local://...)"
                value={leftFileUri}
                onChange={(e) => setLeftFileUri(e.target.value)}
              />
              <input
                className="path-input"
                placeholder="Jobb fájl URI (local://...)"
                value={rightFileUri}
                onChange={(e) => setRightFileUri(e.target.value)}
              />
              <label className="modal-check" style={{ margin: 0 }}>
                <input
                  type="checkbox"
                  checked={forceHex}
                  onChange={(e) => setForceHex(e.target.checked)}
                />
                <span>Hex Diff</span>
              </label>
              <button className="btn-sm primary" disabled={busy} onClick={runFileDiff}>
                Diff
              </button>
            </div>

            {fileDiff && (
              <>
                <div className="dict-ref">
                  {fileDiff.left_name} ({fmtBytes(fileDiff.left_size)}) vs {fileDiff.right_name} (
                  {fmtBytes(fileDiff.right_size)}) ·{" "}
                  <strong>{fileDiff.identical ? "✅ Azonos BLAKE3" : "⚠️ Eltérő tartalom"}</strong>
                </div>

                {fileDiff.is_binary ? (
                  <div className="sync-table-wrap" style={{ maxHeight: 340, overflowY: "auto" }}>
                    <table className="sync-table">
                      <thead>
                        <tr>
                          <th>Offset</th>
                          <th>{fileDiff.left_name}</th>
                          <th>{fileDiff.right_name}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fileDiff.hex_rows.map((r) => (
                          <tr key={r.offset} className={r.differs ? "diff-row-del" : ""}>
                            <td className="mono-num">0x{r.offset.toString(16).padStart(4, "0")}</td>
                            <td><code>{r.left_hex}</code></td>
                            <td><code>{r.right_hex}</code></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="diff-code-box">
                    {fileDiff.text_lines.map((ln, idx) => (
                      <div key={idx} className={`diff-line diff-${ln.kind}`}>
                        <span className="diff-ln">{ln.left_line ?? ""}</span>
                        <span className="diff-ln">{ln.right_line ?? ""}</span>
                        <span className="diff-sign">
                          {ln.kind === "add" ? "+" : ln.kind === "del" ? "-" : " "}
                        </span>
                        <span className="diff-txt">{ln.text}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {tab === "duplicates" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span className="dict-ref" style={{ flex: 1 }}>
                {isHu ? "Célmappa:" : "Target:"} <code>{leftUri}</code>
              </span>
              <button className="btn-sm primary" disabled={busy} onClick={runDupScan}>
                {isHu ? "Duplikátumok keresése" : "Scan Duplicates"}
              </button>
            </div>

            {dupRes && (
              <>
                <div className="dict-ref">
                  {dupRes.scanned_files} fájl átvizsgálva · {dupRes.total_groups} ismétlődő csoport ·
                  Visszanyerhető hely: <strong>{fmtBytes(dupRes.total_wasted_bytes)}</strong>
                </div>
                <div className="vault-list" style={{ maxHeight: 330, overflowY: "auto" }}>
                  {dupRes.groups.map((g) => (
                    <div key={g.blake3} className="ws-card">
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                        <code>{g.blake3.slice(0, 16)}…</code>
                        <span className="pill-badge warn">
                          {g.files.length}× · {fmtBytes(g.size)} (pazarlás: {fmtBytes(g.wasted_bytes)})
                        </span>
                      </div>
                      {g.files.map((f, idx) => (
                        <div
                          key={f.uri}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            fontSize: 12,
                            padding: "2px 0",
                          }}
                        >
                          <code>{f.path}</code>
                          {idx > 0 && (
                            <button
                              className="btn-sm danger"
                              onClick={async () => {
                                await api.deleteUris([f.uri]);
                                await runDupScan();
                                onRefreshBoth();
                              }}
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

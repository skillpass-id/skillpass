import React, { useEffect, useState } from "react";
import { Check, Copy, Edit3, FolderOpen, Info, Sparkles, X } from "lucide-react";
import { api } from "../api/client";
import { fmtBytes } from "./FilePane";
import { useI18n } from "../i18n/I18nContext";
import type { FileEntry, FileInspectResponse } from "../types/api";

interface FileInfoModalProps {
  entry: FileEntry;
  onClose: () => void;
  onReveal: (uri: string) => void;
  onEdit: (entry: FileEntry) => void;
  onMultiRename: (entry: FileEntry) => void;
}

export const FileInfoModal: React.FC<FileInfoModalProps> = ({
  entry,
  onClose,
  onReveal,
  onEdit,
  onMultiRename,
}) => {
  const { lang } = useI18n();
  const isHu = lang === "hu";

  const [info, setInfo] = useState<FileInspectResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .opsInspect(entry.uri, !entry.is_dir)
      .then((res) => {
        if (alive) setInfo(res);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [entry.is_dir, entry.uri]);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const modifiedStr = entry.modified_ms
    ? new Date(entry.modified_ms).toLocaleString(isHu ? "hu-HU" : "en-US")
    : "—";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-md" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <strong style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Info size={16} />
            {isHu ? "Fájlinformációk és tulajdonságok" : "File Info & Properties"}
          </strong>
          <button className="icon-btn" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="modal-body">
          <div className="info-grid">
            <div className="info-label">{isHu ? "Név" : "Name"}</div>
            <div className="info-val">
              <strong>{entry.name}</strong>
              <button
                className="btn-xs"
                onClick={() => copyText("name", entry.name)}
                title={isHu ? "Név másolása" : "Copy name"}
              >
                {copiedKey === "name" ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>

            <div className="info-label">{isHu ? "Útvonal" : "Path"}</div>
            <div className="info-val">
              <code style={{ wordBreak: "break-all" }}>{entry.path}</code>
              <button
                className="btn-xs"
                onClick={() => copyText("path", entry.path)}
                title={isHu ? "Útvonal másolása" : "Copy path"}
              >
                {copiedKey === "path" ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>

            <div className="info-label">{isHu ? "Típus" : "Kind"}</div>
            <div className="info-val">
              {entry.is_dir
                ? isHu
                  ? "Mappa"
                  : "Folder"
                : entry.is_archive
                  ? isHu
                    ? `Archívum (.${entry.extension})`
                    : `Archive (.${entry.extension})`
                  : entry.extension
                    ? `.${entry.extension.toUpperCase()}`
                    : isHu
                      ? "Fájl"
                      : "File"}
            </div>

            <div className="info-label">{isHu ? "Méret" : "Size"}</div>
            <div className="info-val">
              {entry.is_dir
                ? "—"
                : `${fmtBytes(info?.size ?? entry.size)} (${(info?.size ?? entry.size).toLocaleString()} B)`}
            </div>

            <div className="info-label">{isHu ? "Módosítva" : "Modified"}</div>
            <div className="info-val">{modifiedStr}</div>

            {info?.line_count != null && (
              <>
                <div className="info-label">{isHu ? "Sorok száma" : "Line count"}</div>
                <div className="info-val">{info.line_count.toLocaleString()}</div>
              </>
            )}

            <div className="info-label">BLAKE3</div>
            <div className="info-val">
              {loading ? (
                <span style={{ color: "var(--muted)" }}>
                  {isHu ? "Számítás…" : "Computing…"}
                </span>
              ) : info?.blake3 ? (
                <>
                  <code style={{ fontSize: 11, wordBreak: "break-all" }}>{info.blake3}</code>
                  <button
                    className="btn-xs"
                    onClick={() => copyText("blake3", info.blake3!)}
                    title="Copy BLAKE3"
                  >
                    {copiedKey === "blake3" ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </>
              ) : (
                <span style={{ color: "var(--muted)" }}>—</span>
              )}
            </div>

            {info?.exif && (info.exif.date_taken || info.exif.camera_model || info.exif.camera_make) && (
              <>
                <div className="info-label">EXIF</div>
                <div className="info-val">
                  {[info.exif.camera_make, info.exif.camera_model, info.exif.date_taken]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </>
            )}
          </div>

          {error && <div className="sp-auth-err">{error}</div>}

          <div className="modal-actions" style={{ justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {entry.uri.startsWith("local://") && (
                <button
                  className="btn-sm"
                  onClick={() => {
                    onReveal(entry.uri);
                  }}
                >
                  <FolderOpen size={13} />{" "}
                  {isHu ? "Megjelenítés Finderben / Intézőben" : "Reveal in OS File Manager"}
                </button>
              )}
              {!entry.is_dir && !entry.uri.startsWith("archive://") && (
                <button
                  className="btn-sm"
                  onClick={() => {
                    onClose();
                    onEdit(entry);
                  }}
                >
                  <Edit3 size={13} /> {isHu ? "Szerkesztés (F4)" : "Edit (F4)"}
                </button>
              )}
              {!entry.uri.startsWith("archive://") && (
                <button
                  className="btn-sm"
                  onClick={() => {
                    onClose();
                    onMultiRename(entry);
                  }}
                >
                  <Sparkles size={13} /> Multi-Rename
                </button>
              )}
            </div>
            <button className="btn-sm primary" onClick={onClose}>
              {isHu ? "Bezárás" : "Close"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

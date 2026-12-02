import React, { useState } from "react";
import { AlertTriangle, CheckCircle2, Pause, Play, RotateCcw, XCircle } from "lucide-react";
import type { TransferJob } from "../types/api";
import { fmtBytes } from "./FilePane";

interface TransferBarProps {
  jobs: TransferJob[];
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onRetryFailed: (id: string) => void;
}

export const TransferBar: React.FC<TransferBarProps> = ({
  jobs,
  onPause,
  onResume,
  onCancel,
  onRetryFailed,
}) => {
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);

  if (jobs.length === 0) return null;

  const latest = jobs[0];
  const pct =
    latest.total_bytes > 0
      ? Math.min(100, Math.round((latest.bytes_done / latest.total_bytes) * 100))
      : latest.completed_files > 0
        ? 100
        : 0;

  const failedItems = latest.items.filter((i) => i.status === "failed");
  const isActive =
    latest.status === "running" ||
    latest.status === "queued" ||
    latest.status === "paused";

  return (
    <div className="transfer-panel">
      <div className="transfer-row">
        <div className="transfer-info">
          {latest.status === "completed" ? (
            <CheckCircle2 size={16} className="ok-ico" />
          ) : latest.failed_files > 0 ? (
            <AlertTriangle size={16} className="warn-ico" />
          ) : (
            <span className="pulse-dot" />
          )}
          <strong>
            {latest.mode === "move" ? "Áthelyezés" : "Másolás"}
            {latest.verify_after_copy ? " (BLAKE3 ellenőrzéssel)" : ""}
          </strong>
          <span className="transfer-meta">
            {latest.completed_files}/{latest.total_files} fájl ·{" "}
            {fmtBytes(latest.bytes_done)} / {fmtBytes(latest.total_bytes)} ({pct}%)
            {latest.speed_bps > 0 ? ` · ${fmtBytes(latest.speed_bps)}/s` : ""}
            {latest.current_file ? ` · ${latest.current_file}` : ""}
          </span>
        </div>

        <div className="transfer-actions">
          {isActive && (
            <>
              {latest.status === "paused" ? (
                <button className="btn-sm" onClick={() => onResume(latest.id)}>
                  <Play size={12} /> Folytatás
                </button>
              ) : (
                <button className="btn-sm" onClick={() => onPause(latest.id)}>
                  <Pause size={12} /> Szünet
                </button>
              )}
              <button className="btn-sm danger" onClick={() => onCancel(latest.id)}>
                <XCircle size={12} /> Mégse
              </button>
            </>
          )}
          {failedItems.length > 0 && (
            <>
              <button
                className="btn-sm warn"
                onClick={() =>
                  setExpandedJobId(expandedJobId === latest.id ? null : latest.id)
                }
              >
                Hibák ({failedItems.length})
              </button>
              <button
                className="btn-sm primary"
                onClick={() => onRetryFailed(latest.id)}
              >
                <RotateCcw size={12} /> Csak a hibásak újrapróbálása
              </button>
            </>
          )}
        </div>
      </div>

      <div className="transfer-progress-track">
        <div
          className={`transfer-progress-fill ${
            latest.failed_files > 0 ? "has-err" : ""
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      {expandedJobId === latest.id && failedItems.length > 0 && (
        <div className="transfer-errors">
          {failedItems.map((it) => (
            <div key={it.id} className="transfer-err-item">
              <code>{it.source_path}</code>
              <span>{it.error || "Ismeretlen I/O hiba"}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

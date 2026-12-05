import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Download,
  Pause,
  Play,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { TransferAuditEntry, TransferJob } from "../types/api";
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
  const { lang, t } = useI18n();
  const isHu = lang === "hu";
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditEntries, setAuditEntries] = useState<TransferAuditEntry[]>([]);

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

  const openAudit = async () => {
    setAuditOpen(true);
    try {
      const res = await api.transferAuditLog(100);
      setAuditEntries(res.entries);
    } catch {
      setAuditEntries([]);
    }
  };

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
            {latest.label || (latest.mode === "move" ? t("transfer.move") : t("transfer.copy"))}
            {latest.verify_after_copy ? ` (${t("transfer.verified")})` : ""}
          </strong>
          {latest.status === "paused" && latest.resumable && (
            <span className="pill-badge warn">
              {isHu ? "Folytatható checkpoint" : "Resumable"}
            </span>
          )}
          <span className="transfer-meta">
            {latest.completed_files}/{latest.total_files} {t("transfer.files")} ·{" "}
            {fmtBytes(latest.bytes_done)} / {fmtBytes(latest.total_bytes)} ({pct}%)
            {latest.speed_bps > 0 ? ` · ${fmtBytes(latest.speed_bps)}/s` : ""}
            {latest.current_file ? ` · ${latest.current_file}` : ""}
          </span>
        </div>

        <div className="transfer-actions">
          {isActive && (
            <>
              {latest.status === "paused" ? (
                <button className="btn-sm primary" onClick={() => onResume(latest.id)}>
                  <Play size={12} /> {t("transfer.resume")}
                </button>
              ) : (
                <button className="btn-sm" onClick={() => onPause(latest.id)}>
                  <Pause size={12} /> {t("transfer.pause")}
                </button>
              )}
              <button className="btn-sm danger" onClick={() => onCancel(latest.id)}>
                <XCircle size={12} /> {t("transfer.cancel")}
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
                {t("transfer.errors")} ({failedItems.length})
              </button>
              <button
                className="btn-sm primary"
                onClick={() => onRetryFailed(latest.id)}
              >
                <RotateCcw size={12} /> {t("transfer.retry_failed")}
              </button>
            </>
          )}
          <button className="btn-sm" onClick={openAudit} title={isHu ? "Adatvagyon átviteli napló" : "Transfer Audit Log"}>
            <ClipboardList size={12} /> {isHu ? "Audit Napló" : "Audit Log"}
          </button>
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
              <span>{it.error || "I/O error"}</span>
            </div>
          ))}
        </div>
      )}

      {auditOpen && (
        <div className="modal-backdrop" onClick={() => setAuditOpen(false)}>
          <div className="modal-box modal-xl" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{isHu ? "SafeCopy Adatvagyon Átviteli Napló (Audit)" : "SafeCopy Transfer Audit Log"}</h3>
              <button className="icon-btn" onClick={() => setAuditOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="sync-table-wrap" style={{ maxHeight: 360, overflowY: "auto" }}>
              <table className="sync-table">
                <thead>
                  <tr>
                    <th>{isHu ? "Időpont" : "Finished"}</th>
                    <th>{isHu ? "Művelet" : "Operation"}</th>
                    <th>{isHu ? "Gép / Fiók" : "Device / User"}</th>
                    <th>{isHu ? "Honnan → Hova" : "Source → Dest"}</th>
                    <th>{isHu ? "Méret" : "Size"}</th>
                    <th>BLAKE3</th>
                  </tr>
                </thead>
                <tbody>
                  {auditEntries.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: "center", color: "var(--muted)" }}>
                        {isHu ? "Még nincs rögzített átviteli audit bejegyzés." : "No recorded transfers yet."}
                      </td>
                    </tr>
                  ) : (
                    auditEntries.map((ev) => (
                      <tr key={ev.id}>
                        <td className="mono-num">
                          {new Date(ev.finished_at_ms).toLocaleString()}
                        </td>
                        <td>
                          <strong>{ev.label}</strong>{" "}
                          <span className="pill-badge">{ev.status}</span>
                        </td>
                        <td>
                          {ev.device_name} · <code>{ev.actor_sub}</code>
                        </td>
                        <td style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis" }}>
                          <code>{ev.source_summary} → {ev.dest_summary}</code>
                        </td>
                        <td className="mono-num">
                          {ev.completed_files}/{ev.total_files} · {fmtBytes(ev.total_bytes)}
                        </td>
                        <td>{ev.verified_blake3 ? "✅" : "—"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="modal-actions">
              <button
                className="btn-sm"
                onClick={async () => {
                  const url = await api.transferAuditCsvUrl(250);
                  window.open(url, "_blank", "noopener,noreferrer");
                }}
              >
                <Download size={12} /> CSV
              </button>
              <button className="btn-sm primary" onClick={() => setAuditOpen(false)}>
                {isHu ? "Bezárás" : "Close"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

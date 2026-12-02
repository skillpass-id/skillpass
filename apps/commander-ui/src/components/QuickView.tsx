import React from "react";
import { X } from "lucide-react";
import type { PreviewPayload } from "../types/api";
import { fmtBytes } from "./FilePane";

interface QuickViewProps {
  preview: PreviewPayload | null;
  loading: boolean;
  onClose: () => void;
}

export const QuickView: React.FC<QuickViewProps> = ({
  preview,
  loading,
  onClose,
}) => {
  return (
    <aside className="quickview">
      <div className="quickview-header">
        <div>
          <strong>Gyorsnézet (F3)</strong>
          {preview && (
            <div className="quickview-sub">
              {preview.name} · {fmtBytes(preview.size)} · {preview.mime_hint}
            </div>
          )}
        </div>
        <button className="icon-btn" onClick={onClose} aria-label="Bezárás">
          <X size={15} />
        </button>
      </div>
      <div className="quickview-body">
        {loading ? (
          <div className="pane-empty">Előnézet betöltése…</div>
        ) : !preview ? (
          <div className="pane-empty">Válassz egy fájlt az előnézethez.</div>
        ) : preview.is_text && preview.text_preview !== null && preview.text_preview !== undefined ? (
          <pre className="quickview-pre">
            {preview.text_preview}
            {preview.truncated ? "\n\n… (64 KB-nál levágva)" : ""}
          </pre>
        ) : (
          <div className="pane-empty">
            Bináris vagy mappa fájl ({preview.mime_hint}, {fmtBytes(preview.size)}).
          </div>
        )}
      </div>
    </aside>
  );
};

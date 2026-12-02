import React from "react";
import { X } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";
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
  const { t } = useI18n();
  return (
    <aside className="quickview">
      <div className="quickview-header">
        <div>
          <strong>{t("quickview.title")}</strong>
          {preview && (
            <div className="quickview-sub">
              {preview.name} · {fmtBytes(preview.size)} · {preview.mime_hint}
            </div>
          )}
        </div>
        <button className="icon-btn" onClick={onClose} aria-label={t("about.close")}>
          <X size={15} />
        </button>
      </div>
      <div className="quickview-body">
        {loading ? (
          <div className="pane-empty">{t("quickview.loading")}</div>
        ) : !preview ? (
          <div className="pane-empty">{t("quickview.empty")}</div>
        ) : preview.is_text && preview.text_preview !== null && preview.text_preview !== undefined ? (
          <pre className="quickview-pre">
            {preview.text_preview}
            {preview.truncated ? `\n\n${t("quickview.truncated")}` : ""}
          </pre>
        ) : (
          <div className="pane-empty">
            {t("quickview.binary")} ({preview.mime_hint}, {fmtBytes(preview.size)}).
          </div>
        )}
      </div>
    </aside>
  );
};

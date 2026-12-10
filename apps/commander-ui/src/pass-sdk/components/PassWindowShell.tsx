import React from "react";
import { ExternalLink, Minimize2, X } from "lucide-react";

export interface PassShellTab {
  id: string;
  label: string;
  icon?: React.ReactNode;
  badge?: number | string;
}

export interface PassWindowShellProps {
  presentation?: "app" | "modal" | "popout";
  title: string;
  badgeText?: string;
  subtitle?: string;
  icon?: React.ReactNode;
  tabs?: PassShellTab[];
  activeTabId?: string;
  onSelectTab?: (tabId: string) => void;
  onPopOut?: () => void;
  onDockToBottom?: () => void;
  onClose?: () => void;
  popOutLabel?: string;
  dockLabel?: string;
  cancelLabel?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export const PassWindowShell: React.FC<PassWindowShellProps> = ({
  presentation = "app",
  title,
  badgeText,
  subtitle,
  icon,
  tabs,
  activeTabId,
  onSelectTab,
  onPopOut,
  onDockToBottom,
  onClose,
  popOutLabel = "Külön ablak",
  dockLabel = "Letétel alulra",
  cancelLabel = "Bezárás",
  footer,
  children,
}) => {
  const shellClass =
    presentation === "modal"
      ? "modal-box modal-xl copypass-shell is-modal"
      : "copypass-shell is-app";

  const inner = (
    <div className={shellClass} onClick={(e) => e.stopPropagation()}>
      <div className="copypass-header">
        <div className="copypass-title-group">
          {icon && <span className="copypass-brand-badge">{icon}</span>}
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong style={{ fontSize: 15 }}>{title}</strong>
              {badgeText && <span className="pill-badge">{badgeText}</span>}
            </div>
            {subtitle && <div className="muted-sm">{subtitle}</div>}
          </div>
        </div>

        {tabs && tabs.length > 0 && onSelectTab && (
          <div className="copypass-tabs">
            {tabs.map((tb) => (
              <button
                key={tb.id}
                type="button"
                className={`tab-btn ${activeTabId === tb.id ? "active" : ""}`}
                onClick={() => onSelectTab(tb.id)}
              >
                {tb.icon}
                <span>{tb.label}</span>
                {tb.badge !== undefined && tb.badge !== 0 && (
                  <span className="pill-badge ok" style={{ marginLeft: 4 }}>
                    {tb.badge}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        <div className="copypass-win-actions">
          {presentation !== "popout" && onPopOut && (
            <button type="button" className="btn-sm" onClick={onPopOut}>
              <ExternalLink size={12} /> {popOutLabel}
            </button>
          )}
          {onDockToBottom && (
            <button type="button" className="btn-sm" onClick={onDockToBottom}>
              <Minimize2 size={12} /> {dockLabel}
            </button>
          )}
          {presentation === "modal" && onClose && (
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label={cancelLabel}
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {children}

      {footer}
    </div>
  );

  if (presentation === "modal" && onClose) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        {inner}
      </div>
    );
  }
  return inner;
};

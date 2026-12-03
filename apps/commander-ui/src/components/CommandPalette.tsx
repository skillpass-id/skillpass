import React, { useEffect, useMemo, useState } from "react";
import { Command, CornerDownLeft, Search, X } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";

export interface PaletteCommand {
  id: string;
  title: string;
  category: string;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteProps {
  commands: PaletteCommand[];
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  commands,
  onClose,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        (c.shortcut && c.shortcut.toLowerCase().includes(q))
    );
  }, [commands, query]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setCursor((c) => Math.min(Math.max(0, filtered.length - 1), c + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setCursor((c) => Math.max(0, c - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filtered[cursor];
      if (target) {
        onClose();
        target.run();
      }
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="palette-box"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="palette-search-row">
          <Search size={16} />
          <input
            autoFocus
            className="palette-input"
            placeholder={t("cmd.placeholder")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="icon-btn" onClick={onClose} title="Esc">
            <X size={15} />
          </button>
        </div>

        <div className="palette-list">
          {filtered.length === 0 ? (
            <div className="pane-empty">{t("cmd.empty")}</div>
          ) : (
            filtered.map((cmd, idx) => (
              <button
                key={cmd.id}
                className={`palette-item ${idx === cursor ? "active" : ""}`}
                onMouseEnter={() => setCursor(idx)}
                onClick={() => {
                  onClose();
                  cmd.run();
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Command size={13} className="muted-ico" />
                  <span className="pill-badge muted">{cmd.category}</span>
                  <span>{cmd.title}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {cmd.shortcut && <kbd>{cmd.shortcut}</kbd>}
                  {idx === cursor && <CornerDownLeft size={12} />}
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

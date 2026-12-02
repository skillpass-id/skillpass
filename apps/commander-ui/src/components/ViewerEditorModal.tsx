import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Edit3,
  Eye,
  Maximize2,
  Minimize2,
  Save,
  X,
} from "lucide-react";
import { api, fetchRawText, getRawFileUrl } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { FileEntry } from "../types/api";

interface ViewerEditorModalProps {
  entry: FileEntry;
  initialMode: "view" | "edit";
  onSaved: () => void;
  onClose: () => void;
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg"]);
const MD_EXTS = new Set(["md", "markdown"]);

function renderInlineMarkdown(line: string, keyPrefix: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(<strong key={`${keyPrefix}-b-${idx++}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code key={`${keyPrefix}-c-${idx++}`} className="md-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("[")) {
      const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (m) {
        parts.push(
          <a
            key={`${keyPrefix}-a-${idx++}`}
            href={m[2]}
            target="_blank"
            rel="noreferrer"
            className="md-link"
          >
            {m[1]}
          </a>
        );
      } else {
        parts.push(token);
      }
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }
  return parts;
}

const MarkdownPreview: React.FC<{ content: string }> = ({ content }) => {
  const blocks = useMemo(() => {
    const lines = content.split(/\r?\n/);
    const out: React.ReactNode[] = [];
    let i = 0;
    let blockKey = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (line.trim().startsWith("```")) {
        const lang = line.trim().slice(3).trim();
        const codeLines: string[] = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i++;
        }
        out.push(
          <pre key={`b-${blockKey++}`} className="md-code-block" data-lang={lang}>
            <code>{codeLines.join("\n")}</code>
          </pre>
        );
        i++;
        continue;
      }

      const hMatch = /^(#{1,4})\s+(.*)$/.exec(line);
      if (hMatch) {
        const level = hMatch[1].length;
        const inner = renderInlineMarkdown(hMatch[2], `h-${blockKey}`);
        const cls = `md-h md-h${level}`;
        if (level === 1) out.push(<h1 key={`b-${blockKey++}`} className={cls}>{inner}</h1>);
        else if (level === 2) out.push(<h2 key={`b-${blockKey++}`} className={cls}>{inner}</h2>);
        else if (level === 3) out.push(<h3 key={`b-${blockKey++}`} className={cls}>{inner}</h3>);
        else out.push(<h4 key={`b-${blockKey++}`} className={cls}>{inner}</h4>);
        i++;
        continue;
      }

      if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
        out.push(<hr key={`b-${blockKey++}`} className="md-hr" />);
        i++;
        continue;
      }

      if (line.trim().startsWith("> ")) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith("> ")) {
          quoteLines.push(lines[i].trim().slice(2));
          i++;
        }
        out.push(
          <blockquote key={`b-${blockKey++}`} className="md-quote">
            {renderInlineMarkdown(quoteLines.join(" "), `q-${blockKey}`)}
          </blockquote>
        );
        continue;
      }

      if (/^[-*+]\s+/.test(line.trim())) {
        const items: React.ReactNode[] = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          const itemText = lines[i].trim().replace(/^[-*+]\s+/, "");
          items.push(
            <li key={`li-${blockKey}-${items.length}`}>
              {renderInlineMarkdown(itemText, `li-${blockKey}-${items.length}`)}
            </li>
          );
          i++;
        }
        out.push(
          <ul key={`b-${blockKey++}`} className="md-ul">
            {items}
          </ul>
        );
        continue;
      }

      if (line.trim() === "") {
        i++;
        continue;
      }

      const pLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !/^(#{1,4}\s|```|[-*+]\s|>\s|---|\*\*\*)/.test(lines[i].trim())
      ) {
        pLines.push(lines[i]);
        i++;
      }
      out.push(
        <p key={`b-${blockKey++}`} className="md-p">
          {renderInlineMarkdown(pLines.join(" "), `p-${blockKey}`)}
        </p>
      );
    }

    return out;
  }, [content]);

  return <div className="md-rendered">{blocks}</div>;
};

const JsonPrettyView: React.FC<{ content: string }> = ({ content }) => {
  const { formatted, error } = useMemo(() => {
    try {
      const parsed = JSON.parse(content);
      return { formatted: JSON.stringify(parsed, null, 2), error: null };
    } catch (e) {
      return {
        formatted: content,
        error: e instanceof Error ? e.message : "Invalid JSON",
      };
    }
  }, [content]);

  return (
    <div>
      {error && <div className="viewer-warn">JSON parse notice: {error}</div>}
      <pre className="viewer-pre json-pretty">{formatted}</pre>
    </div>
  );
};

export const ViewerEditorModal: React.FC<ViewerEditorModalProps> = ({
  entry,
  initialMode,
  onSaved,
  onClose,
}) => {
  const { t } = useI18n();
  const ext = entry.extension.toLowerCase();
  const isImage = IMAGE_EXTS.has(ext);
  const isMarkdown = MD_EXTS.has(ext);
  const isJson = ext === "json";
  const isReadOnly = entry.readonly || entry.uri.startsWith("archive://");

  const [mode, setMode] = useState<"view" | "edit">(
    !isImage && !isReadOnly && initialMode === "edit" ? "edit" : "view"
  );
  const [maximized, setMaximized] = useState(false);
  const [mdTab, setMdTab] = useState<"preview" | "split" | "raw">(
    initialMode === "edit" ? "split" : "preview"
  );
  const [jsonPretty, setJsonPretty] = useState(true);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isBinary, setIsBinary] = useState(false);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [originalText, setOriginalText] = useState("");
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const dirty = draft !== originalText;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setIsBinary(false);

    (async () => {
      try {
        if (isImage) {
          const url = await getRawFileUrl(entry.uri);
          if (active) setImageUrl(url);
        } else {
          const prev = await api.preview(entry.uri);
          if (!prev.is_text) {
            if (active) setIsBinary(true);
          } else {
            let fullText = prev.text_preview ?? "";
            if (prev.truncated && entry.uri.startsWith("local://")) {
              try {
                fullText = await fetchRawText(entry.uri);
              } catch {
                // keep preview text if raw fetch exceeds cap
              }
            }
            if (active) {
              setOriginalText(fullText);
              setDraft(fullText);
            }
          }
        }
      } catch (e) {
        if (active) {
          setError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [entry.uri, isImage]);

  const handleSave = useCallback(async () => {
    if (isReadOnly || !dirty) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      await api.writeText(entry.uri, draft);
      setOriginalText(draft);
      setSaveMsg(t("viewer.saved"));
      onSaved();
      window.setTimeout(() => setSaveMsg(null), 2000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }, [dirty, draft, entry.uri, isReadOnly, onSaved, t]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && mode === "edit") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleSave, mode, onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={`modal-box ${maximized ? "modal-fullscreen" : "modal-viewer"}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="viewer-head">
          <div className="viewer-title-group">
            <strong>{entry.name}</strong>
            <span className="pill-badge muted">{ext ? `.${ext}` : "file"}</span>
            {dirty && <span className="pill-badge warn">{t("viewer.unsaved")}</span>}
            {saveMsg && (
              <span className="pill-badge ok">
                <Check size={11} /> {saveMsg}
              </span>
            )}
          </div>

          <div className="viewer-toolbar">
            {!isImage && !isBinary && (
              <>
                <button
                  className={`btn-sm ${mode === "view" ? "primary" : ""}`}
                  onClick={() => setMode("view")}
                >
                  <Eye size={13} /> {t("viewer.view_mode")}
                </button>
                <button
                  className={`btn-sm ${mode === "edit" ? "primary" : ""}`}
                  disabled={isReadOnly}
                  title={isReadOnly ? t("viewer.readonly") : undefined}
                  onClick={() => setMode("edit")}
                >
                  <Edit3 size={13} /> {t("viewer.edit_mode")}
                </button>
              </>
            )}

            {isMarkdown && !isBinary && (
              <div className="viewer-seg">
                <button
                  className={`btn-sm ${mdTab === "preview" ? "primary" : ""}`}
                  onClick={() => setMdTab("preview")}
                >
                  {t("viewer.md_preview")}
                </button>
                {mode === "edit" && (
                  <button
                    className={`btn-sm ${mdTab === "split" ? "primary" : ""}`}
                    onClick={() => setMdTab("split")}
                  >
                    {t("viewer.md_split")}
                  </button>
                )}
                <button
                  className={`btn-sm ${mdTab === "raw" ? "primary" : ""}`}
                  onClick={() => setMdTab("raw")}
                >
                  {t("viewer.md_raw")}
                </button>
              </div>
            )}

            {isJson && mode === "view" && !isBinary && (
              <button
                className="btn-sm"
                onClick={() => setJsonPretty((p) => !p)}
              >
                {jsonPretty ? t("viewer.json_raw") : t("viewer.json_pretty")}
              </button>
            )}

            {mode === "edit" && !isReadOnly && (
              <button
                className="btn-sm primary"
                disabled={!dirty || saving}
                onClick={handleSave}
              >
                <Save size={13} /> {t("viewer.save")}
              </button>
            )}

            <button
              className="btn-sm"
              onClick={() => setMaximized((m) => !m)}
              title={maximized ? t("viewer.restore") : t("viewer.maximize")}
            >
              {maximized ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              <span>{maximized ? t("viewer.restore") : t("viewer.maximize")}</span>
            </button>

            <button className="icon-btn" onClick={onClose} title="Esc">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="viewer-body">
          {loading ? (
            <div className="pane-empty">{t("quickview.loading")}</div>
          ) : error ? (
            <div className="pane-empty err">{error}</div>
          ) : isImage && imageUrl ? (
            <div className="viewer-image-wrap">
              <img src={imageUrl} alt={entry.name} className="viewer-image" />
            </div>
          ) : isBinary ? (
            <div className="pane-empty">{t("viewer.binary")}</div>
          ) : mode === "edit" ? (
            isMarkdown && mdTab === "split" ? (
              <div className="viewer-split">
                <textarea
                  className="viewer-textarea"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  spellCheck={false}
                />
                <div className="viewer-split-preview">
                  <MarkdownPreview content={draft} />
                </div>
              </div>
            ) : isMarkdown && mdTab === "preview" ? (
              <MarkdownPreview content={draft} />
            ) : (
              <textarea
                className="viewer-textarea"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                spellCheck={false}
              />
            )
          ) : isMarkdown && mdTab !== "raw" ? (
            <MarkdownPreview content={draft} />
          ) : isJson && jsonPretty ? (
            <JsonPrettyView content={draft} />
          ) : (
            <pre className="viewer-pre">{draft}</pre>
          )}
        </div>
      </div>
    </div>
  );
};

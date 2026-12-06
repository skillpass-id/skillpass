import React, { useMemo } from "react";

export function renderInlineMarkdown(line: string, keyPrefix: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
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
    } else if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(<em key={`${keyPrefix}-i-${idx++}`}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      parts.push(<del key={`${keyPrefix}-s-${idx++}`}>{token.slice(2, -2)}</del>);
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

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

export const SharedMarkdownPreview: React.FC<{ content: string }> = ({ content }) => {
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
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        out.push(
          <pre key={`b-${blockKey++}`} className="md-code-block" data-lang={lang || undefined}>
            <code>{codeLines.join("\n")}</code>
          </pre>
        );
        continue;
      }

      if (
        line.includes("|") &&
        i + 1 < lines.length &&
        /^\s*\|?\s*:?-{2,}:?(\s*\|\s*:?-{2,}:?)*\s*\|?\s*$/.test(lines[i + 1])
      ) {
        const headers = splitTableRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
          rows.push(splitTableRow(lines[i]));
          i += 1;
        }
        out.push(
          <div key={`b-${blockKey++}`} className="md-table-wrap">
            <table className="md-table">
              <thead>
                <tr>
                  {headers.map((h, ci) => (
                    <th key={ci}>{renderInlineMarkdown(h, `th-${blockKey}-${ci}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => (
                  <tr key={ri}>
                    {headers.map((_, ci) => (
                      <td key={ci}>{renderInlineMarkdown(r[ci] ?? "", `td-${blockKey}-${ri}-${ci}`)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      const hMatch = /^(#{1,4})\s+(.*)$/.exec(line);
      if (hMatch) {
        const level = hMatch[1].length;
        const inner = renderInlineMarkdown(hMatch[2], `h-${blockKey}`);
        if (level === 1) out.push(<h1 key={`b-${blockKey++}`}>{inner}</h1>);
        else if (level === 2) out.push(<h2 key={`b-${blockKey++}`}>{inner}</h2>);
        else if (level === 3) out.push(<h3 key={`b-${blockKey++}`}>{inner}</h3>);
        else out.push(<h4 key={`b-${blockKey++}`}>{inner}</h4>);
        i += 1;
        continue;
      }

      if (/^---+$|^\*\*\*+$/.test(line.trim())) {
        out.push(<hr key={`b-${blockKey++}`} className="md-hr" />);
        i += 1;
        continue;
      }

      if (line.trimStart().startsWith("> ")) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trimStart().startsWith("> ")) {
          quoteLines.push(lines[i].trimStart().slice(2));
          i += 1;
        }
        out.push(
          <blockquote key={`b-${blockKey++}`} className="md-quote">
            {quoteLines.map((ql, qi) => (
              <div key={qi}>{renderInlineMarkdown(ql, `q-${blockKey}-${qi}`)}</div>
            ))}
          </blockquote>
        );
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
          i += 1;
        }
        out.push(
          <ul key={`b-${blockKey++}`} className="md-ul">
            {items.map((it, ii) => {
              const taskMatch = /^\[(x|X| )\]\s+(.*)$/.exec(it);
              if (taskMatch) {
                const checked = taskMatch[1].toLowerCase() === "x";
                return (
                  <li key={ii} className="md-task-item">
                    <input type="checkbox" readOnly checked={checked} />
                    <span>{renderInlineMarkdown(taskMatch[2], `li-${blockKey}-${ii}`)}</span>
                  </li>
                );
              }
              return <li key={ii}>{renderInlineMarkdown(it, `li-${blockKey}-${ii}`)}</li>;
            })}
          </ul>
        );
        continue;
      }

      if (line.trim() === "") {
        i += 1;
        continue;
      }

      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== "" &&
        !/^(#{1,4}\s+|>\s+|```|\s*[-*+]\s+|---+$)/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i += 1;
      }
      out.push(
        <p key={`b-${blockKey++}`} className="md-p">
          {renderInlineMarkdown(paraLines.join(" "), `p-${blockKey}`)}
        </p>
      );
    }

    return out;
  }, [content]);

  return <div className="md-preview-body">{blocks}</div>;
};

export function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function markdownToCleanHtmlDocument(title: string, rawContent: string): string {
  const lines = rawContent.split(/\r?\n/);
  const htmlLines: string[] = [];
  let inCode = false;
  let inList = false;

  const closeList = () => {
    if (inList) {
      htmlLines.push("</ul>");
      inList = false;
    }
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      closeList();
      if (!inCode) {
        inCode = true;
        htmlLines.push("<pre><code>");
      } else {
        inCode = false;
        htmlLines.push("</code></pre>");
      }
      continue;
    }
    if (inCode) {
      htmlLines.push(escapeHtmlText(line));
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      closeList();
      const lvl = h[1].length;
      htmlLines.push(`<h${lvl}>${escapeHtmlText(h[2])}</h${lvl}>`);
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      if (!inList) {
        inList = true;
        htmlLines.push("<ul>");
      }
      htmlLines.push(`<li>${escapeHtmlText(line.replace(/^\s*[-*+]\s+/, ""))}</li>`);
      continue;
    }
    closeList();
    if (line.trim() === "") {
      htmlLines.push("<br/>");
    } else {
      const formatted = escapeHtmlText(line)
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\*([^*]+)\*/g, "<em>$1</em>")
        .replace(/`([^`]+)`/g, "<code>$1</code>");
      htmlLines.push(`<p>${formatted}</p>`);
    }
  }
  closeList();
  if (inCode) htmlLines.push("</code></pre>");

  return `<!DOCTYPE html>
<html lang="hu">
<head>
<meta charset="utf-8"/>
<title>${escapeHtmlText(title)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 820px; margin: 40px auto; padding: 0 24px; color: #0f172a; line-height: 1.65; }
  h1,h2,h3,h4 { color: #0f172a; margin-top: 1.4em; }
  pre { background: #f1f5f9; padding: 14px; border-radius: 8px; overflow-x: auto; }
  code { background: #f1f5f9; padding: 2px 5px; border-radius: 4px; font-size: 0.9em; }
  ul { padding-left: 22px; }
</style>
</head>
<body>
${htmlLines.join("\n")}
</body>
</html>`;
}

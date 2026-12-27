import { Fragment } from 'react';

// Small, safe markdown renderer for chat replies.
// Handles headings, bold, italic, inline code, links, lists, and line breaks.
// It builds React elements only, so raw HTML in a reply is shown as text.

const INLINE_RE =
  /(\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;

function renderInline(text) {
  const out = [];
  let last = 0;
  let key = 0;
  let m;
  INLINE_RE.lastIndex = 0;

  while ((m = INLINE_RE.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];

    if (tok.startsWith('**') || tok.startsWith('__')) {
      out.push(
        <strong key={key++} className="font-bold text-stone-900">
          {tok.slice(2, -2)}
        </strong>
      );
    } else if (tok.startsWith('`')) {
      out.push(
        <code
          key={key++}
          className="rounded bg-stone-200/70 px-1 py-0.5 font-mono text-[0.85em] text-stone-800"
        >
          {tok.slice(1, -1)}
        </code>
      );
    } else if (tok.startsWith('[')) {
      const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(tok);
      if (link) {
        out.push(
          <a
            key={key++}
            href={link[2]}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-orange-700 underline decoration-orange-300 underline-offset-2 hover:text-orange-800"
          >
            {link[1]}
          </a>
        );
      } else {
        out.push(tok);
      }
    } else {
      out.push(<em key={key++}>{tok.slice(1, -1)}</em>);
    }

    last = m.index + tok.length;
  }

  if (last < text.length) out.push(text.slice(last));
  return out;
}

function isBlockStart(line) {
  return (
    /^\s{0,3}#{1,4}\s+/.test(line) ||
    /^\s*[-*•]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line) ||
    /^\s*\|.*\|\s*$/.test(line) ||
    (line.replace(/[\s\-*_]/g, '') === '' && line.trim().length >= 3)
  );
}

function splitRow(row) {
  return row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function isSeparatorRow(row) {
  return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(row.trim());
}

function parseBlocks(src) {
  const lines = String(src || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    const heading = /^\s{0,3}(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      i++;
      continue;
    }

    if (line.replace(/[\s\-*_]/g, '') === '' && line.trim().length >= 3) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        rows.push(lines[i]);
        i++;
      }
      const header = splitRow(rows[0]);
      const bodyRows = rows.slice(1).filter((r) => !isSeparatorRow(r)).map(splitRow);
      blocks.push({ type: 'table', header, rows: bodyRows });
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    const para = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) {
      para.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'p', lines: para });
  }

  return blocks;
}

export default function Markdown({ text, className = '' }) {
  const blocks = parseBlocks(text);

  return (
    <div className={`space-y-2 break-words ${className}`}>
      {blocks.map((b, bi) => {
        if (b.type === 'heading') {
          const size = b.level <= 2 ? 'text-[15px]' : 'text-sm';
          return (
            <p key={bi} className={`font-display ${size} font-bold text-stone-900`}>
              {renderInline(b.text)}
            </p>
          );
        }
        if (b.type === 'hr') {
          return <hr key={bi} className="border-stone-200" />;
        }
        if (b.type === 'table') {
          return (
            <div key={bi} className="max-w-full overflow-x-auto rounded-lg border border-stone-200 bg-white">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-stone-200 bg-stone-50 text-left text-[10px] font-bold uppercase tracking-wide text-stone-500">
                    {b.header.map((h, hi) => (
                      <th key={hi} className="whitespace-nowrap px-2.5 py-1.5 font-bold">
                        {renderInline(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((row, ri) => (
                    <tr key={ri} className="border-b border-stone-100 last:border-0">
                      {row.map((c, ci) => (
                        <td key={ci} className="px-2.5 py-1.5 align-top text-stone-700">
                          {renderInline(c)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (b.type === 'ul') {
          return (
            <ul key={bi} className="space-y-1">
              {b.items.map((it, ii) => (
                <li key={ii} className="flex gap-2">
                  <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                  <span className="min-w-0 flex-1">{renderInline(it)}</span>
                </li>
              ))}
            </ul>
          );
        }
        if (b.type === 'ol') {
          return (
            <ol key={bi} className="space-y-1">
              {b.items.map((it, ii) => (
                <li key={ii} className="flex gap-2">
                  <span className="shrink-0 font-mono text-[11px] font-bold leading-5 text-amber-700">
                    {ii + 1}.
                  </span>
                  <span className="min-w-0 flex-1">{renderInline(it)}</span>
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={bi}>
            {b.lines.map((ln, li) => (
              <Fragment key={li}>
                {li > 0 && <br />}
                {renderInline(ln)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

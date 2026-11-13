import { Fragment, type ReactNode } from 'react';

// Kleiner Markdown-Leser ohne HTML-Durchlass: erzeugt React-Elemente, nie rohes HTML. Links werden als Text gezeigt.
// Im echten Dienst: markdown-it mit html:false (PLAN 3.5) – hier nur, damit der Prototyp ohne Zusatzpaket auskommt.
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let last = 0, m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) out.push(<strong key={k++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={k++}>{t.slice(1, -1)}</code>);
    else out.push(t.slice(1, t.indexOf(']')));
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ src, shift = 1 }: { src: string; shift?: number }) {
  const lines = src.replace(/\r/g, '').split('\n');
  const out: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (l.startsWith('```')) {
      const buf: string[] = []; i++;
      while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++]);
      i++;
      out.push(<pre key={k++} tabIndex={0}><code>{buf.join('\n')}</code></pre>);
      continue;
    }
    const hm = l.match(/^(#{1,3})\s+(.*)$/);
    if (hm) { const T = (`h${Math.min(6, hm[1].length + shift)}`) as 'h2'; out.push(<T key={k++}>{inline(hm[2])}</T>); i++; continue; }
    if (l.startsWith('|') && lines[i + 1] && /^\|[\s:|-]+\|?$/.test(lines[i + 1])) {
      const head = l.split('|').slice(1, -1).map((s) => s.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].startsWith('|')) { rows.push(lines[i].split('|').slice(1, -1).map((s) => s.trim())); i++; }
      out.push(
        <div key={k++} className="tablewrap" tabIndex={0} role="region" aria-label="Tabelle, seitlich scrollbar">
          <table><thead><tr>{head.map((c, j) => <th scope="col" key={j}>{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.map((r, j) => <tr key={j}>{r.map((c, x) => <td key={x}>{inline(c)}</td>)}</tr>)}</tbody></table>
        </div>);
      continue;
    }
    if (/^\s*[-*]\s+/.test(l)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(<li key={i}>{inline(lines[i++].replace(/^\s*[-*]\s+/, ''))}</li>);
      out.push(<ul key={k++}>{items}</ul>); continue;
    }
    if (/^\s*\d+\.\s+/.test(l)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) items.push(<li key={i}>{inline(lines[i++].replace(/^\s*\d+\.\s+/, ''))}</li>);
      out.push(<ol key={k++}>{items}</ol>); continue;
    }
    if (l.startsWith('>')) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) buf.push(lines[i++].replace(/^>\s?/, ''));
      out.push(<blockquote key={k++}>{inline(buf.join(' '))}</blockquote>); continue;
    }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|```|\||\s*[-*]\s|\s*\d+\.\s|>)/.test(lines[i])) buf.push(lines[i++]);
    if (!buf.length) buf.push(lines[i++]);
    out.push(<p key={k++}>{inline(buf.join(' '))}</p>);
  }
  return <Fragment>{out}</Fragment>;
}

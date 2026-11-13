// Statische Oberfläche (gebaut mit Vite nach web/dist). Ausgeliefert wird nur, was beim Start im Ordner lag:
// Die Adresse wird in einer festen Tabelle nachgeschlagen, nie als Pfad zusammengesetzt.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { MIME } from './kopfzeilen.mjs';

export function ladeStatisch(ordner) {
  const tabelle = new Map();
  const lauf = (o, rel) => {
    let e = [];
    try { e = fs.readdirSync(o, { withFileTypes: true }); } catch { return; }
    for (const d of e) {
      if (d.name.startsWith('.')) continue;
      const abs = path.join(o, d.name); const r = `${rel}/${d.name}`;
      if (d.isDirectory()) { lauf(abs, r); continue; }
      const typ = MIME[path.extname(d.name).toLowerCase()];
      if (!d.isFile() || !typ) continue;
      const inhalt = fs.readFileSync(abs);
      const eintrag = { typ, inhalt, etag: '"' + crypto.createHash('sha256').update(inhalt).digest('base64url').slice(0, 20) + '"', fest: r.startsWith('/assets/') };
      if (/^(text\/|application\/(json|manifest)|image\/svg)/.test(typ) && inhalt.length > 1024) eintrag.gzip = zlib.gzipSync(inhalt, { level: 9 });
      tabelle.set(r, eintrag);
    }
  };
  lauf(ordner, '');
  return { hole: (pfad) => tabelle.get(pfad) || null, index: () => tabelle.get('/index.html') || null, anzahl: tabelle.size };
}

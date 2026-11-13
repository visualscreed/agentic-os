// Quelle B – Dateien: Entwürfe, Screenshots, PDFs, Berichte (PLAN 3.2).
// Erfasst wird nur, was in einem Artefakt-Ordner eines Register-Projekts, im Research-Ordner oder in einem
// „weiteren Ordner“ liegt und eine erlaubte Dateiart hat. Alles andere existiert für das Cockpit nicht.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ENDUNGEN, SPERR_ORDNERNAMEN, MAX_BYTES, ausschlussGrund } from '../gemeinsam.mjs';
import { agentAusRegeln } from './hilfen.mjs';

const BUENDEL_MS = 60 * 60 * 1000;
const MAX_TIEFE = 10;
const MAX_JE_WURZEL = 20000;
const natuerlich = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

/** Liest ARTEFAKT.md: erste Zeile = Titel, danach 1–3 Sätze. Optional eine Zeile „Agent: <name>“. */
async function leseArtefaktMd(datei) {
  try {
    const fh = await fs.promises.open(datei, 'r');
    try {
      const { bytesRead, buffer } = await fh.read(Buffer.alloc(4096), 0, 4096, 0);
      const zeilen = buffer.subarray(0, bytesRead).toString('utf8').split(/\r?\n/).map((z) => z.trim());
      const titel = (zeilen.find((z) => z) || '').replace(/^#+\s*/, '').slice(0, 120);
      const agent = (zeilen.find((z) => /^Agent:\s*/i.test(z)) || '').replace(/^Agent:\s*/i, '').trim().toLowerCase();
      const rest = zeilen.slice(zeilen.findIndex((z) => z) + 1).filter((z) => z && !/^Agent:/i.test(z) && !z.startsWith('#')).join(' ').slice(0, 400);
      return { titel, beschreibung: rest, agent: /^[a-z0-9][a-z0-9_-]{0,39}$/.test(agent) ? agent : null };
    } finally { await fh.close(); }
  } catch { return null; }
}

/**
 * Regel für das echte Ziel einer Datei (nach Symlinks): dieselben Datei-Regeln wie für den Namen, keine gesperrten
 * Themen, und dieselbe Dateiart wie der Name, unter dem sie gelistet wird (sonst käme „bild.png → notiz.md“ roh hinaus).
 */
export const dateiRegel = (anzeigeName, text) => (segmente, name) => !ausschlussGrund(segmente, name)
  && ENDUNGEN[path.extname(name).toLowerCase()] === ENDUNGEN[path.extname(anzeigeName).toLowerCase()]
  && !text.hatSperrwort(name) && !segmente.some((s) => text.hatSperrwort(s));

/** Geht einen freigegebenen Ordner durch. Symlinks auf Ordner werden nie verfolgt; Symlinks auf Dateien nur, wenn das Ziel in derselben Wurzel liegt und selbst alle Regeln erfüllt. */
async function sammle(wurzel, ctx) {
  const { pfade, text } = ctx;
  const gefunden = []; const artefaktMd = new Map();
  let zaehler = 0; let gekappt = false;
  const stapel = [{ ordner: wurzel.abs, segmente: [] }];
  while (stapel.length) {
    const { ordner, segmente } = stapel.pop();
    let eintraege;
    try { eintraege = await fs.promises.readdir(ordner, { withFileTypes: true }); } catch { continue; }
    for (const d of eintraege) {
      if (++zaehler > MAX_JE_WURZEL) { gekappt = true; break; }
      const name = d.name;
      const abs = path.join(ordner, name);
      if (d.isDirectory()) {
        if (name.startsWith('.') || SPERR_ORDNERNAMEN.includes(name.toLowerCase()) || segmente.length >= MAX_TIEFE) continue;
        if (pfade.istGesperrt(abs)) continue;
        stapel.push({ ordner: abs, segmente: [...segmente, name] });
        continue;
      }
      if (!d.isFile() && !d.isSymbolicLink()) continue;
      if (name === 'ARTEFAKT.md' && d.isFile()) { artefaktMd.set(segmente.join('/'), abs); continue; }
      if (ausschlussGrund(segmente, name)) continue;
      let ziel = abs;
      if (d.isSymbolicLink()) { ziel = pfade.pruefeDateiZiel(abs, wurzel.abs, dateiRegel(name, text)); if (!ziel) continue; }
      else if (pfade.istGesperrt(abs)) continue;
      let st;
      try { st = await fs.promises.stat(ziel); } catch { continue; }
      if (!st.isFile() || st.size > MAX_BYTES) continue;
      gefunden.push({ abs, name, segmente, bytes: st.size, mtimeMs: Math.floor(st.mtimeMs) });
    }
    if (gekappt) break;
  }
  return { gefunden, artefaktMd, gekappt };
}

function artVon(name, wurzel, segmente) {
  const basis = ENDUNGEN[path.extname(name).toLowerCase()];
  if (basis !== 'text') return basis;
  if (wurzel.research && segmente.length === 0) {
    if (name === 'BERICHT.md') return 'bericht';
    if (name === 'PLAN.md') return 'plan';
    if (name.toLowerCase() === 'quellen.md') return 'quellen';
  }
  return 'text';
}

export async function scan(ctx) {
  const { config, pfade, text, register } = ctx;
  const schluessel = ctx.schluessel;
  const kennung = (praefix, ...teile) => praefix + crypto.createHmac('sha256', schluessel).update(teile.join('\0')).digest('hex').slice(0, 20);

  // Wurzeln zusammenstellen (Positivliste)
  const wurzeln = [];
  for (const p of register.projekte) {
    if (!p.repoAbs) continue;
    for (const o of p.artefakt_ordner) {
      const abs = pfade.pruefeInWurzel(path.join(p.repoAbs, o), p.repoAbs);
      if (!abs) continue;
      try { if (!fs.statSync(abs).isDirectory()) continue; } catch { continue; }
      wurzeln.push({ abs, projekt: p.slug, research: false, name: o });
    }
  }
  const erkanntResearch = [];
  if (register.research) {
    let ordner = [];
    try { ordner = await fs.promises.readdir(register.research, { withFileTypes: true }); } catch { /* fehlt */ }
    for (const d of ordner) {
      if (!d.isDirectory() || d.name.startsWith('.') || !/^\d{4}-\d{2}-\d{2}_/.test(d.name)) continue;
      const abs = pfade.pruefeInWurzel(path.join(register.research, d.name), register.research);
      if (!abs || text.hatSperrwort(d.name)) continue;
      const klein = d.name.toLowerCase();
      const treffer = register.projekte.find((p) => p.research_stichworte.some((s) => klein.includes(s)));
      wurzeln.push({ abs, projekt: treffer ? treffer.slug : null, research: true, name: d.name });
      if (!treffer) { try { erkanntResearch.push({ name: text.rein(d.name), art: 'research', zeit: new Date(fs.statSync(abs).mtimeMs).toISOString() }); } catch { /* egal */ } }
    }
  }
  for (const w of register.weitere) wurzeln.push({ abs: w.abs, projekt: w.projekt, research: false, name: w.name });

  const dateien = new Map();   // id → interne Angaben (nie direkt ausgeliefert)
  const proPfad = new Map();   // absoluter Pfad → id (für Inbox-Anhänge)
  const artefakte = [];
  let gekappt = false;

  for (const w of wurzeln) {
    const r = await sammle(w, ctx);
    gekappt = gekappt || r.gekappt;
    // nach Ordner gruppieren
    const jeOrdner = new Map();
    for (const f of r.gefunden) {
      if (text.hatSperrwort(f.name) || f.segmente.some((s) => text.hatSperrwort(s))) continue;
      const k = f.segmente.join('/');
      if (!jeOrdner.has(k)) jeOrdner.set(k, []);
      jeOrdner.get(k).push({ ...f, art: artVon(f.name, w, f.segmente) });
    }
    for (const [rel, liste] of jeOrdner) {
      const ordnerAbs = rel ? path.join(w.abs, rel) : w.abs;
      const md = r.artefaktMd.has(rel) ? await leseArtefaktMd(r.artefaktMd.get(rel)) : null;
      const ordnerAnzeige = text.rein(pfade.kuerze(ordnerAbs));
      const regelAgent = w.research ? config.agent_regeln.research : agentAusRegeln(path.relative(config.home, ordnerAbs), config.agent_regeln.ordner, []);
      const von = (md && md.agent) || regelAgent || null;
      const gruppen = [];
      let rest = liste;
      if (w.research && !rel) {
        // Bericht und Plan sind je ein eigener Eintrag, quellen.md hängt als Anhang daran
        const quellen = liste.find((f) => f.art === 'quellen');
        for (const haupt of liste.filter((f) => f.art === 'bericht' || f.art === 'plan')) gruppen.push({ dateien: quellen ? [haupt, quellen] : [haupt], art: haupt.art, buendel: false, titelDatei: haupt });
        rest = liste.filter((f) => !['bericht', 'plan', 'quellen'].includes(f.art));
        if (!gruppen.length && quellen) rest.push(quellen);
      }
      rest.sort((a, b) => a.mtimeMs - b.mtimeMs || natuerlich.compare(a.name, b.name));
      let aktuell = null;
      for (const f of rest) {
        if (aktuell && f.mtimeMs - aktuell.start <= BUENDEL_MS) { aktuell.dateien.push(f); continue; }
        aktuell = { dateien: [f], start: f.mtimeMs, buendel: true };
        gruppen.push(aktuell);
      }
      for (const g of gruppen) {
        const erste = g.dateien[0];
        const zeit = Math.max(...g.dateien.map((f) => f.mtimeMs));
        if (g.buendel) {
          const zahl = {};
          for (const f of g.dateien) zahl[f.art] = (zahl[f.art] || 0) + 1;
          g.art = Object.entries(zahl).sort((a, b) => b[1] - a[1])[0][0];
          g.buendel = g.dateien.length > 1;
          g.dateien.sort((a, b) => natuerlich.compare(a.name, b.name));
        }
        const id = kennung('a', w.abs, rel, g.buendel ? 'b' : 'e', erste.name, g.buendel ? String(Math.floor(erste.mtimeMs / BUENDEL_MS)) : '');
        const ordnerName = rel ? path.basename(rel) : w.name;
        let titel;
        if (g.titelDatei) titel = (md && md.titel) || `${g.art === 'plan' ? 'Plan' : 'Bericht'}: ${w.name.replace(/^\d{4}-\d{2}-\d{2}_/, '')}`;
        else if (md && md.titel) titel = md.titel;
        else titel = g.buendel ? ordnerName : erste.name;
        const eintraege = g.dateien.map((f) => {
          const fid = kennung('f', f.abs);
          dateien.set(fid, { id: fid, abs: f.abs, wurzel: w.abs, name: f.name, art: f.art === 'quellen' ? 'text' : f.art, bytes: f.bytes, mtimeMs: f.mtimeMs, artefakt: id });
          proPfad.set(f.abs, fid);
          return { id: fid, name: text.rein(f.name), art: f.art === 'quellen' ? 'text' : f.art, bytes: f.bytes, zeit: new Date(f.mtimeMs).toISOString() };
        });
        artefakte.push({
          id, buendel: g.buendel, art: g.art === 'quellen' ? 'text' : g.art, projekt: w.projekt, titel: text.rein(titel),
          beschreibung: md && md.beschreibung ? text.rein(md.beschreibung) : undefined,
          ordner: ordnerAnzeige, zeit: new Date(zeit).toISOString(), von, anzahl: eintraege.length, dateien: eintraege,
        });
      }
    }
  }
  artefakte.sort((a, b) => Date.parse(b.zeit) - Date.parse(a.zeit));
  const anzahlDateien = dateien.size;
  return {
    ok: true,
    detail: `${wurzeln.length} Ordner, ${anzahlDateien} Dateien in ${artefakte.length} Einträgen`,
    hinweis: gekappt ? 'sehr großer Ordner gekürzt' : undefined,
    daten: { artefakte, dateien, proPfad, erkanntResearch },
  };
}

// ───────── Bildmaße (für feste Anzeigegrößen ohne Layout-Sprünge) ─────────
const massCache = new Map();
export async function bildMass(abs, mtimeMs) {
  const k = `${abs}\0${mtimeMs}`;
  if (massCache.has(k)) return massCache.get(k);
  let mass = null;
  try {
    const fh = await fs.promises.open(abs, 'r');
    try {
      const { bytesRead, buffer: b } = await fh.read(Buffer.alloc(65536), 0, 65536, 0);
      if (bytesRead > 24 && b.readUInt32BE(0) === 0x89504e47) mass = { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
      else if (bytesRead > 10 && b.toString('ascii', 0, 3) === 'GIF') mass = { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
      else if (bytesRead > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
        const art = b.toString('ascii', 12, 16);
        if (art === 'VP8X') mass = { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
        else if (art === 'VP8 ') mass = { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
        else if (art === 'VP8L') { const n = b.readUInt32LE(21); mass = { w: 1 + (n & 0x3fff), h: 1 + ((n >> 14) & 0x3fff) }; }
      } else if (bytesRead > 4 && b[0] === 0xff && b[1] === 0xd8) {
        let i = 2;
        while (i + 9 < bytesRead) {
          if (b[i] !== 0xff) { i++; continue; }
          const m = b[i + 1];
          if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { mass = { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) }; break; }
          i += 2 + b.readUInt16BE(i + 2);
        }
      }
    } finally { await fh.close(); }
  } catch { mass = null; }
  if (mass && !(mass.w > 0 && mass.h > 0 && mass.w < 100000 && mass.h < 100000)) mass = null;
  if (massCache.size > 5000) massCache.clear();
  massCache.set(k, mass);
  return mass;
}

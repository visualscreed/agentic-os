// Quelle D – Skills und Subagents (PLAN 3.2). Ordner aus der Konfiguration plus <repo>/.claude/skills der Register-Projekte.
// Wer/Wann/Was kommt aus dem lokalen Git des Ordners (Auto-Commit-Hook). Rückfall ohne Git: Prüfwerte (SHA-256) im
// eigenen Zustand, daraus „neu“, „geändert“, „gelöscht“. Dateiinhalte werden nie ausgeliefert, nur Beschreibung und Diff.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { git, agentAusRegeln } from './hilfen.mjs';
import { namenGesperrt } from '../sicherheit/pfade.mjs';

const TAGE = 14;
const US = '\x1f'; const RS = '\x1e';
const MAX_DIFF_ZEILEN = 400;
const hashCache = new Map();

async function pruefwert(abs, st) {
  const k = `${abs}\0${Math.floor(st.mtimeMs)}\0${st.size}`;
  if (hashCache.has(k)) return hashCache.get(k);
  const h = crypto.createHash('sha256').update(await fs.promises.readFile(abs)).digest('hex');
  if (hashCache.size > 4000) hashCache.clear();
  hashCache.set(k, h);
  return h;
}

/** description aus dem Frontmatter (einzeilig, in Anführungszeichen oder als eingerückter Block). */
export function beschreibungAus(inhalt) {
  const m = inhalt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return '';
  const zeilen = m[1].split(/\r?\n/);
  const i = zeilen.findIndex((z) => /^description:/.test(z));
  if (i < 0) return '';
  let wert = zeilen[i].replace(/^description:\s*/, '').trim();
  if (/^[>|][+-]?$/.test(wert) || wert === '') {
    const teil = [];
    for (let k = i + 1; k < zeilen.length && /^\s+\S/.test(zeilen[k]); k++) teil.push(zeilen[k].trim());
    wert = teil.join(' ');
  }
  return wert.replace(/^(["'])([\s\S]*)\1$/, '$2').slice(0, 600);
}

/** Dateien eines Skills (ohne Verstecktes), höchstens 200, Tiefe 4. */
async function dateienIn(ordner) {
  const out = [];
  const stapel = [{ o: ordner, rel: '', tiefe: 0 }];
  while (stapel.length && out.length < 200) {
    const { o, rel, tiefe } = stapel.pop();
    let e = [];
    try { e = await fs.promises.readdir(o, { withFileTypes: true }); } catch { continue; }
    for (const d of e) {
      if (d.name.startsWith('.') || d.name === 'node_modules') continue;
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) { if (tiefe < 4) stapel.push({ o: path.join(o, d.name), rel: r, tiefe: tiefe + 1 }); }
      else if (d.isFile()) out.push(r);
    }
  }
  return out.sort();
}

async function leseKopf(datei) {
  try {
    const fh = await fs.promises.open(datei, 'r');
    try { const { bytesRead, buffer } = await fh.read(Buffer.alloc(8192), 0, 8192, 0); return buffer.subarray(0, bytesRead).toString('utf8'); } finally { await fh.close(); }
  } catch { return ''; }
}

/** Liest einen Skill-Ordner: Einträge mit Dateien und Prüfwerten. */
async function leseOrdner(wurzel) {
  const eintraege = new Map(); // name → { name, art, haupt, dateien:[rel], pruef:{rel:sha} }
  let e = [];
  try { e = await fs.promises.readdir(wurzel.abs, { withFileTypes: true }); } catch { return eintraege; }
  for (const d of e) {
    if (d.name.startsWith('.')) continue;
    if (d.isDirectory()) {
      const dateien = await dateienIn(path.join(wurzel.abs, d.name));
      if (!dateien.includes('SKILL.md')) continue;
      const pruef = {};
      for (const r of dateien) { try { const abs = path.join(wurzel.abs, d.name, r); pruef[`${d.name}/${r}`] = await pruefwert(abs, await fs.promises.stat(abs)); } catch { /* verschwunden */ } }
      eintraege.set(d.name, { name: d.name, art: 'skill', haupt: `${d.name}/SKILL.md`, dateien: dateien.map((r) => `${d.name}/${r}`), pruef });
    } else if (d.isFile() && d.name.endsWith('.md') && wurzel.agenten) {
      const name = d.name.slice(0, -3);
      const abs = path.join(wurzel.abs, d.name);
      let sha = '';
      try { sha = await pruefwert(abs, await fs.promises.stat(abs)); } catch { continue; }
      eintraege.set(name, { name, art: 'agent', haupt: d.name, dateien: [d.name], pruef: { [d.name]: sha } });
    }
  }
  return eintraege;
}

/** Änderungen der letzten 14 Tage aus dem Git des Ordners. Der allererste Commit (ohne Eltern) gilt als Ausgangsstand. */
async function gitAenderungen(wurzel, ctx) {
  if (!fs.existsSync(path.join(wurzel.abs, '.git'))) return null;
  let roh;
  try { roh = await git(wurzel.abs, ['log', `--since=${TAGE}.days`, '--max-count=300', '--name-status', '--no-renames', `--format=${RS}%H${US}%P${US}%an${US}%aI${US}%s`], 4000); }
  catch (err) { if (/does not have any commits/i.test(String(err.stderr || err.message))) return new Map(); throw err; }
  const je = new Map(); // name → { commit, zeit, agent, dateien:[{name,status}], neu }
  for (const block of roh.split(RS)) {
    const zeilen = block.split('\n');
    const [hash, eltern, autor, zeit, betreff] = (zeilen.shift() || '').split(US);
    if (!hash || !zeit) continue;
    if (!eltern) continue; // Ausgangsstand
    const mAgent = (betreff || '').match(/geändert durch ([a-z0-9][a-z0-9_-]{0,39})/);
    const agent = mAgent ? mAgent[1] : agentAusRegeln(autor, ctx.config.agent_regeln.autoren, ctx.config.agenten);
    for (const z of zeilen) {
      const m = z.match(/^([AMD])\t(.+)$/);
      if (!m) continue;
      const pfad = m[2];
      const erstes = pfad.split('/')[0];
      const name = pfad.includes('/') ? erstes : erstes.replace(/\.md$/, '');
      if (!je.has(name)) je.set(name, { commit: hash, zeit: new Date(zeit).toISOString(), agent, dateien: [], neu: false, haupt: null });
      const x = je.get(name);
      if (x.commit === hash) x.dateien.push({ name: pfad, status: m[1] === 'A' ? 'neu' : m[1] === 'D' ? 'gelöscht' : 'geändert' });
      const istHaupt = pfad === `${name}/SKILL.md` || pfad === `${name}.md`;
      if (istHaupt && m[1] === 'A') x.neu = true;
      if (istHaupt && x.haupt === null) x.haupt = m[1]; // jüngster Stand der Hauptdatei
    }
  }
  return je;
}

export async function scan(ctx) {
  const { config, pfade, text, register, zustand } = ctx;
  const wurzeln = [];
  for (const o of config.skills) {
    const abs = pfade.pruefeWurzel(o, { versteckt: true }); // aus der Konfigurationsdatei, z. B. ~/.claude/skills
    if (abs) wurzeln.push({ abs, schluessel: pfade.kuerze(path.resolve(o)), agenten: path.basename(o) === 'agents', projekt: null });
  }
  for (const p of register.projekte) {
    if (!p.repoAbs) continue;
    const abs = pfade.pruefeInWurzel(path.join(p.repoAbs, '.claude', 'skills'), p.repoAbs);
    if (abs) wurzeln.push({ abs, schluessel: `projekt:${p.slug}`, agenten: false, projekt: p.slug });
  }
  const merk = zustand.lies('skill-pruefwerte', { ordner: {} });
  let merkGeaendert = false;
  const jetztIso = new Date(ctx.jetzt).toISOString();
  const grenze = ctx.jetzt - TAGE * 86400000;
  const skills = []; const intern = new Map(); const ausfaelle = [];

  for (const w of wurzeln) {
    const eintraege = await leseOrdner(w);
    let gitInfo = null;
    try { gitInfo = await gitAenderungen(w, ctx); } catch { ausfaelle.push(w.schluessel); }
    // Prüfwerte fortschreiben
    const erstlauf = !merk.ordner[w.schluessel];
    const alt = merk.ordner[w.schluessel] || (merk.ordner[w.schluessel] = {});
    const aktuell = new Set();
    for (const e of eintraege.values()) {
      for (const [rel, sha] of Object.entries(e.pruef)) {
        aktuell.add(rel);
        const a = alt[rel];
        if (!a) { alt[rel] = { sha, erstmals: erstlauf ? null : jetztIso, geaendert: null }; merkGeaendert = true; }
        else if (a.sha !== sha || a.geloescht) { alt[rel] = { sha, erstmals: a.erstmals, geaendert: jetztIso }; merkGeaendert = true; }
      }
    }
    for (const [rel, a] of Object.entries(alt)) {
      if (aktuell.has(rel)) continue;
      if (!a.geloescht) { a.geloescht = jetztIso; merkGeaendert = true; }
      else if (Date.parse(a.geloescht) < grenze) { delete alt[rel]; merkGeaendert = true; }
    }
    const namen = new Set([...eintraege.keys(), ...(gitInfo ? gitInfo.keys() : [])]);
    for (const [rel, a] of Object.entries(alt)) if (a.geloescht) namen.add(rel.includes('/') ? rel.split('/')[0] : rel.replace(/\.md$/, ''));

    for (const name of namen) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) || text.hatSperrwort(name)) continue;
      const e = eintraege.get(name);
      const g = gitInfo ? gitInfo.get(name) : null;
      // Prüfwert-Sicht: jüngste Änderung an Dateien dieses Eintrags
      const eigene = Object.entries(alt).filter(([rel]) => rel === `${name}.md` || rel.startsWith(`${name}/`));
      let pz = null; let pStatus = null; const pDateien = [];
      for (const [rel, a] of eigene) {
        const z = a.geloescht || a.geaendert || a.erstmals;
        if (!z || Date.parse(z) < grenze) continue;
        const st = a.geloescht ? 'gelöscht' : a.geaendert ? 'geändert' : 'neu';
        pDateien.push({ name: rel, status: st });
        if (!pz || z > pz) pz = z;
      }
      if (pz) {
        const hauptRel = e ? e.haupt : eigene.map(([rel]) => rel).find((rel) => rel === `${name}.md` || rel === `${name}/SKILL.md`);
        const h = hauptRel ? alt[hauptRel] : null;
        pStatus = !e ? 'gelöscht' : h && h.erstmals && Date.parse(h.erstmals) >= grenze && !h.geaendert ? 'neu' : 'geändert';
      }
      let status = 'unverändert'; let zeit = null; let quelle = 'pruefwert'; let agent = null; let commit; let dateien = [];
      if (g && (!pz || g.zeit >= pz)) {
        status = !e || g.haupt === 'D' ? 'gelöscht' : g.neu ? 'neu' : 'geändert';
        zeit = g.zeit; quelle = 'git'; agent = g.agent; commit = g.commit.slice(0, 7); dateien = g.dateien;
      } else if (pz) { status = pStatus; zeit = pz; dateien = pDateien; }
      else if (!e) continue; // weder vorhanden noch kürzlich gelöscht
      let beschreibung = '';
      if (e) beschreibung = beschreibungAus(await leseKopf(path.join(w.abs, e.haupt)));
      if (!zeit && e) { try { zeit = new Date((await fs.promises.stat(path.join(w.abs, e.haupt))).mtimeMs).toISOString(); } catch { zeit = jetztIso; } }
      const kennung = w.projekt ? `${w.projekt}:${name}` : name;
      if (intern.has(kennung)) continue;
      intern.set(kennung, { wurzel: w.abs, commitVoll: g && quelle === 'git' ? g.commit : null, pfade: dateien.map((d) => d.name) });
      skills.push({
        name: kennung, art: e ? e.art : (w.agenten ? 'agent' : 'skill'), status, agent, zeit, quelle, ...(commit ? { commit } : {}),
        beschreibung: text.rein(beschreibung), projekt: w.projekt,
        dateien: (dateien.length ? dateien : (e ? e.dateien.map((n) => ({ name: n, status: 'unverändert' })) : [])).slice(0, 60).map((d) => ({ name: text.rein(d.name), status: d.status })),
      });
    }
  }
  if (merkGeaendert) { try { zustand.schreibe('skill-pruefwerte', merk); } catch (err) { ctx.log.warn('pruefwerte_nicht_gespeichert', { grund: err.code }); } }
  skills.sort((a, b) => (b.zeit || '').localeCompare(a.zeit || ''));
  const bewegt = skills.filter((s) => s.status !== 'unverändert').length;
  return {
    ok: ausfaelle.length === 0,
    detail: ausfaelle.length ? 'Git eines Skill-Ordners nicht lesbar' : `${skills.length} Skills und Subagents, ${bewegt} neu oder geändert`,
    daten: { skills, intern },
  };
}

/** Darf der Inhalt dieser Skill-Datei im Diff erscheinen? Dieselben Namensregeln wie für Dateien (ohne Dateiart: Skills enthalten Skripte). */
const diffErlaubt = (p, text) => { const teile = p.split('/'); const name = teile.pop(); return !namenGesperrt(teile, name) && !text.hatSperrwort(p); };

/** Diff eines Skill-Commits (nur Text, höchstens 400 Zeilen), durch den Text-Filter. */
export async function diffFuer(eintrag, text) {
  if (!eintrag || !eintrag.commitVoll || !/^[0-9a-f]{40,64}$/.test(eintrag.commitVoll)) return [];
  const pfade = eintrag.pfade.filter((p) => !p.startsWith('-') && !p.includes('\0') && diffErlaubt(p, text)).slice(0, 20);
  if (!pfade.length) return [];
  let roh;
  try { roh = await git(eintrag.wurzel, ['show', eintrag.commitVoll, '--format=', '--unified=3', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--', ...pfade], 4000); } catch { return []; }
  // Erst über den ganzen Diff filtern: mehrzeilige Muster (private Schlüssel) erkennt der Filter nur am Stück.
  roh = text.rein(roh);
  const out = []; let aktuell = null; let gesamt = 0; let gezeigt = 0; let alt = 0; let neu = 0;
  for (const z of roh.split('\n')) {
    if (z.startsWith('diff --git ')) { aktuell = null; continue; }
    if (z.startsWith('+++ ')) { const n = z.slice(4).replace(/^b\//, ''); if (n !== '/dev/null') { aktuell = { datei: text.rein(n), zeilen: [] }; out.push(aktuell); } continue; }
    if (z.startsWith('--- ')) { if (!aktuell) { const n = z.slice(4).replace(/^a\//, ''); if (n !== '/dev/null') { aktuell = { datei: text.rein(n), zeilen: [] }; out.push(aktuell); } } continue; }
    if (!aktuell || /^(index |new file|deleted file|similarity|rename |Binary files|old mode|new mode)/.test(z)) continue;
    const kopf = z.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (kopf) { alt = Number(kopf[1]); neu = Number(kopf[2]); if (gezeigt < MAX_DIFF_ZEILEN) aktuell.zeilen.push({ t: 'kopf', text: z.slice(0, 200) }); continue; }
    const t = z[0];
    if (t !== '+' && t !== '-' && t !== ' ') continue;
    gesamt++;
    const n = t === '-' ? alt++ : t === '+' ? neu++ : (alt++, neu++);
    if (gezeigt >= MAX_DIFF_ZEILEN) continue;
    gezeigt++;
    aktuell.zeilen.push({ t, n, text: text.rein(z.slice(1, 400)) });
  }
  if (gesamt > gezeigt && out.length) out[out.length - 1].gekuerzt = { gezeigt, gesamt };
  return out.filter((d) => d.zeilen.length);
}

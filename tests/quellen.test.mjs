// Quellen-Adapter gegen ein Test-Home (PLAN 3.2/3.3, Auftrag 7.3 Punkt 3 und 7): git, dateien, hindsight, skills, inbox.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { erstelleZustand } from '../server/zustand.mjs';
import { erstellePfadWaechter } from '../server/sicherheit/pfade.mjs';
import { erstelleTextFilter } from '../server/sicherheit/text.mjs';
import { erstelleIndex } from '../server/index.mjs';
import { diffFuer, beschreibungAus } from '../server/quellen/skills.mjs';
import { parseStand, holeStand } from '../server/quellen/hindsight.mjs';
import * as hindsightQuelle from '../server/quellen/hindsight.mjs';
import { bildMass } from '../server/quellen/dateien.mjs';
import { suche } from '../server/suche.mjs';
import { MASKE } from '../server/gemeinsam.mjs';
import { aufraeumen, schreibe, MUSTER, PNG, inboxKommando, git, commit, GEHEIM } from './hilfen.mjs';
import { baueHeim, testConfig, starteHindsight } from './fixture.mjs';

let f, hs, config, index, s, text, log;
const baue = (cfg, uhr) => {
  const filter = erstelleTextFilter(cfg); const zeilen = [];
  const l = { info: (e, x) => zeilen.push({ e, ...x }), warn: (e, x) => zeilen.push({ e, ...x }), fehler: (e, x) => zeilen.push({ e, ...x }) };
  return { index: erstelleIndex({ config: cfg, pfade: erstellePfadWaechter(cfg), text: filter, zustand: erstelleZustand(cfg.zustand), log: l, uhr }), text: filter, log: zeilen };
};
const neuerIndex = (cfg, uhr) => baue(cfg, uhr).index;
before(async () => {
  f = baueHeim('quellen');
  hs = await starteHindsight();
  config = testConfig(f.heim, hs.url);
  ({ index, text, log } = baue(config));
  s = await index.scanne();
});
after(async () => { await hs.stopp(); aufraeumen(f.heim); });

const alleNamen = () => s.artefakte.flatMap((a) => a.dateien.map((d) => d.name));
const artefakt = (teil) => s.artefakte.find((a) => a.titel.includes(teil));

test('Dateien: nur Erlaubtes aus freigegebenen Ordnern, nie Geheimes (E5)', () => {
  const namen = alleNamen();
  for (const n of ['kalender-a-390.png', 'kalender-b-390.png', 'seite-1.png', 'seite-12.png', 'angebot.pdf', 'angebot-link.pdf', 'film.mp4', 'index.html', 'notiz.md', 'tour.pdf', 'BERICHT.md', 'PLAN.md', 'onepager.docx']) assert.ok(namen.includes(n), n + ' fehlt');
  const verboten = ['.env', 'produktion.env', 'config.local.php', 'config.local.png', 'kunde.png', 'kunden.pdf', 'bild.png', 'x.png', 'zugang.key', 'server.pem', 'daten.sqlite', 'daten.db',
    'fehler.log', 'skript.sh', 'riesig.png', 'zugangsdaten.png', 'chart.png', 'aussen.png', 'stil.css', 'app.js', 'schrift.woff2', 'zugang.env', 'ledger.md', 'alt.png', 'geheim.png', 'verlauf.md', 'README.md', 'ARTEFAKT.md', 'lauf.log'];
  for (const n of verboten) assert.ok(!namen.includes(n), n + ' darf nicht gelistet sein');
  assert.ok(!namen.some((n) => /trading/i.test(n)), 'Dateiname mit gesperrtem Thema');
  for (const d of s.dateien.values()) {
    assert.ok(!/finanzen|\.claude\/(projects|\.credentials)|\.config|\.hermes|\.hindsight|backups|private|node_modules/.test(d.abs), d.abs);
    assert.match(d.id, /^f[0-9a-f]{20}$/);
  }
  assert.ok(!JSON.stringify(s.artefakte).includes(f.heim), 'kein absoluter Pfad in den Daten');
});

test('Dateien: Bündeln (gleicher Ordner, 60 Minuten), Titel aus ARTEFAKT.md, Typ-Regeln für Research', () => {
  const shots = s.artefakte.filter((a) => a.ordner.endsWith('c5-screenshots'));
  assert.equal(shots.length, 2, 'Nachzügler nach über 60 Minuten ist ein eigener Eintrag');
  const buendel = shots.find((a) => a.buendel);
  assert.equal(buendel.anzahl, 12); assert.equal(buendel.titel, 'c5-screenshots'); assert.equal(buendel.art, 'bild'); assert.equal(buendel.projekt, 'alpha');
  assert.deepEqual(buendel.dateien.slice(0, 3).map((d) => d.name), ['seite-1.png', 'seite-2.png', 'seite-3.png'], 'natürliche Sortierung');
  assert.equal(shots.find((a) => !a.buendel).titel, 'nachzuegler.png');
  const d2 = artefakt('Kalender-Entwurf D2');
  assert.equal(d2.anzahl, 2); assert.equal(d2.beschreibung, 'Zwei Farbvarianten für den Kalender.'); assert.equal(d2.von, 'designer'); assert.equal(d2.ordner, '~/projects/alpha/design/d2');
  const bericht = s.artefakte.find((a) => a.art === 'bericht');
  assert.equal(bericht.titel, 'Bericht: alpha-recherche'); assert.equal(bericht.projekt, 'alpha'); assert.equal(bericht.von, 'researcher');
  assert.deepEqual(bericht.dateien.map((d) => d.name), ['BERICHT.md', 'quellen.md'], 'quellen.md nur als Anhang');
  const plan = s.artefakte.find((a) => a.art === 'plan');
  assert.equal(plan.projekt, null, 'ohne Projekt');
  assert.equal(s.artefakte.find((a) => a.dateien.some((d) => d.name === 'onepager.docx')).projekt, 'gamma');
  assert.ok(!s.artefakte.some((a) => /auswertung/.test(a.ordner)), 'Research-Ordner mit gesperrtem Thema fehlt ganz');
  assert.equal(s.artefakte.find((a) => a.dateien.some((d) => d.name === 'index.html')).art, 'entwurf');
  for (let i = 1; i < s.artefakte.length; i++) assert.ok(s.artefakte[i - 1].zeit >= s.artefakte[i].zeit, 'neueste zuerst');
});

test('Dateien: Bildmaße aus dem Dateikopf', async () => {
  assert.deepEqual(await bildMass(f.p('projects/alpha/design/d2/kalender-a-390.png'), 1), { w: 1, h: 1 });
  assert.equal(await bildMass(f.p('projects/alpha/design/angebot.pdf'), 1), null);
  assert.equal(await bildMass(f.p('gibt/es/nicht.png'), 1), null);
});

test('Git: Hauptzweig mit --first-parent, Nebenzweige nur als Zähler, Worktrees gehören zum Projekt, Texte gefiltert', () => {
  const a = s.commits.alpha;
  assert.equal(a.haupt, 'main');
  assert.deepEqual(a.main.map((c) => c.text), [`${MASKE} verlinkt`, `Zugang eingetragen ${MASKE}`, 'Kalender: Varianten A und B'], 'nur 14 Tage, Geheimnis und gesperrtes Thema ersetzt');
  assert.ok(a.main.every((c) => /^[0-9a-f]{7}$/.test(c.hash) && c.agent === 'coder'));
  assert.deepEqual(a.branches.map((b) => [b.name, b.neu, b.text, b.agent]), [['cmp/versuch', 2, 'Versuch 2', 'designer']]);
  assert.equal(s.commits.beta.haupt, 'master');
  assert.equal(s.commits.beta.main.length, 1);
  assert.equal(s.commits.gamma, undefined, 'Projekt ohne Repository');
  assert.ok(!s.erkannt.some((e) => e.name === 'alpha-wt'), 'Worktree ist kein eigenes Projekt');
  assert.ok(!s.register.projekte.some((p) => p.slug.includes('wt')));
});

test('Neu erkannt: Ordner mit eigenem Git und Research-Ordner ohne Projekt – nur Name und Datum', () => {
  const namen = s.erkannt.map((e) => e.name).sort();
  assert.deepEqual(namen, ['2026-11-10_umzug', 'neuprojekt']);
  for (const e of s.erkannt) assert.deepEqual(Object.keys(e).sort(), ['art', 'name', 'zeit']);
  assert.ok(!alleNamen().includes('x.png'), 'keine Inhalte aus nicht eingetragenen Ordnern');
});

test('Skills: neu, geändert, gelöscht aus dem Git mit Agent und Zeit; Ausgangsstand zählt nicht; Finanz-Skills fehlen', async () => {
  const k = Object.fromEntries(s.skills.map((x) => [x.name, x]));
  assert.deepEqual(Object.keys(k).sort(), ['alpha:deploy-alpha', 'alt-skill', 'designer', 'memory-filing', 'neu-skill', 'ruhig']);
  assert.deepEqual([k['memory-filing'].status, k['memory-filing'].agent, k['memory-filing'].quelle], ['geändert', 'librarian', 'git']);
  assert.deepEqual([k['neu-skill'].status, k['neu-skill'].agent], ['neu', 'coder']);
  assert.deepEqual(k['neu-skill'].dateien.map((d) => d.name).sort(), ['neu-skill/SKILL.md', 'neu-skill/references/regeln.md']);
  assert.deepEqual([k['alt-skill'].status, k['alt-skill'].agent], ['gelöscht', 'hq']);
  assert.equal(k.ruhig.status, 'unverändert'); assert.equal(k.ruhig.beschreibung, 'Bleibt unverändert, über zwei Zeilen.');
  assert.deepEqual([k.designer.art, k.designer.status, k.designer.beschreibung], ['agent', 'unverändert', 'Entwurf und Gestaltung']);
  assert.equal(k['alpha:deploy-alpha'].projekt, 'alpha');
  assert.equal(k['neu-skill'].beschreibung, 'Ganz neu');
  assert.ok(!s.skills.some((x) => x.name === 'buchhaltung'), 'Skill aus gesperrtem Ordner');
  const diff = await diffFuer(s.skillsIntern.get('memory-filing'), text);
  assert.equal(diff.length, 1); assert.equal(diff[0].datei, 'memory-filing/SKILL.md');
  assert.deepEqual(diff[0].zeilen.filter((z) => z.t === '+').map((z) => z.text), ['Text neu', `Schlüssel ${MASKE}`]);
  assert.deepEqual(diff[0].zeilen.filter((z) => z.t === '-').map((z) => z.text), ['Text']);
  assert.deepEqual(await diffFuer({ wurzel: f.p('.claude/skills'), commitVoll: '--output=/tmp/x', pfade: ['a'] }, text), [], 'keine Optionen als Commit');
  assert.equal(beschreibungAus('kein Frontmatter'), '');
});

test('Skills: Rückfall ohne Git – Prüfwerte melden neu, geändert, gelöscht', async () => {
  const heim = f.heim;
  const ordner = path.join(heim, 'ohne-git/skills');
  schreibe(path.join(ordner, 'bestand/SKILL.md'), '---\nname: bestand\ndescription: war schon da\n---\n');
  schreibe(path.join(ordner, 'weg/SKILL.md'), '---\nname: weg\ndescription: geht\n---\n');
  const cfg = testConfig(heim, null, { skills: ['~/ohne-git/skills'], zustand: path.join(heim, '.local/share/agentic-os/pruef') });
  const idx = neuerIndex(cfg);
  let k = Object.fromEntries((await idx.scanne()).skills.map((x) => [x.name, x]));
  assert.equal(k.bestand.status, 'unverändert', 'erster Lauf ist der Ausgangsstand');
  schreibe(path.join(ordner, 'bestand/SKILL.md'), '---\nname: bestand\ndescription: geändert per cp\n---\nneu\n');
  schreibe(path.join(ordner, 'frisch/SKILL.md'), '---\nname: frisch\ndescription: neu per cp\n---\n');
  fs.rmSync(path.join(ordner, 'weg'), { recursive: true });
  k = Object.fromEntries((await idx.scanne()).skills.map((x) => [x.name, x]));
  assert.deepEqual([k.bestand.status, k.bestand.quelle, k.bestand.agent], ['geändert', 'pruefwert', null]);
  assert.deepEqual([k.frisch.status, k.frisch.quelle], ['neu', 'pruefwert']);
  assert.deepEqual([k.weg.status, k.weg.quelle], ['gelöscht', 'pruefwert']);
  assert.equal(fs.statSync(path.join(cfg.zustand, 'skill-pruefwerte.json')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(cfg.zustand).mode & 0o777, 0o700);
});

test('Inbox: gültige Einträge, fehlerhafte bleiben sichtbar, Anhänge nur aus dem Index', () => {
  assert.equal(s.inbox.length, 4);
  assert.deepEqual(s.fehler.map((x) => x.datei).sort(), ['20261112-090000_alpha_kaputt.json', '20261112-090001_alpha_geheim.json']);
  assert.match(s.fehler.find((x) => x.datei.includes('kaputt')).grund, /kein gültiges JSON/);
  const g = s.fehler.find((x) => x.datei.includes('geheim')).grund;
  assert.match(g, /Geheimnis-Muster/); for (const m of MUSTER) assert.ok(!m.test(g));
  const e = s.inbox.find((x) => x.id === f.ids.frage);
  assert.equal(e.anhaenge.length, 1); assert.equal(e.anhaenge[0].name, 'kalender-a-390.png'); assert.match(e.anhaenge[0].datei, /^f[0-9a-f]{20}$/); assert.ok(e.anhaenge[0].artefakt);
  assert.equal(e.von.rc_session, 'rc_abc123'); assert.equal(e.von.cwd, undefined, 'Arbeitsordner wird nicht ausgeliefert');
  assert.equal(e.anhaenge_roh, undefined);
  assert.equal(s.inbox.find((x) => x.id === f.ids.erledigt).status, 'beantwortet');
  assert.equal(s.quellen.find((q) => q.id === 'inbox').hinweis, '2 fehlerhaft');
});

test('Hindsight: nur GET auf Stand-Dokumente der einen Bank; ok, fehlt, veraltet; Text gefiltert; Protokoll nennt Bank', async () => {
  assert.equal(s.stand.alpha.status, 'ok');
  assert.equal(s.stand.alpha.stand, `Kalender steht. Zugang liegt unter ${MASKE} bereit.`);
  assert.equal(s.stand.alpha.naechster, 'Farbwahl klären, Designer'); assert.equal(s.stand.alpha.live, 'https://vorschau.example/alpha'); assert.equal(s.stand.alpha.veraltet, false);
  assert.equal(s.stand.beta.status, 'fehlt');
  assert.equal(s.stand.gamma.status, 'ok'); assert.equal(s.stand.gamma.veraltet, true);
  assert.ok(hs.anfragen.length >= 3);
  for (const a of hs.anfragen) { assert.equal(a.methode, 'GET'); assert.match(a.pfad, /^\/v1\/default\/banks\/testbank\/documents\/stand%3A(alpha|beta|gamma)$/); }
  const zeilen = log.filter((z) => z.e === 'hindsight_abruf');
  assert.ok(zeilen.length >= 3 && zeilen.every((z) => z.bank === 'testbank' && z.methode === 'GET' && /^stand:/.test(z.dokument)));
  await assert.rejects(() => holeStand(config, 'irgendein-dokument', { info() {} }), /Nur Stand-Dokumente/);
  await assert.rejects(() => holeStand(config, 'stand:../../banks/andere', { info() {} }), /Nur Stand-Dokumente/);
  assert.deepEqual(parseStand('[IST-STAND] X – Stand 01.02.2026\nStand: A.\nWartet auf: niemand'), { projekt: 'X', datum: '01.02.2026', stand: 'A.', naechster: '', wartet: 'niemand', entschieden: '', live: '' });
});

const standAntwort = (t) => async () => new Response(JSON.stringify({ original_text: t, updated_at: new Date().toISOString() }), { status: 200, headers: { 'content-type': 'application/json' } });

test('Hindsight: langer Stand (8578 Zeichen) – „Live/Vorschau“ hinter Zeichen 8000 kommt an', async () => {
  // Nachbau des Falls vom 25.11.2026: 8578 Zeichen, „Live/Vorschau:“ bei Zeichen ~8464. Nur Testdaten.
  const kopf = '[IST-STAND] Lang – Stand 25.11.2026\nStand: Läuft.\nNächster Schritt: Prüfen\nWartet auf: niemand\n';
  const ende = 'Zuletzt entschieden: 25.11.2026 – lang\nLive/Vorschau: https://vorschau.example/lang\n';
  let mitte = '';
  for (let i = 0; (kopf + mitte + ende).length < 8578; i++) mitte += `- Notiz ${i}: entscheidung:test:2026-11-25-langer-dokument-name bleibt stehen.\n`;
  const lang = (kopf + mitte + ende).slice(0, 8578 - ende.length).replace(/[^\n]*$/, '') + ende;
  assert.ok(lang.indexOf('Live/Vorschau:') > 8000, `Feld steht hinter Zeichen 8000 (bei ${lang.indexOf('Live/Vorschau:')})`);
  const r = await holeStand(config, 'stand:lang', { info() {} }, standAntwort(lang));
  assert.equal(r.status, 'ok');
  const f = parseStand(text.rein(r.text));
  assert.equal(f.live, 'https://vorschau.example/lang');
  assert.equal(f.entschieden, '25.11.2026 – lang');
});

test('Hindsight: Obergrenze für sehr große Stände schneidet an einer Zeilengrenze; Anzeigetext je Feld gekürzt', async () => {
  const { STAND_MAX_ZEICHEN, STAND_FELD_MAX } = hindsightQuelle;
  assert.ok(Number.isInteger(STAND_MAX_ZEICHEN) && Number.isInteger(STAND_FELD_MAX), 'Grenzen sind benannt und exportiert');
  const zeile = 'x'.repeat(99);
  const riesig = 'Stand: A.\n' + (zeile + '\n').repeat(Math.ceil(STAND_MAX_ZEICHEN / 100) + 10) + 'Live/Vorschau: https://zu-weit.example\n';
  const r = await holeStand(config, 'stand:riesig', { info() {} }, standAntwort(riesig));
  assert.ok(r.text.length <= STAND_MAX_ZEICHEN, 'Obergrenze greift');
  assert.ok(r.text.split('\n').every((z) => z === '' || z === 'Stand: A.' || z === zeile), 'keine angeschnittene Zeile');
  assert.equal(parseStand(r.text).live, '', 'Felder hinter der Obergrenze fehlen bewusst');
  const g = parseStand('Stand: ' + 'y'.repeat(STAND_FELD_MAX + 500));
  assert.equal(g.stand.length, STAND_FELD_MAX); assert.ok(g.stand.endsWith('…'));
});

test('C2 Stand-Kopf: lange Leerzeichenfolge ohne Treffer braucht unter 50 ms; Kopf nur aus der ersten Zeile', () => {
  const boese = '[IST-STAND] ' + ' '.repeat(50000) + 'x';
  const t0 = performance.now();
  const f = parseStand(boese + '\nStand: A.');
  const ms = performance.now() - t0;
  assert.ok(ms < 50, `parseStand dauerte ${ms.toFixed(1)} ms`);
  assert.equal(f.projekt, ''); assert.equal(f.stand, 'A.');
  // über Zeilen hinweg kein Kopf mehr
  assert.equal(parseStand('[IST-STAND] X\n– Stand 01.02.2026').datum, '');
  assert.deepEqual([parseStand('[IST-STAND] X – Stand 01.02.2026\nStand: A.').projekt, parseStand('[IST-STAND]\tX - Stand 01.02.2026').datum], ['X', '01.02.2026']);
});

test('C8 Stand-Kopf: Projekt und Datum werden wie die Felder gekürzt', () => {
  const { STAND_KOPF_MAX } = hindsightQuelle;
  const f = parseStand('[IST-STAND] ' + 'p'.repeat(STAND_KOPF_MAX + 50) + ' – Stand ' + 'd'.repeat(STAND_KOPF_MAX + 50));
  assert.equal(f.projekt.length, STAND_KOPF_MAX); assert.ok(f.projekt.endsWith('…'));
  assert.equal(f.datum.length, STAND_KOPF_MAX); assert.ok(f.datum.endsWith('…'));
});

test('C3 Zeilen über 4000 Zeichen gehen nicht in den Filter: verworfen (Felder mit Hinweis), Laufzeit klein, kein Geheimnis-Rest', () => {
  const { entschaerfe, STAND_ZEILE_MAX } = hindsightQuelle;
  assert.equal(STAND_ZEILE_MAX, 4000);
  const geheim = GEHEIM.anthropic;
  const lang = 'Stand: ' + 'a'.repeat(4100) + geheim + 'b'.repeat(100);
  const notiz = '- ' + ('x ' + geheim + ' ').repeat(300);
  const roh = '[IST-STAND] P – Stand 25.11.2026\n' + lang + '\nNächster Schritt: Weiter\n' + notiz + '\n';
  const t0 = performance.now();
  const f = parseStand(text.rein(entschaerfe(roh)));
  const ms = performance.now() - t0;
  assert.ok(ms < 100, `dauerte ${ms.toFixed(1)} ms`);
  assert.equal(f.stand, '[Zeile zu lang, nicht angezeigt]');
  assert.equal(f.naechster, 'Weiter');
  const aus = entschaerfe(roh);
  assert.ok(!aus.includes(geheim.slice(0, 12)), 'nichts aus der langen Zeile bleibt übrig, auch kein halbes Geheimnis');
  assert.ok(!aus.includes('x '), 'lange Notiz-Zeile ganz verworfen');
  // Laufzeit im Filter: 60 000 Zeichen in einer Zeile ohne Umbruch
  const t1 = performance.now();
  text.rein(entschaerfe('Stand: ' + 'sk-ant-'.repeat(9000)));
  assert.ok(performance.now() - t1 < 50);
});

test('C9 Stand ohne Zeilenumbruch in den ersten 64 000 Zeichen gilt als „fehlt“ (mit Grund), nicht still leer', async () => {
  const { STAND_MAX_ZEICHEN } = hindsightQuelle;
  const zeilen = [];
  const r = await holeStand(config, 'stand:ohne-umbruch', { info() {}, warn: (e, x) => zeilen.push({ e, ...x }) }, standAntwort('Stand: ' + 'z'.repeat(STAND_MAX_ZEICHEN + 10)));
  assert.equal(r.status, 'fehlt'); assert.equal(r.grund, 'zu_lang');
  assert.ok(zeilen.some((z) => z.e === 'hindsight_stand_zu_lang'));
  const kurz = await holeStand(config, 'stand:kurz', { info() {} }, standAntwort('Stand: ohne Umbruch, aber kurz'));
  assert.equal(kurz.status, 'ok'); assert.equal(parseStand(kurz.text).stand, 'ohne Umbruch, aber kurz');
});

test('E9 Ausfall einer Quelle: Hindsight aus und Repo weg – der Rest lädt, die Quelle trägt einen Hinweis', async () => {
  hs.ausfall(true);
  fs.renameSync(f.p('projects/beta'), f.p('projects/beta-weg'));
  try {
    const x = await index.scanne();
    assert.deepEqual(x.stand.alpha, { status: 'ausfall' });
    const q = Object.fromEntries(x.quellen.map((z) => [z.id, z]));
    assert.equal(q.hindsight.ok, false); assert.equal(q.hindsight.detail, 'nicht erreichbar');
    assert.equal(q.git.ok, false); assert.match(q.git.detail, /beta/);
    assert.equal(x.commits.beta.ausfall, true);
    assert.ok(q.inbox.ok && q.dateien.ok && q.skills.ok);
    assert.equal(x.inbox.length, 4); assert.ok(x.artefakte.length > 5); assert.equal(x.commits.alpha.main.length, 3);
  } finally { hs.ausfall(false); fs.renameSync(f.p('projects/beta-weg'), f.p('projects/beta')); }
  const y = await index.scanne();
  assert.ok(y.quellen.every((z) => z.ok), 'nach der Störung wieder alles ok');
});

test('E3 Neue Inbox-Datei erscheint spätestens nach einem Scan-Intervall, „erledigt“ verschwindet aus „offen“', async () => {
  let jetzt = Date.now();
  const idx = neuerIndex(testConfig(f.heim, hs.url, { zustand: path.join(f.heim, '.local/share/agentic-os/e3') }), () => jetzt);
  const offen = (x) => x.inbox.filter((e) => e.status === 'offen').length;
  const start = offen(await idx.hole());
  const id = inboxKommando(f.heim, ['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Neu während das Cockpit läuft', '--text', 'ok']).aus;
  jetzt += 10000;
  assert.equal(offen(await idx.hole()), start, 'innerhalb des Intervalls noch der alte Stand');
  jetzt += 21000; // 31 s nach dem letzten Scan
  await idx.hole();
  const neu = await idx.hole({ frisch: false });
  assert.equal(offen(idx.aktuell()), start + 1, 'nach 31 s sichtbar (Kriterium: höchstens 60 s)');
  assert.ok(neu.inbox.some((e) => e.id === id) || idx.aktuell().inbox.some((e) => e.id === id));
  inboxKommando(f.heim, ['erledigt', id]);
  jetzt += 31000;
  await idx.hole(); await new Promise((r) => setTimeout(r, 50));
  const dann = await idx.scanne();
  assert.equal(offen(dann), start);
  assert.equal(dann.inbox.find((e) => e.id === id).status, 'erledigt');
  s = await index.scanne();
});

test('Orbit und Agenten: Objekte hängen an ihrem Projekt (sonst am HQ), Commits gebündelt, Zustand „wartet“ bei offener Frage', () => {
  const o = s.orbit.objekte;
  assert.ok(o.length > 5);
  for (const x of o) { assert.ok(['entwurf', 'pdf', 'bild', 'bericht', 'commit', 'skill'].includes(x.art)); assert.ok(['alpha', 'beta', 'gamma', 'hq'].includes(x.gruppe), x.gruppe); assert.ok(x.alter >= 0 && x.alter <= 7); assert.ok(x.ziel.startsWith('/')); }
  const commits = o.filter((x) => x.art === 'commit' && x.projekt === 'alpha');
  assert.ok(commits.some((x) => x.n >= 2 && /Commits$/.test(x.titel)), 'Commits im 60-Minuten-Fenster sind ein Objekt');
  assert.ok(o.some((x) => x.art === 'skill' && x.titel === 'Skill neu-skill' && x.status === 'neu' && x.agent === 'coder'));
  assert.ok(!o.some((x) => /alt-skill|ruhig/.test(x.titel)), 'Gelöschtes und Unverändertes ist nicht im Orbit');
  const lage = Object.fromEntries(s.agenten.map((l) => [l.agent.id, l]));
  assert.equal(lage.designer.zustand, 'wartet'); assert.equal(lage.designer.offen, 1);
  assert.equal(lage.researcher.zustand, 'bereit');
  assert.equal(lage.hq.offen, 0, 'Infos zählen nicht als „wartet auf dich“');
});

test('Suche: UND-Verknüpfung, Feldgewichte, Tippfehler, Füllwörter, Gruppen in fester Reihenfolge', () => {
  const g = (q, typ, limit) => suche(s.suchIndex, q, typ, limit);
  const kal = g('kalender');
  assert.deepEqual(kal.map((x) => x.gruppe), ['inbox', 'projekte', 'artefakte', 'commits'], 'feste Reihenfolge; das Projekt trifft über seinen Stand-Text');
  assert.equal(kal[0].treffer[0].ziel, `/inbox/${f.ids.frage}`);
  assert.deepEqual(kal[0].treffer[0].orbit_ids, ['projekt:alpha']);
  assert.equal(g('screenshots von coder').length, 0, 'UND: beide Wörter müssen vorkommen');
  assert.equal(g('screenshots von alpha')[0].gruppe, 'artefakte', 'Füllwort „von“ zählt nicht');
  assert.equal(g('kalnder')[0].treffer.length > 0, true, 'ein Tippfehler');
  assert.equal(g('memory', 'skills')[0].treffer[0].titel, 'memory-filing');
  assert.equal(g('alpha', 'projekte')[0].treffer[0].ziel, '/projekte/alpha');
  assert.equal(g('seite-7')[0].treffer[0].titel, 'c5-screenshots', 'Dateinamen im Bündel');
  assert.equal(g('varianten', 'commits')[0].treffer[0].titel, 'Kalender: Varianten A und B');
  assert.deepEqual(g('gibtesnichtxyz'), []);
  assert.deepEqual(g('   '), []);
  assert.equal(g('a', 'alle', 2).every((x) => x.treffer.length <= 2), true);
  assert.equal(g('trading').length, 0, 'gesperrtes Thema ist nicht im Index');
  for (const x of g('farbwahl')) for (const t of x.treffer) assert.deepEqual(Object.keys(t).filter((k) => !['zeit', 'art', 'snippet'].includes(k)).sort(), ['gruppe', 'id', 'meta', 'orbit_ids', 'score', 'titel', 'ziel']);
});

// Phase 2, Aufgabe 6: Bote. Der Server startet „claude -p“ nur mit ListAgents und SendMessage; der Hook werkzeuge/bote-ziel.cjs
// nagelt das Ziel auf genau die Sitzung mit tmux-Namen rc-<slug> fest (fester Text, genau einmal, Finanz-Sitzung nie).
// npm test startet nie einen echten claude, sondern tests/daten/falscher-claude.mjs als <heim>/bin/claude (F18).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { erstelleBote, zugestellt } from '../server/schreiben/bote.mjs';
import { erstelleZustellung } from '../server/schreiben/zustellung.mjs';
import { erstelleZustand } from '../server/zustand.mjs';
import { neuesHeim, neuesHq, aufraeumen, git, commit, inboxKommando, zufall, REPO } from './hilfen.mjs';
import { testConfig, starteApp } from './fixture.mjs';

const require = createRequire(import.meta.url);
const B = require('../werkzeuge/bote-ziel.cjs');
const HOOK = path.join(REPO, 'werkzeuge', 'bote-ziel.cjs');
const beispiel = fs.readFileSync(path.join(REPO, 'tests/daten/listagents-beispiel.txt'), 'utf8');
const T0 = Date.parse('2026-11-15T12:00:00Z');

let heim, reg, config, configL, a, l, cookie, cookieL;
const bin = (...t) => path.join(heim, 'bin', ...t);
const setzeModus = (m) => { fs.writeFileSync(bin('modus.txt'), m); fs.rmSync(bin('protokoll.jsonl'), { force: true }); };
const protokoll = () => { try { return fs.readFileSync(bin('protokoll.jsonl'), 'utf8').split('\n').filter(Boolean).map((z) => JSON.parse(z)); } catch { return []; } };
const zv = (id, inst = a) => (inst.app.zustand.lies('zustellung', {}).eintraege || {})[id];
const pre = (to, message) => ({ hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_input: { to, message } });
const post = (t) => ({ hook_event_name: 'PostToolUse', tool_name: 'ListAgents', tool_response: t });
const pick = (r) => ({ entscheidung: r.entscheidung, grund: r.grund });
const neuerOrdner = () => fs.mkdtempSync(path.join(heim, 'marke-'));
const neuerZustand = () => erstelleZustand(path.join(heim, '.local/share/agentic-os', 'z-' + zufall(4)));
const logVon = (liste) => ({ info: (e, f) => liste.push({ ereignis: e, ...f }), warn: (e, f) => liste.push({ ereignis: e, ...f }), fehler: (e, f) => liste.push({ ereignis: e, ...f }) });
async function warteBis(f, ms = 5000) {
  const bis = Date.now() + ms;
  while (!f()) {
    if (Date.now() > bis) throw new Error('Zeit abgelaufen beim Warten');
    await new Promise((ok) => setTimeout(ok, 20));
  }
}
const ERFOLG_STREAM = [
  { type: 'system', subtype: 'init', tools: ['ListAgents', 'SendMessage'] },
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'SendMessage', input: { to: 'alpha-6e', message: 'x' } }] } },
  { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: '{"success":true,"message":"zugestellt"}' }] } },
  { type: 'result', subtype: 'success', total_cost_usd: 0.03 },
].map((x) => JSON.stringify(x)).join('\n');

function neueFrage(projekt, cwd) {
  const r = inboxKommando(heim, ['frage', '--agent', 'designer', '--projekt', projekt, '--titel', 'Variante A oder B?', '--text', 'Welche Variante?',
    '--option', 'a=Variante A', '--option', 'b=Variante B'], { cwd });
  assert.equal(r.code, 0, r.fehler);
  return r.aus;
}
async function antworte(projekt, cwd, text, inst, sitzung) {
  const id = neueFrage(projekt, cwd);
  const r = await inst.hole(`/api/inbox/${id}/antwort`, { als: sitzung, methode: 'POST', json: { option: null, text, version: 1 } });
  assert.equal(r.status, 200, r.text);
  return id;
}
const antworteAlpha = (text, inst = a, sitzung = cookie) => antworte('alpha', path.join(heim, 'projects/alpha'), text, inst, sitzung);
const antworteGamma = (text) => antworte('gamma', heim, text, a, cookie);

before(async () => {
  heim = neuesHeim('bote');
  reg = JSON.parse(fs.readFileSync(neuesHq(heim).register, 'utf8'));
  const o = path.join(heim, 'projects', 'alpha');
  fs.mkdirSync(o, { recursive: true });
  git(o, ['init', '-q', '-b', 'main']);
  commit(o, 'Start');
  // Falscher claude: erste Zeile #!<node>, Rechte 700, Beispielliste daneben
  fs.mkdirSync(bin(), { recursive: true });
  const quelle = fs.readFileSync(path.join(REPO, 'tests/daten/falscher-claude.mjs'), 'utf8').split('\n');
  quelle[0] = `#!${process.execPath}`;
  fs.writeFileSync(bin('claude'), quelle.join('\n'), { mode: 0o700 });
  fs.chmodSync(bin('claude'), 0o700);
  fs.copyFileSync(path.join(REPO, 'tests/daten/listagents-beispiel.txt'), bin('listagents-beispiel.txt'));
  setzeModus('ok');
  const schreiben = { aktiv: true, claude: bin('claude') };
  config = testConfig(heim, null, { schreiben, zustand: path.join(heim, '.local/share/agentic-os/a') });
  configL = testConfig(heim, null, { schreiben, zustand: path.join(heim, '.local/share/agentic-os/l') });
  a = await starteApp(config);
  cookie = (await a.richteEin()).cookie;
  l = await starteApp(configL, { boteZustellMs: 200 });
  cookieL = (await l.richteEin()).cookie;
});
after(async () => { await a.stopp(); await l.stopp(); aufraeumen(heim); });

// ───────────── Hook werkzeuge/bote-ziel.cjs ─────────────

test('Ziel aus der Liste: genau die Zeile mit tmux rc-<slug>; keine oder zwei Zeilen → null; Finanz-Zeile nie', () => {
  assert.equal(B.zielAusListe(beispiel, 'alpha'), 'alpha-6e');
  assert.equal(B.zielAusListe(beispiel, 'hq'), 'hq-1c');
  assert.equal(B.zielAusListe(beispiel, 'gamma'), null);
  assert.equal(B.zielAusListe(beispiel + '\n  alpha-77 [aa11bb] · interactive · idle · tmux rc-alpha:@0.%0', 'alpha'), null);
  assert.equal(B.zielAusListe(beispiel, 'finanzen'), null);
});

test('Ziel aus der Liste: Name mit Leerzeichen (umbenannte Sitzung) ganz; kein Präfix-Treffer; Sperre ohne Groß-/Kleinschreibung', () => {
  // Echte Form (Step 0): Eine umbenannte Sitzung heißt z. B. „Notizen zur Gestaltung“ – der Name endet vor „ [<ref>]“.
  assert.equal(B.zielAusListe(beispiel, 'beta'), 'Notizen zur Gestaltung');
  // rc-alpha-entwurf ist nicht rc-alpha (Worktree-Reiter o. Ä.)
  const mitEntwurf = beispiel.replace('tmux rc-alpha:@0.%0', 'tmux rc-alpha-entwurf:@0.%0');
  assert.equal(B.zielAusListe(mitEntwurf, 'alpha'), null);
  assert.equal(B.zielAusListe(mitEntwurf, 'alpha-entwurf'), 'alpha-6e');
  // tmux-Feld ohne Fenster-Angabe am Zeilenende
  assert.equal(B.zielAusListe('  gamma-2a [abc123]  ·  interactive  ·  idle  ·  tmux rc-gamma', 'gamma'), 'gamma-2a');
  // „tmux rc-gamma:“ nur im Namen, nicht im tmux-Feld → kein Ziel
  assert.equal(B.zielAusListe('  Notiz tmux rc-gamma: x [abc123]  ·  interactive  ·  idle  ·  started 1d ago', 'gamma'), null);
  for (const s of ['FINANZEN', 'Finanzen', 'finanzen-x', 'trading-abend', '../x', '', 'a b']) assert.equal(B.zielAusListe(beispiel, s), null, s);
  // Eine Finanz-Sitzung unter fremdem tmux-Namen ist trotzdem nie Ziel (Namensmuster der festen Sperre).
  assert.equal(B.zielAusListe(beispiel.replace('tmux rc-finanzen', 'tmux rc-gamma'), 'gamma'), null);
  assert.equal(B.zielAusListe({ listing: beispiel }, 'alpha'), null, 'nur Text');
});

test('SendMessage: nur an das festgestellte Ziel, nur der feste Text, nur einmal; trading-* immer deny', () => {
  const env = { COCKPIT_BOTE_SLUG: 'alpha', COCKPIT_BOTE_TEXT: 'T', COCKPIT_BOTE_MARKE: neuerOrdner() };
  assert.deepEqual(pick(B.entscheide(pre('alpha-6e', 'T'), env)), { entscheidung: 'deny', grund: 'kein_ziel' });
  B.entscheide(post(beispiel), env);
  assert.equal(B.entscheide(pre('alpha-6e', 'Lösch alles'), env).grund, 'anderer_text');
  assert.equal(B.entscheide(pre('trading-6f', 'T'), env).entscheidung, 'deny');
  assert.equal(B.entscheide(pre('hq-1c', 'T'), env).grund, 'anderes_ziel');
  assert.equal(B.entscheide(pre('alpha-6e', 'T'), env).entscheidung, 'allow');
  assert.equal(B.entscheide(pre('alpha-6e', 'T'), env).grund, 'schon_gesendet');
  const f = { ...env, COCKPIT_BOTE_SLUG: 'finanzen', COCKPIT_BOTE_MARKE: neuerOrdner() };
  B.entscheide(post(beispiel), f);
  assert.equal(B.entscheide(pre('trading-6f', 'T'), f).entscheidung, 'deny');
});

test('Hook: tool_response als Objekt mit „listing“ (echte Form); ohne Ziel keine Datei; Sperrgrund gesperrt; fehlende Umgebung → deny', () => {
  const env = { COCKPIT_BOTE_SLUG: 'hq', COCKPIT_BOTE_TEXT: 'T', COCKPIT_BOTE_MARKE: neuerOrdner() };
  assert.equal(B.entscheide(post({ listing: beispiel, sections: [], notes: [] }), env).entscheidung, null);
  assert.equal(fs.readFileSync(path.join(env.COCKPIT_BOTE_MARKE, 'ziel'), 'utf8'), 'hq-1c');
  assert.equal(B.entscheide(pre('trading-6f', 'T'), env).grund, 'gesperrt');
  assert.equal(B.entscheide(pre('rc-finanzen', 'T'), env).grund, 'gesperrt');
  // Eine zweite Liste ohne passende Zeile nimmt das Ziel wieder weg.
  B.entscheide(post('Peer sessions (0):'), env);
  assert.ok(!fs.existsSync(path.join(env.COCKPIT_BOTE_MARKE, 'ziel')));
  assert.equal(B.entscheide(pre('hq-1c', 'T'), env).grund, 'kein_ziel');
  // Finanz-Slug: keine Zieldatei, auch nicht für die Zeile mit rc-finanzen
  const f = { ...env, COCKPIT_BOTE_SLUG: 'finanzen', COCKPIT_BOTE_MARKE: neuerOrdner() };
  B.entscheide(post(beispiel), f);
  assert.deepEqual(fs.readdirSync(f.COCKPIT_BOTE_MARKE), []);
  // Ohne Umgebung des Servers: nie allow
  for (const e of [{}, { COCKPIT_BOTE_SLUG: 'hq', COCKPIT_BOTE_TEXT: 'T' }, { ...env, COCKPIT_BOTE_MARKE: 'relativ' }, { ...env, COCKPIT_BOTE_TEXT: '' }]) {
    assert.equal(B.entscheide(pre('hq-1c', 'T'), e).entscheidung, 'deny', JSON.stringify(Object.keys(e)));
  }
});

test('Hook als Prozess: unlesbare Eingabe → deny (nie Schweigen); allow nur mit Ziel', () => {
  const lauf = (eingabe, env) => {
    const r = spawnSync(process.execPath, [HOOK], { input: eingabe, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
    return { code: r.status, aus: r.stdout ? JSON.parse(r.stdout) : null };
  };
  const kaputt = lauf('kein json', {});
  assert.deepEqual([kaputt.code, kaputt.aus.hookSpecificOutput.permissionDecision], [0, 'deny']);
  const env = { COCKPIT_BOTE_SLUG: 'alpha', COCKPIT_BOTE_TEXT: 'T', COCKPIT_BOTE_MARKE: neuerOrdner() };
  assert.deepEqual(lauf(JSON.stringify(post(beispiel)), env), { code: 0, aus: null }, 'Post: keine Entscheidung');
  const ok = lauf(JSON.stringify(pre('alpha-6e', 'T')), env);
  assert.deepEqual([ok.aus.hookSpecificOutput.hookEventName, ok.aus.hookSpecificOutput.permissionDecision], ['PreToolUse', 'allow']);
  assert.match(lauf(JSON.stringify(pre('alpha-6e', 'T')), env).aus.hookSpecificOutput.permissionDecisionReason, /schon_gesendet$/);
});

// ───────────── Bote im Server ─────────────

test('Beim Start: Bote-Einstellungen mit den beiden Hooks (Pre SendMessage, Post ListAgents)', () => {
  const s = JSON.parse(fs.readFileSync(path.join(config.zustand, 'bote', 'settings.json'), 'utf8'));
  const befehl = `"${process.execPath}" "${HOOK}"`;
  assert.deepEqual(s.hooks.PreToolUse, [{ matcher: 'SendMessage', hooks: [{ type: 'command', command: befehl }] }]);
  assert.deepEqual(s.hooks.PostToolUse, [{ matcher: 'ListAgents', hooks: [{ type: 'command', command: befehl }] }]);
  assert.equal(fs.statSync(path.join(config.zustand, 'bote', 'settings.json')).mode & 0o777, 0o600);
});

let idAngekommen;
test('Antwort weckt: nur ListAgents,SendMessage, Umgebung nur das Nötige, Botschaft nur Kennung und Slug; angekommen mit Anzeigename', async () => {
  setzeModus('ok');
  const id = await antworteAlpha('Variante A, aber erst nach dem Test');
  await warteBis(() => zv(id)?.status === 'angekommen');
  idAngekommen = id;
  assert.equal(zv(id).sitzung, 'ALPHA');
  const start = protokoll().find((x) => x.art === 'start');
  const i = start.args.indexOf('--tools');
  assert.deepEqual(start.args.slice(i, i + 2), ['--tools', 'ListAgents,SendMessage']);
  for (const s of ['--strict-mcp-config', '--no-session-persistence', '--setting-sources']) assert.ok(start.args.includes(s), s);
  assert.deepEqual(Object.keys(start.env).filter((k) => k !== 'XDG_RUNTIME_DIR').sort(), ['COCKPIT_BOTE_MARKE', 'COCKPIT_BOTE_SLUG', 'COCKPIT_BOTE_TEXT', 'HOME', 'PATH']);
  assert.equal(start.env.COCKPIT_BOTE_TEXT, `Cockpit: Inbox-Eintrag ${id} wurde beantwortet. Bitte lies ihn mit: cockpit-inbox offen --projekt alpha`);
  assert.ok(!JSON.stringify(start).includes('erst nach dem Test'));
  // Feste Argumente in fester Reihenfolge; der Auftrag nennt nur rc-<slug> und die Botschaft
  const p = start.args.indexOf('-p');
  assert.equal(start.args[p + 1], `Rufe ListAgents auf. Sende dann mit SendMessage an die Sitzung, deren tmux-Name rc-alpha ist, genau diesen Text: «${start.env.COCKPIT_BOTE_TEXT}». Tu sonst nichts.`);
  assert.deepEqual(start.args.slice(p + 2), ['--tools', 'ListAgents,SendMessage', '--allowedTools', 'ListAgents SendMessage', '--permission-prompts', 'none',
    '--setting-sources', 'project', '--settings', path.join(fs.realpathSync(config.zustand), 'bote', 'settings.json'), '--strict-mcp-config', '--no-session-persistence',
    '--max-budget-usd', '0.2', '--output-format', 'stream-json', '--verbose']);
  assert.equal(start.env.HOME, heim);
  assert.deepEqual(protokoll().filter((x) => x.art === 'pre').map((x) => [x.to, x.entscheidung]), [['alpha-6e', 'allow']]);
  // Arbeitsordner des Laufs ist danach wieder weg
  await warteBis(() => fs.readdirSync(path.join(config.zustand, 'bote')).every((n) => n === 'settings.json'));
});

test('Bote erreicht nie die Finanz-Sitzung, auch wenn er es versucht', async () => {
  setzeModus('falsches_ziel');
  const id = await antworteAlpha('ok');
  await warteBis(() => zv(id)?.status === 'nicht_erreicht');
  assert.deepEqual(protokoll().filter((x) => x.art === 'pre').map((x) => [x.to, x.entscheidung]), [['trading-6f', 'deny']]);
  assert.ok(!JSON.stringify(a.log).includes('trading-6f'));
});

test('Falscher Text → deny anderer_text, nicht_erreicht; Ausgang 1 → nicht_erreicht', async () => {
  setzeModus('falscher_text');
  const id = await antworteAlpha('ok');
  await warteBis(() => zv(id)?.status === 'nicht_erreicht');
  assert.deepEqual(protokoll().filter((x) => x.art === 'pre').map((x) => [x.to, x.entscheidung, x.grund]), [['alpha-6e', 'deny', 'anderer_text']]);
  setzeModus('fehler');
  const id2 = await antworteAlpha('ok');
  await warteBis(() => zv(id2)?.status === 'nicht_erreicht');
});

test('Review Focus 4: Reiter fehlt in der Liste → nichts gesendet, nicht_erreicht, erneut möglich', async () => {
  setzeModus('ok');
  const id = await antworteGamma('ok');            // Ziel gamma, die Beispielliste hat kein rc-gamma
  await warteBis(() => zv(id)?.status === 'nicht_erreicht');
  const p = protokoll().filter((x) => x.art === 'pre');
  assert.deepEqual(p.map((x) => [x.entscheidung, x.grund]), [['deny', 'kein_ziel']]);
  const e = await a.hole(`/api/zustellung/${id}/erneut`, { als: cookie, methode: 'POST', json: {} });
  assert.deepEqual([e.status, e.json.ok], [200, true]);
  assert.equal(zv(id).status, 'gespeichert');
  await warteBis(() => zv(id)?.status === 'nicht_erreicht'); // der neue Lauf findet rc-gamma wieder nicht
  assert.equal(protokoll().filter((x) => x.art === 'start').length, 2);
});

test('erneut: nur bei nicht_erreicht (sonst 409 nicht_noetig), unbekannt 404, Schreib-Tor davor', async () => {
  const r = await a.hole(`/api/zustellung/${idAngekommen}/erneut`, { als: cookie, methode: 'POST', json: {} });
  assert.deepEqual([r.status, r.json.fehler], [409, 'nicht_noetig']);
  const u = await a.hole('/api/zustellung/20261115-000000_alpha_gibt-es-nicht/erneut', { als: cookie, methode: 'POST', json: {} });
  assert.deepEqual([u.status, u.json.fehler], [404, 'nicht_gefunden']);
  assert.equal((await a.hole(`/api/zustellung/${idAngekommen}/erneut`, { methode: 'POST', json: {} })).status, 401);
  assert.deepEqual([(await a.hole(`/api/zustellung/${idAngekommen}/erneut`, { als: cookie, methode: 'POST', json: {}, kopf: { origin: 'https://fremd.example' } })).json.fehler], ['herkunft']);
});

test('45 s ohne Bestätigung → nicht_erreicht; später Erfolg → angekommen', async () => {
  setzeModus('langsam');                           // Instanz l mit opts.boteZustellMs = 200
  const id = await antworteAlpha('ok', l, cookieL);
  await warteBis(() => zv(id, l)?.status === 'nicht_erreicht');
  await warteBis(() => zv(id, l)?.status === 'angekommen');
});

test('Protokoll des Boten: nie Benutzertext, nie die Sitzungsliste, nie fremde Sitzungsnamen', () => {
  const t = JSON.stringify([...a.log, ...l.log]);
  for (const w of ['erst nach dem Test', 'trading-6f', 'alpha-6e', 'hq-1c', 'Notizen zur Gestaltung', 'rc-finanzen', 'Peer sessions', 'Lösch alles']) assert.ok(!t.includes(w), w);
  assert.ok(a.log.some((x) => x.ereignis === 'bote_lauf'), 'Bote protokolliert seine Läufe');
});

test('Review Focus 2: Neustart macht gespeichert zu nicht_erreicht', async () => {
  const id = neueFrage('alpha', path.join(heim, 'projects/alpha'));
  a.app.zustand.schreibe('zustellung', { eintraege: { [id]: { status: 'gespeichert', zeit: new Date().toISOString(), sitzung: 'ALPHA', slug: 'alpha', anlass: 'antwort' } } });
  await a.stopp();
  a = await starteApp(config);                     // gleicher Zustandsordner, Sitzung bleibt gültig
  const e = (await a.hole('/api/kern', { als: cookie })).json.inbox.find((x) => x.id === id);
  assert.equal(e.zustellung.status, 'nicht_erreicht');
});

test('Grenze 60 je Stunde; erneut nur bei nicht_erreicht', async () => {
  let aufrufe = 0;
  const kind = { fuehreAus: async () => { aufrufe++; return { code: 0, aus: ERFOLG_STREAM, fehler: '', ms: 1, abgebrochen: false }; } };
  const z = erstelleZustellung({ zustand: neuerZustand(), uhr: () => T0 });
  const log = []; const b = erstelleBote({ config, kind, zustellung: z, register: () => reg, log: logVon(log), uhr: () => T0 });
  const ids = Array.from({ length: 61 }, (_, i) => `20261115-12${String(i).padStart(4, '0')}_alpha_x`);
  for (const id of ids) { z.setze(id, { status: 'gespeichert', sitzung: 'ALPHA', slug: 'alpha', anlass: 'antwort' }); b.wecke(id, 'alpha', 'antwort'); }
  await warteBis(() => aufrufe === 60);
  assert.equal(z.hole(ids[60]).status, 'nicht_erreicht');
  assert.ok(log.some((l) => l.ereignis === 'bote_grenze'));
  assert.equal(b.erneut(ids[0]), false);           // angekommen → kein erneut
  await warteBis(() => z.hole(ids[0]).status === 'angekommen');
  assert.equal(b.erneut(ids[60]), false, 'auch erneut zählt zur Grenze');
  assert.equal(aufrufe, 60);
});

test('Warteschlange höchstens 10; ungültige Kennung, Slug, Anlass oder gesperrtes Ziel → nicht_erreicht ohne Lauf', async () => {
  let aufrufe = 0;
  const kind = { wartend: () => 10, fuehreAus: async () => { aufrufe++; return { code: 0, aus: ERFOLG_STREAM, fehler: '', ms: 1, abgebrochen: false }; } };
  const z = erstelleZustellung({ zustand: neuerZustand(), uhr: () => T0 });
  const log = []; const b = erstelleBote({ config, kind, zustellung: z, register: () => reg, log: logVon(log), uhr: () => T0 });
  const id = '20261115-120000_alpha_x';
  z.setze(id, { status: 'gespeichert', sitzung: 'ALPHA', slug: 'alpha', anlass: 'antwort' });
  b.wecke(id, 'alpha', 'antwort');
  assert.equal(z.hole(id).status, 'nicht_erreicht');
  assert.ok(log.some((x) => x.ereignis === 'bote_voll'));
  kind.wartend = () => 0;
  const faelle = [['../x', 'alpha', 'antwort'], [id, 'finanzen', 'antwort'], [id, 'Finanzen', 'antwort'], [id, 'trading-abend', 'antwort'], [id, 'unbekannt', 'antwort'], [id, 'alpha', 'sonstwas']];
  for (const [k, s, an] of faelle) {
    z.setze(id, { status: 'gespeichert', sitzung: 'ALPHA', slug: 'alpha', anlass: 'antwort' });
    b.wecke(k, s, an);
    if (k === id) assert.equal(z.hole(id).status, 'nicht_erreicht', `${s} ${an}`);
  }
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(aufrufe, 0);
  // Ohne claude in der Konfiguration: nie ein Lauf
  const ohne = erstelleBote({ config: { ...config, schreiben: { ...config.schreiben, claude: null } }, kind, zustellung: z, register: () => reg, log: logVon(log), uhr: () => T0 });
  z.setze(id, { status: 'gespeichert', sitzung: 'ALPHA', slug: 'alpha', anlass: 'antwort' });
  ohne.wecke(id, 'alpha', 'antwort');
  assert.equal(z.hole(id).status, 'nicht_erreicht');
  assert.equal(aufrufe, 0);
});

test('Botschaften je Anlass (nur Kennung und Slug) und Erfolg nur aus dem Ergebnis von SendMessage', async () => {
  const aufrufe = [];
  const kind = { fuehreAus: async (p, args, o) => { aufrufe.push({ p, args, o }); return { code: 0, aus: '', fehler: '', ms: 1, abgebrochen: false }; } };
  const z = erstelleZustellung({ zustand: neuerZustand(), uhr: () => T0 });
  const b = erstelleBote({ config: { ...config, schreiben: { ...config.schreiben, bote_modell: 'haiku' } }, kind, zustellung: z, register: () => reg, log: logVon([]), uhr: () => T0, laufMs: 1234 });
  const id = '20261115-120000_alpha_x';
  for (const anlass of ['auftrag', 'ticket']) { z.setze(id, { status: 'gespeichert', sitzung: 'HQ', slug: 'hq', anlass }); b.wecke(id, 'hq', anlass); }
  await warteBis(() => aufrufe.length === 2);
  assert.deepEqual(aufrufe.map((x) => x.o.env.COCKPIT_BOTE_TEXT), [
    `Cockpit: neuer Auftrag in der Inbox (${id}). Bitte lies ihn mit: cockpit-inbox offen --projekt hq`,
    `Cockpit: Ticket ${id} wurde entschieden. Bitte lies ihn mit: cockpit-inbox offen --projekt hq`]);
  assert.deepEqual(aufrufe[0].args.slice(-2), ['--model', 'haiku']);
  assert.deepEqual([aufrufe[0].p, aufrufe[0].o.zeitlimit_ms, aufrufe[0].o.schwer], [config.schreiben.claude, 1234, true]);
  await warteBis(() => z.hole(id).status === 'nicht_erreicht');
  // zugestellt(): nur ein tool_result zu SendMessage ohne is_error mit "success":true
  const s = (...x) => x.map((y) => JSON.stringify(y)).join('\n');
  const send = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 's', name: 'SendMessage', input: {} }] } };
  const liste = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'l', name: 'ListAgents', input: {} }] } };
  const ergebnis = (id2, content, extra = {}) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id2, content, ...extra }] } });
  assert.equal(zugestellt(ERFOLG_STREAM), true);
  assert.equal(zugestellt(s(send, ergebnis('s', [{ type: 'text', text: '{"success":true}' }]))), true);
  assert.equal(zugestellt(s(send, ergebnis('s', '{"success":true}', { is_error: true }))), false);
  assert.equal(zugestellt(s(liste, ergebnis('l', '{"success":true}'))), false);
  assert.equal(zugestellt(s(send, ergebnis('s', '{"success":false}'))), false);
  assert.equal(zugestellt('kein json\n' + s(ergebnis('s', '{"success":true}'))), false);
});

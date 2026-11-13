// Paket K: Kommando cockpit-inbox. K1 verlangt fünf Fälle (gültig, ungültig, Geheimnis → Abbruch,
// Anhang außerhalb → Abbruch, Finanz-Sitzung → abgelehnt). Dazu Versionsprüfung, Archiv und die Hooks.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { REPO, neuesHeim, aufraeumen, neuesHq, inboxKommando, schreibe, PNG, GEHEIM, git, WERKZEUG } from './hilfen.mjs';

const require = createRequire(import.meta.url);
const werkzeug = require('../werkzeuge/cockpit-inbox.cjs');

let heim, hq;
before(() => {
  heim = neuesHeim('k');
  hq = neuesHq(heim);
  schreibe(path.join(heim, 'projects/alpha/design/d2/kalender-a-390.png'), PNG);
  schreibe(path.join(heim, 'projects/alpha/private/kunden.png'), PNG);
  schreibe(path.join(heim, 'projects/alpha/design/.env'), 'X=1');
  schreibe(path.join(heim, 'finanzen/depot/uebersicht.png'), PNG);
  schreibe(path.join(heim, 'geheim/notiz.png'), PNG);
  fs.symlinkSync(path.join(heim, 'finanzen/depot/uebersicht.png'), path.join(heim, 'projects/alpha/design/link.png'));
});
after(() => aufraeumen(heim));

const lies = (id) => JSON.parse(fs.readFileSync(path.join(hq.inbox, id + '.json'), 'utf8'));
const basis = ['--agent', 'designer', '--projekt', 'alpha'];

test('K1.1 gültig: Frage mit Optionen, Empfehlung, Anhang und Sitzungskennungen', () => {
  const r = inboxKommando(heim, ['frage', ...basis, '--titel', 'Farbwahl Kalender: Variante A oder B?', '--text', 'Welche **Variante** soll es werden?',
    '--option', 'a=Variante A (dunkel)', '--option', 'b=Variante B (hell)', '--option-text', 'a=Passt zur Marke', '--empfehlung', 'a', '--grund', 'Besser lesbar',
    '--anhang', path.join(heim, 'projects/alpha/design/d2/kalender-a-390.png'), '--dringend', '--frist', '2030-01-02T18:00:00Z', '--sitzung', 'HQ'],
  { env: { CLAUDE_CODE_SESSION_ID: 'sess-123', CLAUDE_CODE_BRIDGE_SESSION_ID: 'rc-456', COCKPIT_JETZT: '2026-11-12T16:05:03Z' } });
  assert.equal(r.code, 0, r.fehler);
  assert.equal(r.aus, '20261112-160503_alpha_farbwahl-kalender-variante-a-oder-b');
  const e = lies(r.aus);
  assert.equal(e.schema, 'cockpit.inbox/1');
  assert.equal(e.version, 1);
  assert.equal(e.status, 'offen');
  assert.equal(e.dringlichkeit, 'hoch');
  assert.equal(e.frist, '2030-01-02T18:00:00Z');
  assert.deepEqual(e.anhaenge, ['~/projects/alpha/design/d2/kalender-a-390.png']);
  assert.deepEqual(e.von, { agent: 'designer', sitzung_name: 'HQ', session_id: 'sess-123', rc_session: 'rc-456', cwd: '~' });
  assert.deepEqual(e.empfehlung, { option: 'a', grund: 'Besser lesbar' });
  assert.equal(e.optionen[0].beschreibung, 'Passt zur Marke');
  assert.deepEqual(werkzeug.pruefeEintrag(e, { slugs: ['alpha'], dateiname: r.aus + '.json' }), []);
  assert.equal(fs.statSync(path.join(hq.inbox, r.aus + '.json')).mode & 0o777, 0o600);
  const p = inboxKommando(heim, ['pruefen']);
  assert.equal(p.code, 0, p.aus + p.fehler);
  assert.match(p.aus, /1 Dateien, 1 gültig, 0 fehlerhaft/);
});

test('K1.2 ungültig: fehlerhafte Dateien meldet „pruefen“ mit Rückgabewert 1, Anlegen prüft Längen und Register', () => {
  schreibe(path.join(hq.inbox, '20261112-100000_alpha_kaputt.json'), '{ "schema": "cockpit.inbox/1", "id": ');
  schreibe(path.join(hq.inbox, '20261112-100001_alpha_ohne-titel.json'), JSON.stringify({ schema: 'cockpit.inbox/1', id: '20261112-100001_alpha_ohne-titel', version: 1, erstellt: '2026-11-12T10:00:01Z', aktualisiert: '2026-11-12T10:00:01Z', projekt: 'alpha', art: 'frage', frage: 'x', status: 'offen', von: { agent: 'coder' }, verlauf: [{ zeit: '2026-11-12T10:00:01Z', status: 'offen', von: 'coder' }] }));
  const p = inboxKommando(heim, ['pruefen', '--json']);
  assert.equal(p.code, 1);
  const j = JSON.parse(p.aus);
  assert.equal(j.fehlerhaft.length, 2);
  assert.match(j.fehlerhaft.find((f) => f.datei.includes('kaputt')).fehler[0], /kein gültiges JSON/);
  assert.match(j.fehlerhaft.find((f) => f.datei.includes('ohne-titel')).fehler[0], /Pflichtfeld fehlt: titel/);
  fs.unlinkSync(path.join(hq.inbox, '20261112-100000_alpha_kaputt.json'));
  fs.unlinkSync(path.join(hq.inbox, '20261112-100001_alpha_ohne-titel.json'));

  const lang = inboxKommando(heim, ['frage', ...basis, '--titel', 'x'.repeat(81), '--text', 'y']);
  assert.equal(lang.code, 1);
  assert.match(lang.fehler, /Titel länger als 80 Zeichen/);
  const fremd = inboxKommando(heim, ['frage', '--agent', 'coder', '--projekt', 'unbekannt', '--titel', 't', '--text', 'y']);
  assert.equal(fremd.code, 1);
  assert.match(fremd.fehler, /steht nicht im Register/);
  assert.equal(inboxKommando(heim, ['frage', '--projekt', 'alpha', '--titel', 't', '--text', 'y']).code, 2, 'ohne --agent');
  assert.equal(inboxKommando(heim, ['frage', ...basis, '--titel', 't', '--text', 'y', '--option', 'a=A', '--empfehlung', 'z', '--grund', 'g']).code, 2);
  assert.equal(inboxKommando(heim, ['unsinn']).code, 2);
});

test('K1.3 Geheimnis im Text → Abbruch mit Rückgabewert 3, ohne den Wert zu zeigen, keine Datei', () => {
  const vorher = fs.readdirSync(hq.inbox).length;
  for (const [name, wert] of Object.entries(GEHEIM)) {
    const r = inboxKommando(heim, ['frage', ...basis, '--titel', 'Zugang prüfen ' + name, '--text', `Bitte nimm ${wert} für den Test.`]);
    assert.equal(r.code, 3, name + ': ' + r.fehler);
    assert.match(r.fehler, /Geheimnis-Muster/);
    assert.ok(!r.fehler.includes(wert) && !r.aus.includes(wert), 'Wert darf nicht in der Meldung stehen');
  }
  const o = inboxKommando(heim, ['frage', ...basis, '--titel', 'Option mit Zugang', '--text', 'ok', '--option', `a=${GEHEIM.github}`]);
  assert.equal(o.code, 3);
  const w = inboxKommando(heim, ['info', ...basis, '--titel', 'Neues vom Trading-Depot', '--text', 'ok']);
  assert.equal(w.code, 3, 'gesperrtes Thema');
  assert.equal(fs.readdirSync(hq.inbox).length, vorher, 'es darf keine Datei entstanden sein');
});

test('K1.4 Anhang außerhalb der freigegebenen Ordner → Abbruch (auch Symlink, private/, versteckt, ../)', () => {
  const versuche = {
    'außerhalb': path.join(heim, 'geheim/notiz.png'),
    'gesperrter Ordner': path.join(heim, 'finanzen/depot/uebersicht.png'),
    'private': path.join(heim, 'projects/alpha/private/kunden.png'),
    'versteckt': path.join(heim, 'projects/alpha/design/.env'),
    'Symlink nach außen': path.join(heim, 'projects/alpha/design/link.png'),
    'Pfad-Trick': path.join(heim, 'projects/alpha/design/../private/kunden.png'),
    'fehlt': path.join(heim, 'projects/alpha/design/gibt-es-nicht.png'),
  };
  for (const [name, pfad] of Object.entries(versuche)) {
    const r = inboxKommando(heim, ['freigabe', ...basis, '--titel', 'Anhang ' + name, '--text', 'ok', '--anhang', pfad]);
    assert.equal(r.code, 3, `${name}: ${r.aus} ${r.fehler}`);
    assert.match(r.fehler, /Anhang/);
  }
});

test('K1.5 Finanz-Sitzung → abgelehnt (Arbeitsordner oder CLAUDE_PROJECT_DIR im gesperrten Ordner)', () => {
  fs.mkdirSync(path.join(heim, 'finanzen/trading'), { recursive: true });
  const a = inboxKommando(heim, ['frage', '--agent', 'finanz', '--projekt', 'hq', '--titel', 'Darf ich?', '--text', 'ok'], { cwd: path.join(heim, 'finanzen/trading') });
  assert.equal(a.code, 3);
  assert.match(a.fehler, /gesperrten Ordner/);
  const b = inboxKommando(heim, ['offen'], { env: { CLAUDE_PROJECT_DIR: path.join(heim, 'finanzen/trading') } });
  assert.equal(b.code, 3);
  const c = inboxKommando(heim, ['info', '--agent', 'hq', '--projekt', 'hq', '--titel', 'Normal', '--text', 'ok']);
  assert.equal(c.code, 0, c.fehler);
});

test('Ablauf: antwort → erledigt, Verlauf und Version zählen mit; zurueck; offen-Liste', () => {
  const id = inboxKommando(heim, ['frage', '--agent', 'coder', '--projekt', 'beta', '--titel', 'Startseite: Bild A oder B?', '--text', 'ok', '--option', 'a=A', '--option', 'b=B']).aus;
  const offen = inboxKommando(heim, ['offen', '--projekt', 'beta']);
  assert.match(offen.aus, new RegExp(id));
  const a = inboxKommando(heim, ['antwort', id, '--text', 'Nimm B', '--option', 'b', '--kanal', 'app']);
  assert.equal(a.code, 0, a.fehler);
  let e = lies(id);
  assert.equal(e.status, 'beantwortet'); assert.equal(e.version, 2);
  assert.equal(e.antwort.option, 'b'); assert.equal(e.antwort.von, 'inhaber'); assert.equal(e.antwort.kanal, 'app');
  assert.match(inboxKommando(heim, ['offen', '--projekt', 'beta']).aus, /BEANTWORTET[\s\S]*Nimm B/);
  assert.equal(inboxKommando(heim, ['antwort', id, '--text', 'x', '--option', 'gibtsnicht']).code, 1);
  assert.equal(inboxKommando(heim, ['erledigt', id, '--agent', 'coder', '--notiz', 'umgesetzt']).code, 0);
  e = lies(id);
  assert.equal(e.status, 'erledigt'); assert.equal(e.version, 3); assert.equal(e.verlauf.length, 3);
  assert.deepEqual(e.verlauf.map((v) => v.status), ['offen', 'beantwortet', 'erledigt']);
  assert.equal(inboxKommando(heim, ['erledigt', id]).code, 1, 'schon erledigt');
  assert.equal(inboxKommando(heim, ['erledigt', '../../etc/passwd']).code, 2, 'Kennung mit Pfad');
  const z = inboxKommando(heim, ['info', '--agent', 'hq', '--projekt', 'hq', '--titel', 'Hinfällig', '--text', 'ok']).aus;
  assert.equal(inboxKommando(heim, ['zurueck', z]).code, 2, 'ohne Grund');
  assert.equal(inboxKommando(heim, ['zurueck', z, '--grund', 'erledigt sich']).code, 0);
  assert.equal(lies(z).status, 'zurueckgezogen');
});

test('Versionsprüfung: veraltete Version → Rückgabewert 4, gleichzeitige Schreiber verlieren keine Änderung', async () => {
  const id = inboxKommando(heim, ['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Konflikt-Test', '--text', 'ok']).aus;
  const alt = inboxKommando(heim, ['antwort', id, '--text', 'spät', '--erwartet-version', '7']);
  assert.equal(alt.code, 4);
  assert.match(alt.fehler, /Versionskonflikt/);
  assert.equal(lies(id).version, 1);
  // zwei Schreiber im selben Prozess: der zweite liest neu und setzt auf dem Stand des ersten auf
  const env = { HOME: process.env.HOME, COCKPIT_HQ: process.env.COCKPIT_HQ };
  process.env.HOME = heim; process.env.COCKPIT_HQ = hq.hq;
  try {
    let erster = true;
    werkzeug.aendere(hq.inbox, id, new Set(['alpha']), [], (x) => {
      if (erster) { erster = false; werkzeug.aendere(hq.inbox, id, new Set(['alpha']), [], (y) => { y.verlauf.push({ zeit: '2026-11-12T10:00:00Z', status: 'offen', von: 'anderer' }); return y; }); }
      x.verlauf.push({ zeit: '2026-11-12T10:00:01Z', status: 'offen', von: 'ich' });
      return x;
    });
  } finally { process.env.HOME = env.HOME; if (env.COCKPIT_HQ === undefined) delete process.env.COCKPIT_HQ; else process.env.COCKPIT_HQ = env.COCKPIT_HQ; }
  const e = lies(id);
  assert.equal(e.version, 3);
  assert.deepEqual(e.verlauf.map((v) => v.von), ['coder', 'anderer', 'ich']);
  assert.deepEqual(fs.readdirSync(hq.inbox).filter((n) => n.endsWith('.lock') || n.endsWith('.tmp')), [], 'keine Reste');
});

test('archivieren: nur Erledigtes älter als 30 Tage wandert nach archiv/JJJJ-MM/, lange offene meldet pruefen', () => {
  const env = { COCKPIT_JETZT: '2026-09-01T08:00:00Z' };
  const alt = inboxKommando(heim, ['info', '--agent', 'hq', '--projekt', 'hq', '--titel', 'Alt und erledigt', '--text', 'ok'], { env }).aus;
  inboxKommando(heim, ['erledigt', alt], { env });
  const offen = inboxKommando(heim, ['frage', '--agent', 'hq', '--projekt', 'hq', '--titel', 'Alt und offen', '--text', 'ok'], { env }).aus;
  const p = inboxKommando(heim, ['pruefen']);
  assert.match(p.aus, new RegExp(`HINWEIS seit \\d+ Tagen offen: ${offen}`));
  assert.match(inboxKommando(heim, ['archivieren', '--trocken']).aus, /Würde verschieben/);
  assert.ok(fs.existsSync(path.join(hq.inbox, alt + '.json')));
  assert.match(inboxKommando(heim, ['archivieren']).aus, /Verschoben/);
  assert.ok(fs.existsSync(path.join(hq.inbox, 'archiv', '2026-09', alt + '.json')));
  assert.ok(fs.existsSync(path.join(hq.inbox, offen + '.json')), 'Offenes bleibt liegen');
});

test('Schema: SCHEMA aus dem Werkzeug ist gültiges JSON Schema-Objekt, „schema“ gibt es aus; Installation legt Kopien an', () => {
  const s = JSON.parse(inboxKommando(heim, ['schema']).aus);
  assert.deepEqual(s, werkzeug.SCHEMA);
  assert.equal(s.$id, 'cockpit.inbox/1');
  const ziel = path.join(heim, 'hq-installiert');
  const r = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/installieren.cjs'), '--hq', ziel], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.statSync(path.join(ziel, 'inbox')).mode & 0o777, 0o700);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(ziel, 'inbox/SCHEMA.json'), 'utf8')), werkzeug.SCHEMA);
  assert.equal(fs.statSync(path.join(ziel, 'tools/cockpit-inbox')).mode & 0o111, 0o100);
  assert.equal(fs.readFileSync(path.join(ziel, 'tools/cockpit-inbox.cjs'), 'utf8'), fs.readFileSync(WERKZEUG, 'utf8'));
  for (const n of ['CLAUDE.md.abschnitt.md', 'settings.fragment.json', 'AKTIVIEREN.md', 'hooks/inbox-frage.cjs', 'hooks/skill-autocommit.cjs']) assert.ok(fs.existsSync(path.join(ziel, 'vorbereitet/claude', n)), n);
  // die installierte Kopie ohne Endung läuft und findet ihr HQ über den eigenen Ort
  fs.mkdirSync(path.join(ziel, 'cockpit'), { recursive: true });
  fs.copyFileSync(hq.register, path.join(ziel, 'cockpit/projekte.json'));
  const lauf = spawnSync(path.join(ziel, 'tools/cockpit-inbox'), ['info', '--agent', 'hq', '--projekt', 'hq', '--titel', 'Installiert', '--text', 'ok'], { encoding: 'utf8', cwd: heim, env: { PATH: process.env.PATH, HOME: heim } });
  assert.equal(lauf.status, 0, lauf.stderr);
  assert.ok(fs.existsSync(path.join(ziel, 'inbox', lauf.stdout.trim() + '.json')));
});

// ───────── Hooks (vorbereitet, hier gegen Test-Ordner geprüft) ─────────

function hook(datei, eingabe, env = {}) {
  return spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/hooks', datei)], {
    input: JSON.stringify(eingabe), encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: heim, COCKPIT_HQ: hq.hq, COCKPIT_INBOX_TOOL: WERKZEUG, GIT_CONFIG_GLOBAL: '/dev/null', ...env },
  });
}

test('Hook AskUserQuestion: Pre legt Eintrag an, Post schließt ihn mit Antwort; nie Ausgabe, immer Rückgabewert 0', () => {
  const vorher = new Set(fs.readdirSync(hq.inbox));
  const eingabe = {
    session_id: 'sess-hook-1', cwd: path.join(heim, 'projects/alpha'), hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_use_id: 'toolu_01',
    tool_input: { questions: [{ question: 'Welche Schrift für die Überschriften?', header: 'Schrift', options: [{ label: 'Serif', description: 'klassisch' }, { label: 'Grotesk', description: 'modern' }], multiSelect: false }] },
  };
  const pre = hook('inbox-frage.cjs', eingabe);
  assert.equal(pre.status, 0); assert.equal(pre.stdout, '', 'Hook darf keine Entscheidung zurückgeben');
  const neu = fs.readdirSync(hq.inbox).filter((n) => !vorher.has(n) && n.endsWith('.json'));
  assert.equal(neu.length, 1);
  let e = JSON.parse(fs.readFileSync(path.join(hq.inbox, neu[0]), 'utf8'));
  assert.equal(e.quelle, 'AskUserQuestion'); assert.equal(e.projekt, 'alpha'); assert.equal(e.von.session_id, 'sess-hook-1');
  assert.equal(e.frage, 'Welche Schrift für die Überschriften?'); assert.deepEqual(e.optionen.map((o) => o.label), ['Serif', 'Grotesk']);
  const post = hook('inbox-frage.cjs', { ...eingabe, hook_event_name: 'PostToolUse', tool_response: { answers: { 'Welche Schrift für die Überschriften?': 'Grotesk' } } });
  assert.equal(post.status, 0); assert.equal(post.stdout, '');
  e = JSON.parse(fs.readFileSync(path.join(hq.inbox, neu[0]), 'utf8'));
  assert.equal(e.status, 'erledigt'); assert.equal(e.antwort.option, 'b'); assert.equal(e.antwort.text, 'Grotesk');
  const log = fs.readFileSync(path.join(heim, '.local/state/agentic-os/hooks.log'), 'utf8');
  assert.match(log, /Form von tool_response: \{answers:object\(1\)\}/);
  assert.ok(!log.includes('Grotesk') && !log.includes('Schrift für'), 'Protokoll enthält keine Inhalte');
});

test('Hook AskUserQuestion: Geheimnis in der Frage, kaputte Eingabe, fehlendes Werkzeug → still, Rückgabewert 0', () => {
  const vorher = fs.readdirSync(hq.inbox).length;
  const g = hook('inbox-frage.cjs', { session_id: 's', cwd: heim, hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_use_id: 't2', tool_input: { questions: [{ question: `Soll ich ${GEHEIM.anthropic} nehmen?`, options: [] }] } });
  assert.equal(g.status, 0); assert.equal(g.stdout, '');
  assert.equal(fs.readdirSync(hq.inbox).length, vorher);
  const k = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/hooks/inbox-frage.cjs')], { input: 'kein json', encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim } });
  assert.equal(k.status, 0); assert.equal(k.stdout, '');
  const f = hook('inbox-frage.cjs', { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'x' }] } }, { COCKPIT_INBOX_TOOL: '/gibt/es/nicht' });
  assert.equal(f.status, 0); assert.equal(f.stdout, '');
});

test('Hook Auto-Commit (K4 im Test-Ordner): Änderung im Skill-Ordner erzeugt Commit mit Agent und Sitzung, außerhalb nichts', () => {
  const skills = path.join(heim, '.claude/skills');
  const agents = path.join(heim, '.claude/agents');
  for (const o of [skills, agents]) { fs.mkdirSync(o, { recursive: true }); git(o, ['init', '-q', '-b', 'main']); git(o, ['commit', '-q', '--allow-empty', '-m', 'Start']); }
  const datei = schreibe(path.join(skills, 'memory-filing/SKILL.md'), '---\nname: memory-filing\ndescription: Ablage im Gedächtnis\n---\nText\n');
  const env = { COCKPIT_SKILL_ORDNER: `${skills}:${agents}` };
  const r = hook('skill-autocommit.cjs', { session_id: 'sess-9', cwd: heim, hook_event_name: 'PostToolUse', tool_name: 'Write', agent_type: 'Librarian', tool_input: { file_path: datei } }, env);
  assert.equal(r.status, 0); assert.equal(r.stdout, '');
  assert.equal(git(skills, ['log', '-1', '--format=%s']).trim(), 'skill(memory-filing): geändert durch librarian, Sitzung sess-9');
  const ag = schreibe(path.join(agents, 'designer.md'), '---\nname: designer\ndescription: Entwurf\n---\n');
  hook('skill-autocommit.cjs', { session_id: 'sess-9', cwd: heim, tool_name: 'Edit', tool_input: { file_path: ag } }, env);
  assert.equal(git(agents, ['log', '-1', '--format=%s']).trim(), 'skill(designer): geändert durch hq, Sitzung sess-9');
  const anzahl = git(skills, ['rev-list', '--count', 'HEAD']).trim();
  const fremd = schreibe(path.join(heim, 'projects/alpha/README.md'), 'x');
  const n = hook('skill-autocommit.cjs', { session_id: 's', cwd: heim, tool_name: 'Write', tool_input: { file_path: fremd } }, env);
  assert.equal(n.status, 0);
  assert.equal(git(skills, ['rev-list', '--count', 'HEAD']).trim(), anzahl);
  assert.equal(hook('skill-autocommit.cjs', { tool_name: 'Write', tool_input: { file_path: datei } }, env).status, 0, 'nichts zu tun ist kein Fehler');
});

test('settings-einfuegen: fügt Fragment ein, lässt Vorhandenes stehen, zweiter Lauf ändert nichts', () => {
  const { fuegeEin } = require('../werkzeuge/vorbereitet/claude/settings-einfuegen.cjs');
  const fragment = JSON.parse(fs.readFileSync(path.join(REPO, 'werkzeuge/vorbereitet/claude/settings.fragment.json'), 'utf8'));
  const bestand = { autoMemoryEnabled: false, permissions: { allow: ['Bash(ls *)'], deny: ['Read(~/x/**)'] }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'wache.sh' }] }] } };
  const a = fuegeEin(bestand, fragment);
  assert.equal(a.dazu.length, 4);
  assert.deepEqual(a.neu.permissions.allow, ['Bash(ls *)', 'Bash(~/hq/tools/cockpit-inbox *)']);
  assert.deepEqual(a.neu.permissions.deny, ['Read(~/x/**)']);
  assert.equal(a.neu.hooks.PreToolUse.length, 2); assert.equal(a.neu.hooks.PostToolUse.length, 2);
  assert.equal(a.neu.autoMemoryEnabled, false);
  assert.equal(fuegeEin(a.neu, fragment).dazu.length, 0);
  const ziel = path.join(heim, 'settings-test.json');
  const lauf = (extra) => spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/vorbereitet/claude/settings-einfuegen.cjs'), '--ziel', ziel, '--fragment', path.join(REPO, 'werkzeuge/vorbereitet/claude/settings.fragment.json'), ...extra], { encoding: 'utf8' });
  assert.match(lauf([]).stdout, /Nur Anzeige/);
  assert.ok(!fs.existsSync(ziel), 'ohne --schreiben entsteht nichts');
  assert.match(lauf(['--schreiben']).stdout, /Geschrieben/);
  assert.match(lauf(['--schreiben']).stdout, /Nichts zu tun/);
});

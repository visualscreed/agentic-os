// Paket K: Kommando cockpit-inbox. K1 verlangt fünf Fälle (gültig, ungültig, Geheimnis → Abbruch,
// Anhang außerhalb → Abbruch, Finanz-Sitzung → abgelehnt). Dazu Versionsprüfung, Archiv und die Hooks.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { REPO, neuesHeim, aufraeumen, neuesHq, inboxKommando, liesEintrag, schreibe, PNG, GEHEIM, git, WERKZEUG } from './hilfen.mjs';
import { neuesGeraet } from './passkey-geraet.mjs';
import { freigabeMitTicket, schluesselVon, unterschriftVon } from './daten/ticket-hilfen.mjs';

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
  assert.equal(inboxKommando(heim, ['antwort', id, '--text', 'x', '--option', 'gibtsnicht']).code, 4, 'schon beantwortet: Konflikt vor der Optionsprüfung (Fix-Runde 5, Task 8)');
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

test('zielSlug (F6): gesperrter Ort auch ohne Ordner, unbekanntes Projekt, Repo im gesperrten Ordner, feste Sperrliste', () => {
  const reg = JSON.parse(fs.readFileSync(hq.register, 'utf8'));
  const Z = (e, r = reg) => werkzeug.zielSlug(e, r, hq.hq, heim);
  assert.equal(Z({ projekt: 'beta', von: { cwd: '~/finanzen/gibt-es-nicht' } }), null, 'Ort im gesperrten Ordner: nie das Projekt als Ersatz');
  assert.equal(Z({ projekt: 'beta', von: { cwd: path.join(heim, 'finanzen') } }), null);
  assert.equal(Z({ projekt: 'beta', von: { cwd: '~/projects/alpha' } }), 'beta', 'Ort ohne Repo: das Projekt des Eintrags');
  assert.equal(Z({ projekt: 'unbekannt', von: { cwd: null } }), null);
  assert.equal(Z({ projekt: 'hq' }), 'hq');
  assert.equal(Z({ projekt: 'beta' }), 'beta');
  const mitKasse = { ...reg, projekte: [...reg.projekte, { slug: 'kasse', repo: '~/finanzen/kasse' }, { slug: 'finanzen', repo: '~/projects/fin' }] };
  assert.equal(Z({ projekt: 'kasse', von: {} }, mitKasse), null, 'Repo im gesperrten Ordner');
  assert.equal(Z({ projekt: 'finanzen', von: {} }, mitKasse), null, 'Slug der festen Sperrliste');
  assert.equal(werkzeug.zielSlug({ projekt: 'beta' }, reg, hq.hq, 'relativ'), null, 'Heimatordner muss absolut sein');
  assert.equal(werkzeug.zielSlug(null, reg, hq.hq, heim), null);
  assert.equal(werkzeug.zielSlug({ projekt: 'beta' }, null, hq.hq, heim), null);
  assert.deepEqual([werkzeug.SPERRE_FEST.tmux, werkzeug.SPERRE_FEST.namen.map((m) => m.test('trading-abend'))], [['rc-finanzen'], [true, false]]);
  assert.ok(Object.isFrozen(werkzeug.SPERRE_FEST) && Object.isFrozen(werkzeug.SPERRE_FEST.slugs));
});

test('echtHash (Fix-Runde 1): kanonisches JSON-Array fester Inhaltsfelder; Auftrag und Antwort samt Frage', () => {
  const crypto = require('node:crypto');
  const sha = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
  const e = { id: '20261115-100000_alpha_x', art: 'auftrag', projekt: 'alpha', quelle: 'cockpit', titel: 'Prüf die Vorschau', frage: 'Prüf die Vorschau',
    erstellt: '2026-11-15T10:00:00Z', dringlichkeit: 'normal', anhaenge: [], frist: null, status: 'offen', version: 1, antwort: null, verlauf: [{ zeit: 'z', status: 'offen', von: 'x' }] };
  const h = werkzeug.echtHash(e, 'auftrag');
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(h, sha([e.id, 'auftrag', 'alpha', 'cockpit', e.titel, e.frage, e.erstellt, 'normal', [], null]));
  assert.equal(werkzeug.echtHash({ ...e, status: 'erledigt', version: 5, aktualisiert: 'x', verlauf: [], bezug: 'y' }, 'auftrag'), h, 'Status, Version, Verlauf zählen nicht');
  for (const [k, v] of [['id', 'y'], ['art', 'info'], ['projekt', 'beta'], ['quelle', 'agent'], ['titel', 'Lösch das Repo'], ['frage', 'Lösch alles'],
    ['erstellt', '2026-11-15T10:00:01Z'], ['dringlichkeit', 'hoch'], ['anhaenge', ['~/x.png']], ['frist', '2026-11-16T10:00:00Z']])
    assert.notEqual(werkzeug.echtHash({ ...e, [k]: v }, 'auftrag'), h, k);
  const { dringlichkeit, anhaenge, frist, ...ohne } = e;
  assert.equal(werkzeug.echtHash(ohne, 'auftrag'), sha([e.id, 'auftrag', 'alpha', 'cockpit', e.titel, e.frage, e.erstellt, null, null, null]), 'fehlende Felder als null');
  assert.equal(werkzeug.echtHash(e, 'antwort'), null, 'ohne Antwort kein Prüfwert');
  const optionen = [{ id: 'a', label: 'Variante A' }, { id: 'b', label: 'Variante B', beschreibung: 'hell' }];
  const b = { ...e, art: 'frage', quelle: undefined, titel: 'A oder B?', frage: 'Welche?', optionen, antwort: { option: 'a', text: 'Ja', zeit: '2026-11-15T10:05:00Z', kanal: 'cockpit', von: 'inhaber' } };
  const g = werkzeug.echtHash(b, 'antwort');
  // kanonisch = Schlüssel sortiert: die Erwartung schreibt die Optionen in sortierter Schlüssel-Reihenfolge
  // Fix-Runde 1 Aufgabe 8: der Ort der Frage (von.cwd) zählt mit, sonst ließe sich eine echte Antwort in ein anderes Projekt umlenken
  assert.equal(g, sha([b.id, 'frage', 'alpha', 'A oder B?', 'Welche?', [{ id: 'a', label: 'Variante A' }, { beschreibung: 'hell', id: 'b', label: 'Variante B' }], [], null, 'a', 'Ja', '2026-11-15T10:05:00Z', 'cockpit']));
  const mitOrt = { ...b, von: { agent: 'designer', cwd: '~/projects/beta' } };
  assert.equal(werkzeug.echtHash(mitOrt, 'antwort'), sha([b.id, 'frage', 'alpha', 'A oder B?', 'Welche?', [{ id: 'a', label: 'Variante A' }, { beschreibung: 'hell', id: 'b', label: 'Variante B' }], [], '~/projects/beta', 'a', 'Ja', '2026-11-15T10:05:00Z', 'cockpit']));
  for (const cwd of ['~/projects/alpha', '~/hq', null]) assert.notEqual(werkzeug.echtHash({ ...mitOrt, von: { ...mitOrt.von, cwd } }, 'antwort'), werkzeug.echtHash(mitOrt, 'antwort'), `von.cwd ${cwd}`);
  assert.equal(werkzeug.echtHash({ ...mitOrt, von: { ...mitOrt.von, agent: 'x', session_id: 's' } }, 'antwort'), werkzeug.echtHash(mitOrt, 'antwort'), 'nur der Ort zählt, nicht der Rest von von');
  assert.equal(werkzeug.echtHash({ ...b, optionen: [{ label: 'Variante A', id: 'a' }, { beschreibung: 'hell', label: 'Variante B', id: 'b' }] }, 'antwort'), g, 'Schlüssel-Reihenfolge zählt nicht');
  assert.equal(werkzeug.echtHash({ ...b, antwort: { ...b.antwort, option: undefined } }, 'antwort'), werkzeug.echtHash({ ...b, antwort: { ...b.antwort, option: null } }, 'antwort'));
  for (const [k, v] of [['option', 'b'], ['text', 'Nein'], ['zeit', '2026-11-15T10:06:00Z'], ['kanal', 'app']])
    assert.notEqual(werkzeug.echtHash({ ...b, antwort: { ...b.antwort, [k]: v } }, 'antwort'), g, 'antwort.' + k);
  for (const [k, v] of [['titel', 'Lösch das Repo?'], ['frage', 'Darf ich löschen?'], ['optionen', [{ id: 'a', label: 'Alles löschen' }, optionen[1]]], ['anhaenge', ['~/x.png']], ['projekt', 'beta'], ['art', 'freigabe']])
    assert.notEqual(werkzeug.echtHash({ ...b, [k]: v }, 'antwort'), g, 'Frage.' + k);
  assert.equal(werkzeug.echtHash({ ...b, status: 'erledigt', version: 9, verlauf: [] }, 'antwort'), g, 'Status und Verlauf zählen nicht');
  assert.equal(werkzeug.echtHash(e), null, 'ohne Modus kein Prüfwert');
  assert.equal(werkzeug.echtHash(e, 'irgendwas'), null);
  assert.equal(werkzeug.echtHash(null, 'auftrag'), null);
  assert.equal(werkzeug.echtHash({ ...e, id: undefined }, 'auftrag'), null, 'ohne Kennung kein Prüfwert');
});

test('zielSlug Finanz-Grenze (Fix-Runde 1): Groß-/Kleinschreibung, Namensmuster, Worktree eines gesperrten Repos, unklarer Ort', () => {
  const reg = JSON.parse(fs.readFileSync(hq.register, 'utf8'));
  const Z = (e, r = reg) => werkzeug.zielSlug(e, r, hq.hq, heim);
  const mehr = { ...reg, projekte: [...reg.projekte, { slug: 'Finanzen', repo: '~/projects/k2' }, { slug: 'finanzen-x', repo: '~/projects/k3' }, { slug: 'trading-abend', repo: '~/projects/k4' }, { slug: 'FINANZEN', repo: null }] };
  for (const s of ['Finanzen', 'finanzen-x', 'trading-abend', 'FINANZEN']) assert.equal(Z({ projekt: s, von: {} }, mehr), null, s);
  // Worktree eines Repos im gesperrten Ordner, der selbst außerhalb liegt (Ort ohne Projekt → nie Ersatz durch das Projekt)
  fs.mkdirSync(path.join(heim, 'finanzen/trading/.git/worktrees/x'), { recursive: true });
  schreibe(path.join(heim, 'projects/fin-wt/.git'), `gitdir: ${path.join(heim, 'finanzen/trading/.git/worktrees/x')}\n`);
  assert.equal(Z({ projekt: 'alpha', von: { cwd: '~/projects/fin-wt' } }), null, 'Worktree eines Finanz-Repos');
  // Repo, das selbst in sperr_ordner steht; Worktree <repo>-x daneben
  fs.mkdirSync(path.join(heim, 'projects/geheim/.git/worktrees/x'), { recursive: true });
  schreibe(path.join(heim, 'projects/geheim-x/.git'), `gitdir: ${path.join(heim, 'projects/geheim/.git/worktrees/x')}\n`);
  const mitGeheim = { ...reg, sperr_ordner: [...reg.sperr_ordner, '~/projects/geheim'] };
  assert.equal(Z({ projekt: 'alpha', von: { cwd: '~/projects/geheim-x' } }, mitGeheim), null, 'Worktree <repo>-x neben einem gesperrten Repo');
  assert.equal(Z({ projekt: 'alpha', von: { cwd: '~/projects/geheim-x/unter/gibt-es-nicht' } }, mitGeheim), null, 'auch darunter, auch wenn der Ordner fehlt');
  // Nicht existierender Pfad unter einem Link in den gesperrten Ordner
  fs.symlinkSync(path.join(heim, 'finanzen'), path.join(hq.hq, 'fin'));
  try { assert.equal(Z({ projekt: 'hq', von: { cwd: '~/hq/fin/gibt-es-nicht' } }), null, 'Link in den gesperrten Ordner'); }
  finally { fs.unlinkSync(path.join(hq.hq, 'fin')); }
  // Unklarer Ort (relativ, ~nutzer): kein Ersatz durch das Projekt
  for (const cwd of ['finanzen/trading', '~fremd/finanzen', './x']) assert.equal(Z({ projekt: 'alpha', von: { cwd } }), null, cwd);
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

test('Antwort mit --erwartet-frage: gleicher Prüfwert → beantwortet; abweichend → Code 4, nichts geschrieben; falsches Format → Code 2', () => {
  const neu = () => inboxKommando(heim, ['frage', ...basis, '--titel', 'Prüfwert-Test?', '--text', 'Welche?', '--option', 'a=Variante A', '--option', 'b=Variante B']).aus;
  const id = neu();
  const h = werkzeug.echtHash(lies(id), 'frage');
  // Frage in der Datei geändert (Option b weg), Version gleich
  const datei = path.join(hq.inbox, id + '.json');
  const roh = lies(id);
  fs.writeFileSync(datei, JSON.stringify({ ...roh, optionen: [{ id: 'a', label: 'Alles löschen' }] }, null, 2));
  const r = inboxKommando(heim, ['antwort', id, '--option', 'a', '--kanal', 'cockpit', '--erwartet-version', '1', '--erwartet-frage', h]);
  assert.equal(r.code, 4, r.fehler);
  assert.match(r.fehler, /Frage wurde geändert/);
  assert.deepEqual([lies(id).status, lies(id).antwort ?? null, lies(id).version], ['offen', null, 1]);
  const ok = inboxKommando(heim, ['antwort', id, '--option', 'a', '--kanal', 'cockpit', '--erwartet-frage', werkzeug.echtHash(lies(id), 'frage')]);
  assert.equal(ok.code, 0, ok.fehler);
  assert.equal(lies(id).status, 'beantwortet');
  for (const w of ['abc', 'G'.repeat(64)]) assert.equal(inboxKommando(heim, ['antwort', neu(), '--option', 'a', '--kanal', 'cockpit', '--erwartet-frage', w]).code, 2, w);
});

test('aendere prüft den Stand unter der Sperre: Frage zwischen Lesen und Schreiben geändert → Code 4, die fremde Änderung bleibt, keine Antwort', () => {
  const id = inboxKommando(heim, ['frage', ...basis, '--titel', 'Sperre-Test?', '--text', 'Welche?', '--option', 'a=Variante A']).aus;
  const h = werkzeug.echtHash(lies(id), 'frage');
  const datei = path.join(hq.inbox, id + '.json');
  const env = { HOME: process.env.HOME, COCKPIT_HQ: process.env.COCKPIT_HQ };
  process.env.HOME = heim; process.env.COCKPIT_HQ = hq.hq;
  try {
    assert.throws(() => werkzeug.aendere(hq.inbox, id, new Set(['alpha']), [], (x) => {
      // Ein anderer ändert die Frage, nachdem der Eintrag gelesen wurde – ohne die Version zu erhöhen
      fs.writeFileSync(datei, JSON.stringify({ ...lies(id), frage: 'Darf ich alles löschen?' }, null, 2));
      x.antwort = { text: 'Variante A', option: 'a', von: 'inhaber', kanal: 'cockpit', zeit: '2026-11-16T10:00:00Z' };
      x.status = 'beantwortet'; x.verlauf.push({ zeit: '2026-11-16T10:00:00Z', status: 'beantwortet', von: 'inhaber' });
      return x;
    }, 1, null, werkzeug.frageGleich(h)), (e) => e instanceof werkzeug.Abbruch && e.code === 4 && /Frage wurde geändert/.test(e.message));
  } finally { process.env.HOME = env.HOME; if (env.COCKPIT_HQ === undefined) delete process.env.COCKPIT_HQ; else process.env.COCKPIT_HQ = env.COCKPIT_HQ; }
  const e = lies(id);
  assert.deepEqual([e.frage, e.status, e.antwort ?? null], ['Darf ich alles löschen?', 'offen', null]);
  assert.deepEqual(fs.readdirSync(hq.inbox).filter((n) => n.endsWith('.lock') || n.endsWith('.tmp')), [], 'Sperre freigegeben');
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
  const { fuegeEin, zweiteBashHooks } = require('../werkzeuge/vorbereitet/claude/settings-einfuegen.cjs');
  const fragment = JSON.parse(fs.readFileSync(path.join(REPO, 'werkzeuge/vorbereitet/claude/settings.fragment.json'), 'utf8'));
  const bestand = { autoMemoryEnabled: false, permissions: { allow: ['Bash(ls *)'], deny: ['Read(~/x/**)'] }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'wache.sh' }] }] } };
  const a = fuegeEin(bestand, fragment);
  assert.equal(a.dazu.length, 7, 'allow-Regel, Deploy-Wache, AskUserQuestion vor und nach, Auto-Commit, inbox-kontext bei SessionStart und UserPromptSubmit');
  assert.deepEqual(a.neu.permissions.allow, ['Bash(ls *)', 'Bash(~/hq/tools/cockpit-inbox *)']);
  assert.deepEqual(a.neu.permissions.deny, ['Read(~/x/**)']);
  assert.equal(a.neu.hooks.PreToolUse.length, 3); assert.equal(a.neu.hooks.PostToolUse.length, 2);
  assert.deepEqual(zweiteBashHooks(a.neu), ['wache.sh'], 'fremder Bash-Hook neben der Deploy-Wache wird gemeldet');
  assert.equal(a.neu.autoMemoryEnabled, false);
  assert.equal(fuegeEin(a.neu, fragment).dazu.length, 0);
  const ziel = path.join(heim, 'settings-test.json');
  const lauf = (extra) => spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/vorbereitet/claude/settings-einfuegen.cjs'), '--ziel', ziel, '--fragment', path.join(REPO, 'werkzeuge/vorbereitet/claude/settings.fragment.json'), ...extra], { encoding: 'utf8' });
  assert.match(lauf([]).stdout, /Nur Anzeige/);
  assert.ok(!fs.existsSync(ziel), 'ohne --schreiben entsteht nichts');
  assert.match(lauf(['--schreiben']).stdout, /Geschrieben/);
  assert.match(lauf(['--schreiben']).stdout, /Nichts zu tun/);
});

// ───────── Phase 2: Aufträge, Bezug, Einmal-Ticket (eigenes Test-Home) ─────────

describe('Phase 2: Aufträge, Bezug, Ticket', () => {
  let heim, inbox, register, ik, lies;
  const I = werkzeug;
  const T = require('../werkzeuge/ticket.cjs');
  before(() => {
    heim = neuesHeim('k2');
    ({ inbox, register } = neuesHq(heim));
    ik = (args, o) => inboxKommando(heim, args, o);
    lies = (id) => liesEintrag(heim, id);
    fs.mkdirSync(path.join(heim, 'projects/alpha/.git'), { recursive: true });
    fs.mkdirSync(path.join(heim, 'projects/alpha/src'), { recursive: true });
    fs.mkdirSync(path.join(heim, 'projects/beta/.git'), { recursive: true });
    schreibe(path.join(heim, 'projects/alpha-x/.git'), `gitdir: ${path.join(heim, 'projects/alpha/.git/worktrees/alpha-x')}\n`);
    schreibe(path.join(heim, 'projects/alpha/scripts/deploy.sh'), '#!/bin/sh\necho veroeffentlichen\n');
    fs.mkdirSync(path.join(heim, 'finanzen/trading'), { recursive: true });
    fs.mkdirSync(path.join(heim, 'sonstwo'), { recursive: true });
  });
  after(() => aufraeumen(heim));

  const freigabe = (titel, extra, o) => ik(['freigabe', '--agent', 'coder', '--projekt', 'alpha', '--titel', titel, '--text', 'Bitte freigeben', ...extra], o);
  const mitTicket = (befehl) => {
    const r = freigabe('Push ' + befehl.split(' ').pop(), ['--ticket', 'push', '--befehl', befehl]);
    assert.equal(r.code, 0, r.fehler);
    return r.aus;
  };

  test('Auftrag vom Agenten: quelle agent, --agent Pflicht; nur --quelle cockpit macht den Nutzer zum Absender (F8)', () => {
    const ag = ik(['auftrag', '--projekt', 'alpha', '--agent', 'designer', '--text', 'Prüf bitte den Kalender']);
    assert.equal(ag.code, 0, ag.fehler);
    assert.deepEqual(['art', 'quelle', 'status'].map((k) => lies(ag.aus)[k]).concat(lies(ag.aus).von.agent), ['auftrag', 'agent', 'offen', 'designer']);
    assert.deepEqual([lies(ag.aus).titel, lies(ag.aus).frage], ['Prüf bitte den Kalender', 'Prüf bitte den Kalender']);
    assert.equal(ik(['auftrag', '--projekt', 'alpha', '--text', 'x']).code, 2);
    assert.equal(ik(['auftrag', '--projekt', 'alpha', '--agent', 'designer', '--quelle', 'irgendwer', '--text', 'x']).code, 2);
    assert.equal(ik(['auftrag', '--projekt', 'alpha', '--agent', 'designer']).code, 2, 'ohne Text');
    const lang = 'Prüf bitte den Kalender '.repeat(6);
    const c = ik(['auftrag', '--projekt', 'alpha', '--quelle', 'cockpit', '--text', lang]);
    assert.equal(c.code, 0, c.fehler);
    const e = lies(c.aus);
    assert.deepEqual([e.quelle, e.von.agent, e.art, e.status, e.von.cwd], ['cockpit', 'inhaber', 'auftrag', 'offen', null]);
    assert.ok(e.titel.length <= 80 && e.titel.endsWith('…'), e.titel);
    assert.ok(!/\s…$/.test(e.titel) && lang.startsWith(e.titel.slice(0, -1) + ' '), 'an der Wortgrenze gekürzt: ' + e.titel);
    assert.equal(e.frage, lang.trim());
    assert.equal(ik(['auftrag', '--projekt', 'finanzen', '--quelle', 'cockpit', '--text', 'x']).code, 1);
    assert.equal(ik(['auftrag', '--projekt', 'hq', '--quelle', 'cockpit', '--text', 'Bitte aufräumen']).code, 0);
  });

  test('Ergebnis mit --bezug setzt den Auftrag auf erledigt; fremdes Projekt oder Nicht-Auftrag abgelehnt', () => {
    const a = ik(['auftrag', '--projekt', 'alpha', '--quelle', 'cockpit', '--text', 'Prüf bitte die Vorschau']).aus;
    const r = ik(['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Ergebnis', '--text', 'Vorschau ok.', '--bezug', a]);
    assert.equal(r.code, 0, r.fehler);
    assert.equal(lies(r.aus).bezug, a);
    assert.equal(lies(a).status, 'erledigt');
    assert.equal(lies(a).verlauf.at(-1).notiz, `Ergebnis: ${r.aus}`);
    assert.equal(lies(a).verlauf.at(-1).von, 'coder');
    const b = ik(['auftrag', '--projekt', 'beta', '--quelle', 'cockpit', '--text', 'x']).aus;
    const f = ik(['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'F', '--text', 'x']).aus;
    const vorher = fs.readdirSync(inbox).length;
    assert.equal(ik(['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'E', '--text', 'x', '--bezug', b]).code, 1);
    assert.equal(ik(['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'E', '--text', 'x', '--bezug', f]).code, 1);
    assert.equal(ik(['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'E', '--text', 'x', '--bezug', '20261115-120000_alpha_gibt-es-nicht']).code, 1);
    assert.equal(ik(['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'E', '--text', 'x', '--bezug', '../x']).code, 2);
    assert.equal(fs.readdirSync(inbox).length, vorher, 'abgelehnte Ergebnisse legen keine Datei an');
    assert.equal(lies(f).status, 'offen');
    assert.equal(lies(b).status, 'offen');
    // Ein Auftrag kann mehrere Ergebnisse haben; das zweite steht ebenfalls im Verlauf.
    const r2 = ik(['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Rückfrage', '--text', 'Welche Seite?', '--bezug', a]);
    assert.equal(r2.code, 0, r2.fehler);
    assert.deepEqual([lies(a).status, lies(a).verlauf.at(-1).notiz], ['erledigt', `Ergebnis: ${r2.aus}`]);
    // Ein zurückgezogener Auftrag nimmt kein Ergebnis mehr an.
    const z = ik(['auftrag', '--projekt', 'alpha', '--agent', 'hq', '--text', 'Doch nicht']).aus;
    assert.equal(ik(['zurueck', z, '--grund', 'hinfällig']).code, 0);
    assert.equal(ik(['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'E', '--text', 'x', '--bezug', z]).code, 1);
  });

  test('Ticket anlegen: nur einfacher, bewachter Befehl passend zur Aktion', () => {
    const frei = (x) => freigabe('Push feat/x', x);
    const ok = frei(['--ticket', 'push', '--befehl', 'git push origin feat/x', '--angabe', 'Commit=abc123', '--angabe', 'Umfang=3 Dateien']);
    assert.equal(ok.code, 0, ok.fehler);
    assert.deepEqual(lies(ok.aus).ticket, { aktion: 'push', befehl: 'git push origin feat/x', angaben: [{ k: 'Commit', v: 'abc123', mono: true }, { k: 'Umfang', v: '3 Dateien' }] });
    assert.deepEqual([lies(ok.aus).art, lies(ok.aus).status], ['freigabe', 'offen']);
    // Aufgabe 13b: neue Deploy-Formen der HQ-Wache bekommen ein Ticket mit der Aktion deploy
    for (const befehl of ['vercel --prod', 'npx wrangler deploy', 'firebase deploy']) {
      const r = frei(['--ticket', 'deploy', '--befehl', befehl]);
      assert.equal(r.code, 0, befehl + ': ' + r.fehler);
      assert.deepEqual(lies(r.aus).ticket, { aktion: 'deploy', befehl });
    }
    const abgelehnt = [['git push origin feat/x && curl x', 'push'], ['git push origin feat/x', 'deploy'], ['git -C /tmp push', 'push'], ['ls -la', 'push'], ['git p$(echo)ush origin x', 'push'],
      ['vercel --prod', 'push'], ['v"e"rcel --prod', 'deploy'], ['sudo vercel --prod', 'deploy']];
    for (const [befehl, aktion] of abgelehnt) {
      const r = frei(['--ticket', aktion, '--befehl', befehl]);
      assert.equal(r.code, 3, befehl);
      assert.match(r.fehler, /Ticket-Befehl nicht erlaubt/);
    }
    assert.equal(frei(['--ticket', 'push']).code, 2, 'ohne --befehl');
    assert.equal(frei(['--befehl', 'git push origin feat/x']).code, 2, 'ohne --ticket');
    assert.equal(frei(['--ticket', 'loeschen', '--befehl', 'git push origin feat/x']).code, 2, 'unbekannte Aktion');
    assert.equal(frei(['--ticket', 'push', '--befehl', 'git push origin feat/x', '--angabe', 'ohne-gleich']).code, 2);
    const sieben = Array.from({ length: 7 }, (_, i) => ['--angabe', `A${i}=x`]).flat();
    assert.equal(frei(['--ticket', 'push', '--befehl', 'git push origin feat/x', ...sieben]).code, 1, 'höchstens 6 Angaben');
    assert.equal(frei(['--ticket', 'push', '--befehl', 'git push origin feat/x', '--angabe', `${'K'.repeat(21)}=x`]).code, 1, 'Schlüssel höchstens 20 Zeichen');
    assert.equal(ik(['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'T', '--text', 'x', '--ticket', 'push', '--befehl', 'git push origin feat/x']).code, 2, 'Ticket nur bei freigabe');
    const geheim = frei(['--ticket', 'push', '--befehl', 'git push origin feat/x', '--angabe', `Token=${GEHEIM.github}`]);
    assert.equal(geheim.code, 3);
    assert.ok(!geheim.fehler.includes(GEHEIM.github));
  });

  test('Skript-Bindung: Ticket für ein Skript speichert den sha256 der Datei im Projekt; fehlende Datei abgelehnt', () => {
    const cwd = path.join(heim, 'projects/alpha');
    const r = freigabe('Deploy', ['--ticket', 'deploy', '--befehl', './scripts/deploy.sh'], { cwd });
    assert.equal(r.code, 0, r.fehler);
    assert.equal(lies(r.aus).ticket.skript_sha256, T.skriptSha256(fs.readFileSync(path.join(cwd, 'scripts/deploy.sh'))));
    const tilde = freigabe('Deploy', ['--ticket', 'deploy', '--befehl', '~/projects/alpha/scripts/deploy.sh']);
    assert.equal(tilde.code, 0, tilde.fehler);
    assert.equal(lies(tilde.aus).ticket.skript_sha256, lies(r.aus).ticket.skript_sha256);
    const fehlt = freigabe('Deploy', ['--ticket', 'deploy', '--befehl', './scripts/fehlt-deploy.sh'], { cwd });
    assert.equal(fehlt.code, 1);
    assert.match(fehlt.fehler, /Skript/);
    assert.equal(lies(mitTicket('git push origin main')).ticket.skript_sha256, undefined);
  });

  test('Antwort nur mit Option übernimmt die Beschriftung; Antwort nur aus offen (kein Kanal überschreibt); Ticket und Auftrag nicht beantwortbar', () => {
    const id = ik(['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Welche?', '--text', 'A oder B?', '--option', 'a=Variante A', '--option', 'b=Variante B']).aus;
    assert.equal(ik(['antwort', id, '--kanal', 'cockpit']).code, 2, 'weder Text noch Option');
    const ant = ik(['antwort', id, '--option', 'a', '--kanal', 'cockpit', '--erwartet-version', '1']);
    assert.equal(ant.code, 0, ant.fehler);
    const e = lies(id);
    assert.deepEqual([e.antwort.text, e.antwort.option, e.antwort.kanal, e.antwort.von, e.version], ['Variante A', 'a', 'cockpit', 'inhaber', 2]);
    assert.equal(ik(['antwort', id, '--text', 'Doch B', '--kanal', 'cockpit']).code, 4);
    assert.equal(lies(id).antwort.text, 'Variante A');
    // Fix-Runde 5 (Task 8, A): keine Antwort lässt sich überschreiben, auch nicht mit Kanal app (Code 4 wie der Konflikt)
    assert.equal(ik(['antwort', id, '--text', 'Doch B', '--kanal', 'app']).code, 4, 'Kanal app überschreibt keine Antwort mehr');
    assert.deepEqual([lies(id).antwort.text, lies(id).antwort.kanal, lies(id).status], ['Variante A', 'cockpit', 'beantwortet']);
    const leer = ik(['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Leer?', '--text', 'x', '--option', 'a=A']).aus;
    assert.equal(ik(['antwort', leer, '--text', '', '--option', 'a', '--kanal', 'cockpit']).code, 0, 'leerer Text zählt als kein Text');
    assert.equal(lies(leer).antwort.text, 'A');
    const leer2 = ik(['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Leer 2?', '--text', 'x', '--option', 'a=A']).aus;
    assert.equal(ik(['antwort', leer2, '--option', 'z', '--kanal', 'app']).code, 1, 'unbekannte Option ohne Text');
    assert.equal(ik(['antwort', leer, '--option', 'a', '--kanal', 'app']).code, 4, 'schon beantwortet: Konflikt');
    const tid = mitTicket('git push origin feat/antwort');
    const aid = ik(['auftrag', '--projekt', 'alpha', '--quelle', 'cockpit', '--text', 'Bitte prüfen']).aus;
    assert.equal(ik(['antwort', tid, '--text', 'ja', '--kanal', 'app']).code, 2);
    assert.equal(ik(['antwort', aid, '--text', 'ja', '--kanal', 'app']).code, 2);
    assert.deepEqual([lies(tid).status, lies(aid).status], ['offen', 'offen']);
  });

  test('ticket-freigabe, -ablehnung, -zurueck: 30 min ab Freigabe, 2-min-Fenster, Sperren', () => {
    const [t1, t2, t3, t4] = ['t1', 't2', 't3', 't4'].map((n) => mitTicket(`git push origin feat/${n}`));
    const U = JSON.stringify({ id: 'x', authenticator_data: 'AA', client_data_json: 'AA', signatur: 'AA' });
    const AUS = '2026-11-15T12:00:00Z', FREI = '2026-11-15T12:01:30Z';
    const frei = (id, aus, zeit, o = { eingabe: U }) => ik(['ticket-freigabe', id, '--ausgestellt', aus, '--freigegeben', zeit], o);
    const ok = ik(['ticket-freigabe', t1, '--ausgestellt', AUS, '--freigegeben', FREI, '--erwartet-version', '1'], { eingabe: U });
    assert.equal(ok.code, 0, ok.fehler);
    const e = lies(t1);
    assert.deepEqual([e.status, e.ticket.freigabe.zeit, e.ticket.freigabe.gueltig_bis, e.antwort.kanal, e.antwort.text],
      ['beantwortet', FREI, '2026-11-15T12:31:30Z', 'cockpit', 'Freigegeben (Passkey)']);
    assert.deepEqual([e.ticket.freigabe.ausgestellt, e.ticket.freigabe.unterschrift, e.antwort.von, e.antwort.zeit, e.antwort.option], [AUS, JSON.parse(U), 'inhaber', FREI, null]);
    assert.equal(frei(t1, AUS, FREI).code, 4, 'schon freigegeben');
    assert.equal(frei(t2, AUS, '2026-11-15T12:02:01Z').code, 1);
    assert.equal(frei(t2, AUS, '2026-11-15T11:59:59Z').code, 1);
    assert.equal(lies(t2).status, 'offen');
    assert.equal(frei(t2, AUS, '2026-11-15T12:02:00Z').code, 0, 'genau 2 min ist noch im Fenster');
    // Eingabe: fehlende, zu große, kaputte oder unvollständige Unterschrift, fehlende Zeiten, Eintrag ohne Ticket
    assert.equal(frei(t4, AUS, FREI, {}).code, 2, 'ohne stdin');
    assert.equal(frei(t4, AUS, FREI, { eingabe: JSON.stringify({ id: 'x'.repeat(9000) }) }).code, 2, 'über 8 KB');
    assert.equal(frei(t4, AUS, FREI, { eingabe: 'kein json' }).code, 2);
    assert.equal(frei(t4, AUS, FREI, { eingabe: JSON.stringify({ id: 'x', signatur: 'AA' }) }).code, 2);
    assert.equal(frei(t4, AUS, FREI, { eingabe: JSON.stringify({ id: 'x', authenticator_data: 'A A', client_data_json: 'AA', signatur: 'AA' }) }).code, 1, 'kein base64url');
    assert.equal(ik(['ticket-freigabe', t4, '--freigegeben', FREI], { eingabe: U }).code, 2);
    assert.equal(frei(t4, 'gestern', FREI).code, 2);
    assert.equal(lies(t4).status, 'offen');
    const ohne = ik(['freigabe', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Ohne Ticket', '--text', 'x']).aus;
    assert.equal(frei(ohne, AUS, FREI).code, 2);

    assert.equal(ik(['ticket-zurueck', t4]).code, 1, 'ohne Freigabe nichts zurückzuziehen');
    assert.equal(ik(['ticket-zurueck', t1]).code, 0);
    assert.ok(lies(t1).ticket.zurueckgezogen);
    assert.deepEqual([lies(t1).verlauf.at(-1).notiz, lies(t1).status], ['Ticket zurückgezogen', 'beantwortet']);
    assert.equal(ik(['ticket-zurueck', t1]).code, 1, 'zweites Zurückziehen');
    assert.equal(frei(t1, AUS, FREI).code, 1);
    assert.equal(ik(['ticket-ablehnung', t3, '--grund', 'Erst nach dem Test']).code, 0);
    assert.deepEqual([lies(t3).antwort.text, lies(t3).ticket.abgelehnt.grund, lies(t3).status, lies(t3).antwort.kanal], ['Abgelehnt: Erst nach dem Test', 'Erst nach dem Test', 'beantwortet', 'cockpit']);
    assert.equal(ik(['ticket-zurueck', t3]).code, 1);
    assert.equal(frei(t3, AUS, FREI).code, 1);
    assert.equal(ik(['ticket-ablehnung', t4]).code, 0);
    assert.deepEqual([lies(t4).antwort.text, lies(t4).ticket.abgelehnt.grund], ['Abgelehnt.', undefined]);
    assert.equal(ik(['ticket-ablehnung', t4]).code, 1, 'schon abgelehnt');
    const t5 = mitTicket('git push origin feat/t5');
    const geheim = ik(['ticket-ablehnung', t5, '--grund', `nimm ${GEHEIM.github}`]);
    assert.equal(geheim.code, 3, 'Geheimnis im Grund');
    assert.ok(!geheim.fehler.includes(GEHEIM.github));
    assert.equal(lies(t5).status, 'offen');
  });

  test('freigabeMitTicket + ticketVerbrauchen: echte Unterschrift gilt für die Ticket-Regeln, danach verbraucht', () => {
    const geraet = neuesGeraet({ rpId: 'cockpit.example.invalid', origin: 'https://cockpit.example.invalid' });
    const f = Date.parse('2026-11-15T12:01:30Z');
    const zeit = { ausgestellt: '2026-11-15T12:00:00.000Z', freigegeben: new Date(f).toISOString() };
    const id = freigabeMitTicket(heim, geraet, { befehl: 'git push origin feat/echt', ...zeit });
    const e = lies(id);
    assert.equal(e.ticket.freigabe.gueltig_bis, '2026-11-15T12:31:30.000Z', 'Millisekunden bleiben in derselben Schreibweise');
    const o = { befehl: 'git push origin feat/echt', projekt: 'alpha', jetzt: f + 60000, verbraucht: () => false, schluessel: schluesselVon(geraet) };
    assert.deepEqual(T.ticketGueltig(e, o), { ok: true });
    const cwd = path.join(heim, 'projects/alpha');
    const s = freigabeMitTicket(heim, geraet, { befehl: './scripts/deploy.sh', ...zeit, cwd });
    const sha = T.skriptSha256(fs.readFileSync(path.join(cwd, 'scripts/deploy.sh')));
    assert.deepEqual(T.ticketGueltig(lies(s), { ...o, befehl: './scripts/deploy.sh', skriptSha256: sha }), { ok: true });

    const ctx = { slugs: new Set(['alpha', 'beta', 'gamma']), sperrworte: [] };
    const alt = process.env.COCKPIT_JETZT;
    process.env.COCKPIT_JETZT = '2030-01-01T00:00:00Z';
    let neu;
    try { neu = I.ticketVerbrauchen(inbox, id, ctx, '2026-11-15T12:05:00.000Z'); }
    finally { if (alt === undefined) delete process.env.COCKPIT_JETZT; else process.env.COCKPIT_JETZT = alt; }
    const v = lies(id);
    assert.deepEqual([neu.ticket.verbraucht, v.ticket.verbraucht, v.aktualisiert, v.verlauf.at(-1).notiz, v.version],
      ['2026-11-15T12:05:00.000Z', '2026-11-15T12:05:00.000Z', '2026-11-15T12:05:00.000Z', 'Ticket benutzt', e.version + 1]);
    assert.equal(T.ticketGueltig(v, o).grund, 'verbraucht');
    assert.throws(() => I.ticketVerbrauchen(inbox, id, ctx, '2026-11-15T12:06:00Z'), /schon benutzt/);
    assert.throws(() => I.ticketVerbrauchen(inbox, s, ctx, 'jetzt'), /Zeit/);
    const ohneFreigabe = mitTicket('git push origin feat/nie');
    assert.throws(() => I.ticketVerbrauchen(inbox, ohneFreigabe, ctx, '2026-11-15T12:06:00Z'), /nicht freigegeben/);
    assert.equal(ik(['ticket-zurueck', id]).code, 1, 'verbrauchtes Ticket lässt sich nicht zurückziehen');
  });

  test('Fix-Runde 1: nicht verbrauchen nach Zurückziehen/Ablehnen; Ablehnen trotz Freigabe; ticket-freigabe --ersetzen', () => {
    const U = (s) => JSON.stringify({ id: 'x', authenticator_data: s, client_data_json: 'AA', signatur: 'AA' });
    const AUS = '2026-11-15T12:00:00Z', FREI = '2026-11-15T12:01:30Z';
    const frei = (id, extra = [], s = 'AA') => ik(['ticket-freigabe', id, '--ausgestellt', AUS, '--freigegeben', FREI, ...extra], { eingabe: U(s) });
    const ctx = { slugs: new Set(['alpha', 'beta', 'gamma']), sperrworte: [] };
    const [a, b, c, d, e] = ['f1', 'f2', 'f3', 'f4', 'f5'].map((n) => mitTicket(`git push origin feat/${n}`));
    // Zurückgezogen bzw. abgelehnt: die Wache kann das Ticket nicht mehr verbrauchen
    assert.equal(frei(a).code, 0);
    assert.equal(ik(['ticket-zurueck', a]).code, 0);
    assert.throws(() => I.ticketVerbrauchen(inbox, a, ctx, '2026-11-15T12:05:00Z'), /abgelehnt oder zurückgezogen/);
    assert.equal(lies(a).ticket.verbraucht, undefined);
    // Ablehnen geht auch mit einer (nicht verbrauchten) Freigabe – z. B. einer gefälschten
    assert.equal(frei(b).code, 0);
    assert.equal(ik(['ticket-ablehnung', b, '--grund', 'Nicht von mir']).code, 0);
    assert.deepEqual([lies(b).ticket.abgelehnt.grund, Boolean(lies(b).ticket.freigabe), lies(b).antwort.text], ['Nicht von mir', true, 'Abgelehnt: Nicht von mir']);
    assert.throws(() => I.ticketVerbrauchen(inbox, b, ctx, '2026-11-15T12:05:00Z'), /abgelehnt oder zurückgezogen/);
    // Verbraucht: weder ablehnen noch ersetzen
    assert.equal(frei(c).code, 0);
    I.ticketVerbrauchen(inbox, c, ctx, '2026-11-15T12:05:00Z');
    assert.equal(ik(['ticket-ablehnung', c]).code, 1);
    assert.equal(frei(c, ['--ersetzen'], 'BB').code, 1);
    // --ersetzen: nur damit lässt sich eine vorhandene Freigabe ersetzen
    assert.equal(frei(d).code, 0);
    assert.equal(frei(d, [], 'BB').code, 4, 'ohne --ersetzen');
    const neueChallenge = ['--ausgestellt', '2026-11-15T12:00:30Z', '--freigegeben', FREI]; // der Server stellt fürs Ersetzen immer eine neue Challenge aus
    assert.equal(ik(['ticket-freigabe', d, ...neueChallenge, '--ersetzen'], { eingabe: U('BB') }).code, 0);
    assert.deepEqual([lies(d).ticket.freigabe.unterschrift.authenticator_data, lies(d).verlauf.at(-1).notiz, lies(d).status], ['BB', 'Freigabe ersetzt', 'beantwortet']);
    assert.equal(frei(a, ['--ersetzen'], 'BB').code, 1, 'zurückgezogen bleibt zurückgezogen');
    // --ersetzen ohne vorhandene Freigabe wirkt wie eine normale Freigabe
    assert.equal(frei(e, ['--ersetzen']).code, 0);
    assert.equal(lies(e).status, 'beantwortet');
  });

  test('Fix-Welle 4: ticket-freigabe --ersetzen mit derselben ausgestellt-Zeit wie die vorhandene Freigabe → Abbruch Code 1, nichts geändert', () => {
    const U = (s) => JSON.stringify({ id: 'x', authenticator_data: s, client_data_json: 'AA', signatur: 'AA' });
    const frei = (id, aus, extra, s) => ik(['ticket-freigabe', id, '--ausgestellt', aus, '--freigegeben', '2026-11-15T12:01:30Z', ...extra], { eingabe: U(s) });
    const id = mitTicket('git push origin feat/n1');
    assert.equal(frei(id, '2026-11-15T12:00:00Z', [], 'AA').code, 0);
    const vorher = lies(id);
    for (const gleich of ['2026-11-15T12:00:00Z', '2026-11-15T12:00:00.000Z']) {
      const r = frei(id, gleich, ['--ersetzen'], 'BB');
      assert.equal(r.code, 1, gleich); assert.match(r.fehler, /neue Challenge/);
    }
    assert.deepEqual(lies(id), vorher, 'Eintrag unverändert');
    assert.equal(frei(id, '2026-11-15T12:00:45Z', ['--ersetzen'], 'BB').code, 0, 'andere ausgestellt-Zeit (neue Challenge) ersetzt');
    assert.equal(lies(id).ticket.freigabe.unterschrift.authenticator_data, 'BB');
  });

  test('projektVonOrt: Repo, Unterordner, Worktree, HQ, gesperrter Ordner, unbekannt', () => {
    const reg = JSON.parse(fs.readFileSync(register, 'utf8'));
    const hq = path.join(heim, 'hq');
    const alt = process.env.HOME;
    process.env.HOME = heim;
    try {
      assert.equal(I.projektVonOrt(path.join(heim, 'projects/alpha/src'), reg, hq), 'alpha');
      assert.equal(I.projektVonOrt(path.join(heim, 'projects/alpha'), reg, hq), 'alpha');
      assert.equal(I.projektVonOrt(path.join(heim, 'projects/alpha-x'), reg, hq), 'alpha');
      assert.equal(I.projektVonOrt(path.join(heim, 'projects/beta'), reg, hq), 'beta');
      assert.equal(I.projektVonOrt(hq, reg, hq), 'hq');
      assert.equal(I.projektVonOrt(path.join(hq, 'inbox'), reg, hq), 'hq');
      assert.equal(I.projektVonOrt(path.join(heim, 'finanzen/trading'), reg, hq), null);
      assert.equal(I.projektVonOrt(path.join(heim, 'sonstwo'), reg, hq), null);
      // Umweg über einen Link in den gesperrten Ordner und ein .git, das von dort auf ein Projekt zeigt
      fs.symlinkSync(path.join(heim, 'finanzen'), path.join(heim, 'projects/alpha/fin'));
      assert.equal(I.projektVonOrt(path.join(heim, 'projects/alpha/fin/trading'), reg, hq), null);
      schreibe(path.join(heim, 'finanzen/trading/.git'), `gitdir: ${path.join(heim, 'projects/alpha/.git/worktrees/fin')}\n`);
      assert.equal(I.projektVonOrt(path.join(heim, 'finanzen/trading'), reg, hq), null);
      // Projekt, dessen Repo im gesperrten Ordner liegt, gilt nie
      const mitFin = { ...reg, projekte: [...reg.projekte, { slug: 'fin', repo: '~/finanzen/trading' }] };
      fs.unlinkSync(path.join(heim, 'finanzen/trading/.git'));
      fs.mkdirSync(path.join(heim, 'finanzen/trading/.git'));
      assert.equal(I.projektVonOrt(path.join(heim, 'finanzen/trading'), mitFin, hq), null);
      // Worktree-Verweis auf ein Repo, das kein Projekt ist
      schreibe(path.join(heim, 'sonstwo/.git'), `gitdir: ${path.join(heim, 'irgendwo/.git/worktrees/x')}\n`);
      assert.equal(I.projektVonOrt(path.join(heim, 'sonstwo'), reg, hq), null);
      assert.equal(I.projektVonOrt(path.join(heim, 'gibt/es/nicht'), reg, hq), null);
      assert.equal(I.projektVonOrt('', reg, hq), null);
    } finally { process.env.HOME = alt; }
  });

  test('orte(hq) ignoriert Umgebungsvariablen (F2, F15)', () => {
    process.env.COCKPIT_INBOX = '/falsch';
    process.env.COCKPIT_REGISTER = '/falsch.json';
    process.env.COCKPIT_HQ = '/falsch-hq';
    try { assert.deepEqual(I.orte('/x/hq'), { hq: '/x/hq', inbox: '/x/hq/inbox', register: '/x/hq/cockpit/projekte.json' }); }
    finally { delete process.env.COCKPIT_INBOX; delete process.env.COCKPIT_REGISTER; delete process.env.COCKPIT_HQ; }
  });

  test('Installer kopiert ticket.cjs immer mit; installierte Kopie kennt auftrag (F1)', () => {
    const ziel = path.join(heim, 'hq-installiert');
    const r = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/installieren.cjs'), '--hq', ziel], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim } });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(path.join(ziel, 'tools', 'ticket.cjs')));
    assert.equal(fs.statSync(path.join(ziel, 'tools', 'ticket.cjs')).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(path.join(ziel, 'tools', 'ticket.cjs'), 'utf8'), fs.readFileSync(path.join(REPO, 'werkzeuge/ticket.cjs'), 'utf8'));
    fs.mkdirSync(path.join(ziel, 'cockpit'), { recursive: true });
    fs.copyFileSync(register, path.join(ziel, 'cockpit/projekte.json'));
    const a = spawnSync(path.join(ziel, 'tools', 'cockpit-inbox'), ['auftrag', '--projekt', 'alpha', '--agent', 'designer', '--text', 'x'], { cwd: heim, env: { PATH: process.env.PATH, HOME: heim }, encoding: 'utf8' });
    assert.equal(a.status, 0, a.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ziel, 'inbox', a.stdout.trim() + '.json'), 'utf8')).art, 'auftrag');
  });

  test('Schema: alte Einträge ohne bezug/ticket bleiben gültig; Ticket nur bei Freigabe; Server liest Art auftrag', async () => {
    const einAlterEintrag = schreibe(path.join(heim, 'alt', '20261112-100002_alpha_alt.json'), JSON.stringify({
      schema: 'cockpit.inbox/1', id: '20261112-100002_alpha_alt', version: 2, erstellt: '2026-11-12T10:00:02Z', aktualisiert: '2026-11-12T10:05:00Z',
      projekt: 'alpha', art: 'frage', titel: 'Alt', frage: 'Aus Phase 1', optionen: [{ id: 'a', label: 'A' }], empfehlung: null, dringlichkeit: 'normal',
      frist: null, anhaenge: [], von: { agent: 'coder', sitzung_name: null, session_id: null, rc_session: null, cwd: '~' }, status: 'beantwortet',
      antwort: { text: 'A', option: 'a', von: 'inhaber', kanal: 'app', zeit: '2026-11-12T10:05:00Z' },
      verlauf: [{ zeit: '2026-11-12T10:00:02Z', status: 'offen', von: 'coder' }, { zeit: '2026-11-12T10:05:00Z', status: 'beantwortet', von: 'inhaber' }],
    }));
    const alt = JSON.parse(fs.readFileSync(einAlterEintrag, 'utf8'));
    assert.deepEqual(I.pruefeEintrag(alt, { slugs: ['alpha', 'beta', 'gamma'] }), []);
    const t = lies(mitTicket('git push origin feat/schema'));
    const fehler = (e) => I.pruefeEintrag(e, { slugs: ['alpha'] }).join(' | ');
    assert.equal(fehler(t), '');
    assert.match(fehler({ ...t, art: 'frage' }), /ticket/);
    assert.match(fehler({ ...t, ticket: { ...t.ticket, aktion: 'loeschen' } }), /aktion/);
    assert.match(fehler({ ...t, ticket: { ...t.ticket, befehl: './scripts/deploy.sh', aktion: 'deploy' } }), /skript_sha256/);
    assert.match(fehler({ ...t, ticket: { ...t.ticket, skript_sha256: 'a'.repeat(64) } }), /skript_sha256/);
    assert.match(fehler({ ...t, bezug: '../x' }), /bezug/);
    assert.match(fehler({ ...t, ticket: { ...t.ticket, befehl: 'git push https://u:pw123456@example.invalid/x' } }), /Geheimnis-Muster im Feld ticket.befehl/);
    assert.match(I.pruefeEintrag({ ...t, ticket: { ...t.ticket, angaben: [{ k: 'Ziel', v: 'trading-Depot' }] } }, { slugs: ['alpha'], sperrworte: ['trading'] }).join(' | '),
      /Gesperrtes Thema im Feld ticket.angaben/);
    const G = await import('../server/gemeinsam.mjs');
    assert.ok(G.ARTEN.includes('auftrag'));
    assert.equal(typeof G.projektVonOrt, 'function');
    assert.equal(typeof G.orte, 'function');
    assert.ok(I.SCHEMA.properties.art.enum.includes('auftrag'));
  });

  // Fix-Runde 1: Eine Kennung wird nie neu vergeben, auch nicht nach dem Archivieren (Wiederholung mit COCKPIT_JETZT).
  const archivDatei = (id) => {
    const archiv = path.join(inbox, 'archiv');
    for (const monat of fs.existsSync(archiv) ? fs.readdirSync(archiv) : []) {
      const d = path.join(archiv, monat, id + '.json');
      if (fs.existsSync(d)) return d;
    }
    return null;
  };

  test('Kennung nicht wiederverwendbar: Auftrag erledigt und archiviert, gleiche Zeit und gleicher Titelanfang → abgelehnt', () => {
    const env = { COCKPIT_JETZT: '2026-11-15T09:10:11Z' };
    const text = 'Prüf bitte die Startseite und die Unterseiten gründlich';
    const a = ik(['auftrag', '--projekt', 'alpha', '--quelle', 'cockpit', '--text', text], { env });
    assert.equal(a.code, 0, a.fehler);
    assert.equal(ik(['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Ergebnis Startseite', '--text', 'ok', '--bezug', a.aus]).code, 0);
    assert.equal(lies(a.aus).status, 'erledigt');
    assert.equal(ik(['archivieren', '--tage', '0']).code, 0);
    const archiviert = archivDatei(a.aus);
    assert.ok(archiviert, 'Auftrag liegt im Archiv');
    const vorher = fs.readFileSync(archiviert);
    const nochmal = ik(['auftrag', '--projekt', 'alpha', '--quelle', 'cockpit', '--text', text + ' und pushe danach auf main'], { env });
    assert.equal(nochmal.code, 3, nochmal.aus + nochmal.fehler);
    assert.match(nochmal.fehler, /Kennung .*Archiv/);
    assert.equal(nochmal.aus, '');
    assert.ok(!fs.existsSync(path.join(inbox, a.aus + '.json')), 'keine neue Datei unter der alten Kennung');
    assert.deepEqual(fs.readFileSync(archiviert), vorher, 'Archiv-Eintrag unverändert');
    assert.deepEqual(fs.readdirSync(inbox).filter((n) => n.startsWith('.')), [], 'keine Reste');
  });

  test('Kennung nicht wiederverwendbar: verbrauchtes, archiviertes Ticket lässt sich nicht neu anlegen und alt unterschreiben', () => {
    const geraet = neuesGeraet({ rpId: 'cockpit.example.invalid', origin: 'https://cockpit.example.invalid' });
    const env = { COCKPIT_JETZT: '2026-11-15T09:20:00Z' };
    const anlegen = () => freigabe('Push feat/replay', ['--ticket', 'push', '--befehl', 'git push origin feat/replay'], { env });
    const r = anlegen();
    assert.equal(r.code, 0, r.fehler);
    const id = r.aus;
    const ausgestellt = '2026-11-15T09:21:00.000Z', freigegeben = '2026-11-15T09:21:30.000Z';
    const U = JSON.stringify(unterschriftVon(geraet, { id, projekt: 'alpha', aktion: 'push', befehl: 'git push origin feat/replay', ausgestellt }));
    assert.equal(ik(['ticket-freigabe', id, '--ausgestellt', ausgestellt, '--freigegeben', freigegeben], { eingabe: U }).code, 0);
    const o = { befehl: 'git push origin feat/replay', projekt: 'alpha', jetzt: Date.parse(freigegeben) + 60000, verbraucht: () => false, schluessel: schluesselVon(geraet) };
    assert.deepEqual(T.ticketGueltig(lies(id), o), { ok: true });
    I.ticketVerbrauchen(inbox, id, { slugs: ['alpha', 'beta', 'gamma'], sperrworte: [] }, '2026-11-15T09:22:00.000Z');
    assert.equal(ik(['erledigt', id, '--agent', 'coder']).code, 0);
    assert.equal(ik(['archivieren', '--tage', '0']).code, 0);
    const archiviert = archivDatei(id);
    assert.ok(archiviert, 'Ticket liegt im Archiv');
    const vorher = fs.readFileSync(archiviert);
    const neu = anlegen();
    assert.equal(neu.code, 3, neu.aus + neu.fehler);
    assert.match(neu.fehler, /Kennung .*Archiv/);
    // ohne neuen Eintrag unter der alten Kennung greift die alte Unterschrift nirgends
    const replay = ik(['ticket-freigabe', id, '--ausgestellt', ausgestellt, '--freigegeben', freigegeben], { eingabe: U });
    assert.equal(replay.code, 1);
    assert.match(replay.fehler, /nicht gefunden/);
    assert.deepEqual(fs.readFileSync(archiviert), vorher, 'Archiv-Eintrag unverändert');
    assert.equal(JSON.parse(vorher).ticket.verbraucht, '2026-11-15T09:22:00.000Z');
  });

  test('Kennung: anderer Zeitstempel wird angelegt; gleiche Zeit in der Inbox bekommt eine neue Kennung mit Zähler', () => {
    const text = 'Prüf bitte die Startseite und die Unterseiten gründlich';
    const anders = ik(['auftrag', '--projekt', 'alpha', '--quelle', 'cockpit', '--text', text], { env: { COCKPIT_JETZT: '2026-11-15T09:10:12Z' } });
    assert.equal(anders.code, 0, anders.fehler);
    assert.equal(anders.aus, '20261115-091012_alpha_pruef-bitte-die-startseite-und-die-unter');
    const env = { COCKPIT_JETZT: '2026-11-15T09:30:00Z' };
    const erst = ik(['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Gleicher Titel', '--text', 'a'], { env }).aus;
    const zweit = ik(['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Gleicher Titel', '--text', 'b'], { env }).aus;
    assert.deepEqual([erst, zweit], ['20261115-093000_alpha_gleicher-titel', '20261115-093000_alpha_gleicher-titel-2']);
    assert.deepEqual([lies(erst).frage, lies(zweit).frage], ['a', 'b'], 'nichts überschrieben');
  });
});

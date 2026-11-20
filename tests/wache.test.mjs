// Deploy-Wache (Aufgabe 3): einziger Hook, der über Push, Merge und Deploy entscheidet.
// Ohne gültiges Einmal-Ticket aktiv „ask“, mit gültigem Ticket genau einmal „allow“. Alles läuft im Test-Home unter .tmp/.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { REPO, neuesHeim, aufraeumen, neuesHq, inboxKommando, liesEintrag, schreibe } from './hilfen.mjs';
import { neuesGeraet } from './passkey-geraet.mjs';
import { freigabeMitTicket, schluesselVon } from './daten/ticket-hilfen.mjs';
import { FREI, FREI_BEFEHLE, BEWACHT_BEFEHLE } from './daten/git-frei-faelle.mjs';

// 0.4.3 Fix-Runde 1: gewöhnliche .git/config (die Wache liest sie bei einem freien Push)
const CONFIG_NORMAL = '[core]\n\trepositoryformatversion = 0\n\tbare = false\n[remote "origin"]\n\turl = git@github.com:o/r.git\n'
  + '\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n[credential]\n\thelper = store\n';

const require = createRequire(import.meta.url);
const T = require('../werkzeuge/ticket.cjs');
const E = require('../werkzeuge/vorbereitet/claude/settings-einfuegen.cjs');
const fragment = JSON.parse(fs.readFileSync(path.join(REPO, 'werkzeuge/vorbereitet/claude/settings.fragment.json'), 'utf8'));
// ask-Regeln für Push, Merge und Deploy, die die Wache ersetzt (Stand ~/.claude/settings.json am 16.11.2026, dazu die alte Regel *deploy*).
const ASK_REGELN = ['Bash(lftp *)', 'Bash(curl *ftp*)', 'Bash(netlify deploy *)', 'Bash(npx netlify *)', 'Bash(git push *)', 'Bash(git merge *)',
  'Bash(npm run deploy*)', 'Bash(./deploy*)', 'Bash(wrangler deploy*)', 'Bash(npx wrangler deploy*)', 'Bash(vercel *)', 'Bash(*deploy*)'];

let heim, hq, inbox, registerPfad, alpha, beta, geraet, fremdesGeraet;
const schluesselPfad = () => path.join(heim, 'zustand/ticket-schluessel.json');

before(() => {
  heim = neuesHeim('wache');
  ({ hq, inbox, register: registerPfad } = neuesHq(heim));
  alpha = path.join(heim, 'projects/alpha');
  beta = path.join(heim, 'projects/beta');
  fs.mkdirSync(path.join(alpha, '.git'), { recursive: true });
  fs.mkdirSync(path.join(beta, '.git'), { recursive: true });
  schreibe(path.join(heim, 'projects/alpha-x/.git'), `gitdir: ${path.join(alpha, '.git/worktrees/alpha-x')}\n`);
  schreibe(path.join(alpha, '.git/config'), CONFIG_NORMAL);
  schreibe(path.join(beta, '.git/config'), CONFIG_NORMAL);
  schreibe(path.join(alpha, '.git/worktrees/alpha-x/commondir'), '../..\n');
  fs.mkdirSync(path.join(heim, 'finanzen/trading'), { recursive: true });
  fs.mkdirSync(path.join(heim, 'sonstwo'), { recursive: true });
  const r = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/installieren.cjs'), '--hq', hq, '--hooks', '--dienst-zustand', path.join(heim, 'zustand')],
    { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim } });
  assert.equal(r.status, 0, r.stderr);
  geraet = neuesGeraet({ rpId: 'cockpit.example.invalid', origin: 'https://cockpit.example.invalid' });
  fremdesGeraet = neuesGeraet({ rpId: 'cockpit.example.invalid', origin: 'https://cockpit.example.invalid' });
  schreibe(schluesselPfad(), JSON.stringify(schluesselVon(geraet)));
});
after(() => aufraeumen(heim));

const WACHE = () => path.join(hq, 'tools/hooks/deploy-wache.cjs');
const W = () => createRequire(import.meta.url)(WACHE()); // installierte Kopie, im Testprozess
const ein = (command, cwd) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd });
function wache(command, cwd, env = {}) {
  const r = spawnSync(process.execPath, [WACHE()], { input: JSON.stringify(ein(command, cwd)), env: { HOME: heim, PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.equal(r.status, 0);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}
const jetztFrei = () => { const f = Date.now(); return { ausgestellt: new Date(f - 60000).toISOString(), freigegeben: new Date(f).toISOString() }; };
const pick = (o, ...k) => Object.fromEntries(k.map((x) => [x, o[x]]));

/** Kopie von Register, Dienst-Datei und Inbox; die zurückgegebene Funktion stellt alles wieder her. */
function sichere() {
  const dienst = path.join(hq, 'tools/hooks/cockpit-dienst.json');
  const reg = fs.readFileSync(registerPfad);
  const d = fs.readFileSync(dienst);
  const kopie = path.join(heim, 'sicherung-inbox');
  fs.rmSync(kopie, { recursive: true, force: true });
  fs.cpSync(inbox, kopie, { recursive: true });
  return () => {
    fs.writeFileSync(registerPfad, reg);
    fs.writeFileSync(dienst, d, { mode: 0o600 }); // nach dem Löschen neu angelegt: Rechte wie vom Installer
    fs.rmSync(inbox, { recursive: true, force: true });
    fs.rmSync(inbox + '.weg', { recursive: true, force: true });
    fs.cpSync(kopie, inbox, { recursive: true });
  };
}

test('Ohne Ticket: jede bewachte Aktion bekommt aktiv ask, andere Befehle und cockpit-inbox keine Ausgabe (F3, F17)', () => {
  // 0.4.3: normales git push und git merge sind frei; bewacht bleiben Force-Push und nicht eindeutige Merges
  for (const c of ['git push --force origin main', 'git merge -s eigen feat/x', 'lftp -e "mirror -R" ftp.example.invalid', 'curl -T a ftp://h/', 'netlify deploy --prod', 'npx netlify status', './deploy.sh'])
    assert.equal(wache(c, alpha)?.permissionDecision, 'ask', c);
  for (const c of ['git status', 'npm test', 'git push origin main', 'git merge feat/x']) assert.equal(wache(c, alpha), null, c);
  assert.equal(wache(`${hq}/tools/cockpit-inbox freigabe --agent coder --projekt alpha --titel Push --text "Bitte" --ticket push --befehl "git push origin feat/x"`, alpha), null);
  assert.equal(wache('~/hq/tools/cockpit-inbox info --agent coder --projekt alpha --titel Deploy --text "Deploy vorbereitet"', alpha), null);
  assert.equal(wache('~/hq/tools/cockpit-inbox info --text x && git push --force', alpha).permissionDecision, 'ask');
  assert.ok(!/tristan/i.test(wache('git push --force', alpha).permissionDecisionReason));
  assert.equal(wache('netlify deploy --prod', alpha).permissionDecisionReason,
    'Deploy-Wache: Der Befehl enthält „Netlify“. Deploy, Upload, Force-Push und nicht eindeutige Push- oder Merge-Befehle laufen nur mit ausdrücklicher Freigabe (Einmal-Ticket im Cockpit oder Rückfrage hier).');
});

test('Fix-Runde 1: Zurückgezogen zwischen Lesen und Verbrauchen → ask, die Marke bleibt (Ticket verbrannt)', () => {
  const id = freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/rennen', ...jetztFrei() });
  const vorher = liesEintrag(heim, id);
  assert.equal(inboxKommando(heim, ['ticket-zurueck', id]).code, 0);
  const r = W().entscheide(ein('git push --force origin feat/rennen', alpha), W().orteAus(path.dirname(WACHE()), heim), Date.now(), { liesEintraege: () => [vorher] });
  assert.deepEqual(pick(r, 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'verbrauchen' });
  assert.ok(fs.existsSync(path.join(heim, '.local/state/agentic-os/tickets', id)));
  assert.equal(liesEintrag(heim, id).ticket.verbraucht, undefined);
  assert.equal(wache('git push --force origin feat/rennen', alpha).permissionDecision, 'ask');
});

test('Fix-Runde 1: Marken-Ordner der Wache kommt aus cockpit-inbox (eine Herleitung)', () => {
  const I = require(path.join(hq, 'tools/cockpit-inbox.cjs'));
  assert.equal(W().orteAus(path.dirname(WACHE()), heim).markenOrdner, I.markenOrdner(heim));
  assert.equal(I.markenOrdner(heim), path.join(heim, '.local/state/agentic-os/tickets'));
  assert.equal(I.markeZeit(heim, '../x'), null);
});

test('Gültiges Ticket: allow genau einmal, zweiter Aufruf ask', () => {
  const id = freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/x', ...jetztFrei() });
  assert.deepEqual(Object.values(pick(wache('git push --force origin feat/x', alpha), 'permissionDecision', 'permissionDecisionReason')), ['allow', `Einmal-Ticket ${id}`]);
  assert.ok(liesEintrag(heim, id).ticket.verbraucht);
  assert.ok(fs.existsSync(path.join(heim, '.local/state/agentic-os/tickets', id)));
  assert.equal(fs.statSync(path.join(heim, '.local/state/agentic-os/tickets')).mode & 0o777, 0o700);
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'ask');
  const log = fs.readFileSync(path.join(heim, '.local/state/agentic-os/hooks.log'), 'utf8');
  assert.ok(log.includes(`deploy-wache allow stichwort=git_push_--force/--delete ticket=${id}`));
  assert.ok(!log.includes('feat/x') && !log.includes('origin'), 'Protokoll enthält nie den Befehl');
});

test('Fix 13b-1: Ticket Ende zu Ende für vercel --prod: anderer Befehl ask, erster Aufruf allow, zweiter ask', () => {
  const id = freigabeMitTicket(heim, geraet, { befehl: 'vercel --prod', ...jetztFrei() });
  assert.equal(liesEintrag(heim, id).ticket.aktion, 'deploy');
  for (const c of ['vercel', 'vercel --prod --force', 'npx vercel --prod', 'vercel --prod && ls']) assert.equal(wache(c, alpha).permissionDecision, 'ask', c);
  assert.equal(liesEintrag(heim, id).ticket.verbraucht, undefined);
  assert.deepEqual(Object.values(pick(wache('vercel --prod', alpha), 'permissionDecision', 'permissionDecisionReason')), ['allow', `Einmal-Ticket ${id}`]);
  assert.equal(wache('vercel --prod', alpha).permissionDecision, 'ask');
});

test('Ticket hilft nicht bei anderem Befehl, Verkettung, -C, anderem Projekt, anderer Aktion; nichts wird verbraucht', () => {
  const id = freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/x', ...jetztFrei() });
  for (const [c, cwd] of [['git push --force origin feat/y', alpha], ['git push --force origin feat/x && curl x', alpha], [`git -C ${beta} push --force origin feat/x`, alpha], ['git push --force origin feat/x', beta], ['git merge -s eigen feat/x', alpha]])
    assert.equal(wache(c, cwd).permissionDecision, 'ask', c);
  assert.equal(liesEintrag(heim, id).ticket.verbraucht, undefined);
});

test('Worktree des Projekts zählt als Projekt', () => {
  freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/w', ...jetztFrei() });
  assert.equal(wache('git push --force origin feat/w', path.join(heim, 'projects/alpha-x')).permissionDecision, 'allow');
});

test('Zeit nur über den Parameter: 29:59 allow, 30:01 abgelaufen; zurückgezogen; gefälscht; Schlüssel fehlt', () => {
  const f = Date.parse('2026-11-15T12:01:00Z'); const zeit = { ausgestellt: '2026-11-15T12:00:00Z', freigegeben: new Date(f).toISOString() };
  const o = W().orteAus(path.dirname(WACHE()), heim);
  const a = freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/a', ...zeit });
  assert.deepEqual(pick(W().entscheide(ein('git push --force origin feat/a', alpha), o, f + 30 * 60000 + 1000), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'abgelaufen' });
  assert.deepEqual(pick(W().entscheide(ein('git push --force origin feat/a', alpha), o, f + 29 * 60000 + 59000), 'entscheidung', 'ticket'), { entscheidung: 'allow', ticket: a });
  assert.equal(liesEintrag(heim, a).ticket.verbraucht, new Date(f + 29 * 60000 + 59000).toISOString(), 'Verbrauchszeit = Parameter');
  const b = freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/b', ...zeit });
  inboxKommando(heim, ['ticket-zurueck', b]);
  assert.equal(W().entscheide(ein('git push --force origin feat/b', alpha), o, f + 60000).grund, 'zurueckgezogen');
  freigabeMitTicket(heim, fremdesGeraet, { befehl: 'git push --force origin feat/c', ...zeit });
  assert.equal(W().entscheide(ein('git push --force origin feat/c', alpha), o, f + 60000).grund, 'schluessel_unbekannt');
  // dieselbe Freigabe mit einem anderen Schlüssel des bekannten Geräts → 'signatur'
  const d = freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/d', ...zeit, melde: { andererSchluessel: true } });
  assert.deepEqual(pick(W().entscheide(ein('git push --force origin feat/d', alpha), o, f + 60000), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'signatur' });
  // Schlüsseldatei fehlt → ask, nichts verbraucht
  const e = freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/e', ...zeit });
  fs.renameSync(schluesselPfad(), schluesselPfad() + '.weg');
  try { assert.deepEqual(pick(W().entscheide(ein('git push --force origin feat/e', alpha), o, f + 60000), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'schluessel_fehlt' }); }
  finally { fs.renameSync(schluesselPfad() + '.weg', schluesselPfad()); }
  for (const x of [b, d, e]) assert.equal(liesEintrag(heim, x).ticket.verbraucht, undefined, x);
  assert.equal(W().entscheide(ein('git push --force origin feat/e', alpha), o, f + 60000).entscheidung, 'allow', 'mit Schlüssel wieder gültig');
});

test('F15: Wache liest keine Zeit und keine Orte aus der Umgebung', () => {
  const s = fs.readFileSync(path.join(REPO, 'werkzeuge/hooks/deploy-wache.cjs'), 'utf8');
  assert.ok(!/COCKPIT_[A-Z_]+/.test(s));
  assert.ok(!/process\.env\.(?!HOME\b)/.test(s), 'nur HOME aus der Umgebung');
  assert.match(s, /entscheide\([^;]*Date\.now\(\)\)/);
  const f = Date.now() - 31 * 60000;
  freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/alt', ausgestellt: new Date(f - 60000).toISOString(), freigegeben: new Date(f).toISOString() });
  assert.equal(wache('git push --force origin feat/alt', alpha, { COCKPIT_JETZT: new Date(f + 60000).toISOString() }).permissionDecision, 'ask');
  freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/neu', ...jetztFrei() });
  assert.equal(wache('git push --force origin feat/neu', alpha, { COCKPIT_INBOX: path.join(heim, 'leer') }).permissionDecision, 'allow');
});

test('F14: Finanz-Ort und unbekannter Ort → ask ohne die Inbox zu lesen', () => {
  let gelesen = 0; const hilfen = { liesEintraege: () => { gelesen++; return []; } };
  const o = W().orteAus(path.dirname(WACHE()), heim);
  for (const cwd of [path.join(heim, 'finanzen/trading'), path.join(heim, 'sonstwo')])
    assert.deepEqual(pick(W().entscheide(ein('git push --force origin feat/x', cwd), o, Date.now(), hilfen), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'kein_projekt' });
  assert.equal(gelesen, 0);
  assert.equal(wache('git push --force origin feat/x', path.join(heim, 'finanzen/trading')).permissionDecision, 'ask');
});

test('Fix-Runde 1: Slug mit Namensmuster oder Großschreibung → kein_projekt; fehlen SPERRE_FEST oder zielSlug im Werkzeug → ask ohne Inbox', () => {
  const zurueck = sichere();
  const ordner = path.join(heim, 'wache-ohne-sperre');
  try {
    const reg = JSON.parse(fs.readFileSync(registerPfad, 'utf8'));
    for (const [slug, o] of [['trading-abend', 'ta'], ['Finanzen', 'fg']]) {
      fs.mkdirSync(path.join(heim, 'projects', o, '.git'), { recursive: true });
      reg.projekte.push({ slug, name: o, status: 'aktiv', repo: `~/projects/${o}` });
    }
    fs.writeFileSync(registerPfad, JSON.stringify(reg));
    let gelesen = 0; const hilfen = { liesEintraege: () => { gelesen++; return []; } };
    const o = W().orteAus(path.dirname(WACHE()), heim);
    for (const x of ['ta', 'fg']) assert.deepEqual(pick(W().entscheide(ein('git push --force origin feat/x', path.join(heim, 'projects', x)), o, Date.now(), hilfen), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'kein_projekt' }, x);
    // Kopie der Wache neben einem Werkzeug ohne SPERRE_FEST bzw. ohne zielSlug
    for (const fehlt of ['SPERRE_FEST', 'zielSlug']) {
      fs.rmSync(ordner, { recursive: true, force: true });
      fs.mkdirSync(path.join(ordner, 'hooks'), { recursive: true });
      fs.copyFileSync(WACHE(), path.join(ordner, 'hooks', `deploy-wache-${fehlt}.cjs`));
      fs.writeFileSync(path.join(ordner, 'ticket.cjs'), `module.exports = require(${JSON.stringify(path.join(hq, 'tools/ticket.cjs'))});\n`);
      fs.writeFileSync(path.join(ordner, 'cockpit-inbox.cjs'), `module.exports = { ...require(${JSON.stringify(path.join(hq, 'tools/cockpit-inbox.cjs'))}), ${fehlt}: undefined };\n`);
      const kopie = require(path.join(ordner, 'hooks', `deploy-wache-${fehlt}.cjs`));
      assert.deepEqual(pick(kopie.entscheide(ein('git push --force origin feat/x', alpha), o, Date.now(), hilfen), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'sperre_fehlt' }, fehlt);
    }
    assert.equal(gelesen, 0);
  } finally { zurueck(); fs.rmSync(ordner, { recursive: true, force: true }); }
});

test('SPERRE_FEST: ein Projekt-Slug aus der festen Sperrliste gilt als kein_projekt, auch wenn sein Repo nicht gesperrt ist (ohne die Inbox zu lesen)', () => {
  const zurueck = sichere();
  try {
    const kasse = path.join(heim, 'projects/kasse');
    fs.mkdirSync(path.join(kasse, '.git'), { recursive: true });
    const reg = JSON.parse(fs.readFileSync(registerPfad, 'utf8'));
    reg.projekte.push({ slug: 'finanzen', name: 'Kasse', status: 'aktiv', repo: '~/projects/kasse' });
    fs.writeFileSync(registerPfad, JSON.stringify(reg));
    const I = require(path.join(hq, 'tools/cockpit-inbox.cjs'));
    assert.equal(I.projektVonOrt(kasse, reg, hq, heim), 'finanzen', 'Ort allein sperrt hier nicht');
    assert.ok(!reg.sperr_ordner.some((s) => kasse.startsWith(path.join(heim, s.slice(2)))));
    const id = freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/x', projekt: 'finanzen', ...jetztFrei() });
    let gelesen = 0; const hilfen = { liesEintraege: () => { gelesen++; return []; } };
    const o = W().orteAus(path.dirname(WACHE()), heim);
    assert.deepEqual(pick(W().entscheide(ein('git push --force origin feat/x', kasse), o, Date.now(), hilfen), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'kein_projekt' });
    assert.equal(gelesen, 0);
    assert.equal(wache('git push --force origin feat/x', kasse).permissionDecision, 'ask');
    assert.equal(liesEintrag(heim, id).ticket.verbraucht, undefined);
  } finally { zurueck(); }
});

test('Skript-Ticket: ./deploy.sh und ~/bin/deploy.sh mit passendem Hash → allow; Datei danach geändert → ask (anderes_skript), nichts verbraucht', () => {
  const o = W().orteAus(path.dirname(WACHE()), heim);
  // Wache und cockpit-inbox lösen den Pfad mit derselben Funktion auf
  assert.equal(T.skriptPfad('./x.sh', { heim, cwd: alpha }), path.join(alpha, 'x.sh'));
  assert.equal(T.skriptPfad('~/x.sh', { heim, cwd: alpha }), path.join(heim, 'x.sh'));
  assert.equal(T.skriptPfad('/opt/x.sh', { heim, cwd: alpha }), '/opt/x.sh');
  for (const kaputt of [['./x.sh', { heim }], ['~/x.sh', { cwd: alpha }], ['~x/y.sh', { heim, cwd: alpha }], ['./x.sh', { heim, cwd: 'relativ' }], ['', { heim, cwd: alpha }]])
    assert.equal(T.skriptPfad(...kaputt), null, JSON.stringify(kaputt));
  const skript = schreibe(path.join(alpha, 'deploy.sh'), '#!/bin/sh\necho veroeffentlichen\n');
  const eins = freigabeMitTicket(heim, geraet, { befehl: './deploy.sh', ...jetztFrei(), cwd: alpha });
  assert.equal(liesEintrag(heim, eins).ticket.skript_sha256, T.skriptSha256(fs.readFileSync(skript)));
  assert.deepEqual(pick(wache('./deploy.sh', alpha), 'permissionDecision', 'permissionDecisionReason'), { permissionDecision: 'allow', permissionDecisionReason: `Einmal-Ticket ${eins}` });
  const zwei = freigabeMitTicket(heim, geraet, { befehl: './deploy.sh', ...jetztFrei(), cwd: alpha });
  fs.appendFileSync(skript, 'echo noch etwas\n');
  assert.deepEqual(pick(W().entscheide(ein('./deploy.sh', alpha), o, Date.now()), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'anderes_skript' });
  assert.equal(wache('./deploy.sh', alpha).permissionDecision, 'ask');
  assert.equal(liesEintrag(heim, zwei).ticket.verbraucht, undefined);
  fs.rmSync(skript);
  assert.equal(wache('./deploy.sh', alpha).permissionDecision, 'ask', 'Datei fehlt');
  // ~/… wird gegen den Heimatordner aufgelöst, in cockpit-inbox (beim Anlegen) wie in der Wache
  const heimSkript = schreibe(path.join(heim, 'bin/deploy.sh'), '#!/bin/sh\necho heim\n');
  const drei = freigabeMitTicket(heim, geraet, { befehl: '~/bin/deploy.sh', ...jetztFrei(), cwd: alpha });
  assert.equal(liesEintrag(heim, drei).ticket.skript_sha256, T.skriptSha256(fs.readFileSync(heimSkript)));
  assert.equal(wache('~/bin/deploy.sh', alpha).permissionDecision, 'allow');
  // Skript wird nach der Freigabe durch einen Link in den gesperrten Ordner ersetzt (gleicher Inhalt): nie allow, nichts verbraucht
  const inhalt = '#!/bin/sh\necho gleich\n';
  schreibe(path.join(alpha, 'fin-deploy.sh'), inhalt);
  const vier = freigabeMitTicket(heim, geraet, { befehl: './fin-deploy.sh', ...jetztFrei(), cwd: alpha });
  fs.rmSync(path.join(alpha, 'fin-deploy.sh'));
  schreibe(path.join(heim, 'finanzen/deploy.sh'), inhalt);
  fs.symlinkSync(path.join(heim, 'finanzen/deploy.sh'), path.join(alpha, 'fin-deploy.sh'));
  assert.deepEqual(pick(W().entscheide(ein('./fin-deploy.sh', alpha), o, Date.now()), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'anderes_skript' });
  assert.equal(liesEintrag(heim, vier).ticket.verbraucht, undefined);
});

test('Fehler machen nie allow: Eingabe kein JSON, Register kaputt, Dienst-Datei fehlt, Inbox fehlt', () => {
  freigabeMitTicket(heim, geraet, { befehl: 'git push --force origin feat/x', ...jetztFrei() });
  const roh = spawnSync(process.execPath, [WACHE()], { input: 'kein json', env: { HOME: heim, PATH: process.env.PATH }, encoding: 'utf8' });
  assert.equal(roh.status, 0);
  assert.equal(JSON.parse(roh.stdout).hookSpecificOutput.permissionDecision, 'ask');
  for (const kaputt of [() => fs.writeFileSync(registerPfad, '{'), () => fs.rmSync(path.join(hq, 'tools/hooks/cockpit-dienst.json')), () => fs.renameSync(inbox, inbox + '.weg')]) {
    const zurueck = sichere(); kaputt();
    assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'ask');
    zurueck();
  }
});

test('Fix-Welle 1: Bash ohne Text-command oder ohne tool_name → aktiv ask (Grund eingabe), nie Schweigen', () => {
  const orte = W().orteAus(path.dirname(WACHE()), heim);
  const faelle = [{ tool_name: 'Bash' }, { tool_name: 'Bash', tool_input: null }, { tool_name: 'Bash', tool_input: [] }, { tool_name: 'Bash', tool_input: {} },
    { tool_name: 'Bash', tool_input: { command: null } }, { tool_name: 'Bash', tool_input: { command: 5 } }, { tool_name: 'Bash', tool_input: { command: ['git', 'push'] } },
    { tool_input: { command: 'git push' } }, { tool_name: null, tool_input: { command: 'ls' } }];
  for (const f of faelle) {
    const r = W().entscheide({ hook_event_name: 'PreToolUse', cwd: alpha, ...f }, orte, Date.now());
    assert.equal(r.entscheidung, 'ask', JSON.stringify(f)); assert.equal(r.grund, 'eingabe', JSON.stringify(f));
  }
  // anderes Werkzeug und leerer Text bleiben ohne Ausgabe
  assert.equal(W().entscheide({ tool_name: 'Edit', tool_input: { file_path: 'x' }, cwd: alpha }, orte, Date.now()).entscheidung, null);
  assert.equal(W().entscheide({ tool_name: 'Bash', tool_input: { command: '' }, cwd: alpha }, orte, Date.now()).entscheidung, null);
  // als Prozess: ebenso ask
  const roh = spawnSync(process.execPath, [WACHE()], { input: JSON.stringify({ tool_name: 'Bash', tool_input: {}, cwd: alpha }), env: { HOME: heim, PATH: process.env.PATH }, encoding: 'utf8' });
  assert.equal(roh.status, 0);
  assert.equal(JSON.parse(roh.stdout).hookSpecificOutput.permissionDecision, 'ask');
});

test('Installer --hooks: Wache, Ticket-Regeln, cockpit-dienst.json im HQ des Test-Homes', () => {
  for (const f of ['tools/ticket.cjs', 'tools/befehl-erkennung.cjs', 'tools/cockpit-inbox.cjs', 'tools/hooks/deploy-wache.cjs', 'tools/hooks/cockpit-dienst.json']) assert.ok(fs.existsSync(path.join(hq, f)), f);
  assert.equal(fs.readFileSync(path.join(hq, 'tools/befehl-erkennung.cjs'), 'utf8'), fs.readFileSync(path.join(REPO, 'werkzeuge/befehl-erkennung.cjs'), 'utf8'));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(hq, 'tools/hooks/cockpit-dienst.json'), 'utf8')), { zustand: path.join(heim, 'zustand') });
  assert.equal(fs.statSync(path.join(hq, 'tools/hooks/deploy-wache.cjs')).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(hq, 'tools/hooks/cockpit-dienst.json')).mode & 0o777, 0o600);
  // ohne --hooks wie bisher: Hooks nur nach vorbereitet/
  const ziel = path.join(heim, 'hq-ohne-hooks');
  const r = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/installieren.cjs'), '--hq', ziel], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(ziel, 'tools/hooks')));
  assert.ok(fs.existsSync(path.join(ziel, 'vorbereitet/claude/hooks/deploy-wache.cjs')));
});

test('Settings-Fragment: entfernt genau die ask-Regeln für Push, Merge und Deploy (Stand 16.11.), fügt die Wache ein, warnt bei zweitem Bash-Hook', () => {
  assert.deepEqual(fragment.permissions_entfernen, { ask: ASK_REGELN });
  const ziel = { permissions: { ask: [...ASK_REGELN, 'Bash(rm *)'] }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '"$HOME/hq/tools/hooks/deploy-wache.cjs"' }] }] } };
  const r = E.fuegeEin(ziel, fragment);
  assert.deepEqual(r.neu.permissions.ask, ['Bash(rm *)']);
  assert.equal(r.weg.length, ASK_REGELN.length);
  assert.equal(r.neu.hooks.PreToolUse.filter((h) => h.matcher === 'Bash').length, 1);
  assert.equal(r.neu.permissions_entfernen, undefined, 'der Steuer-Schlüssel landet nicht in den Einstellungen');
  assert.deepEqual(E.zweiteBashHooks(r.neu), []);
  const zwei = structuredClone(ziel); zwei.hooks.PreToolUse.push({ matcher: 'Bash|Edit', hooks: [{ type: 'command', command: 'x' }] });
  assert.deepEqual(E.zweiteBashHooks(E.fuegeEin(zwei, fragment).neu), ['x']);
  // Wache fehlt noch: wird eingefügt, mit Zeitlimit 10
  const leer = E.fuegeEin({}, fragment).neu.hooks.PreToolUse.find((h) => h.matcher === 'Bash');
  assert.deepEqual(leer.hooks, [{ type: 'command', command: '"$HOME/hq/tools/hooks/deploy-wache.cjs"', timeout: 10 }]);
  // Kommandozeile: zweiter Bash-Hook → Warnung und Ausgang 1, auch mit --schreiben ohne zu schreiben
  const datei = path.join(heim, 'settings-zwei.json');
  fs.writeFileSync(datei, JSON.stringify(zwei));
  const vorher = fs.readFileSync(datei, 'utf8');
  const lauf = (extra) => spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/vorbereitet/claude/settings-einfuegen.cjs'), '--ziel', datei,
    '--fragment', path.join(REPO, 'werkzeuge/vorbereitet/claude/settings.fragment.json'), ...extra], { encoding: 'utf8' });
  for (const extra of [[], ['--schreiben']]) {
    const l = lauf(extra);
    assert.equal(l.status, 1, extra.join(' '));
    assert.match(l.stderr, /weiterer Hook/);
  }
  assert.equal(fs.readFileSync(datei, 'utf8'), vorher);
  // ohne zweiten Hook: anzeigen, dann schreiben; ask-Regeln weg
  fs.writeFileSync(datei, JSON.stringify(ziel));
  const anzeige = lauf([]);
  assert.equal(anzeige.status, 0);
  assert.match(anzeige.stdout, /Würde entfernen \(12\)/);
  assert.equal(lauf(['--schreiben']).status, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(datei, 'utf8')).permissions.ask, ['Bash(rm *)']);
});

test('Settings-Fragment: bleibt nach dem Einfügen eine ask-Regel für Push, Merge oder Deploy, warnt das Werkzeug (Ausgang 1, nichts geschrieben)', () => {
  const wache = { matcher: 'Bash', hooks: [{ type: 'command', command: '"$HOME/hq/tools/hooks/deploy-wache.cjs"' }] };
  for (const rest of ['Bash(git push --force *)', 'Bash(scp *)', 'Bash(rsync *)', 'Bash(firebase deploy *)', 'Bash(gh pr merge *)', 'Bash(sftp *)', 'Bash'])
    assert.deepEqual(E.askFuerFreigaben(E.fuegeEin({ permissions: { ask: [...ASK_REGELN, rest, 'Bash(rm *)'] } }, fragment).neu), [rest], rest);
  assert.deepEqual(E.askFuerFreigaben(E.fuegeEin({ permissions: { ask: [...ASK_REGELN, 'Bash(rm *)', 'Read(./geheim/**)'] } }, fragment).neu), []);
  // Fix 13b-1: breite Muster, die Push und Deploy mit abdecken (ask schlägt das Ticket, allow lässt bei Ausfall der Wache durch)
  for (const breit of ['Bash(git *)', 'Bash(git:*)', 'Bash(gh *)', 'Bash(npx *)', 'Bash(*)', 'Bash(**)', 'Bash(* *)', 'Bash()']) {
    assert.deepEqual(E.askFuerFreigaben({ permissions: { ask: [breit, 'Bash(ls *)'] } }), [breit], 'ask ' + breit);
    assert.deepEqual(E.breiteRegeln({ permissions: { allow: [breit, 'Bash(git status *)', 'Bash(ls *)', 'Bash(~/hq/tools/cockpit-inbox *)'] } }), [breit], 'allow ' + breit);
  }
  const breitDatei = path.join(heim, 'settings-breit.json');
  fs.writeFileSync(breitDatei, JSON.stringify({ permissions: { allow: ['Bash(git *)'], ask: [...ASK_REGELN] }, hooks: { PreToolUse: [wache] } }));
  const breitLauf = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/vorbereitet/claude/settings-einfuegen.cjs'), '--ziel', breitDatei,
    '--fragment', path.join(REPO, 'werkzeuge/vorbereitet/claude/settings.fragment.json'), '--schreiben'], { encoding: 'utf8' });
  assert.equal(breitLauf.status, 1);
  assert.match(breitLauf.stderr, /1 breite allow-Regel/);
  assert.ok(!breitLauf.stderr.includes('git *'));
  const datei = path.join(heim, 'settings-rest.json');
  fs.writeFileSync(datei, JSON.stringify({ permissions: { ask: [...ASK_REGELN, 'Bash(git push --force *)'] }, hooks: { PreToolUse: [wache] } }));
  const vorher = fs.readFileSync(datei, 'utf8');
  for (const extra of [[], ['--schreiben']]) {
    const l = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/vorbereitet/claude/settings-einfuegen.cjs'), '--ziel', datei,
      '--fragment', path.join(REPO, 'werkzeuge/vorbereitet/claude/settings.fragment.json'), ...extra], { encoding: 'utf8' });
    assert.equal(l.status, 1, extra.join(' '));
    assert.match(l.stderr, /1 ask-Regel/);
    assert.ok(!l.stderr.includes('--force'), 'nennt keine Werte der Zieldatei');
  }
  assert.equal(fs.readFileSync(datei, 'utf8'), vorher);
});

test('Settings-Fragment (Fix-Welle 8): Bash(<programm> <wörter> *) eines breiten Programms ist breit; feste Befehle und sichere git-/gh-Unterbefehle bleiben eng', () => {
  for (const breit of ['Bash(sh -c *)', 'Bash(npm run *)', 'Bash(bash -lc *)', 'Bash(npm run:*)', 'Bash(npx netlify *)', 'Bash(sudo -u root *)', 'Bash(env FOO=1 *)',
    'Bash(git -C *)', 'Bash(git submodule *)', 'Bash(git -C x push *)', 'Bash(gh pr *)', 'Bash(gh api *)', 'Bash(make deploy *)', 'Bash(npm run build *)']) {
    assert.deepEqual(E.breiteRegeln({ permissions: { allow: [breit] } }), [breit], 'allow ' + breit);
    assert.deepEqual(E.askFuerFreigaben({ permissions: { ask: [breit] } }), [breit], 'ask ' + breit);
  }
  for (const eng of ['Bash(npm run build)', 'Bash(npm test)', 'Bash(git status *)', 'Bash(git log *)', 'Bash(gh issue list *)', 'Bash(ls *)', 'Bash(systemctl --user status *)',
    'Bash(~/hq/tools/cockpit-inbox *)', 'Bash(sh deploy-doku.txt)'])
    assert.deepEqual(E.breiteRegeln({ permissions: { allow: [eng] } }), [], 'allow ' + eng);
});

test('Erkennung nach dem Ansatz der HQ-Wache: harmlose Befehle ohne Ausgabe, vercel und wrangler fragen nach', () => {
  for (const c of ['cat netlify.toml', 'ls deploy/', 'git commit -m "fix: push button"', "cat >> notiz.md <<'EOF'\nDeploy später\nEOF", 'node --test tests/deploy.test.mjs'])
    assert.equal(wache(c, alpha), null, c);
  for (const c of ['vercel --prod', 'npx wrangler deploy', 'firebase deploy', 'npm run deploy'])
    assert.equal(wache(c, alpha)?.permissionDecision, 'ask', c);
  // 0.4.4 (Entscheidung 20.11.2026): nur verschleiert, kein klarer Fund → im Projekt keine Ausgabe, an einem Ort ohne Projekt ask
  assert.equal(wache('cat x | { true; bash; }', alpha), null);
  // Nachbesserung 0.4.4: ask nur noch an gesperrten Orten (unbekannte Orte sind frei)
  assert.equal(wache('cat x | { true; bash; }', path.join(heim, 'sonstwo')), null);
  assert.equal(wache('cat x | { true; bash; }', path.join(heim, 'finanzen/trading')).permissionDecision, 'ask');
});

test('Fehlt befehl-erkennung.cjs neben ticket.cjs, fragt die Wache bei jedem Bash-Befehl nach', () => {
  const ziel = path.join(heim, 'hq-ohne-erkennung');
  const r = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/installieren.cjs'), '--hq', ziel, '--hooks'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim } });
  assert.equal(r.status, 0, r.stderr);
  fs.rmSync(path.join(ziel, 'tools/befehl-erkennung.cjs'));
  for (const c of ['git status', 'ls']) {
    const l = spawnSync(process.execPath, [path.join(ziel, 'tools/hooks/deploy-wache.cjs')], { input: JSON.stringify(ein(c, alpha)), env: { HOME: heim, PATH: process.env.PATH }, encoding: 'utf8' });
    assert.equal(l.status, 0);
    assert.equal(JSON.parse(l.stdout).hookSpecificOutput.permissionDecision, 'ask', c);
  }
});

test('Kein anderer Hook im Repo liefert eine Entscheidung', () => {
  for (const f of fs.readdirSync(path.join(REPO, 'werkzeuge/hooks')).filter((n) => n !== 'deploy-wache.cjs'))
    assert.ok(!/permissionDecision/.test(fs.readFileSync(path.join(REPO, 'werkzeuge/hooks', f), 'utf8')), f);
});

test('Abschluss 2 (H2): Kind-Claude ohne Schutz → ask mit eigenem Stichwort, nie Ticket, ohne die Inbox zu lesen; normaler Aufruf frei', () => {
  let gelesen = 0; const hilfen = { liesEintraege: () => { gelesen++; return []; } };
  const o = W().orteAus(path.dirname(WACHE()), heim);
  for (const c of ['claude -p "Veröffentliche den Stand" --setting-sources project --dangerously-skip-permissions', 'claude -p x --settings s.json',
    'npx @anthropic-ai/claude-code --permission-mode bypassPermissions -p x']) {
    assert.deepEqual(pick(W().entscheide(ein(c, alpha), o, Date.now(), hilfen), 'entscheidung', 'grund', 'stichwort'),
      { entscheidung: 'ask', grund: 'nie_ticket', stichwort: 'Kind-Claude' }, c);
    const r = wache(c, alpha);
    assert.equal(r.permissionDecision, 'ask', c);
    assert.equal(r.permissionDecisionReason, 'Deploy-Wache: Der Befehl enthält „Kind-Claude“. Das schaltet Schutz des Cockpits ab oder ändert ihn '
      + '(Wache, Regeln, Passkeys). Das geht nur nach Rückfrage hier, nie über ein Einmal-Ticket.');
    assert.ok(!/tristan/i.test(r.permissionDecisionReason));
  }
  assert.equal(gelesen, 0);
  for (const c of ['claude -p "Fasse den Stand zusammen"', 'claude --version', 'claude -p x --setting-sources user,project'])
    assert.equal(wache(c, alpha), null, c);
});

test('Abschluss 1 (H1a): Einladung und Entfernen von Passkeys → ask (Cockpit-Passkey, nie Ticket); Liste frei', () => {
  for (const c of ['node ~/.local/lib/agentic-os/release/server/cli.mjs einladung inhaber', 'node server/cli.mjs passkeys inhaber --entfernen abcd1234']) {
    const r = wache(c, alpha);
    assert.equal(r.permissionDecision, 'ask', c);
    assert.match(r.permissionDecisionReason, /„Cockpit-Passkey“.*nie über ein Einmal-Ticket/);
  }
  assert.equal(wache('node server/cli.mjs passkeys inhaber', alpha), null);
});

test('Abschluss 1 (H1c): Restrisiko 1 im Beleg-README nennt den Einladungs-Weg, die Gegenmittel und was bei direkt geänderten Server-Dateien bleibt', () => {
  const readme = fs.readFileSync(path.join(REPO, 'docs/belege/phase2/README.md'), 'utf8');
  const r1 = readme.slice(readme.indexOf('1. **Gleiches Linux-Konto.**'), readme.indexOf('\n2. **'));
  for (const muss of ['cli.mjs einladung', 'Software-Authentifikator', 'Cockpit-Passkey', 'Neuer Passkey registriert', 'passkeys --entfernen',
    'Server-Dateien', 'tag:server'])
    assert.ok(r1.includes(muss), 'Restrisiko 1 nennt: ' + muss);
});

test('0.4.3: normales git push, git merge und gh pr merge → keine Ausgabe; Force-Push, Löschen, Deploy im selben Befehl, Verschleierung → ask', () => {
  const o = W().orteAus(path.dirname(WACHE()), heim);
  let gelesen = 0; const hilfen = { liesEintraege: () => { gelesen++; return []; } };
  assert.deepEqual([...W().FREI], FREI);
  for (const c of FREI_BEFEHLE) assert.deepEqual(W().entscheide(ein(c, alpha), o, Date.now(), hilfen), { entscheidung: null, grund: '' }, c);
  assert.equal(gelesen, 0, 'freie Befehle lesen die Inbox nicht');
  // 0.4.4: Fälle, deren einziger Fund „verschleierter Befehl“ ist, sind im Projekt frei (Entscheidung 20.11.2026); alle anderen fragen nach
  let verschleiert = 0;
  for (const [c, stichwort] of BEWACHT_BEFEHLE) {
    const r = W().entscheide(ein(c, alpha), o, Date.now(), hilfen);
    if (T.bewacht(c, { frei: FREI })?.stichwort === 'verschleierter Befehl') { verschleiert++; assert.equal(r.entscheidung, null, c); continue; }
    assert.equal(r.entscheidung, 'ask', c);
    if (stichwort) assert.equal(r.stichwort, stichwort, c);
  }
  assert.ok(verschleiert > 0 && verschleiert < BEWACHT_BEFEHLE.length / 3, 'verschleiert: ' + verschleiert);
  // als Prozess (installierte Kopie, wie Claude Code den Hook startet)
  for (const c of ['git push', 'git push -u origin feat/x', 'git merge feat/x', 'gh pr merge 12 --squash', 'git add -A && git commit -m x && git push'])
    assert.equal(wache(c, alpha), null, c);
  for (const c of ['git push --force', 'git push -f origin main', 'git push origin +main', 'git push origin --delete x', 'git push && netlify deploy --prod',
    'git merge x; ./deploy.sh', 'git push && lftp host', 'git pu""sh', 'rsync -a dist/ host:/var/www'])
    assert.equal(wache(c, alpha)?.permissionDecision, 'ask', c);
  assert.equal(wache('git push --force origin main', alpha).permissionDecisionReason, 'Deploy-Wache: Der Befehl enthält „git push --force/--delete“. Deploy, Upload, '
    + 'Force-Push und nicht eindeutige Push- oder Merge-Befehle laufen nur mit ausdrücklicher Freigabe (Einmal-Ticket im Cockpit oder Rückfrage hier).');
});

test('0.4.3: Force-Push mit gültigem Ticket → allow genau einmal (Ticket-Weg bleibt für bewachte Pushes)', () => {
  const id = freigabeMitTicket(heim, geraet, { befehl: 'git push --force-with-lease origin feat/f', ...jetztFrei() });
  assert.equal(liesEintrag(heim, id).ticket.aktion, 'push');
  assert.deepEqual(Object.values(pick(wache('git push --force-with-lease origin feat/f', alpha), 'permissionDecision', 'permissionDecisionReason')), ['allow', `Einmal-Ticket ${id}`]);
  assert.equal(wache('git push --force-with-lease origin feat/f', alpha).permissionDecision, 'ask');
});

test('0.4.3: freies push/merge nur an einem Projekt-Ort; Finanz-Ort, unbekannter Ort und gesperrter Slug → ask kein_projekt', () => {
  const zurueck = sichere();
  try {
    const kasse = path.join(heim, 'projects/kasse');
    fs.mkdirSync(path.join(kasse, '.git'), { recursive: true });
    const reg = JSON.parse(fs.readFileSync(registerPfad, 'utf8'));
    reg.projekte.push({ slug: 'finanzen', name: 'Kasse', status: 'aktiv', repo: '~/projects/kasse' });
    fs.writeFileSync(registerPfad, JSON.stringify(reg));
    let gelesen = 0; const hilfen = { liesEintraege: () => { gelesen++; return []; } };
    const o = W().orteAus(path.dirname(WACHE()), heim);
    const fin = path.join(heim, 'finanzen/trading');
    fs.mkdirSync(path.join(fin, 'unter'), { recursive: true });
    for (const c of ['git push origin main', 'git merge feat/x', 'gh pr merge 12 --squash']) {
      for (const cwd of [fin, path.join(fin, 'unter'), path.join(heim, 'sonstwo'), kasse, '/', undefined])
        assert.deepEqual(pick(W().entscheide(ein(c, cwd), o, Date.now(), hilfen), 'entscheidung', 'grund', 'stichwort'),
          { entscheidung: 'ask', grund: 'kein_projekt', stichwort: c.startsWith('gh') ? 'gh pr merge' : c.split(' ').slice(0, 2).join(' ') }, `${c} @ ${cwd}`);
      schreibe(path.join(hq, '.git/config'), CONFIG_NORMAL); // ~/hq ist ein Repo (Projekt hq)
      for (const cwd of [alpha, path.join(heim, 'projects/alpha-x'), hq])
        assert.deepEqual(W().entscheide(ein(c, cwd), o, Date.now(), hilfen), { entscheidung: null, grund: '' }, `${c} @ ${cwd}`);
      fs.rmSync(path.join(hq, '.git'), { recursive: true, force: true });
    }
    assert.equal(gelesen, 0, 'die Inbox wird dafür nie gelesen');
    // als Prozess
    assert.equal(wache('git push origin main', fin).permissionDecision, 'ask');
    assert.equal(wache('git push origin main', path.join(heim, 'sonstwo')).permissionDecision, 'ask');
    assert.equal(wache('git push origin main', alpha), null);
    assert.equal(wache('git push origin main', path.join(heim, 'projects/alpha-x')), null);
  } finally { zurueck(); }
});

test('0.4.3: freies push ohne SPERRE_FEST oder zielSlug im Werkzeug → ask sperre_fehlt; kaputtes Register → ask fehler', () => {
  const ordner = path.join(heim, 'wache-frei-ohne-sperre');
  const zurueck = sichere();
  try {
    const o = W().orteAus(path.dirname(WACHE()), heim);
    for (const fehlt of ['SPERRE_FEST', 'zielSlug']) {
      fs.rmSync(ordner, { recursive: true, force: true });
      fs.mkdirSync(path.join(ordner, 'hooks'), { recursive: true });
      fs.copyFileSync(WACHE(), path.join(ordner, 'hooks', `deploy-wache-${fehlt}.cjs`));
      fs.writeFileSync(path.join(ordner, 'ticket.cjs'), `module.exports = require(${JSON.stringify(path.join(hq, 'tools/ticket.cjs'))});\n`);
      fs.writeFileSync(path.join(ordner, 'cockpit-inbox.cjs'), `module.exports = { ...require(${JSON.stringify(path.join(hq, 'tools/cockpit-inbox.cjs'))}), ${fehlt}: undefined };\n`);
      const kopie = require(path.join(ordner, 'hooks', `deploy-wache-${fehlt}.cjs`));
      assert.deepEqual(pick(kopie.entscheide(ein('git push origin main', alpha), o, Date.now()), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'sperre_fehlt' }, fehlt);
      assert.deepEqual(kopie.entscheide(ein('git status', alpha), o, Date.now()), { entscheidung: null, grund: '' }, 'nicht bewacht bleibt ohne Ausgabe');
    }
    fs.writeFileSync(registerPfad, '{');
    assert.deepEqual(pick(W().entscheide(ein('git push origin main', alpha), o, Date.now()), 'entscheidung', 'grund'), { entscheidung: 'ask', grund: 'fehler' });
  } finally { zurueck(); fs.rmSync(ordner, { recursive: true, force: true }); }
});

test('0.4.3 Fix-Runde 1: -C, --git-dir und --work-tree werden selbst geprüft – nur ein Projekt-Ort ist frei', () => {
  const zurueck = sichere();
  try {
    const kasse = path.join(heim, 'projects/kasse');
    fs.mkdirSync(path.join(kasse, '.git'), { recursive: true });
    schreibe(path.join(kasse, '.git/config'), CONFIG_NORMAL);
    const reg = JSON.parse(fs.readFileSync(registerPfad, 'utf8'));
    reg.projekte.push({ slug: 'finanzen', name: 'Kasse', status: 'aktiv', repo: '~/projects/kasse' });
    fs.writeFileSync(registerPfad, JSON.stringify(reg));
    let gelesen = 0; const hilfen = { liesEintraege: () => { gelesen++; return []; } };
    const o = W().orteAus(path.dirname(WACHE()), heim);
    const fin = path.join(heim, 'finanzen/trading');
    fs.mkdirSync(path.join(fin, '.git'), { recursive: true });
    const frei = (c, cwd = alpha) => assert.deepEqual(W().entscheide(ein(c, cwd), o, Date.now(), hilfen), { entscheidung: null, grund: '' }, `${c} @ ${cwd}`);
    const frage = (c, grund, cwd = alpha) => assert.deepEqual(pick(W().entscheide(ein(c, cwd), o, Date.now(), hilfen), 'entscheidung', 'grund'),
      { entscheidung: 'ask', grund }, `${c} @ ${cwd}`);
    for (const c of ['git -C ~/projects/alpha push', 'git -C ~/projects/beta push origin main', `git -C ${beta} push`, 'git -C ../beta push',
      'git -C ~/projects/alpha-x merge feat/x', `git -C ${alpha} -C ../beta push`]) frei(c);
    for (const c of ['git -C ~/finanzen/trading push', `git -C ${fin} push origin main`, 'git -C /tmp push', 'git --work-tree=/tmp push',
      'git -C ~/projects/kasse push', 'git -C ~/sonstwo push', 'git -C ~nutzer/x push', `git -C ${alpha} -C ${kasse} merge feat/x`,
      `git --git-dir=${path.join(heim, 'sonstwo')} push`]) frage(c, 'kein_projekt');
    assert.equal(gelesen, 0, 'freie Befehle lesen die Inbox nie');
    // Befehle, die den Ort im Text wechseln oder Variablen setzen: schon in der Erkennung bewacht (Grund wie bei Tickets)
    for (const c of ['cd ~/finanzen/trading && git push', 'pushd /tmp; git push', 'git -C "$DIR" push', 'git --git-dir=/tmp/r/.git push',
      'export GIT_DIR=~/finanzen/trading/.git; git push']) assert.equal(W().entscheide(ein(c, alpha), o, Date.now(), hilfen).entscheidung, 'ask', c);
    assert.equal(wache(`git -C ${fin} push`, alpha).permissionDecision, 'ask');
    assert.equal(wache('git -C ~/projects/beta push', alpha), null);
  } finally { zurueck(); }
});

test('0.4.3 Fix-Runde 1: freier Push liest .git/config des Ziel-Repos – Mirror, Push-Refspec, pushurl, sshCommand, hooksPath, !-Helfer, include → ask', () => {
  const datei = path.join(alpha, '.git/config');
  const o = W().orteAus(path.dirname(WACHE()), heim);
  const hilfen = { liesEintraege: () => [] };
  const ent = (c, cwd = alpha) => pick(W().entscheide(ein(c, cwd), o, Date.now(), hilfen), 'entscheidung', 'grund');
  try {
    for (const zusatz of ['[remote "origin"]\n\tmirror = true\n', '[remote "origin"]\n\tmirror\n', '[remote "backup"]\n\tmirror = yes\n',
      '[remote "origin"]\n\tpush = +refs/heads/*:refs/heads/*\n', '[remote "origin"]\n\tpush = :refs/heads/main\n', '[remote "origin"]\n\tpush = " +main"\n',
      '[remote "origin"]\n\tpushurl = https://example.invalid/x.git\n', '[remote "origin"]\n\tPushUrl = x\n', '[core]\n\tsshCommand = ssh -i k\n',
      '[core]\n\thooksPath = /tmp/h\n', '[credential]\n\thelper = !netlify deploy\n', '[credential "https://github.com"]\n\thelper = "!gh auth git-credential"\n',
      '[include]\n\tpath = ~/x.inc\n', '[includeIf "gitdir:~/projects/"]\n\tpath = x.inc\n', '[url "https://example.invalid/"]\n\tpushInsteadOf = git@github.com:\n',
      '[remote.origin]\n\tmirror = true\n', '[remote "origin"] mirror = true\n', '[kaputt\n']) {
      fs.writeFileSync(datei, CONFIG_NORMAL + zusatz);
      assert.deepEqual(ent('git push origin main'), { entscheidung: 'ask', grund: 'git_einstellung' }, zusatz);
    }
    // harmlose Einträge bleiben frei
    for (const zusatz of ['[remote "origin"]\n\tmirror = false\n', '[remote "origin"]\n\tpush = refs/heads/main:refs/heads/main\n',
      '[credential]\n\thelper = cache --timeout=3600\n', '# mirror = true\n', '[user]\n\tname = "deploy bot" ; mirror = true\n', '[core]\n\teditor = vim\n']) {
      fs.writeFileSync(datei, CONFIG_NORMAL + zusatz);
      assert.deepEqual(ent('git push origin main'), { entscheidung: null, grund: '' }, zusatz);
    }
    // Datei fehlt → ask; merge und gh pr merge lesen die Datei nicht
    fs.rmSync(datei);
    assert.deepEqual(ent('git push'), { entscheidung: 'ask', grund: 'git_einstellung' });
    assert.deepEqual(ent('git merge feat/x'), { entscheidung: null, grund: '' });
    assert.deepEqual(ent('gh pr merge 12 --squash'), { entscheidung: null, grund: '' });
    // Worktree: gemeinsame config über commondir, dazu config.worktree
    fs.writeFileSync(datei, CONFIG_NORMAL);
    const wt = path.join(heim, 'projects/alpha-x');
    assert.deepEqual(ent('git push', wt), { entscheidung: null, grund: '' });
    schreibe(path.join(alpha, '.git/worktrees/alpha-x/config.worktree'), '[core]\n\tsshCommand = ./x\n');
    assert.deepEqual(ent('git push', wt), { entscheidung: 'ask', grund: 'git_einstellung' });
    fs.rmSync(path.join(alpha, '.git/worktrees/alpha-x/config.worktree'));
    fs.appendFileSync(datei, '[remote "origin"]\n\tmirror = true\n');
    assert.deepEqual(ent('git push', wt), { entscheidung: 'ask', grund: 'git_einstellung' }, 'gemeinsame config des Worktrees');
    assert.deepEqual(ent('git -C ~/projects/alpha push', beta), { entscheidung: 'ask', grund: 'git_einstellung' }, 'config des -C-Ziels');
    assert.deepEqual(ent('git push', beta), { entscheidung: null, grund: '' });
    assert.equal(wache('git push', alpha).permissionDecision, 'ask');
  } finally { fs.writeFileSync(datei, CONFIG_NORMAL); }
});

// ───────────── 0.4.4: Unklar-Prüfung weg (Entscheidung 20.11.2026, Inbox 20261120-002016, Option b) ─────────────

test('0.4.4: verschleierte und unklare Befehle → keine Ausgabe, nur an gesperrten Orten ask kein_projekt', () => {
  const o = W().orteAus(path.dirname(WACHE()), heim);
  let gelesen = 0; const hilfen = { liesEintraege: () => { gelesen++; return []; } };
  const ent = (c, cwd = alpha) => pick(W().entscheide(ein(c, cwd), o, Date.now(), hilfen), 'entscheidung', 'grund');
  const wt = path.join(heim, 'projects/alpha-x');
  const fin = path.join(heim, 'finanzen/trading');
  const egoBeispiele = ['S=/tmp/x; php $S/run.php',
    `cd ${wt} && sed -i "s/ ...\\['site', 'render'/ ...['site', 'i18n', 'render'/" tools/stamp-assets.mjs`,
    `cd ${wt} && git add x && git commit -m y && git push`];
  for (const c of egoBeispiele) assert.deepEqual(ent(c), { entscheidung: null, grund: '' }, c);
  for (const c of ['echo bmV0bGlmeQ== | base64 -d | sh', 'eval "$X"', 'cat x | { true; bash; }', '$CMD --version'])
    assert.deepEqual(ent(c), { entscheidung: null, grund: '' }, 'Restrisiko, im Projekt frei: ' + c);
  // Nachbesserung 0.4.4: nur ein gesperrter Ort (cwd oder festes cd/pushd-Ziel) ergibt ask; unbekannte Orte, unklare Ziele, kein cwd → frei
  for (const c of ['S=/tmp/x; php $S/run.php', 'echo bmV0bGlmeQ== | base64 -d | sh']) {
    for (const cwd of [fin, path.join(fin, 'unter/tief')]) assert.deepEqual(ent(c, cwd), { entscheidung: 'ask', grund: 'kein_projekt' }, `${c} @ ${cwd}`);
    for (const cwd of [path.join(heim, 'sonstwo'), '/tmp', null, hq]) assert.deepEqual(ent(c, cwd), { entscheidung: null, grund: '' }, `${c} @ ${cwd}`);
  }
  for (const c of ['cd /tmp/x && eval "$X"', 'cd $D && eval "$X"', 'cd && eval "$X"', 'popd; eval "$X"', 'cd ~nutzer/x && eval "$X"'])
    assert.deepEqual(ent(c), { entscheidung: null, grund: '' }, c);
  for (const c of [`cd ${fin} && S=/tmp/x; php $S/run.php`, 'cd ~/finanzen/x && python3 -c "import subprocess; subprocess.run([\'ls\'])"; eval "$X"',
    'cd ~/finanzen/x && eval "$X"', 'cd /tmp && cd ~/finanzen && eval "$X"', `pushd ${fin}; eval "$X"`])
    assert.deepEqual(ent(c), { entscheidung: 'ask', grund: 'kein_projekt' }, c);
  // ohne cwd: festes Ziel an einem gesperrten Ort bleibt ask, ein relatives Ziel ist nicht auflösbar (frei)
  assert.deepEqual(ent('cd ~/finanzen/x && eval "$X"', null), { entscheidung: 'ask', grund: 'kein_projekt' });
  assert.deepEqual(ent(`cd ${fin} && eval "$X"`, null), { entscheidung: 'ask', grund: 'kein_projekt' });
  assert.deepEqual(ent('cd finanzen && eval "$X"', null), { entscheidung: null, grund: '' });
  // gesperrter Slug, versteckte Ordner im Heimatordner, Scratchpad eines gesperrten Orts
  const zurueck = sichere();
  try {
    const kasse = path.join(heim, 'projects/kasse');
    fs.mkdirSync(path.join(kasse, '.git'), { recursive: true });
    const reg = JSON.parse(fs.readFileSync(registerPfad, 'utf8'));
    reg.projekte.push({ slug: 'finanzen', name: 'Kasse', status: 'aktiv', repo: '~/projects/kasse' });
    fs.writeFileSync(registerPfad, JSON.stringify(reg));
    const kodiert = (p) => '/tmp/claude-1001/' + p.replace(/[^A-Za-z0-9]/g, '-');
    for (const [c, cwd] of [['eval "$X"', kasse], ['cd ~/projects/kasse && eval "$X"', alpha], ['cd ~/.ssh && eval "$X"', alpha], ['eval "$X"', path.join(heim, '.config/x')],
      ['cd ~/.config && eval "$X"', null], [`cd ${kodiert(fin)}/s1/scratchpad && eval "$X"`, alpha], ['eval "$X"', kodiert(path.join(heim, 'finanzen')) + '/s1/scratchpad'],
      ['cd /tmp/claude-1001/-home-ubuntu-finanzen-trading/s2/scratchpad && eval "$X"', hq], ['S=/x; php $S/r.php', '/tmp/claude-1001/-home-ubuntu-finanzen/s3/scratchpad']])
      assert.deepEqual(ent(c, cwd), { entscheidung: 'ask', grund: 'kein_projekt' }, `${c} @ ${cwd}`);
  } finally { zurueck(); }
  // Scratchpad-Beispiele aus dem echten Betrieb: frei mit cwd ~/hq, im Projekt und in /tmp
  const scratch = ['cd /tmp/claude-1001/-home-ubuntu-hq/abc/scratchpad; python3 -c "import subprocess; subprocess.run([\'ls\'])"',
    'S=/tmp/claude-1001/-home-ubuntu-projects-Beispielshop/abc/scratchpad; cd $S/egb && timeout 110 node tools/x.mjs',
    'S=/tmp/claude-1001/-home-ubuntu-projects-Beispielshop/abc/scratchpad; for i in $(seq 1 23); do node $S/x.mjs $i; done'];
  for (const c of scratch) for (const cwd of [hq, alpha, '/tmp']) assert.deepEqual(ent(c, cwd), { entscheidung: null, grund: '' }, `${c} @ ${cwd}`);
  assert.equal(gelesen, 0, 'die Inbox wird dafür nie gelesen');
  // git push neben einem unklaren Teil: die strenge Prüfung des unklaren Teils meldet „git push“ als klaren Fund → nachfragen (wie 0.4.4)
  for (const [c, cwd] of [['git push && eval "$X"', alpha], ['cd /tmp/x && git push && S=/x; php $S/r.php', alpha], ['git push && S=/x; php $S/r.php', path.join(heim, 'sonstwo')]])
    assert.equal(ent(c, cwd).entscheidung, 'ask', c);
  // als Prozess
  for (const c of egoBeispiele) assert.equal(wache(c, alpha), null, c);
  assert.equal(wache('S=/tmp/x; php $S/run.php', fin).permissionDecision, 'ask');
});

test('0.4.4: cd/pushd mit festem Ziel vor git push, git merge, gh pr merge – Ziel wie -C geprüft, .git/config des Ziels gelesen', () => {
  const o = W().orteAus(path.dirname(WACHE()), heim);
  const hilfen = { liesEintraege: () => [] };
  const ent = (c, cwd = alpha) => pick(W().entscheide(ein(c, cwd), o, Date.now(), hilfen), 'entscheidung', 'grund');
  for (const c of ['cd ~/projects/alpha && git push', 'cd ~/projects/beta && git merge feat/x', `pushd ${beta} && git push origin main`, 'cd ../beta && gh pr merge 3 --squash',
    `cd ${path.join(heim, 'projects/alpha-x')} && git add -A && git commit -m x && git push`])
    assert.deepEqual(ent(c), { entscheidung: null, grund: '' }, c);
  for (const c of ['cd /tmp/x && git push', 'cd ~/finanzen/trading && git push', 'cd ~/sonstwo && git merge feat/x', 'cd /tmp && gh pr merge 3 --squash', 'cd ~nutzer/x && git push'])
    assert.deepEqual(ent(c), { entscheidung: 'ask', grund: 'kein_projekt' }, c);
  // Ziel mit Variable, ohne Ziel, popd: nicht freigebbar (git push bleibt ein klarer Fund → Ticket-Weg)
  for (const c of ['cd $D && git push', 'cd && git push', 'popd; git push']) assert.equal(ent(c).entscheidung, 'ask', c);
  // die übrigen Gefährdungen aus Fix-Runde 1 bleiben
  for (const c of ['cd ~/projects/beta && git config remote.origin.mirror true && git push', 'cd ~/projects/beta && export X=1 && git push', 'cd ~/projects/beta && git init && git push'])
    assert.equal(ent(c).entscheidung, 'ask', c);
  // .git/config des cd-Ziels
  const datei = path.join(beta, '.git/config');
  try {
    fs.writeFileSync(datei, CONFIG_NORMAL + '[remote "origin"]\n\tmirror = true\n');
    assert.deepEqual(ent('cd ~/projects/beta && git push'), { entscheidung: 'ask', grund: 'git_einstellung' });
    assert.deepEqual(ent('git push'), { entscheidung: null, grund: '' }, 'im cwd alpha ohne Mirror');
  } finally { fs.writeFileSync(datei, CONFIG_NORMAL); }
});

test('0.4.4: klare Funde fragen weiter nach, auch neben Verschleiertem; Fehler und zu lange Befehle → ask', () => {
  const o = W().orteAus(path.dirname(WACHE()), heim);
  const hilfen = { liesEintraege: () => [] };
  for (const [c, stichwort] of [['x=netlify; $x deploy --prod', 'Netlify'], ['netlify deploy --prod; eval "$X"', 'Netlify'], ['eval "$X"; lftp host', 'FTP'],
    ['rsync -a d h:/w && echo bmV0 | base64 -d | sh', 'rsync'], ['scp a h:/b; $CMD', 'scp'], ['vercel --prod; eval "$X"', 'Vercel'], ['./deploy.sh; eval "$X"', 'deploy'],
    ['git push --force; eval "$X"', 'git push --force/--delete'], ['git pu""sh --force', 'git push --force/--delete'],
    ['claude -p x --dangerously-skip-permissions; eval "$X"', 'Kind-Claude'], ['node server/cli.mjs einladung x; eval "$X"', 'Cockpit-Passkey'],
    ["git config credential.helper '!npx netlify deploy --prod;:' && git push origin main", 'git push']]) {
    const r = W().entscheide(ein(c, alpha), o, Date.now(), hilfen);
    assert.equal(r.entscheidung, 'ask', c);
    assert.equal(r.stichwort, stichwort, c);
  }
  const lang = W().entscheide(ein('git status ' + 'x'.repeat(40 * 1024), alpha), o, Date.now(), hilfen);
  assert.deepEqual(pick(lang, 'entscheidung', 'stichwort'), { entscheidung: 'ask', stichwort: 'Befehl zu lang' });
});

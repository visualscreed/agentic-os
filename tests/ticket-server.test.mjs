// Einmal-Ticket am Server (Aufgabe 7): Passkey-Challenge über den Ticket-Inhalt (Bytes, F5), Freigabe mit Face ID,
// 30 Minuten ab der Freigabe (F4), Ablehnen, Zurückziehen, Schlüsseldatei für die Wache – und der Weg Ende zu Ende mit
// der installierten Deploy-Wache im Test-Home. Tristan = Software-Gerät aus richteEin(); der Agent legt die Freigabe per
// Kommando an. Die Server-Uhr ist steuerbar (opts.uhr); ohne gesetzte Zeit läuft sie mit der echten Uhr.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { REPO, neuesHeim, neuesHq, aufraeumen, inboxKommando, liesEintrag, schreibe } from './hilfen.mjs';
import { starteApp, ORIGIN, LOGIN } from './fixture.mjs';
import { neuesGeraet } from './passkey-geraet.mjs';
import { unterschriftVon } from './daten/ticket-hilfen.mjs';
import { ladeConfig } from '../server/config.mjs';
import { erstelleZustand } from '../server/zustand.mjs';
import { coseZuJwk, ticketSchluessel } from '../server/auth/ticket.mjs';
import { reichereAn } from '../server/schreiben/kern.mjs';

const require = createRequire(import.meta.url);
const T = require('../werkzeuge/ticket.cjs');
const CLI = path.join(REPO, 'server/cli.mjs');

let heim, hq, alpha, a, b, l, config, configB, configC, cookieC, datei, geraet, fremdesGeraet, cookie, cookieB, id, hooksOrdner, W;
let nr = 0;
const wecken = [];
const bote = { wecke: (i, slug, anlass) => { wecken.push({ id: i, slug, anlass }); }, erneut: () => false };
/** Steuerbare Uhr des Servers: null = echte Zeit. */
const uhr = { t: null, lauf: null, setze(x) { this.t = x; this.lauf = null; }, jetzt() { return this.lauf ? this.lauf() : this.t ?? Date.now(); } };
const stat = (r) => [r.status, r.json?.fehler];
const post = (pfad, json) => a.hole(pfad, { als: cookie, methode: 'POST', json });
/** Challenge wie die Oberfläche: mit Version und Befehl der angezeigten Karte (M1). */
const ch = (i, extra = {}) => { const e = liesEintrag(heim, i); return post(`/api/ticket/${i}/challenge`, { version: e.version, befehl: e.ticket?.befehl, ...extra }); };
const kern = async () => (await a.hole('/api/kern', { als: cookie })).json;
const tk = async (i) => (await kern()).inbox.find((e) => e.id === i).ticket;
const ein = (command, cwd) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd });
function wache(command, cwd) {
  const r = spawnSync(process.execPath, [path.join(hooksOrdner, 'deploy-wache.cjs')], { input: JSON.stringify(ein(command, cwd)), env: { HOME: heim, PATH: process.env.PATH }, encoding: 'utf8' });
  assert.equal(r.status, 0);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}
/** Agent legt per Kommando eine Freigabe mit Ticket für alpha an (Arbeitsordner alpha). */
function neuesTicket(befehl = 'git push --force origin feat/x', aktion = T.bewacht(befehl).aktion) {
  const r = inboxKommando(heim, ['freigabe', '--agent', 'coder', '--projekt', 'alpha', '--titel', `Ticket ${++nr}`, '--text', 'Bitte freigeben.',
    '--ticket', aktion, '--befehl', befehl], { cwd: alpha });
  assert.equal(r.code, 0, r.fehler);
  return r.aus;
}
async function freigebenUeberCockpit(i) {
  const c = await ch(i);
  assert.equal(c.status, 200, c.text);
  const f = await post(`/api/ticket/${i}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen) });
  assert.equal(f.status, 200, f.text);
  return f;
}

before(async () => {
  heim = neuesHeim('ticket-server');
  ({ hq } = neuesHq(heim));
  alpha = path.join(heim, 'projects/alpha');
  fs.mkdirSync(path.join(alpha, '.git'), { recursive: true });
  const roh = (mandant, extra = {}) => ({
    mandant, anzeige_name: 'Testzentrale', home: heim, register: '~/hq/cockpit/projekte.json', inbox: '~/hq/inbox', projekte_ordner: '~/projects',
    skills: ['~/.claude/skills'], sperren: ['~/finanzen', '~/.config'], sperrworte: ['finanzen', 'trading', 'ledger'],
    agenten: [{ id: 'hq', name: 'HQ' }, { id: 'coder', name: 'Coder' }],
    auth: { rp_id: 'cockpit.test.example', origin: ORIGIN, tailscale_logins: [LOGIN], tailscale_proxy_uid: process.getuid() },
    port: 7999, zustand: `~/.local/share/agentic-os/${mandant}`, web: '~/webdist', ...extra,
  });
  datei = path.join(heim, '.config/agentic-os/ta.json');
  schreibe(datei, JSON.stringify(roh('ta', { schreiben: { aktiv: true, claude: process.execPath } })));
  fs.chmodSync(datei, 0o600);
  const dateiB = schreibe(path.join(heim, '.config/agentic-os/tb.json'), JSON.stringify(roh('tb')));
  const dateiC = schreibe(path.join(heim, '.config/agentic-os/tc.json'), JSON.stringify(roh('tc', { ticket_schluessel_datei: '~/.local/share/agentic-os/ta/ticket-schluessel.json' })));
  config = ladeConfig(datei);
  configB = ladeConfig(dateiB);
  configC = ladeConfig(dateiC);
  // Wache aus der installierten Kopie im Test-Home; sie liest die Schlüsseldatei im Zustandsordner des Dienstes.
  const r = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/installieren.cjs'), '--hq', hq, '--hooks', '--dienst-zustand', config.zustand],
    { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim } });
  assert.equal(r.status, 0, r.stderr);
  hooksOrdner = path.join(hq, 'tools/hooks');
  W = require(path.join(hooksOrdner, 'deploy-wache.cjs'));
  a = await starteApp(config, { bote, uhr: () => uhr.jetzt() });
  b = await starteApp(configB);
  ({ geraet } = await a.richteEin());
  cookieB = (await b.richteEin()).cookie;
  l = await starteApp(configC);
  cookieC = (await l.richteEin()).cookie;
  fremdesGeraet = neuesGeraet({ rpId: config.auth.rp_id, origin: config.auth.origin });
});
after(async () => { await a.stopp(); await b.stopp(); await l.stopp(); aufraeumen(heim); });

beforeEach(async () => {
  uhr.setze(null);
  // Jeder Test mit leerer Inbox und ohne Marken: ein noch gültiges Ticket eines früheren Tests darf nichts durchlassen.
  for (const n of fs.readdirSync(path.join(hq, 'inbox'))) if (n.endsWith('.json') && n !== 'SCHEMA.json') fs.rmSync(path.join(hq, 'inbox', n));
  fs.rmSync(path.join(heim, '.local/state/agentic-os/tickets'), { recursive: true, force: true });
  // Neue Sitzung je Test (Häufigkeit 20 Schreibanfragen je Minute und Sitzung)
  cookie = (await a.meldeAn(geraet)).cookie;
  id = neuesTicket();
});

test('Ende zu Ende: Challenge (Bytes) → Face ID → Freigabe → Wache allow genau einmal → ausgeführt', async () => {
  const c = await ch(id);
  assert.equal(c.status, 200);
  assert.equal(c.json.optionen.challenge, T.ticketChallenge({ id, projekt: 'alpha', aktion: 'push', befehl: 'git push --force origin feat/x', ausgestellt: c.json.ausgestellt }));
  assert.equal(c.json.optionen.userVerification, 'required');
  assert.deepEqual(c.json.optionen.allowCredentials.map((x) => x.id), [geraet.id]);
  const f = await post(`/api/ticket/${id}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen) });
  assert.equal(f.status, 200);
  const t = f.json.eintrag.ticket;
  assert.deepEqual([t.zustand, t.gueltig_min, Date.parse(t.gueltig_bis) - Date.parse(t.freigegeben)], ['freigegeben', 30, 30 * 60000]);
  assert.deepEqual([t.aktion, t.kurz, t.befehl, t.zurueckgezogen, t.verbraucht, t.abgelehnt, t.grund], ['push', f.json.eintrag.titel, 'git push --force origin feat/x', false, null, null, null]);
  assert.equal(f.json.eintrag.status, 'beantwortet');
  assert.ok(!JSON.stringify(f.json).includes('signatur') && !JSON.stringify(f.json).includes('unterschrift'), 'Unterschrift wird nicht ausgeliefert');
  assert.deepEqual(wecken.at(-1), { id, slug: 'alpha', anlass: 'ticket' });
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'allow');
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'ask');
  await a.app.index.scanne();
  assert.equal((await tk(id)).zustand, 'ausgefuehrt');
});

test('Skript-Ticket: Challenge bindet skript_sha256, Wache allow mit passendem Hash', async () => {
  const skript = schreibe(path.join(alpha, 'deploy.sh'), '#!/bin/sh\necho veroeffentlichen\n');
  const s = neuesTicket('./deploy.sh');
  const hash = T.skriptSha256(fs.readFileSync(skript));
  assert.equal(liesEintrag(heim, s).ticket.skript_sha256, hash);
  const c = await ch(s);
  assert.equal(c.status, 200, c.text);
  assert.equal(c.json.optionen.challenge, T.ticketChallenge({ id: s, projekt: 'alpha', aktion: 'deploy', befehl: './deploy.sh', ausgestellt: c.json.ausgestellt, skript_sha256: hash }));
  const f = await post(`/api/ticket/${s}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen) });
  assert.equal(f.status, 200, f.text);
  assert.equal(f.json.eintrag.ticket.zustand, 'freigegeben');
  assert.equal(wache('./deploy.sh', alpha).permissionDecision, 'allow');
  fs.rmSync(skript);
});

test('F4: 30 Minuten ab der Freigabe, nicht ab der Challenge', async () => {
  const T0 = Date.now();
  uhr.setze(T0);
  const c = await ch(id);
  assert.equal(c.json.ausgestellt, new Date(T0).toISOString());
  uhr.setze(T0 + 90000); // Face ID nach 90 s
  const f = await post(`/api/ticket/${id}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen) });
  assert.equal(f.json.eintrag.ticket.freigegeben, new Date(T0 + 90000).toISOString());
  assert.equal(f.json.eintrag.ticket.gueltig_bis, new Date(T0 + 90000 + 30 * 60000).toISOString());
  const o = W.orteAus(hooksOrdner, heim);
  assert.equal(W.entscheide(ein('git push --force origin feat/x', alpha), o, T0 + 90000 + 29 * 60000 + 59000).entscheidung, 'allow');
});

test('Abgelaufen: 30:01 nach Freigabe ask und Zustand abgelaufen', async () => {
  const T0 = Date.now();
  uhr.setze(T0);
  const c = await ch(id);
  uhr.setze(T0 + 90000);
  assert.equal((await post(`/api/ticket/${id}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen) })).status, 200);
  const spaet = T0 + 90000 + 30 * 60000 + 1000;
  const r = W.entscheide(ein('git push --force origin feat/x', alpha), W.orteAus(hooksOrdner, heim), spaet);
  assert.deepEqual([r.entscheidung, r.grund], ['ask', 'abgelaufen']);
  uhr.setze(spaet);
  await a.app.index.scanne();
  assert.equal((await tk(id)).zustand, 'abgelaufen');
  // Abgelaufen lässt sich nicht mehr zurückziehen
  assert.equal((await post(`/api/ticket/${id}/zurueckziehen`, {})).status, 409);
});

test('Challenge-Fenster: Freigabe nach 2:01 → 400 passkey_abgebrochen; Vorgang nur einmal', async () => {
  const T0 = Date.now();
  uhr.setze(T0); const c = await ch(id);
  uhr.setze(T0 + 121000);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen) })), [400, 'passkey_abgebrochen']);
  uhr.setze(T0 + 200000); const d = await ch(id);
  assert.equal((await post(`/api/ticket/${id}/freigabe`, { vorgang: d.json.vorgang, antwort: geraet.melde(d.json.optionen) })).status, 200);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/freigabe`, { vorgang: d.json.vorgang, antwort: geraet.melde(d.json.optionen) })), [400, 'passkey_abgebrochen']);
  // Unbekannter Vorgang und Vorgang eines anderen Tickets
  assert.deepEqual(stat(await post(`/api/ticket/${id}/freigabe`, { vorgang: 'gibtsnicht', antwort: {} })), [400, 'passkey_abgebrochen']);
});

test('Challenge nur für ein offenes Ticket; Vorgang gilt nur für sein Ticket', async () => {
  const zweit = neuesTicket('git merge feat/x');
  const c = await ch(zweit);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen) })), [400, 'passkey_abgebrochen']);
  await freigebenUeberCockpit(id);
  assert.deepEqual(stat(await ch(id)), [409, 'schon_beantwortet']);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/ablehnung`, { grund: 'zu spät' })), [409, 'schon_beantwortet']);
  // Eintrag ohne Ticket
  const frage = inboxKommando(heim, ['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Nur eine Frage', '--text', 'Weiter?'], { cwd: alpha }).aus;
  assert.deepEqual(stat(await post(`/api/ticket/${frage}/challenge`, { version: 1, befehl: 'git push' })), [400, 'eingabe']);
  assert.deepEqual(stat(await post('/api/ticket/20261112-090000_alpha_gibtsnicht/challenge', { version: 1, befehl: 'git push' })), [404, 'nicht_gefunden']);
});

test('Falsche Aktion: Ticket für push hilft nicht bei git merge', async () => {
  await freigebenUeberCockpit(id);
  // 0.4.3: normales git merge ist in der Wache frei; ein nicht eindeutiger Merge (eigene Strategie) bleibt bewacht
  assert.equal(wache('git merge -s eigen feat/x', alpha).permissionDecision, 'ask');
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'allow');
});

test('Gefälschte Unterschrift: am Server 403, direkt in die Datei geschrieben → Wache ask, Kern zeigt offen', async () => {
  await a.app.index.scanne();
  const offenVorher = (await kern()).orbit.projekte.find((p) => p.slug === 'alpha').offen;
  const c = await ch(id);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen, { andererSchluessel: true }) })), [403, 'passkey']);
  assert.equal(liesEintrag(heim, id).ticket.freigabe, undefined);
  const jetzt = Date.now();
  const r = inboxKommando(heim, ['ticket-freigabe', id, '--ausgestellt', new Date(jetzt - 60000).toISOString(), '--freigegeben', new Date(jetzt).toISOString()],
    { eingabe: JSON.stringify(unterschriftVon(fremdesGeraet, { id, projekt: 'alpha', aktion: 'push', befehl: 'git push --force origin feat/x', ausgestellt: new Date(jetzt - 60000).toISOString() })) });
  assert.equal(r.code, 0, r.fehler);
  assert.equal(liesEintrag(heim, id).status, 'beantwortet');
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'ask');
  await a.app.index.scanne();
  const k = await kern();
  const e = k.inbox.find((x) => x.id === id);
  // Controller-Entscheidung 1: die gefälschte Freigabe schiebt den Eintrag nicht aus der offenen Liste und den Zählern
  assert.deepEqual([e.ticket.zustand, e.status, e.antwort, e.ticket.freigegeben, e.ticket.gueltig_bis], ['offen', 'offen', null, null, null]);
  assert.equal(k.orbit.projekte.find((p) => p.slug === 'alpha').offen, offenVorher);
  // Fix-Runde 1 (Sackgasse): die echte Freigabe übers Cockpit ersetzt die gefälschte, die Wache lässt dann durch
  const f = await freigebenUeberCockpit(id);
  assert.equal(f.json.eintrag.ticket.zustand, 'freigegeben');
  assert.equal(liesEintrag(heim, id).ticket.freigabe.unterschrift.id, geraet.id);
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'allow');
});

/** Gefälschte Freigabe per Kommando (Unterschrift eines fremden Geräts). */
function faelsche(i, befehl = 'git push --force origin feat/x') {
  const jetzt = Date.now();
  const aus = new Date(jetzt - 60000).toISOString();
  const r = inboxKommando(heim, ['ticket-freigabe', i, '--ausgestellt', aus, '--freigegeben', new Date(jetzt).toISOString()],
    { eingabe: JSON.stringify(unterschriftVon(fremdesGeraet, { id: i, projekt: 'alpha', aktion: T.bewacht(befehl).aktion, befehl, ausgestellt: aus })) });
  assert.equal(r.code, 0, r.fehler);
}

test('Fix-Runde 1: gefälschte Freigabe lässt sich im Cockpit ablehnen; die Wache fragt danach', async () => {
  faelsche(id);
  const r = await post(`/api/ticket/${id}/ablehnung`, { grund: 'Nicht von mir' });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual([r.json.eintrag.ticket.zustand, r.json.eintrag.ticket.grund], ['abgelehnt', 'Nicht von mir']);
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'ask');
});

test('Fix-Runde 1 (I1): Zurückziehen vor dem Verbrauchen → Wache ask, Marke bleibt, Kern abgelehnt', async () => {
  await freigebenUeberCockpit(id);
  const vorher = liesEintrag(heim, id); // Die Wache hat schon gelesen …
  assert.equal((await post(`/api/ticket/${id}/zurueckziehen`, {})).status, 200); // … dann wird zurückgezogen …
  const r = W.entscheide(ein('git push --force origin feat/x', alpha), W.orteAus(hooksOrdner, heim), Date.now(), { liesEintraege: () => [vorher] }); // … dann entscheidet sie
  assert.equal(r.entscheidung, 'ask');
  assert.ok(fs.existsSync(path.join(heim, '.local/state/agentic-os/tickets', id)), 'Marke bleibt: das Ticket ist verbrannt');
  assert.equal(liesEintrag(heim, id).ticket.verbraucht, undefined);
  await a.app.index.scanne();
  assert.deepEqual([(await tk(id)).zustand, (await tk(id)).zurueckgezogen], ['abgelehnt', true]);
});

test('Fix-Runde 1 (I1): Verbrauchen vor dem Zurückziehen → 409 schon_verbraucht, Kern ausgefuehrt', async () => {
  await freigebenUeberCockpit(id);
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'allow');
  assert.deepEqual(stat(await post(`/api/ticket/${id}/zurueckziehen`, {})), [409, 'schon_verbraucht']);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/ablehnung`, {})), [409, 'schon_verbraucht']);
  await a.app.index.scanne();
  assert.equal((await tk(id)).zustand, 'ausgefuehrt');
  assert.equal(liesEintrag(heim, id).ticket.zurueckgezogen, undefined);
});

test('Fix-Runde 1 (I1): Marke ohne Datei-Feld zählt als verbraucht (Kern ausgefuehrt, Zurückziehen 409)', async () => {
  await freigebenUeberCockpit(id);
  schreibe(path.join(heim, '.local/state/agentic-os/tickets', id), '');
  await a.app.index.scanne();
  const t = await tk(id);
  assert.equal(t.zustand, 'ausgefuehrt');
  assert.ok(t.verbraucht, 'Zeit der Marke für „Ausgeführt um …“');
  assert.deepEqual(stat(await post(`/api/ticket/${id}/zurueckziehen`, {})), [409, 'schon_verbraucht']);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/ablehnung`, {})), [409, 'schon_verbraucht']);
  assert.equal(liesEintrag(heim, id).ticket.zurueckgezogen, undefined);
});

test('Fix-Runde 1 (M1): Challenge verlangt Version und Befehl der angezeigten Karte', async () => {
  const e = liesEintrag(heim, id);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/challenge`, {})), [400, 'eingabe']);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/challenge`, { version: e.version })), [400, 'eingabe']);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/challenge`, { befehl: e.ticket.befehl })), [400, 'eingabe']);
  const r = await post(`/api/ticket/${id}/challenge`, { version: e.version, befehl: 'git push origin main' });
  assert.deepEqual([r.status, r.json.fehler, r.json.eintrag.ticket.befehl], [409, 'ticket_geaendert', 'git push --force origin feat/x']);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/challenge`, { version: e.version + 1, befehl: e.ticket.befehl })), [409, 'ticket_geaendert']);
  assert.equal((await ch(id)).status, 200);
});

test('Fix-Runde 1 (M2): an der 2-Minuten-Kante 400 passkey_abgebrochen, nie 502', async () => {
  const ergebnisse = new Set();
  for (let rest = 6; rest >= 0; rest--) {
    const i = neuesTicket(`git push origin feat/kante-${rest}`);
    const T0 = Date.now();
    uhr.setze(T0);
    const c = await ch(i);
    // Uhr läuft während der Prüfung weiter (1 ms je Ablesen), Start kurz vor der Kante
    let t = T0 + T.CHALLENGE_MIN * 60000 - rest;
    uhr.lauf = () => t++;
    const f = await post(`/api/ticket/${i}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen) });
    uhr.lauf = null;
    ergebnisse.add(f.status === 200 ? 200 : `${f.status} ${f.json.fehler}`);
    if (f.status !== 200) assert.equal(liesEintrag(heim, i).ticket.freigabe, undefined);
  }
  assert.ok([...ergebnisse].every((x) => x === 200 || x === '400 passkey_abgebrochen'), [...ergebnisse].join(', '));
  assert.ok(ergebnisse.has('400 passkey_abgebrochen'));
});

test('Fix-Runde 1 (M3): für Tickets nur ES256-Passkeys anbieten', async () => {
  const z = erstelleZustand(config.zustand);
  const daten = z.lies('passkeys', { schluessel: [] });
  const rsa = Buffer.from([0xa4, 0x01, 0x03, 0x03, 0x39, 0x01, 0x00, 0x20, 0x41, 0x01, 0x21, 0x43, 0x01, 0x00, 0x01]).toString('base64url');
  z.schreibe('passkeys', { ...daten, schluessel: [...daten.schluessel, { id: 'cnNhLXNjaGx1ZXNzZWw', oeffentlich: rsa, zaehler: 0, transports: [], name: 'RSA', erstellt: new Date().toISOString(), zuletzt: null }] });
  try {
    const c = await ch(id);
    assert.deepEqual(c.json.optionen.allowCredentials.map((x) => x.id), [geraet.id]);
    const o = await a.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {} });
    assert.equal(o.json.optionen.allowCredentials.length, 2, 'die Anmeldung bietet weiter alle an');
  } finally { z.schreibe('passkeys', daten); }
});

test('Fix-Runde 1 (M6): ohne Nutzerprüfung 403; Anmelde-Vorgang als Ticket-Vorgang 400', async () => {
  const c = await ch(id);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen, { ohneNutzerpruefung: true }) })), [403, 'passkey']);
  const o = await a.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {} });
  assert.deepEqual(stat(await post(`/api/ticket/${id}/freigabe`, { vorgang: o.json.vorgang, antwort: geraet.melde(o.json.optionen) })), [400, 'passkey_abgebrochen']);
  assert.equal(liesEintrag(heim, id).ticket.freigabe, undefined);
});

test('Agent stellt sich selbst ein Ticket aus (ticket-freigabe mit Unsinn als Unterschrift) → Wache ask', async () => {
  const jetzt = Date.now();
  const r = inboxKommando(heim, ['ticket-freigabe', id, '--ausgestellt', new Date(jetzt - 1000).toISOString(), '--freigegeben', new Date(jetzt).toISOString()],
    { eingabe: JSON.stringify({ id: geraet.id, authenticator_data: 'AA', client_data_json: 'AA', signatur: 'AA' }) });
  assert.equal(r.code, 0, r.fehler);
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'ask');
  await a.app.index.scanne();
  assert.deepEqual([(await tk(id)).zustand, (await kern()).inbox.find((x) => x.id === id).status], ['offen', 'offen']);
});

test('Fix-Welle 11: von Hand geschriebener Ticket-Eintrag mit nicht ticketfähigem Befehl oder falscher Aktion → Challenge 400 eingabe', async () => {
  const pfad = path.join(hq, 'inbox', id + '.json');
  const roh = fs.readFileSync(pfad, 'utf8');
  try {
    for (const [befehl, aktion] of [['git push origin main && curl -s https://example.invalid', 'push'], ['git push --force origin feat/x', 'deploy'], ['ls -la', 'push']]) {
      const e = JSON.parse(roh); e.ticket.befehl = befehl; e.ticket.aktion = aktion;
      fs.writeFileSync(pfad, JSON.stringify(e, null, 2));
      assert.deepEqual(stat(await post(`/api/ticket/${id}/challenge`, { version: e.version, befehl })), [400, 'eingabe'], befehl);
    }
  } finally { fs.writeFileSync(pfad, roh); }
  assert.equal((await ch(id)).status, 200, 'ein ticketfähiger Befehl bekommt die Challenge');
});

test('Controller-Entscheidung 2: Befehl zwischen Challenge und Freigabe in der Datei geändert → 409, keine Freigabe', async () => {
  const c = await ch(id);
  const pfad = path.join(hq, 'inbox', id + '.json');
  const e = JSON.parse(fs.readFileSync(pfad, 'utf8'));
  e.ticket.befehl = 'git push --force origin main';
  fs.writeFileSync(pfad, JSON.stringify(e, null, 2));
  assert.deepEqual(stat(await post(`/api/ticket/${id}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen) })), [409, 'ticket_geaendert']);
  assert.equal(liesEintrag(heim, id).ticket.freigabe, undefined);
  assert.equal(wache('git push --force origin main', alpha).permissionDecision, 'ask');
});

test('Zurückgezogen vor Gebrauch → Wache ask, Zustand abgelehnt mit zurueckgezogen; zweites Zurückziehen 409', async () => {
  await freigebenUeberCockpit(id);
  const z = await post(`/api/ticket/${id}/zurueckziehen`, {});
  assert.equal(z.status, 200);
  assert.deepEqual(wecken.at(-1), { id, slug: 'alpha', anlass: 'ticket' });
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'ask');
  await a.app.index.scanne();
  const t = await tk(id);
  assert.deepEqual([t.zustand, t.zurueckgezogen], ['abgelehnt', true]);
  assert.ok(t.abgelehnt, 'Zeitpunkt für „Abgelehnt um …“');
  assert.equal((await post(`/api/ticket/${id}/zurueckziehen`, {})).status, 409);
});

test('Zurückziehen ohne Freigabe 409; nach Gebrauch 409', async () => {
  assert.deepEqual(stat(await post(`/api/ticket/${id}/zurueckziehen`, {})), [409, 'nicht_freigegeben']);
  await freigebenUeberCockpit(id);
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'allow');
  assert.deepEqual(stat(await post(`/api/ticket/${id}/zurueckziehen`, {})), [409, 'schon_verbraucht']);
});

test('Ablehnung: Grund steht im Ticket, Bote wird angestoßen', async () => {
  const r = await post(`/api/ticket/${id}/ablehnung`, { grund: 'Erst nach dem Test' });
  assert.deepEqual([r.json.eintrag.ticket.zustand, r.json.eintrag.ticket.grund, r.json.eintrag.zustellung.status], ['abgelehnt', 'Erst nach dem Test', 'gespeichert']);
  assert.deepEqual(wecken.at(-1), { id, slug: 'alpha', anlass: 'ticket' });
  assert.equal(r.json.eintrag.ticket.zurueckgezogen, false);
  assert.ok(r.json.eintrag.ticket.abgelehnt);
  // Zweite Ablehnung und Freigabe danach: 409
  assert.equal((await post(`/api/ticket/${id}/ablehnung`, {})).status, 409);
  assert.equal((await ch(id)).status, 409);
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'ask');
});

test('Ablehnung: Grund höchstens 600 Zeichen, nur Text; ohne Grund erlaubt', async () => {
  assert.deepEqual(stat(await post(`/api/ticket/${id}/ablehnung`, { grund: 'x'.repeat(601) })), [400, 'eingabe']);
  assert.deepEqual(stat(await post(`/api/ticket/${id}/ablehnung`, { grund: 5 })), [400, 'eingabe']);
  const r = await post(`/api/ticket/${id}/ablehnung`, {});
  assert.deepEqual([r.status, r.json.eintrag.ticket.zustand, r.json.eintrag.ticket.grund], [200, 'abgelehnt', null]);
});

test('Controller-Entscheidung 3: kein Benutzertext, keine Unterschrift und kein Befehl im Protokoll', async () => {
  const f = await freigebenUeberCockpit(id);
  const zweit = neuesTicket('git merge feat/geheimzweig');
  await post(`/api/ticket/${zweit}/ablehnung`, { grund: 'Grundtext-im-Protokoll' });
  const dritt = neuesTicket('git push origin feat/geheimzweig');
  const c = await ch(dritt);
  assert.equal((await post(`/api/ticket/${dritt}/freigabe`, { vorgang: c.json.vorgang, antwort: geraet.melde(c.json.optionen, { andererSchluessel: true }) })).status, 403);
  const log = JSON.stringify(a.log);
  const u = liesEintrag(heim, id).ticket.freigabe.unterschrift;
  for (const verboten of ['feat/x', 'geheimzweig', 'Grundtext-im-Protokoll', u.signatur, u.client_data_json, u.authenticator_data, 'git push', 'git merge'])
    assert.ok(!log.includes(verboten), verboten);
  assert.ok(f.json.eintrag);
  assert.ok(a.log.some((z) => z.ereignis === 'ticket' && z.weg === 'freigabe' && z.ergebnis === 'ok'));
});

test('Kern rein: Ticket in SPEC-Form, ohne Unterschrift; gefälschte Freigabe zählt nicht (Zustand und Status offen)', () => {
  const schluessel = { rp_id: geraet.rpId, origin: geraet.origin, schluessel: [{ id: geraet.id, jwk: geraet.jwk }] };
  const aus = '2026-11-15T10:00:00.000Z';
  const basis = { id: '20261115-100000_alpha_push', art: 'freigabe', projekt: 'alpha', titel: 'Push feat/x', status: 'beantwortet', antwort: { text: 'Freigegeben (Passkey)' },
    ticket: { aktion: 'push', befehl: 'git push --force origin feat/x', angaben: [{ k: 'Commit', v: 'abc123', mono: true }] } };
  const t = { id: basis.id, projekt: 'alpha', aktion: 'push', befehl: 'git push --force origin feat/x', ausgestellt: aus };
  const frei = { ausgestellt: aus, zeit: '2026-11-15T10:01:00.000Z', gueltig_bis: '2026-11-15T10:31:00.000Z' };
  const echt = { ...basis, ticket: { ...basis.ticket, freigabe: { ...frei, unterschrift: unterschriftVon(geraet, t) } } };
  const falsch = { ...basis, ticket: { ...basis.ticket, freigabe: { ...frei, unterschrift: unterschriftVon(fremdesGeraet, t) } } };
  const jetzt = Date.parse('2026-11-15T10:10:00.000Z');
  const [e1, e2] = reichereAn([echt, falsch], { ticketSchluessel: schluessel, jetzt });
  assert.deepEqual(e1.ticket, { aktion: 'push', kurz: 'Push feat/x', angaben: [{ k: 'Commit', v: 'abc123', mono: true }], befehl: 'git push --force origin feat/x', gueltig_min: 30,
    zustand: 'freigegeben', freigegeben: frei.zeit, gueltig_bis: frei.gueltig_bis, verbraucht: null, abgelehnt: null, grund: null, zurueckgezogen: false });
  assert.equal(e1.status, 'beantwortet');
  assert.deepEqual([e2.ticket.zustand, e2.ticket.freigegeben, e2.status, e2.antwort], ['offen', null, 'offen', null]);
  // Ohne Schlüssel (lesende Instanz ohne Schlüsseldatei): Stand unbekannt, Status unverändert; ein erledigter Eintrag bleibt erledigt
  assert.deepEqual([reichereAn([echt], { jetzt })[0].ticket.zustand, reichereAn([echt], { jetzt })[0].status], ['unbekannt', 'beantwortet']);
  assert.equal(reichereAn([{ ...basis, status: 'offen' }], { jetzt })[0].ticket.zustand, 'offen');
  // Marke der Wache zählt als verbraucht
  const mitMarke = reichereAn([echt], { ticketSchluessel: schluessel, jetzt, marke: () => '2026-11-15T10:05:00.000Z' })[0].ticket;
  assert.deepEqual([mitMarke.zustand, mitMarke.verbraucht], ['ausgefuehrt', '2026-11-15T10:05:00.000Z']);
  assert.equal(reichereAn([{ ...falsch, status: 'erledigt' }], { ticketSchluessel: schluessel, jetzt })[0].status, 'erledigt');
  assert.equal(reichereAn([echt], { ticketSchluessel: schluessel, jetzt: Date.parse('2026-11-15T10:31:01.000Z') })[0].ticket.zustand, 'abgelaufen');
  assert.equal(reichereAn([{ ...basis, art: 'frage', ticket: undefined }], { jetzt })[0].ticket, undefined);
});

test('coseZuJwk: nur EC2/P-256/ES256, sonst null', () => {
  const p = erstelleZustand(config.zustand).lies('passkeys', { schluessel: [] }).schluessel.find((s) => s.id === geraet.id);
  assert.deepEqual(coseZuJwk(p.oeffentlich), { kty: 'EC', crv: 'P-256', x: geraet.jwk.x, y: geraet.jwk.y });
  for (const kaputt of ['', null, 'AAAA', '!!', 42]) assert.equal(coseZuJwk(kaputt), null, String(kaputt));
  // RSA-Schlüssel (kty 3, alg -257) als COSE: nicht unterstützt
  const rsa = Buffer.from([0xa4, 0x01, 0x03, 0x03, 0x39, 0x01, 0x00, 0x20, 0x41, 0x01, 0x21, 0x43, 0x01, 0x00, 0x01]).toString('base64url');
  assert.equal(coseZuJwk(rsa), null);
  assert.deepEqual(ticketSchluessel(config, erstelleZustand(config.zustand)).schluessel.map((s) => s.id), [geraet.id]);
});

test('Lesende Instanz: alle Ticket-Wege 403 nur_lesen; keine Schlüsseldatei', async () => {
  for (const w of ['challenge', 'freigabe', 'ablehnung', 'zurueckziehen'])
    assert.deepEqual(stat(await b.hole(`/api/ticket/${id}/${w}`, { als: cookieB, methode: 'POST', json: {} })), [403, 'nur_lesen'], w);
  assert.ok(!fs.existsSync(path.join(configB.zustand, 'ticket-schluessel.json')));
});

test('Fix-Runde 1: lesende Instanz prüft mit ticket_schluessel_datei; ohne sie ist der Stand unbekannt', async () => {
  await freigebenUeberCockpit(id);
  const offen = neuesTicket('git merge feat/offen');
  const z = async (inst, ck, i) => { await inst.app.index.scanne(); return (await inst.hole('/api/kern', { als: ck })).json.inbox.find((e) => e.id === i); };
  const ohne = await z(b, cookieB, id);
  assert.deepEqual([ohne.ticket.zustand, ohne.status], ['unbekannt', 'beantwortet']);
  assert.equal((await z(b, cookieB, offen)).ticket.zustand, 'offen', 'ohne Freigabe ist der Stand bekannt');
  const mit = await z(l, cookieC, id);
  assert.deepEqual([mit.ticket.zustand, mit.status], ['freigegeben', 'beantwortet']);
  assert.equal(configC.ticket_schluessel_datei, path.join(config.zustand, 'ticket-schluessel.json'));
  assert.equal(configB.ticket_schluessel_datei, null);
  assert.ok(!fs.existsSync(path.join(configC.zustand, 'ticket-schluessel.json')), 'die lesende Instanz schreibt keine eigene');
});

// Als letzter Test: entfernt den Passkey der schreibenden Instanz.
test('Schlüsseldatei: Inhalt, nach passkeys --entfernen leer', async () => {
  const pfad = path.join(config.zustand, 'ticket-schluessel.json');
  const s = JSON.parse(fs.readFileSync(pfad, 'utf8'));
  assert.deepEqual([s.schema, s.rp_id, s.origin, s.schluessel.length, s.schluessel[0].id], ['cockpit.ticket-schluessel/1', config.auth.rp_id, config.auth.origin, 1, geraet.id]);
  assert.deepEqual(s.schluessel[0].jwk, { kty: 'EC', crv: 'P-256', x: geraet.jwk.x, y: geraet.jwk.y });
  assert.equal(fs.statSync(pfad).mode & 0o777, 0o600);
  const r = spawnSync(process.execPath, [CLI, 'passkeys', '--config', datei, '--entfernen', geraet.id.slice(0, 8)], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(pfad, 'utf8')).schluessel, []);
  // Mit leerer Schlüsseldatei gilt keine Freigabe mehr: auch ein vorher echt freigegebenes Ticket wird abgelehnt
  assert.equal(wache('git push --force origin feat/x', alpha).permissionDecision, 'ask');
});

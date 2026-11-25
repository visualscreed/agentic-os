// D1k „Im Cockpit arbeiten“ (Aufgabe 9): reine UI-Logik (web/src/data/arbeiten.ts), Ableitungen, Schreib-Client und Regeln im Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './hilfen.mjs';

const WEB = path.join(REPO, 'web');
const W = await import('../web/src/data/arbeiten.ts');
const A = await import('../web/src/data/ableitungen.ts');
const { time, dayTime } = await import('../web/src/lib/time.ts');
const C = await import('../web/src/api/client.ts');

const jetzt = Date.now();
const vorStunden = (h) => new Date(jetzt - h * 3600000).toISOString();
const eintrag = (id, art, x = {}) => ({
  schema: 'cockpit.inbox/1', id, version: 1, erstellt: vorStunden(1), aktualisiert: vorStunden(1), projekt: 'alpha', art, titel: 'Titel ' + id, frage: 'Text',
  optionen: [], empfehlung: null, dringlichkeit: 'normal', frist: null, anhaenge: [], von: { agent: 'designer' }, status: 'offen', antwort: null, verlauf: [], ...x,
});
const frage = (id, x) => eintrag(id, 'frage', { optionen: [{ id: 'a', label: 'Variante A' }, { id: 'b', label: 'Variante B' }], ...x });
const info = (id, x) => eintrag(id, 'info', x);
const freigabe = (id, x) => eintrag(id, 'freigabe', x);
const auftrag = (id, x) => eintrag(id, 'auftrag', { von: { agent: 'inhaber' }, ...x });
const ticket = (zustand, x = {}) => ({ aktion: 'deploy', kurz: 'Deploy ausrollen', angaben: [], befehl: 'npm run deploy', gueltig_min: 30, zustand, ...x });
const ticketOffen = ticket('offen');
const ticketFrei = ticket('freigegeben', { freigegeben: vorStunden(0.1), gueltig_bis: new Date(jetzt + 20 * 60000).toISOString() });
const kernMit = (inbox) => ({
  register: { projekte: [{ slug: 'alpha', name: 'ALPHA', status: 'aktiv' }], nutzer: 'inhaber' },
  agenten: [], urheber: {}, inbox,
});
const tsxDateien = () => {
  const out = [];
  const lauf = (o) => { for (const d of fs.readdirSync(o, { withFileTypes: true })) { const p = path.join(o, d.name); if (d.isDirectory()) lauf(p); else if (/\.tsx?$/.test(d.name)) out.push(p); } };
  lauf(path.join(WEB, 'src'));
  return out;
};

test('K-H2: Ziel von „+“ – HQ-Knopf → hq, „+ Aufgabe“ im Projekt → dieses Projekt, Taste A im Fokus → Projekt, sonst hq', () => {
  assert.equal(W.auftragZiel({ art: 'hq' }), 'hq');
  assert.equal(W.auftragZiel({ art: 'projekt', slug: 'alpha' }), 'alpha');
  assert.equal(W.auftragZiel({ art: 'taste', fokus: 'beta' }), 'beta');
  assert.equal(W.auftragZiel({ art: 'taste', fokus: null }), 'hq');
});

test('F12: nur offene Fragen und Freigaben ohne Ticket bekommen ein Antwortfeld', () => {
  assert.equal(W.kannAntworten(frage('f1')), true);
  assert.equal(W.kannAntworten(info('i1')), true);
  assert.equal(W.kannAntworten({ ...frage('f2'), ticket: ticketOffen }), false);
  assert.equal(W.kannAntworten(auftrag('a1')), false);
  assert.equal(W.kannAntworten({ ...frage('f3'), status: 'beantwortet' }), false);
});

test('F10: Konflikt 409, Fehlertexte, Zustell-Zeile als reine Funktionen', () => {
  const e = { id: 'x', antwort: { text: 'Variante B', option: 'b', zeit: '2026-11-15T13:57:00Z', kanal: 'app', von: 'inhaber' } };
  assert.deepEqual(W.sendeErgebnis({ status: 409, code: 'schon_beantwortet', daten: { eintrag: e } }), { art: 'konflikt', eintrag: e });
  assert.equal(W.konfliktText(e, 'Variante A'), `Schon beantwortet, in der Claude-App um ${time(e.antwort.zeit)}. Deine Antwort wurde nicht gesendet: „Variante A“.`);
  assert.equal(W.fehlerText({ code: 'geheimnis' }).text, 'Nicht gesendet: Der Text sieht aus wie ein Passwort oder Schlüssel. Bitte ohne ihn senden.');
  assert.equal(W.fehlerText({ code: 'gesperrt' }).text, 'Nicht gesendet: Der Text enthält ein gesperrtes Thema.');
  assert.equal(W.fehlerText({ status: 429, code: 'zu_oft' }).art, 'zu_oft');
  assert.equal(W.fehlerText({ status: 403, code: 'nur_lesen' }).art, 'nur_lesen');
  assert.equal(W.fehlerText(new TypeError('Failed to fetch')).text, 'Nicht gesendet: keine Verbindung zum Cockpit. Dein Text ist noch da.');
  const Z = '2026-11-15T14:32:00Z';
  assert.deepEqual(W.zustellText({ status: 'gespeichert', zeit: Z, sitzung: 'ALPHA' }), { stufe: 'weckt', haupt: 'ALPHA wird geweckt …', zusatz: null });
  assert.deepEqual(W.zustellText({ status: 'angekommen', zeit: Z, sitzung: 'ALPHA' }), { stufe: 'angekommen', haupt: `Angekommen bei ALPHA ${time(Z)}`, zusatz: null });
  assert.deepEqual(W.zustellText({ status: 'nicht_erreicht', zeit: Z, sitzung: 'ALPHA' }), { stufe: 'nicht_erreicht', haupt: 'Gespeichert, aber ALPHA hat nicht reagiert.', zusatz: 'Die Sitzung sieht es beim nächsten Start. Nichts ist verloren.' });
});

test('Aufträge zählen nie als wartet; offenes Ticket steht vor Überfälligem; Unterwegs; HQ und Du', () => {
  const k = kernMit([frage('f1', { frist: vorStunden(2) }), { ...freigabe('t1'), ticket: ticketOffen }, auftrag('a1'), info('i1'), { ...freigabe('t2', { status: 'beantwortet' }), ticket: ticketFrei }]);
  assert.deepEqual(A.wartet(k).map((e) => e.id), ['t1', 'f1']);
  assert.deepEqual(A.unterwegs(k).map((e) => e.id).sort(), ['a1', 't2']);
  assert.deepEqual(A.unterwegs(k, 'beta'), []);
  assert.equal(A.projektName(k, 'hq'), 'HQ');
  assert.equal(A.agentName(k, 'inhaber'), 'Du');
});

test('Eingabe: ohne Optionen ist Text Pflicht, mit Option reicht die Wahl, über 600 Zeichen zu lang', () => {
  assert.equal(W.pruefeEingabe({ optionen: 0, option: null, text: '' }), 'leer');
  assert.equal(W.pruefeEingabe({ optionen: 0, option: null, text: '   ' }), 'leer');
  assert.equal(W.pruefeEingabe({ optionen: 2, option: 'a', text: '' }), null);
  assert.equal(W.pruefeEingabe({ optionen: 2, option: null, text: 'Ja, aber …' }), null);
  assert.equal(W.pruefeEingabe({ optionen: 0, option: null, text: 'x'.repeat(601) }), 'zu_lang');
});

test('Restzeit und Gerätename', () => {
  assert.equal(W.restMinuten('2026-11-15T12:30:00Z', Date.parse('2026-11-15T12:02:30Z')), 28);
  assert.equal(W.restMinuten('2026-11-15T12:30:00Z', Date.parse('2026-11-15T12:31:00Z')), 0);
  for (const kaputt of ['', 'gestern', '2026-13-45']) assert.equal(W.restMinuten(kaputt, Date.parse('2026-11-15T12:00:00Z')), 0, `ungültig: „${kaputt}“`);
  assert.equal(W.passkeyName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5), 'Face ID');
  assert.equal(W.passkeyName('Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)', 5), 'Face ID');
  assert.equal(W.passkeyName('Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0)', 0), 'Touch ID');
  assert.equal(W.passkeyName('Mozilla/5.0 (X11; Linux x86_64)', 0), 'Passkey');
});

test('Regeln im Code: kein Mock, keine Schalttafel, keine Unschärfe in arbeiten.css, kein „Coder“ als Text (K-H3), Mikrofon nur mit useSchreiben().sprache', () => {
  const css = fs.readFileSync(path.join(WEB, 'src/styles/arbeiten.css'), 'utf8');
  assert.ok(!/backdrop-filter|PROTOTYP|faceid-sim/.test(css));
  for (const p of tsxDateien()) {
    const s = fs.readFileSync(p, 'utf8');
    assert.ok(!/proto\/|MOCK|ProtoPanel|BEISPIEL/.test(s), p);
    assert.ok(!/>[^<{]*\bCoder\b/.test(s), p);
  }
  const basis = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/basis.tsx'), 'utf8');
  assert.match(basis, /sprache\s*&&[^;]*kfeld__mic|mitMic/);
  // Das Mikrofon hängt am Schalter der Instanz (useSchreiben().sprache = darf && status.sprache), nie allein an der Eigenschaft
  assert.match(basis, /const mic = mitMic && sprache && !gesperrt;/);
  assert.match(basis, /\{mic && <button type="button" className="kfeld__mic"/);
  // Aufnahme echt gebaut: keine Nachbildung aus dem Prototyp
  const sp = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Sprache.tsx'), 'utf8');
  assert.ok(!/proto\(|beispiel|Math\.random|Math\.sin/.test(sp), 'keine nachgebildete Aufnahme');
  for (const m of [/getUserMedia\(\{ audio: \{ echoCancellation: true, noiseSuppression: true \} \}\)/, /new MediaRecorder\(/, /createAnalyser\(\)/, /aufnahmeTyp\(/, /'pagehide'/, /schreiben\.sprache\(/])
    assert.match(sp, m);
});

// ---------- Ergänzungen des Controllers (Aufgabe 9) ----------

test('Prüfwert der Frage: geänderte Frage (409 frage_geaendert) und geändertes Ticket sind ein Konflikt mit neuem Eintrag, nicht ein Fehler', () => {
  const neu = { ...frage('f1'), frage: 'Neu formuliert', frage_pruefwert: 'b'.repeat(64) };
  assert.deepEqual(W.sendeErgebnis({ status: 409, code: 'frage_geaendert', daten: { eintrag: neu } }),
    { art: 'geaendert', eintrag: neu, text: 'Die Frage wurde inzwischen geändert. Bitte lies sie neu.' });
  const t = { ...freigabe('t1'), ticket: ticketOffen };
  assert.deepEqual(W.sendeErgebnis({ status: 409, code: 'ticket_geaendert', daten: { eintrag: t } }),
    { art: 'geaendert', eintrag: t, text: 'Das Ticket wurde inzwischen geändert. Bitte lies es neu. Nichts wurde freigegeben.' });
  const v = { ...freigabe('t2', { status: 'beantwortet' }), ticket: ticket('ausgefuehrt') };
  assert.deepEqual(W.sendeErgebnis({ status: 409, code: 'schon_verbraucht', daten: { eintrag: v } }), { art: 'konflikt', eintrag: v });
  // 409 ohne Eintrag: Fehlerzeile statt Konflikt
  assert.deepEqual(W.sendeErgebnis({ status: 409, code: 'frage_geaendert', daten: { eintrag: null } }),
    { art: 'fehler', fehler: { art: 'geaendert', text: 'Die Frage wurde inzwischen geändert. Bitte lies sie neu.' } });
  assert.deepEqual(W.sendeErgebnis({ status: 422, code: 'geheimnis', daten: {} }), { art: 'fehler', fehler: W.fehlerText({ code: 'geheimnis' }) });
  assert.equal(W.sendeErgebnis(new TypeError('Failed to fetch')).fehler.art, 'netz');
});

test('Fehlertexte für Ticket und Passkey; „Erneut senden“ nur, wo ein zweiter Versuch hilft', () => {
  assert.deepEqual(W.fehlerText({ code: 'passkey_abgebrochen' }, 'Face ID'), { art: 'abgebrochen', text: 'Face ID abgebrochen. Nichts wurde freigegeben.' });
  assert.deepEqual(W.fehlerText({ code: 'passkey_abgebrochen' }), { art: 'abgebrochen', text: 'Passkey abgebrochen. Nichts wurde freigegeben.' });
  assert.deepEqual(W.fehlerText({ status: 403, code: 'passkey' }, 'Touch ID'), { art: 'passkey', text: 'Die Bestätigung mit Touch ID hat nicht geklappt. Nichts wurde freigegeben.' });
  assert.deepEqual(W.fehlerText({ code: 'schon_verbraucht' }), { art: 'geaendert', text: 'Das Ticket wurde schon benutzt. Nichts wurde freigegeben.' });
  assert.equal(W.fehlerText({ code: 'ticket_geaendert' }).art, 'geaendert');
  assert.equal(W.fehlerText({ code: 'frage_geaendert' }).art, 'geaendert');
  assert.equal(W.fehlerText({ status: 502, code: 'werkzeug' }).text, 'Nicht gesendet: Das Cockpit hat die Anfrage abgelehnt. Dein Text ist noch da.');
  assert.equal(W.fehlerText({ code: 'zu_oft' }).text, 'Nicht gesendet: zu viele Anfragen. Bitte in einer halben Minute erneut senden.');
  assert.equal(W.fehlerText({ code: 'nur_lesen' }).text, 'Nicht gesendet: Diese Adresse ist nur zum Lesen. Antworten geht nur über Tailscale.');
  assert.equal(W.fehlerText(null).art, 'sonst');
  const nochmal = (code) => W.nochmalMoeglich(W.fehlerText({ code }));
  assert.deepEqual(['zu_oft', 'werkzeug', 'passkey_abgebrochen', 'passkey'].map(nochmal), [true, true, true, true]);
  assert.deepEqual(['geheimnis', 'gesperrt', 'nur_lesen', 'frage_geaendert', 'ticket_geaendert', 'schon_verbraucht'].map(nochmal), [false, false, false, false, false, false]);
  assert.equal(W.nochmalMoeglich(W.fehlerText(new TypeError('Failed to fetch'))), true);
});

test('Konflikt-Text: Kanal Cockpit, eigener Entwurf leer, Eintrag ohne Antwort; Zustellung ohne Sitzung', () => {
  const zeit = '2026-11-15T13:57:00Z';
  const e = (kanal) => ({ antwort: { text: 'Variante B', option: 'b', zeit, kanal, von: 'inhaber' } });
  assert.equal(W.konfliktText(e('cockpit'), 'Ja'), `Schon beantwortet, im Cockpit um ${time(zeit)}. Deine Antwort wurde nicht gesendet: „Ja“.`, 'ohne „auf einem anderen Gerät“: nach einem Netzfehler kann es dasselbe Gerät gewesen sein');
  assert.equal(W.konfliktText(e('app'), '  '), `Schon beantwortet, in der Claude-App um ${time(zeit)}. Deine Antwort wurde nicht gesendet.`);
  assert.equal(W.konfliktText({ antwort: null }, 'Ja'), 'Der Eintrag wurde inzwischen geändert. Deine Antwort wurde nicht gesendet: „Ja“.');
  assert.deepEqual(W.zustellText({ status: 'nicht_erreicht', zeit, sitzung: null }), { stufe: 'nicht_erreicht', haupt: 'Gespeichert, aber keine Sitzung erreicht.', zusatz: 'Die Sitzung sieht es beim nächsten Start. Nichts ist verloren.' });
});

test('Zustell-Wache: beobachtet gespeicherte Zustellungen und freigegebene Tickets; neuer Fall setzt die 60 s neu', () => {
  const z = (status) => ({ status, zeit: vorStunden(0), sitzung: 'ALPHA' });
  assert.equal(W.beobachtet([frage('f1'), { ...frage('f2'), zustellung: z('angekommen') }]), '');
  assert.equal(W.beobachtet([{ ...frage('f2'), zustellung: z('gespeichert') }, { ...freigabe('t1'), ticket: ticketFrei }, { ...freigabe('t2'), ticket: ticketOffen }]), 'f2 t1');
  assert.notEqual(W.beobachtet([{ ...freigabe('t1'), ticket: ticketFrei }]), W.beobachtet([{ ...freigabe('t1'), ticket: ticketFrei }, { ...auftrag('a1'), zustellung: z('gespeichert') }]));
  assert.deepEqual([W.WACHE_TAKT_MS, W.WACHE_MAX_MS], [1200, 60000]);
});

test('Ableitungen: Unterwegs ohne Ergebnis, neueste zuerst, je Ziel; Ticket „unbekannt“ wartet nicht; „Du“ auch in Kennungs-Schreibweise', () => {
  const k = kernMit([
    auftrag('a1', { erstellt: vorStunden(3) }), auftrag('a2', { erstellt: vorStunden(1), projekt: 'hq' }), auftrag('a3', { ergebnis: 'r1' }), auftrag('a4', { status: 'erledigt' }),
    { ...freigabe('t1', { status: 'beantwortet' }), ticket: ticketFrei, ergebnis: 'r2' }, { ...freigabe('t2', { status: 'beantwortet' }), ticket: ticket('unbekannt') },
  ]);
  assert.deepEqual(A.unterwegs(k).map((e) => e.id), ['a2', 'a1']);
  assert.deepEqual(A.unterwegs(k, 'hq').map((e) => e.id), ['a2']);
  assert.deepEqual(A.wartet(k), []);
  const k2 = { ...kernMit([]), register: { projekte: [], nutzer: 'Inhaber Muster' } };
  assert.deepEqual([A.agentName(k2, 'Inhaber Muster'), A.agentName(k2, 'inhaber-muster'), A.agentName(k2, 'designer')], ['Du', 'Du', 'Designer']);
  assert.equal(A.agentName({ ...kernMit([]), register: { projekte: [] } }, 'inhaber'), 'Inhaber', 'ohne nutzer im Register kein „Du“');
});

test('Schreib-Client: Wege, Körper (mit Prüfwert der Frage und Ticket-Version) und Fehler als ApiFehler', async () => {
  const aufrufe = [];
  let antwort = { status: 200, json: { eintrag: { id: 'x' } } };
  const alt = globalThis.fetch;
  globalThis.fetch = async (pfad, o) => { aufrufe.push({ pfad, methode: o.method, kopf: o.headers, koerper: JSON.parse(o.body) }); return new Response(JSON.stringify(antwort.json), { status: antwort.status, headers: { 'Content-Type': 'application/json' } }); };
  try {
    const id = '20261115-100000_alpha_frage';
    await C.schreiben.antwort(id, { option: 'a', text: 'Ja', version: 2, frage_pruefwert: 'c'.repeat(64) });
    await C.schreiben.auftrag({ ziel: 'hq', text: 'Plan für morgen' });
    await C.schreiben.erneut(id);
    await C.schreiben.ticketChallenge(id, { version: 3, befehl: 'npm run deploy' });
    await C.schreiben.ticketFreigabe(id, { vorgang: 'v1', antwort: { id: 'k' } });
    await C.schreiben.ticketAblehnung(id, 'Nicht jetzt');
    await C.schreiben.ticketZurueck(id);
    assert.deepEqual(aufrufe.map((x) => [x.methode, x.pfad, x.koerper]), [
      ['POST', `/api/inbox/${id}/antwort`, { option: 'a', text: 'Ja', version: 2, frage_pruefwert: 'c'.repeat(64) }],
      ['POST', '/api/auftrag', { ziel: 'hq', text: 'Plan für morgen' }],
      ['POST', `/api/zustellung/${id}/erneut`, {}],
      ['POST', `/api/ticket/${id}/challenge`, { version: 3, befehl: 'npm run deploy' }],
      ['POST', `/api/ticket/${id}/freigabe`, { vorgang: 'v1', antwort: { id: 'k' } }],
      ['POST', `/api/ticket/${id}/ablehnung`, { grund: 'Nicht jetzt' }],
      ['POST', `/api/ticket/${id}/zurueckziehen`, {}],
    ]);
    assert.ok(aufrufe.every((x) => x.kopf['Content-Type'] === 'application/json'));
    assert.deepEqual(Object.keys(C.schreiben).sort(), ['antwort', 'auftrag', 'erneut', 'sprache', 'ticketAblehnung', 'ticketChallenge', 'ticketFreigabe', 'ticketZurueck']);
    antwort = { status: 409, json: { fehler: 'frage_geaendert', eintrag: { id } } };
    const f = await C.schreiben.antwort(id, { option: null, text: 'x', version: 1, frage_pruefwert: 'd'.repeat(64) }).catch((e) => e);
    assert.ok(f instanceof C.ApiFehler);
    assert.deepEqual(W.sendeErgebnis(f), { art: 'geaendert', eintrag: { id }, text: 'Die Frage wurde inzwischen geändert. Bitte lies sie neu.' });
  } finally { globalThis.fetch = alt; }
});

test('Passkey für das Ticket: Abbruch am Gerät wird zu ApiFehler 400 passkey_abgebrochen', async () => {
  const P = await import('../web/src/api/passkey.ts');
  const vorher = { pkc: globalThis.PublicKeyCredential, cred: Object.getOwnPropertyDescriptor(globalThis.navigator, 'credentials') };
  globalThis.PublicKeyCredential = function PublicKeyCredential() {};
  let fehler = new DOMException('Der Nutzer hat abgebrochen', 'NotAllowedError');
  Object.defineProperty(globalThis.navigator, 'credentials', { configurable: true, value: { get: async () => { throw fehler; } } });
  const optionen = { challenge: 'YWJj', rpId: 'cockpit.test.example', allowCredentials: [], userVerification: 'required', timeout: 60000 };
  try {
    const e = await P.unterschreibeTicket(optionen).catch((x) => x);
    assert.ok(e instanceof C.ApiFehler, String(e));
    assert.deepEqual([e.status, e.code], [400, 'passkey_abgebrochen']);
    fehler = new DOMException('kaputt', 'UnknownError');
    const s = await P.unterschreibeTicket(optionen).catch((x) => x);
    assert.ok(!(s instanceof C.ApiFehler && s.code === 'passkey_abgebrochen'), 'andere Fehler bleiben, wie sie sind');
  } finally {
    if (vorher.pkc === undefined) delete globalThis.PublicKeyCredential; else globalThis.PublicKeyCredential = vorher.pkc;
    if (vorher.cred) Object.defineProperty(globalThis.navigator, 'credentials', vorher.cred); else delete globalThis.navigator.credentials;
  }
});

test('Stile: arbeiten.css lädt zuletzt (0.5.0: danach nur laeuft.css, D1l SPEC 12.1); Ticket-Tokens hell in beiden Blöcken der Token-Schicht, dunkel in arbeiten.css', () => {
  const index = fs.readFileSync(path.join(WEB, 'src/styles/index.css'), 'utf8');
  const importe = [...index.matchAll(/@import '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(importe.slice(-2), ['./arbeiten.css', './laeuft.css']);
  const css = fs.readFileSync(path.join(WEB, 'src/styles/arbeiten.css'), 'utf8');
  assert.ok(!/data-theme|prefers-color-scheme/.test(css), 'arbeiten.css kennt keine Stimmung, nur Tokens');
  for (const t of ['--tk-flaeche', '--tk-rand', '--tk-schatten']) assert.match(css, new RegExp(`:root \\{[^}]*${t}:`));
  const hell = fs.readFileSync(path.join(WEB, 'src/styles/stimmung-hell.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const bloecke = [...hell.matchAll(/:root\[data-theme='(hell|system)'\]\s*\{([^}]*)\}/g)];
  for (const b of bloecke.slice(0, 2)) for (const t of ['--tk-flaeche', '--tk-rand', '--tk-schatten']) assert.ok(b[2].includes(t + ':'), `${b[1]}: ${t}`);
  const icon = fs.readFileSync(path.join(WEB, 'src/components/Icon.tsx'), 'utf8');
  for (const n of ['plus', 'send', 'stop', 'ticket', 'faceid', 'server', 'retry', 'reply', 'lock', 'clock']) assert.match(icon, new RegExp(`^\\s+${n}: '`, 'm'), n);
  assert.match(fs.readFileSync(path.join(WEB, 'src/app/App.tsx'), 'utf8'), /<ZustellWache \/>/);
});

// ---------- Aufgabe 10: Antworten in der Inbox, Segment „Aufträge“, Ergebnis ↔ Auftrag ----------

test('Inbox-Gruppen: Aufträge nur unter „Aufträge“, Zahl = laufende', () => {
  const alle = [frage('f1'), { ...freigabe('t1'), ticket: ticketOffen }, auftrag('a1'), auftrag('a2', { status: 'erledigt' }), frage('f2', { status: 'beantwortet' }), frage('e1', { status: 'zurueckgezogen' })];
  assert.deepEqual(['offen', 'auftraege', 'beantwortet', 'erledigt'].map((g) => alle.filter((e) => W.inGruppe(e, g)).map((e) => e.id)),
    [['f1', 't1'], ['a1', 'a2'], ['f2'], ['e1']]);
  assert.equal(W.laufendeAuftraege(alle), 1);
});
test('Inbox-Detail: Antwortfeld nur über kannAntworten und Schreibrecht; Ticket über die Ticket-Karte (F12)', () => {
  const s = fs.readFileSync(path.join(WEB, 'src/views/Inbox.tsx'), 'utf8');
  assert.match(s, /kannAntworten\(e\)\s*&&\s*darf\s*\?\s*<AntwortFeld/);
  assert.match(s, /<OptionenLesen/);
  assert.match(s, /<NurLesen/);
});
test('Antwortfeld: echte Radios in radiogroup, nichts vorgewählt, Senden nur während der Sendung gesperrt', () => {
  const s = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Antwort.tsx'), 'utf8');
  assert.match(s, /type="radio"/); assert.match(s, /role="radiogroup"/);
  assert.ok(!/defaultChecked/.test(s));
  for (const m of s.matchAll(/(?<!aria-)disabled=\{([^}]*)\}/g)) assert.match(m[1], /sendet/, m[0]);
  assert.match(s, /sendeErgebnis\(/);
});

// Ergänzungen des Controllers (Aufgabe 10)
test('Inbox-Gruppen: Auftrag jeden Status nur unter „Aufträge“; Ergebnis und Info wie Fragen; unbekannte Gruppe leer', () => {
  const st = ['offen', 'beantwortet', 'erledigt', 'zurueckgezogen'];
  for (const s of st) assert.deepEqual(['offen', 'auftraege', 'beantwortet', 'erledigt'].filter((g) => W.inGruppe(auftrag('a', { status: s }), g)), ['auftraege'], s);
  assert.equal(W.inGruppe(frage('r1', { bezug: 'a1' }), 'offen'), true);
  assert.equal(W.inGruppe(info('i1'), 'offen'), true);
  assert.equal(W.inGruppe(frage('f1'), 'gibtsnicht'), false);
  assert.equal(W.laufendeAuftraege([auftrag('a1'), auftrag('a2', { status: 'beantwortet' }), auftrag('a3', { status: 'zurueckgezogen' }), frage('f1')]), 1);
});
test('Geänderte Frage (409 frage_geaendert): Entwurfstext bleibt, Wahl bleibt nur, wenn es die Option noch gibt', () => {
  const neu = frage('f1', { version: 3, optionen: [{ id: 'a', label: 'Variante A neu' }, { id: 'c', label: 'Variante C' }] });
  assert.deepEqual(W.nachGeaendert({ option: 'b', text: 'Ja, aber …' }, neu, frage('f1')), { option: null, text: 'Ja, aber …' });
  assert.deepEqual(W.nachGeaendert({ option: 'a', text: '' }, neu, frage('f1')), { option: null, text: '' }, 'Beschriftung der Option a geändert');
  assert.deepEqual(W.nachGeaendert({ option: 'a', text: '' }, neu, neu), { option: 'a', text: '' });
  assert.deepEqual(W.nachGeaendert({ option: null, text: 'Nur Text' }, info('i1'), info('i1')), { option: null, text: 'Nur Text' });
  assert.deepEqual(W.nachGeaendert({ option: 'a', text: 'x' }, info('i1'), frage('f1')), { option: null, text: 'x' });
});
test('Ohne Cockpit-Nachweis: Auftrag mit echt ≠ true, Antwort über Kanal cockpit mit antwort_echt = false', () => {
  assert.equal(W.auftragOhneNachweis(auftrag('a1', { echt: true })), false);
  assert.equal(W.auftragOhneNachweis(auftrag('a1', { echt: false })), true);
  assert.equal(W.auftragOhneNachweis(auftrag('a1')), true);
  assert.equal(W.auftragOhneNachweis(frage('f1')), false);
  const ant = (kanal) => ({ text: 'Ja', option: 'a', von: 'inhaber', kanal, zeit: vorStunden(0) });
  assert.equal(W.antwortOhneNachweis(frage('f1', { status: 'beantwortet', antwort: ant('cockpit'), antwort_echt: false })), true);
  assert.equal(W.antwortOhneNachweis(frage('f1', { status: 'beantwortet', antwort: ant('cockpit'), antwort_echt: true })), false);
  assert.equal(W.antwortOhneNachweis(frage('f1', { status: 'beantwortet', antwort: ant('app'), antwort_echt: false })), false);
  assert.equal(W.antwortOhneNachweis(frage('f1', { status: 'beantwortet', antwort: ant('cockpit') })), false, 'ohne Angabe des Servers kein Chip');
  assert.equal(W.antwortOhneNachweis(frage('f1')), false);
});
test('Antwortfeld sendet Version und Prüfwert der angezeigten Frage; geänderte Frage über nachGeaendert und Text aus sendeErgebnis', () => {
  const s = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Antwort.tsx'), 'utf8');
  assert.match(s, /schreiben\.antwort\([^)]*version:\s*\w+\.version,\s*frage_pruefwert:\s*\w+\.frage_pruefwert/);
  assert.match(s, /nachAblehnung\(sendeErgebnis\(/);
  assert.ok(!s.includes('Die Frage wurde inzwischen geändert'), 'Text nur in arbeiten.ts');
  assert.match(s, /Ohne Cockpit-Nachweis/); assert.ok(!s.includes('Nicht aus dem Cockpit'));
  const inbox = fs.readFileSync(path.join(WEB, 'src/views/Inbox.tsx'), 'utf8');
  assert.match(inbox, /inGruppe\(/); assert.match(inbox, /laufendeAuftraege\(/);
  assert.match(inbox, /Ohne Cockpit-Nachweis</); assert.ok(!inbox.includes('Nicht aus dem Cockpit'));
  assert.match(inbox, /<ErgebnisBezug/); assert.match(inbox, /<AuftragDetail/);
  assert.match(inbox, /'Zusammenfassung'/);
});
test('Abgelehnte Antwort: geänderte Frage oder überholte Version → neu lesen (Entwurf bleibt), schon beantwortet → vorhandene Antwort, sonst Fehlerzeile', () => {
  const alt = frage('f1', { version: 2 });
  const entwurf = { option: 'b', text: ' Bitte bis Freitag ' };
  const neu = frage('f1', { version: 3, optionen: [{ id: 'a', label: 'Variante A' }], frage_pruefwert: 'e'.repeat(64) });
  assert.deepEqual(W.nachAblehnung(W.sendeErgebnis({ status: 409, code: 'frage_geaendert', daten: { eintrag: neu } }), alt, entwurf),
    { art: 'neu_lesen', eintrag: neu, warnung: 'Die Frage wurde inzwischen geändert. Bitte lies sie neu.', entwurf: { option: null, text: ' Bitte bis Freitag ' } });
  // Versionskonflikt ohne Antwort (Server: 409 schon_beantwortet mit offenem Eintrag)
  assert.deepEqual(W.nachAblehnung(W.sendeErgebnis({ status: 409, code: 'schon_beantwortet', daten: { eintrag: neu } }), alt, entwurf),
    { art: 'neu_lesen', eintrag: neu, warnung: 'Der Eintrag wurde inzwischen geändert. Deine Antwort wurde nicht gesendet: „Variante B – Bitte bis Freitag“.', entwurf: { option: null, text: ' Bitte bis Freitag ' } });
  const zeit = '2026-11-15T13:57:00Z';
  const fertig = frage('f1', { version: 3, status: 'beantwortet', antwort: { text: 'Variante A', option: 'a', von: 'inhaber', kanal: 'app', zeit } });
  assert.deepEqual(W.nachAblehnung(W.sendeErgebnis({ status: 409, code: 'schon_beantwortet', daten: { eintrag: fertig } }), alt, { option: 'b', text: '' }),
    { art: 'beantwortet', eintrag: fertig, warnung: `Schon beantwortet, in der Claude-App um ${time(zeit)}. Deine Antwort wurde nicht gesendet: „Variante B“.` });
  assert.deepEqual(W.nachAblehnung(W.sendeErgebnis({ status: 422, code: 'geheimnis', daten: {} }), alt, entwurf), { art: 'fehler', fehler: W.fehlerText({ code: 'geheimnis' }) });
  assert.equal(W.entwurfText(alt, { option: null, text: '  ' }), '');
  assert.equal(W.entwurfText(alt, { option: 'a', text: 'Ja' }), 'Variante A – Ja');
});

// ---------- Fix-Runde 1 (Aufgabe 10) ----------
test('Geänderte Frage: Wahl bleibt nur, wenn Kennung, Beschriftung und Beschreibung der Option gleich sind', () => {
  const mit = (o) => frage('f1', { version: 3, optionen: [o, { id: 'b', label: 'Variante B' }] });
  const entwurf = { option: 'a', text: 'Ja' };
  const vorher = frage('f1');
  assert.deepEqual(W.nachGeaendert(entwurf, mit({ id: 'a', label: 'Variante A' }), vorher), { option: 'a', text: 'Ja' }, 'gleich');
  assert.deepEqual(W.nachGeaendert(entwurf, mit({ id: 'a', label: 'Nein, abbrechen' }), vorher), { option: null, text: 'Ja' }, 'Beschriftung geändert');
  assert.deepEqual(W.nachGeaendert(entwurf, mit({ id: 'a', label: 'Variante A', beschreibung: 'Jetzt mit Löschen' }), vorher), { option: null, text: 'Ja' }, 'Beschreibung neu');
  const alt = frage('f1', { optionen: [{ id: 'a', label: 'Variante A', beschreibung: 'Erst testen' }] });
  assert.deepEqual(W.nachGeaendert(entwurf, mit({ id: 'a', label: 'Variante A', beschreibung: 'Erst testen' }), alt), { option: 'a', text: 'Ja' }, 'beides gleich (mit Beschreibung)');
  assert.deepEqual(W.nachGeaendert(entwurf, mit({ id: 'a', label: 'Variante A', beschreibung: 'Sofort' }), alt), { option: null, text: 'Ja' }, 'Beschreibung geändert');
  // über nachAblehnung: alter Eintrag ist der Vergleich
  const neu = frage('f1', { version: 3, optionen: [{ id: 'a', label: 'Nein, abbrechen' }, { id: 'b', label: 'Variante B' }] });
  assert.equal(W.nachAblehnung(W.sendeErgebnis({ status: 409, code: 'frage_geaendert', daten: { eintrag: neu } }), frage('f1'), entwurf).entwurf.option, null);
  assert.equal(W.nachAblehnung(W.sendeErgebnis({ status: 409, code: 'frage_geaendert', daten: { eintrag: neu } }), frage('f1'), { option: 'b', text: '' }).entwurf.option, 'b');
});
test('Sprechen nur mit Mikrofon: Platzhalter und Hinweise nennen das Sprechen nur, wenn useSchreiben().sprache gilt', () => {
  for (const datei of ['Antwort.tsx', 'Auftrag.tsx']) {
    const s = fs.readFileSync(path.join(WEB, 'src/components/arbeiten', datei), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.match(s, /const \{[^}]*\bsprache\b[^}]*\} = useSchreiben\(\)/, datei);
    for (const m of s.matchAll(/'[^']*(sprechen|sprich)[^']*'/gi)) assert.match(s.slice(Math.max(0, m.index - 30), m.index), /sprache \? $/, `${datei}: ${m[0]} nur mit sprache`);
  }
  const a = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Antwort.tsx'), 'utf8');
  assert.ok(a.includes("sprache ? 'Kurz schreiben oder sprechen' : 'Kurz schreiben'") && a.includes("sprache ? 'Schreib oder sprich zuerst eine kurze Antwort.' : 'Schreib zuerst eine kurze Antwort.'"));
  const u = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Auftrag.tsx'), 'utf8');
  assert.ok(u.includes("sprache ? 'Kurz schreiben oder sprechen' : 'Kurz schreiben'") && u.includes("sprache ? 'Schreib oder sprich zuerst, was passieren soll.' : 'Schreib zuerst, was passieren soll.'"));
});

test('Aufnahme-Typ: iOS mp4 zuerst, sonst webm/opus, sonst null', () => {
  assert.equal(W.aufnahmeTyp((t) => t === 'audio/mp4'), 'audio/mp4');
  assert.equal(W.aufnahmeTyp((t) => t.startsWith('audio/webm')), 'audio/webm;codecs=opus');
  assert.equal(W.aufnahmeTyp(() => false), null);
  assert.equal(W.aufnahmeTyp((t) => { if (t === 'audio/mp4') throw new Error('x'); return t === 'audio/webm'; }), 'audio/webm');
});

test('Aufnahme: Zeit „0:07“ bzw. ab 1:45 „noch N s“, Pegel aus RMS, Text angehängt und gekürzt, Fehlertexte wörtlich (SPEC 5)', () => {
  assert.deepEqual(W.aufnahmeZeit(7), { text: '0:07', knapp: false });
  assert.deepEqual(W.aufnahmeZeit(104.9), { text: '1:44', knapp: false });
  assert.deepEqual(W.aufnahmeZeit(105), { text: 'noch 15 s', knapp: true });
  assert.deepEqual(W.aufnahmeZeit(130), { text: 'noch 0 s', knapp: true });
  assert.deepEqual([W.minSek(0), W.minSek(4.6), W.minSek(125)], ['0:00', '0:04', '2:05']);
  assert.equal(W.AUFNAHME_MAX_S, 120);
  assert.equal(W.AUFNAHME_MAX_BYTES, 5 * 1024 * 1024);
  assert.deepEqual([W.PEGEL_BALKEN, W.PEGEL_TAKT_MS], [28, 70]);
  assert.deepEqual([W.pegelAus(0), W.pegelAus(NaN), W.pegelAus(0.0001), W.pegelAus(0.04), W.pegelAus(1)], [0.04, 0.04, 0.04, 0.4, 1]);
  assert.equal(W.mitSprache('', ' Prüf bitte die Vorschau '), 'Prüf bitte die Vorschau');
  assert.equal(W.mitSprache('Ja, Variante A.  ', 'Und bitte größer.'), 'Ja, Variante A. Und bitte größer.');
  assert.equal(W.mitSprache('Ja', '  '), 'Ja');
  // Nie still gekürzt: der volle Text kommt ins Feld, das Feld zeigt „zu lang“, Senden erst nach dem Kürzen
  assert.equal(W.mitSprache('x'.repeat(590), 'y'.repeat(50)).length, 641);
  assert.equal(W.pruefeEingabe({ option: null, text: W.mitSprache('x'.repeat(590), 'y'.repeat(50)) }), 'zu_lang');
  assert.deepEqual(W.zeichenRest(100), null);
  assert.deepEqual(W.zeichenRest(501), { text: 'noch 99 Zeichen', knapp: false, zuLang: false });
  assert.deepEqual(W.zeichenRest(590), { text: 'noch 10 Zeichen', knapp: true, zuLang: false });
  assert.deepEqual(W.zeichenRest(600), { text: 'noch 0 Zeichen', knapp: true, zuLang: false });
  assert.deepEqual(W.zeichenRest(641), { text: '41 Zeichen zu viel – bitte kürzen', knapp: true, zuLang: true });
  assert.equal(W.AUFNAHME_FEHLER.erlaubnis, 'Mikrofon nicht erlaubt. Erlaube es in den Einstellungen deines Geräts für diese Seite, oder tippe den Text.');
  assert.equal(W.AUFNAHME_FEHLER.leer, 'Nichts verstanden. Bitte noch einmal und etwas näher am Mikrofon sprechen.');
  assert.equal(W.AUFNAHME_FEHLER.umwandeln, 'Umwandeln hat nicht geklappt. Der Ton ist gelöscht. Bitte noch einmal aufnehmen oder tippen.');
});

test('Aufnahme-Fehler: klare Texte je Ursache (Erlaubnis, kein Mikrofon, belegt, Browser, unterbrochen, zu oft, Umwandeln)', () => {
  const F = W.AUFNAHME_FEHLER;
  assert.equal(W.aufnahmeFehlerVon('NotAllowedError'), F.erlaubnis);
  assert.equal(W.aufnahmeFehlerVon('SecurityError'), F.erlaubnis);
  assert.equal(W.aufnahmeFehlerVon('NotFoundError'), 'Kein Mikrofon gefunden. Schließ eines an oder tippe den Text.');
  assert.equal(W.aufnahmeFehlerVon('OverconstrainedError'), F.kein_mikrofon);
  assert.equal(W.aufnahmeFehlerVon('NotReadableError'), 'Das Mikrofon ist gerade belegt oder gestört. Bitte noch einmal versuchen oder tippen.');
  assert.equal(W.aufnahmeFehlerVon('AbortError'), F.belegt);
  assert.equal(W.aufnahmeFehlerVon('fehlt'), 'Dieser Browser kann hier keinen Ton aufnehmen. Bitte tippe den Text.');
  assert.equal(W.aufnahmeFehlerVon('irgendwas'), F.erlaubnis);
  assert.equal(F.unterbrochen, 'Die Aufnahme wurde unterbrochen. Der Ton ist gelöscht. Bitte noch einmal aufnehmen oder tippen.');
  assert.equal(W.umwandelnFehlerVon({ status: 429, code: 'zu_oft' }), 'Es läuft noch eine Umwandlung oder es waren zu viele Aufnahmen. Bitte kurz warten und noch einmal aufnehmen.');
  assert.equal(W.umwandelnFehlerVon({ status: 500, code: 'umwandeln' }), F.umwandeln);
  assert.equal(W.umwandelnFehlerVon(new TypeError('Failed to fetch')), F.umwandeln);
});

test('Senden ist während Aufnahme und Umwandeln gesperrt; Aufnahme, die von selbst endet, geht in einen klaren Zustand zurück', () => {
  const basis = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/basis.tsx'), 'utf8');
  assert.match(basis, /useEffect\(\(\) => \{ onAufnahme\?\.\(leiste\); \}, \[leiste, onAufnahme\]\);/);
  for (const [datei, n] of [['Antwort.tsx', 1], ['Auftrag.tsx', 1], ['Ticket.tsx', 1]]) {
    const s = fs.readFileSync(path.join(WEB, 'src/components/arbeiten', datei), 'utf8');
    assert.equal((s.match(/onAufnahme=\{aufnahmeAn\}/g) || []).length, n, datei);
    // Abschluss 5 (S4): der Tipp kommt an, wird abgewiesen und zeigt „Erst die Aufnahme beenden.“ (sperrZeile)
    assert.match(s, /if \(aufnahme\) \{ setAufnahmeTipp\(true\); return; \}/, datei);
    assert.match(s, /aufnahmeTipp: aufnahme && aufnahmeTipp/, datei);
    assert.match(s, /aria-disabled=\{[^}]*aufnahme[^}]*\}/, datei);
  }
  const sp = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Sprache.tsx'), 'utf8');
  assert.match(sp, /\.onended = unterbrochen/);
  assert.match(sp, /rec\.onstop = unterbrochen/);
  assert.match(sp, /rec\.onerror = unterbrochen/);
  assert.match(sp, /setFehler\(AUFNAHME_FEHLER\.unterbrochen\)/);
  assert.match(sp, /umwandelnFehlerVon\(e\)/);
  assert.match(sp, /aufnahmeFehlerVon\(/);
});

test('Schreib-Client: Sprache schickt den Ton roh mit seinem eigenen Inhaltstyp', async () => {
  const alt = globalThis.fetch; let a = null;
  globalThis.fetch = async (pfad, o) => { a = { pfad, o }; return new Response(JSON.stringify({ text: 'Hallo', dauer_ms: 900 }), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
  try {
    const ton = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm;codecs=opus' });
    assert.deepEqual(await C.schreiben.sprache(ton), { text: 'Hallo', dauer_ms: 900 });
    assert.deepEqual([a.pfad, a.o.method, a.o.headers['Content-Type'], a.o.body], ['/api/sprache', 'POST', 'audio/webm;codecs=opus', ton]);
    globalThis.fetch = async () => new Response(JSON.stringify({ fehler: 'umwandeln' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    const f = await C.schreiben.sprache(ton).catch((e) => e);
    assert.ok(f instanceof C.ApiFehler && f.code === 'umwandeln');
  } finally { globalThis.fetch = alt; }
});

// ---------- Aufgabe 11: „+“ Aufgabe, „Als Nächstes“, Projekt ----------
test('Als Nächstes: Ticket vorn, gehaltene Karte bleibt bis „Weiter“, Aufträge nie', () => {
  const k = kernMit([frage('f1', { frist: vorStunden(2) }), { ...freigabe('t1'), ticket: ticketOffen }, frage('f2'), auftrag('a1')]);
  assert.equal(W.naechsteKarte(k, null).id, 't1');
  const k2 = kernMit(k.inbox.map((e) => (e.id === 't1' ? { ...e, status: 'beantwortet' } : e)));
  assert.equal(W.naechsteKarte(k2, 't1').id, 't1');
  assert.equal(W.weitereAnzahl(k2, 't1'), 2);
  assert.equal(W.naechsteKarte(k2, null).id, 'f1');
  assert.equal(W.naechsteKarte(kernMit([auftrag('a1')]), null), null);
});
test('K-H2 im Code: ProjektKopf übergibt das eigene Projekt als Ziel; alle Wege zu „+“ über auftragZiel; Taste A nur mit Schreibrecht', () => {
  const s = fs.readFileSync(path.join(WEB, 'src/components/ProjektSheet.tsx'), 'utf8');
  assert.match(s, /<PlusKnopf[^>]*ziel=\{p\.slug\}[^>]*art="projekt"/);
  for (const f of ['views/Heute.tsx', 'components/ProjektSheet.tsx', 'components/arbeiten/Auftrag.tsx', 'orbit/Stage.tsx', 'orbit/orbit3d/Orbit3D.tsx'])
    for (const m of fs.readFileSync(path.join(WEB, 'src', f), 'utf8').matchAll(/auftragAn\(([^)]*)\)/g)) assert.match(m[1], /^auftragZiel\(|^ziel$/, `${f}: ${m[0]}`);
  assert.match(fs.readFileSync(path.join(WEB, 'src/views/Heute.tsx'), 'utf8'), /darf\s*&&[^;\n]*key === 'a'|key === 'a'[^;\n]*&&\s*darf/);
});
test('F12: Heute und ProjektArbeit zeigen das Antwortfeld nur über kannAntworten', () => {
  for (const f of ['views/Heute.tsx', 'components/arbeiten/ProjektArbeit.tsx'])
    assert.match(fs.readFileSync(path.join(WEB, 'src', f), 'utf8'), /kannAntworten\(/, f);
});
test('Projekt: Zähler „warten auf dich“ nur über wartet – ein offener Auftrag oder eine Info erhöht ihn nicht; gehaltene Karte nur aus diesem Projekt', () => {
  const k = kernMit([frage('f1'), auftrag('a1'), info('i1'), frage('b1', { projekt: 'beta' }), { ...frage('f2'), status: 'beantwortet' }]);
  assert.deepEqual(A.offenFuer(k, 'alpha').map((e) => e.id), ['f1']);
  assert.equal(W.naechsteKarte(k, null, 'alpha').id, 'f1');
  assert.equal(W.weitereAnzahl(k, null, 'alpha'), 0);
  assert.equal(W.naechsteKarte(k, 'f2', 'alpha').id, 'f2', 'gehaltene, inzwischen beantwortete Karte bleibt');
  assert.equal(W.weitereAnzahl(k, 'f2', 'alpha'), 1);
  assert.equal(W.naechsteKarte(k, 'b1', 'alpha').id, 'f1', 'Karte eines anderen Projekts wird nicht gehalten');
  assert.equal(W.naechsteKarte(k, 'a1', 'alpha').id, 'f1', 'ein Auftrag wird nie gehalten');
  assert.equal(W.naechsteKarte(k, 'weg', null).id, 'f1', 'verschwundene Karte: zurück zur ersten wartenden');
  assert.equal(W.naechsteKarte(kernMit([auftrag('a1'), info('i1')]), null, 'alpha'), null);
  // ProjektArbeit ersetzt den Hinweis „N Fragen warten“ der Fokus-Ebene, gezählt wird über offenFuer (wartet) bzw. naechsteKarte
  const fk = fs.readFileSync(path.join(WEB, 'src/components/FokusKarte.tsx'), 'utf8');
  assert.doesNotMatch(fk, /Fragen warten|fokus__offen|e\.art !== 'info'/);
  assert.match(fk, /<ProjektArbeit slug=\{p\.slug\}/);
  const pa = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/ProjektArbeit.tsx'), 'utf8');
  assert.match(pa, /offenFuer\(k, slug\)/); assert.match(pa, /naechsteKarte\(k, halt, slug\)/);
  assert.match(fs.readFileSync(path.join(WEB, 'src/components/ProjektSheet.tsx'), 'utf8'), /<ProjektArbeit slug=\{p\.slug\} mitAuftrag \/>/);
});
test('Stile ohne tote Klasse fokus__offen (Fix-Welle 12): keine Regel in den Stildateien, keine Verwendung in TSX', () => {
  const stile = path.join(WEB, 'src/styles');
  for (const f of fs.readdirSync(stile).filter((n) => n.endsWith('.css'))) {
    assert.ok(!fs.readFileSync(path.join(stile, f), 'utf8').includes('fokus__offen'), `${f} enthält noch fokus__offen`);
  }
});
test('Auftrag an ein gesperrtes oder unbekanntes Ziel (400 ziel): eigener Text, kein „Erneut senden“', () => {
  const f = W.fehlerText({ status: 400, code: 'ziel' });
  assert.equal(f.text, 'Nicht gesendet: An dieses Ziel kann das Cockpit keine Aufträge schicken. Dein Text ist noch da.');
  assert.equal(W.nochmalMoeglich(f), false);
});
test('Nur lesen: kein „+“, keine Taste A, Kapsel „Nur lesen“; Mikrofon und „sprechen“ nur über useSchreiben().sprache', () => {
  const au = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Auftrag.tsx'), 'utf8');
  assert.match(au, /export function PlusKnopf[\s\S]*?if \(!darf\) return null;/, 'PlusKnopf ohne Schreibrecht: nichts');
  // Das Mikrofon kommt allein aus KurzFeld (dort an useSchreiben().sprache gebunden); die Eingabe schaltet es nicht selbst ein
  assert.ok(!/mitMic|kfeld__mic|useAufnahme/.test(au), 'kein eigenes Mikrofon im Auftrag');
  const h = fs.readFileSync(path.join(WEB, 'src/views/Heute.tsx'), 'utf8');
  assert.match(h, /\{!darf && <span className="kopf__lesen"><Icon name="lock" size=\{13\} \/>Nur lesen<\/span>\}/);
  const o3 = fs.readFileSync(path.join(WEB, 'src/orbit/orbit3d/Orbit3D.tsx'), 'utf8');
  assert.match(o3, /querySelector\('\.o3hq'\)/, 'die HQ-Kapsel mit „+“ ist Hindernis für die Etiketten');
  assert.match(o3, /<PlusKnopf art="hq"/);
  assert.match(fs.readFileSync(path.join(WEB, 'src/orbit/Stage.tsx'), 'utf8'), /darf && <div className="core-plus-box"><PlusKnopf art="hq" className="core-plus" \/><\/div>/);
});

// ---------- Fix-Runde 1 (Aufgabe 11) ----------
test('Auftrag-Ruf: nur ein neues „+“ öffnet; „Heute“ startet mit dem aktuellen Zähler (kein Wiederöffnen beim Zurückkommen)', () => {
  assert.equal(W.auftragRufStart(null), 0);
  assert.equal(W.auftragRufStart({ ziel: 'hq', n: 4 }), 4);
  assert.equal(W.auftragRufNeu({ ziel: 'hq', n: 4 }, W.auftragRufStart({ ziel: 'hq', n: 4 })), false, 'zurück auf „Heute“: nichts öffnet sich');
  assert.equal(W.auftragRufNeu({ ziel: 'hq', n: 5 }, 4), true);
  assert.equal(W.auftragRufNeu(null, 4), false);
  const h = fs.readFileSync(path.join(WEB, 'src/views/Heute.tsx'), 'utf8');
  assert.match(h, /useRef\(W?\.?auftragRufStart\(auftrag\)\)|useRef\(auftragRufStart\(auftrag\)\)/);
  assert.match(h, /auftragRufNeu\(auftrag, auftragN\.current\)/);
});
test('Entwurf je Ziel: holen, setzen, leeren; erneutes „+“ mountet die Eingabe nicht neu; Schließen des Orts behält den Entwurf', () => {
  let m = new Map();
  assert.equal(W.entwurfVon(m, 'hq'), '');
  m = W.mitEntwurf(m, 'hq', 'Prüf die Sicherung');
  const m2 = W.mitEntwurf(m, 'alpha', 'Spam prüfen');
  assert.equal(W.entwurfVon(m2, 'hq'), 'Prüf die Sicherung');
  assert.equal(W.entwurfVon(m2, 'alpha'), 'Spam prüfen');
  assert.equal(W.entwurfVon(m, 'alpha'), '', 'unveränderlich: alte Map bleibt');
  const leer = W.mitEntwurf(m2, 'hq', '');
  assert.equal(leer.has('hq'), false, 'leerer Text löscht den Eintrag');
  assert.equal(W.entwurfVon(leer, 'alpha'), 'Spam prüfen');
  assert.equal(W.mitEntwurf(m2, 'hq', 'Prüf die Sicherung'), m2, 'gleicher Text: dieselbe Map (kein neues Rendern)');
  for (const f of ['views/Heute.tsx', 'components/arbeiten/ProjektArbeit.tsx'])
    assert.doesNotMatch(fs.readFileSync(path.join(WEB, 'src', f), 'utf8'), /<AuftragFeld[^>]*key=/, f + ': kein Remount per key');
  const au = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Auftrag.tsx'), 'utf8');
  assert.match(au, /useState\(\(\) => leseEntwurf\(ziel\)\)/); assert.match(au, /setzeEntwurf\(ziel, ''\)/);
  assert.match(fs.readFileSync(path.join(WEB, 'src/app/AppContext.tsx'), 'utf8'), /entwurfVon\(entwuerfe\.current, ziel\)/);
  const pa = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/ProjektArbeit.tsx'), 'utf8');
  assert.match(pa, /useEffect\(\(\) => \(\) => \{[^}]*schliesseAuftrag/, 'Blatt zu, Projektwechsel, Fokus-Ebene verlassen: Eingabe zu, Entwurf bleibt');
  assert.match(fs.readFileSync(path.join(WEB, 'src/views/Heute.tsx'), 'utf8'), /useEffect\(\(\) => \(\) => schliesseAuftrag\(\), \[schliesseAuftrag\]\)/);
});
test('Ersatzfeld: fokussierbar für den iOS-Kniff, aber nicht zugleich aria-hidden', () => {
  const au = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Auftrag.tsx'), 'utf8');
  const feld = /<input id=\{ERSATZ_ID\}[^>]*\/>/.exec(au)[0];
  assert.doesNotMatch(feld, /aria-hidden/); assert.match(feld, /tabIndex=\{-1\}/); assert.match(feld, /aria-label="/);
});

// ---------- Aufgabe 12: Ticket-Karte ----------
test('Ticket-Texte als reine Funktionen (F10)', () => {
  assert.deepEqual(W.ticketKurzAngaben({ aktion: 'push', angaben: [{ k: 'Commit', v: 'abc123', mono: true }, { k: 'Umfang', v: '3 Dateien' }] }),
    [{ k: 'Aktion', v: 'Push' }, { k: 'Commit', v: 'abc123', mono: true }]);
  const Z = '2026-11-15T14:01:00Z';
  assert.equal(W.ticketEndText({ zustand: 'ausgefuehrt', verbraucht: Z }), `Ausgeführt um ${time(Z)}. Das Ticket ist verbraucht und gilt nicht noch einmal.`);
  assert.equal(W.ticketEndText({ zustand: 'abgelaufen', gueltig_bis: Z }), `Abgelaufen um ${time(Z)}, nicht ausgeführt. Braucht der Agent die Aktion noch, fragt er neu.`);
  assert.equal(W.ticketEndText({ zustand: 'abgelehnt', abgelehnt: Z, grund: 'Erst nach dem Test' }), `Abgelehnt um ${time(Z)}. Grund: Erst nach dem Test`);
  assert.equal(W.ticketEndText({ zustand: 'abgelehnt', abgelehnt: Z, grund: '' }), `Abgelehnt um ${time(Z)}. Ohne Grund.`);
  assert.equal(W.ticketEndText({ zustand: 'abgelehnt', zurueckgezogen: true, abgelehnt: Z }), `Zurückgezogen um ${time(Z)}, bevor es benutzt wurde.`);
  assert.equal(W.ticketEndText({ zustand: 'offen' }), null);
});
test('Ticket-Karte: echte Freigabe, keine Simulation; überall statt der Lese-Anzeige', () => {
  const s = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Ticket.tsx'), 'utf8');
  for (const t of ['Face ID abgebrochen. Nichts wurde freigegeben.', 'Genauer Befehl, den die Wache prüft', 'Nach der Freigabe lässt die Wache genau diesen Befehl einmal durch, höchstens 30 Minuten lang.']) assert.ok(s.includes(t), t);
  assert.ok(!/faceid-sim|setTimeout\([^)]*passkey/i.test(s));
  assert.match(s, /unterschreibeTicket\(/); assert.match(s, /ticketKurzAngaben\(/);
  for (const f of ['views/Inbox.tsx', 'views/Heute.tsx', 'components/arbeiten/ProjektArbeit.tsx'])
    assert.match(fs.readFileSync(path.join(WEB, 'src', f), 'utf8'), /\.ticket\s*\?\s*\(?\s*<TicketKarte/, f);
});

// Ergänzungen des Controllers (Aufgabe 12)
test('Ticket-Angaben: Aktion aus `aktion`, Projekt nur aus dem Eintrag (nie aus den Angaben des Agenten); kurz ohne Commit nur Aktion', () => {
  const t = { aktion: 'deploy', angaben: [{ k: 'Projekt', v: 'Falsches Projekt' }, { k: 'Aktion', v: 'Push' }, { k: 'Commit', v: 'abc123', mono: true }, { k: 'Umfang', v: '3 Dateien' }] };
  assert.deepEqual(W.ticketAngaben(t), [{ k: 'Aktion', v: 'Deploy' }, { k: 'Commit', v: 'abc123', mono: true }, { k: 'Umfang', v: '3 Dateien' }]);
  assert.deepEqual(W.ticketKurzAngaben(t), [{ k: 'Aktion', v: 'Deploy' }, { k: 'Commit', v: 'abc123', mono: true }]);
  assert.deepEqual(W.ticketKurzAngaben({ aktion: 'merge', angaben: [] }), [{ k: 'Aktion', v: 'Merge' }]);
  assert.equal(W.ticketAktion('push'), 'Push');
});
test('Ticket: Gültig-Zeile, Restzeit und Balken aus den Werten des Servers (F16); Ende fett getrennt; Stand unbekannt', () => {
  const bis = '2026-11-15T14:27:00Z';
  assert.equal(W.ticketGueltig(ticket('offen', { gueltig_min: 30 })), '30 min ab deiner Freigabe, genau einmal');
  assert.equal(W.ticketGueltig(ticket('offen', { gueltig_min: 45 })), '45 min ab deiner Freigabe, genau einmal', 'Wert vom Server, nicht fest');
  assert.equal(W.ticketGueltig(ticket('freigegeben', { gueltig_bis: bis })), `bis ${time(bis)}, genau einmal`);
  for (const z of ['ausgefuehrt', 'abgelaufen', 'abgelehnt', 'unbekannt']) assert.equal(W.ticketGueltig(ticket(z)), null, z);
  const j = Date.parse(bis);
  assert.deepEqual(W.ticketRest(ticket('freigegeben', { gueltig_bis: bis }), j - 28 * 60000 - 10000), { min: 29, anteil: 29 / 30 });
  assert.deepEqual(W.ticketRest(ticket('freigegeben', { gueltig_bis: bis }), j - 60 * 60000), { min: 60, anteil: 1 }, 'Balken höchstens voll');
  assert.deepEqual(W.ticketRest(ticket('freigegeben', { gueltig_bis: bis }), j + 60000), { min: 0, anteil: 0 });
  assert.deepEqual(W.ticketRest(ticket('freigegeben', { gueltig_bis: null }), j), { min: 0, anteil: 0 });
  assert.deepEqual(W.ticketEnde({ zustand: 'abgelehnt', abgelehnt: bis, grund: 'Erst testen' }), { haupt: `Abgelehnt um ${time(bis)}.`, zusatz: 'Grund: Erst testen' });
  assert.deepEqual(W.ticketEnde({ zustand: 'ausgefuehrt', verbraucht: null }), { haupt: 'Ausgeführt.', zusatz: 'Das Ticket ist verbraucht und gilt nicht noch einmal.' });
  assert.deepEqual(W.ticketEnde({ zustand: 'unbekannt' }), { haupt: 'Stand nur im Tailnet prüfbar.', zusatz: 'Diese Adresse kann die Freigabe nicht prüfen.' });
  assert.equal(W.ticketEnde({ zustand: 'freigegeben' }), null);
});
test('Ticket: Folgen eines Fehlers je Weg – Abbruch am Gerät, geänderter Befehl (neu prüfen, kein neuer Versuch), schon benutzt, anderer Stand, Fehler', () => {
  const t = { ...freigabe('t1', { version: 4 }), ticket: ticket('offen', { befehl: 'npm run deploy -- --neu' }) };
  const fehler409 = (code) => ({ status: 409, code, daten: { eintrag: t } });
  assert.deepEqual(W.nachTicketFehler({ status: 400, code: 'passkey_abgebrochen', daten: {} }, 'freigabe', 'Face ID'), { art: 'abgebrochen' });
  assert.deepEqual(W.nachTicketFehler(fehler409('ticket_geaendert'), 'freigabe', 'Face ID'),
    { art: 'stand', eintrag: t, hinweis: 'Das Ticket wurde inzwischen geändert. Bitte lies es neu. Nichts wurde freigegeben.', pruefen: true });
  assert.deepEqual(W.nachTicketFehler(fehler409('schon_verbraucht'), 'freigabe', 'Face ID'), { art: 'stand', eintrag: t, hinweis: 'Das Ticket wurde schon benutzt. Nichts wurde freigegeben.', pruefen: false });
  assert.deepEqual(W.nachTicketFehler(fehler409('schon_verbraucht'), 'ablehnung', 'Face ID'), { art: 'stand', eintrag: t, hinweis: 'Das Ticket wurde schon benutzt. Ablehnen geht nicht mehr.', pruefen: false });
  assert.deepEqual(W.nachTicketFehler(fehler409('schon_verbraucht'), 'zurueckziehen', 'Face ID'), { art: 'stand', eintrag: t, hinweis: 'Das Ticket wurde schon benutzt. Zurückziehen geht nicht mehr.', pruefen: false });
  for (const c of ['schon_beantwortet', 'nicht_freigegeben'])
    assert.deepEqual(W.nachTicketFehler(fehler409(c), 'zurueckziehen', 'Face ID'), { art: 'stand', eintrag: t, hinweis: 'Das Ticket hat inzwischen einen anderen Stand. Nichts wurde geändert.', pruefen: false }, c);
  assert.deepEqual(W.nachTicketFehler({ status: 403, code: 'passkey', daten: {} }, 'freigabe', 'Touch ID'),
    { art: 'fehler', fehler: { art: 'passkey', text: 'Die Bestätigung mit Touch ID hat nicht geklappt. Nichts wurde freigegeben.' } });
  assert.deepEqual(W.nachTicketFehler(new TypeError('fetch'), 'freigabe', 'Face ID'), { art: 'fehler', fehler: { art: 'netz', text: 'Keine Verbindung zum Cockpit. Nichts wurde freigegeben.' } });
  assert.deepEqual(W.nachTicketFehler(new TypeError('fetch'), 'zurueckziehen', 'Face ID'), { art: 'fehler', fehler: { art: 'netz', text: 'Keine Verbindung zum Cockpit. Das Ticket gilt weiter.' } });
  assert.deepEqual(W.nachTicketFehler({ status: 500, code: 'http_500', daten: {} }, 'zurueckziehen', 'Face ID'), { art: 'fehler', fehler: { art: 'sonst', text: 'Das Cockpit hat die Anfrage nicht angenommen. Das Ticket gilt weiter.' } });
  assert.deepEqual(W.nachTicketFehler({ status: 409, code: 'schon_verbraucht', daten: {} }, 'freigabe', 'Face ID').art, 'fehler', '409 ohne Eintrag: Fehlerzeile');
  // Fehler am Gerät, der kein Abbruch ist (kein Status vom Server): Bestätigung hat nicht geklappt
  assert.deepEqual(W.nachTicketFehler(new Error('WebAuthn is not supported in this browser'), 'freigabe', 'Passkey'),
    { art: 'fehler', fehler: { art: 'passkey', text: 'Die Bestätigung mit Passkey hat nicht geklappt. Nichts wurde freigegeben.' } });
  assert.deepEqual(W.nachTicketFehler({ status: 422, code: 'geheimnis', daten: {} }, 'ablehnung', 'Face ID'), { art: 'fehler', fehler: W.fehlerText({ code: 'geheimnis' }) });
  assert.deepEqual(W.nachTicketFehler({ status: 429, code: 'zu_oft', daten: {} }, 'ablehnung', 'Face ID'), { art: 'fehler', fehler: W.fehlerText({ code: 'zu_oft' }) });
});
test('Ticket-Karte: Challenge mit Version und Befehl der angezeigten Karte, Knopf nach Gerät, kein Nachbau des Systemdialogs, Takt 15 s', () => {
  const s = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Ticket.tsx'), 'utf8');
  assert.match(s, /schreiben\.ticketChallenge\(e\.id, \{ version: e\.version, befehl: t\.befehl \}\)/);
  assert.match(s, /schreiben\.ticketFreigabe\(e\.id, \{ vorgang: \w+\.vorgang, antwort \}\)/);
  assert.match(s, /nachTicketFehler\(/); assert.match(s, /passkeyName\(navigator\.userAgent, navigator\.maxTouchPoints\)/);
  assert.match(s, /Freigeben \(\{\w+\}\)/);
  assert.match(s, /15000|15_000/);
  assert.ok(!/navigator\.credentials|role="dialog"|aria-modal/.test(s), 'Systemdialog kommt vom Gerät');
  assert.ok(!/Date\.parse\([^)]*gueltig_bis|\* 60000|GUELTIG/.test(s), 'keine Zeit-/Gültigkeitswerte in der Karte (F16)');
  assert.match(s, /<NurLesen was="Freigeben"/);
  const ui = fs.readFileSync(path.join(WEB, 'src/components/ui.tsx'), 'utf8');
  assert.match(ui, /row__mark--ticket/);
  assert.match(fs.readFileSync(path.join(WEB, 'src/styles/arbeiten.css'), 'utf8'), /\.row__mark--ticket\s*\{[^}]*border-radius:\s*12px/);
});

// ---------- Aufgabe 12, Fix-Runde 1 ----------
test('Ticket geändert? Befehl, Aktion, Projekt oder Angaben – nicht Version, Titel oder Zustand', () => {
  const alt = { ...freigabe('t1', { version: 2 }), ticket: ticket('offen', { aktion: 'push', befehl: 'git push origin main', angaben: [{ k: 'Commit', v: 'abc123', mono: true }] }) };
  const mit = (x, e = {}) => ({ ...alt, ...e, ticket: { ...alt.ticket, ...x } });
  assert.equal(W.ticketGeaendert(alt, mit({}, { version: 3, titel: 'Neu', aktualisiert: vorStunden(0) })), false, 'nur Version und Titel');
  assert.equal(W.ticketGeaendert(alt, mit({ zustand: 'freigegeben' })), false, 'Zustand ist kein neuer Inhalt');
  assert.equal(W.ticketGeaendert(alt, mit({ befehl: 'git push --force origin main' })), true, 'Befehl');
  assert.equal(W.ticketGeaendert(alt, mit({ aktion: 'merge' })), true, 'Aktion');
  assert.equal(W.ticketGeaendert(alt, mit({}, { projekt: 'beta' })), true, 'Projekt');
  assert.equal(W.ticketGeaendert(alt, mit({ angaben: [{ k: 'Commit', v: 'def456', mono: true }] })), true, 'Wert einer Angabe');
  assert.equal(W.ticketGeaendert(alt, mit({ angaben: [{ k: 'Commit', v: 'abc123' }] })), true, 'Mono');
  assert.equal(W.ticketGeaendert(alt, mit({ angaben: [{ k: 'Commit', v: 'abc123', mono: true }, { k: 'Umfang', v: '1 Datei' }] })), true, 'neue Angabe');
  assert.equal(W.ticketGeaendert(alt, mit({ angaben: [{ k: 'Commit', v: 'abc123', mono: true }] })), false, 'gleiche Angaben als neue Objekte');
  assert.equal(W.ticketGeaendert(frage('f1'), frage('f1', { version: 5 })), false, 'ohne Ticket');
  assert.equal(W.ticketGeaendert(freigabe('t1'), alt), true, 'Ticket kommt dazu');
  assert.equal(W.TEXT_TICKET_NEU, 'Das Ticket wurde inzwischen geändert. Bitte lies es neu.');
});
test('Ticket: Netzfehler nach dem Senden der Unterschrift ist unklar (Stand laden), nicht „nichts freigegeben“', () => {
  assert.deepEqual(W.nachTicketFehler(new TypeError('fetch'), 'freigabe', 'Face ID', { gesendet: true }), { art: 'unklar' });
  assert.deepEqual(W.nachTicketFehler(new TypeError('fetch'), 'freigabe', 'Face ID'), { art: 'fehler', fehler: { art: 'netz', text: 'Keine Verbindung zum Cockpit. Nichts wurde freigegeben.' } }, 'vor dem Senden: sicher nichts');
  assert.equal(W.nachTicketFehler({ status: 403, code: 'passkey', daten: {} }, 'freigabe', 'Face ID', { gesendet: true }).art, 'fehler', 'Antwort des Servers ist klar');
  assert.equal(W.ticketUnklar(false, 'offen'), 'Unklar, ob die Freigabe angekommen ist. Der Stand wird geladen …');
  assert.equal(W.ticketUnklar(true, 'offen'), 'Noch nicht freigegeben. Du kannst es erneut versuchen.');
  assert.equal(W.ticketUnklar(true, 'freigegeben'), null, 'angekommen: die Karte zeigt die Restzeit');
});
test('Ticket: Ansage nach Erfolg und übrige Angaben unter „Details“', () => {
  const bis = '2026-11-15T14:27:00Z';
  assert.equal(W.ticketAnsage('freigabe', ticket('freigegeben', { gueltig_bis: bis })), `Freigegeben. Gültig bis ${time(bis)}, genau einmal.`);
  assert.equal(W.ticketAnsage('freigabe', null), 'Freigegeben.');
  assert.equal(W.ticketAnsage('ablehnung', ticket('abgelehnt')), 'Abgelehnt.');
  assert.equal(W.ticketAnsage('zurueckziehen', null), 'Zurückgezogen. Das Ticket gilt nicht mehr.');
  const t = { aktion: 'push', angaben: [{ k: 'Umfang', v: '3 Dateien' }, { k: 'Commit', v: 'abc', mono: true }, { k: 'Commit', v: 'def', mono: true }] };
  assert.deepEqual(W.ticketMehrAngaben(t), [{ k: 'Umfang', v: '3 Dateien' }, { k: 'Commit', v: 'def', mono: true }], 'ohne Aktion und ohne den oben gezeigten Commit');
  assert.deepEqual(W.ticketMehrAngaben({ aktion: 'deploy', angaben: [] }), []);
});
test('Ticket-Karte: geänderter Inhalt öffnet den Befehl, Live-Region steht immer da, Fokus nach Face ID, Titel-Link ≥ 44 px', () => {
  const s = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Ticket.tsx'), 'utf8');
  assert.match(s, /ticketNeuZuPruefen/); assert.match(s, /TEXT_TICKET_NEU/);
  assert.equal((s.match(/open=\{befehlOffen\}/g) || []).length, 2, 'beide Aufklapper (voll und „Details“) folgen befehlOffen');
  assert.equal((s.match(/onToggle=/g) || []).length, 2);
  assert.match(s, /<p className="sr-only" role="status" aria-live="polite">\{ansage/, 'Live-Region dauerhaft im DOM');
  assert.doesNotMatch(s, /abgebrochen && <p[^>]*role=/, 'Abbruch-Hinweis nicht erst beim Erscheinen als Live-Region');
  assert.match(s, /\.focus\(/); assert.match(s, /tabIndex=\{-1\}/);
  assert.match(s, /nachTicketFehler\(x, 'freigabe', fid, \{ gesendet \}\)/);
  assert.match(s, /ticketUnklar\(/); assert.match(s, /ticketAnsage\(/); assert.match(s, /ticketMehrAngaben\(/);
  assert.match(s, /FUSS\.replace\('30 Minuten', `\$\{t\.gueltig_min\} Minuten`\)/, 'Minuten vom Server im SPEC-Satz');
  assert.doesNotMatch(s, /role="timer"[^>]*aria-label=/, 'Timer liest die sichtbare Zeile mit');
  const css = fs.readFileSync(path.join(WEB, 'src/styles/arbeiten.css'), 'utf8');
  assert.match(css, /\.tk__t a\s*\{[^}]*min-height:\s*44px/);
});

// ---------- Aufgabe 12, Fix-Runde 2: Tipp-Sperre nach einem Inhaltswechsel ----------
test('Tipp-Sperre: erst nach 1,5 s Ruhe; reine Funktion', () => {
  assert.equal(W.TIPP_SPERRE_MS, 1500);
  assert.equal(W.tippFrei(10_000, 10_000), false);
  assert.equal(W.tippFrei(10_000, 11_499), false);
  assert.equal(W.tippFrei(10_000, 11_500), true);
  assert.equal(W.tippFrei(0, 1_000), false, 'beim Aufbau gesperrt, wenn ab 0 gezählt wird');
  assert.equal(W.tippFrei(-Infinity, 0), true, 'ohne Wechsel frei');
  assert.equal(W.tippFrei(10_000, 10_500, 400), true, 'eigene Dauer');
});
test('Was zählt als Wechsel: offenes Ticket mit neuem Inhalt; Frage mit neuem Titel, Text oder Optionen', () => {
  const alt = { ...freigabe('t1'), ticket: ticket('offen', { befehl: 'git push origin main' }) };
  const neu = { ...alt, version: 2, ticket: { ...alt.ticket, befehl: 'git push --force origin main' } };
  assert.equal(W.ticketNeuZuPruefen(alt, neu), true);
  assert.equal(W.ticketNeuZuPruefen(alt, { ...neu, ticket: { ...neu.ticket, zustand: 'abgelaufen' } }), false, 'nur offene Tickets');
  assert.equal(W.ticketNeuZuPruefen(alt, { ...alt, version: 3 }), false);
  const f = frage('f1', { optionen: [{ id: 'a', label: 'Variante A', beschreibung: 'klein' }] });
  assert.equal(W.frageGeaendert(f, { ...f, version: 2, aktualisiert: vorStunden(0), status: 'beantwortet' }), false, 'Version, Zeit, Status zählen nicht');
  assert.equal(W.frageGeaendert(f, { ...f, frage: 'Anderer Text' }), true);
  assert.equal(W.frageGeaendert(f, { ...f, titel: 'Anderer Titel' }), true);
  assert.equal(W.frageGeaendert(f, { ...f, optionen: [{ id: 'a', label: 'Variante A', beschreibung: 'groß' }] }), true);
  assert.equal(W.frageGeaendert(f, { ...f, optionen: [{ id: 'a', label: 'Variante A', beschreibung: 'klein' }] }), false, 'gleiche Optionen als neue Objekte');
  assert.equal(W.frageGeaendert(f, { ...f, optionen: [] }), true);
});
test('Ticket: 502–504 eines Proxys nach dem Senden ist unklar', () => {
  for (const st of [502, 503, 504])
    assert.deepEqual(W.nachTicketFehler({ status: st, code: 'http_' + st, daten: {} }, 'freigabe', 'Face ID', { gesendet: true }), { art: 'unklar' }, String(st));
  assert.equal(W.nachTicketFehler({ status: 502, code: 'http_502', daten: {} }, 'freigabe', 'Face ID').art, 'fehler', 'vor dem Senden klar');
  assert.equal(W.nachTicketFehler({ status: 500, code: 'eingabe', daten: {} }, 'freigabe', 'Face ID', { gesendet: true }).art, 'fehler', 'Antwort des Cockpits ist klar');
});
test('Tipp-Sperre in Ticket-Karte und Antwortfeld: Handler prüft selbst, aria-disabled statt disabled, Hinweis bei jedem Wechsel neu', () => {
  const b = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/basis.tsx'), 'utf8');
  assert.match(b, /export function useTippSperre/); assert.match(b, /tippFrei\(/); assert.match(b, /useLayoutEffect\(/);
  const tk = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Ticket.tsx'), 'utf8');
  assert.match(tk, /useTippSperre\(e, ticketNeuZuPruefen, \{ abAufbau: true \}\)/);
  assert.match(tk, /const freigeben = async \(\) => \{\s*if \(phase !== 'ruhe'\) return;\s*if \(!sperre\.darfTippen\(\)\)/);
  assert.match(tk, /aria-disabled=\{sperre\.gesperrt && neuerInhalt \|\| undefined\}/);
  assert.match(tk, /key=\{'h' \+ sperre\.wechsel\}/, 'Hinweis wird bei jedem Wechsel neu eingesetzt und angesagt');
  assert.doesNotMatch(tk, /h \?\? TEXT_TICKET_NEU/);
  assert.match(tk, /sperrZeile\(\{ tippSperre: sperre\.gesperrt && \(neuerInhalt \|\| abgewiesen\), aufnahmeTipp: false \}, 'freigeben'\)/);
  const an = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Antwort.tsx'), 'utf8');
  assert.match(an, /useTippSperre\(e, frageGeaendert\)/);
  assert.match(an, /if \(sendet\) return;\s*if \(aufnahme\) \{ setAufnahmeTipp\(true\); return; \}\s*if \(!sperre\.darfTippen\(\)\)/);
  assert.match(an, /aria-disabled=\{sperre\.gesperrt \|\| aufnahme \|\| undefined\}/);
  assert.match(an, /sperrZeile\(\{ tippSperre: sperre\.gesperrt, aufnahmeTipp: aufnahme && aufnahmeTipp \}, 'senden'\)/);
});

// ---------- Aufgabe 12, Fix-Runde 3 ----------
test('Wechsel zählt auch: Titel des Tickets (kurz); Anhänge und Empfehlung einer Frage', () => {
  const alt = { ...freigabe('t1'), ticket: ticket('offen') };
  assert.equal(W.ticketGeaendert(alt, { ...alt, ticket: { ...alt.ticket, kurz: 'Etwas ganz anderes ausrollen' } }), true, 'kurz');
  assert.equal(W.ticketNeuZuPruefen(alt, { ...alt, ticket: { ...alt.ticket, kurz: 'Anders' } }), true);
  const f = frage('f1', { empfehlung: { option: 'a', grund: 'Kleiner' }, anhaenge: [{ name: 'plan.pdf', datei: 'd1', artefakt: 'a1', art: 'pdf' }] });
  assert.equal(W.frageGeaendert(f, { ...f, empfehlung: { option: 'b', grund: 'Kleiner' } }), true, 'empfohlene Option');
  assert.equal(W.frageGeaendert(f, { ...f, empfehlung: { option: 'a', grund: 'Größer' } }), true, 'Grund der Empfehlung');
  assert.equal(W.frageGeaendert(f, { ...f, empfehlung: null }), true, 'Empfehlung weg');
  assert.equal(W.frageGeaendert(f, { ...f, anhaenge: [] }), true, 'Anhang weg');
  assert.equal(W.frageGeaendert(f, { ...f, anhaenge: [{ name: 'plan-neu.pdf', datei: 'd2', artefakt: 'a1', art: 'pdf' }] }), true, 'anderer Anhang');
  assert.equal(W.frageGeaendert(f, { ...f, empfehlung: { option: 'a', grund: 'Kleiner' }, anhaenge: [{ name: 'plan.pdf', datei: 'd1', artefakt: 'a1', art: 'pdf' }] }), false, 'gleich als neue Objekte');
});
test('Hinweis-Element bleibt stabil (Fokus nach 409), nur der Inhalt wird neu eingesetzt; Sperre startet nach 409 und Abbruch neu', () => {
  const tk = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Ticket.tsx'), 'utf8');
  const huelle = /<div[^>]*ref=\{hinweisRef\}[^>]*>/.exec(tk)?.[0] ?? '';
  assert.ok(huelle, 'Hinweis mit ref');
  assert.doesNotMatch(huelle, /key=/, 'kein wechselnder key am fokussierbaren Hinweis');
  assert.match(tk, /<b key=\{'h' \+ sperre\.wechsel\}>\{warnung\}<\/b>/, 'Inhalt wird bei jedem Wechsel neu eingesetzt (neue Ansage)');
  assert.match(tk, /if \(f\.pruefen\) \{[^}]*sperre\.neuStart\(\)/, 'nach 409 ticket_geaendert');
  assert.match(tk, /f\.art === 'abgebrochen'\) \{[^}]*sperre\.neuStart\(wechselBeimTipp\)/, 'nach Abbruch, wenn sich seit dem Tipp etwas geändert hat');
  const b = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/basis.tsx'), 'utf8');
  assert.match(b, /neuStart/);
});

test('Browser-Beleg Aufgabe 13 (Tipp-Sperre nach 409 frage_geaendert): Antwortfeld startet die Sperre beim 409 selbst neu, nicht erst, wenn der Kern die neue Frage bringt', () => {
  // Fälscher-Fall: Frage in der Datei getauscht, Version gleich. Der Eintrag aus der 409-Antwort ist nicht neuer (gleiche Version) und
  // wird erst mit dem nächsten /api/kern sichtbar; ein Tipp in dieser Lücke darf nicht senden.
  const an = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Antwort.tsx'), 'utf8');
  assert.match(an, /if \(a\.art === 'neu_lesen'\) \{[^}]*sperre\.neuStart\(\)/);
});

test('Projekt-Arbeitsteil (Aufgabe 13, Review): zwei offene Fragen und ein laufender Auftrag → „1 weitere in der Inbox“ und „Unterwegs“ nur dieses Projekts; ProjektArbeit zeigt beide Zeilen daraus', () => {
  const k = kernMit([frage('f1', { frist: vorStunden(-2) }), frage('f2'), auftrag('a1', { erstellt: vorStunden(0.5) }), auftrag('a2', { projekt: 'beta' }),
    { ...auftrag('a3'), status: 'erledigt' }, { ...freigabe('t1'), status: 'beantwortet', ticket: ticketFrei }]);
  assert.equal(W.naechsteKarte(k, null, 'alpha').id, 'f1');
  assert.equal(W.weitereAnzahl(k, null, 'alpha'), 1, 'nur die zweite Frage; Aufträge und das freigegebene Ticket warten nicht');
  assert.deepEqual(A.unterwegs(k, 'alpha').map((e) => e.id).sort(), ['a1', 't1'], 'laufender Auftrag und freigegebenes Ticket, nur dieses Projekt, nichts Erledigtes');
  const s = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/ProjektArbeit.tsx'), 'utf8');
  assert.match(s, /const weitere = weitereAnzahl\(k, halt, slug\)/);
  assert.match(s, /weitere > 0 && <a className="parb__mehr"[^>]*>\{weitere\} weitere in der Inbox/);
  assert.match(s, /<UnterwegsListe ziel=\{slug\} \/>/);
});

// ───────────── Abschluss 4 (Design-Review B1): „Du“ nur mit Nachweis ─────────────

test('Abschluss 4 (B1): Absender „Du“/„dir“ nur bei echten Einträgen des Inhabers; sonst „unbestätigt“ bzw. der Name des Agenten', () => {
  const k = kernMit([]);
  const t0 = vorStunden(2), t1 = vorStunden(1);
  // Auftrag ohne Nachweis (z. B. per Kommando mit --quelle cockpit angelegt)
  const fremd = auftrag('a1', { quelle: 'cockpit', echt: false, verlauf: [{ zeit: t0, status: 'offen', von: 'inhaber' }] });
  assert.equal(W.vonText(k, fremd), 'unbestätigt');
  assert.deepEqual(W.verlaufZeile(k, fremd, fremd.verlauf[0]), { status: 'Läuft', wer: 'unbestätigt' });
  const echt = auftrag('a2', { quelle: 'cockpit', echt: true, verlauf: [{ zeit: t0, status: 'offen', von: 'inhaber' }, { zeit: t1, status: 'erledigt', von: 'coder' }] });
  assert.equal(W.vonText(k, echt), 'dir, aus dem Cockpit');
  assert.deepEqual(W.verlaufZeile(k, echt, echt.verlauf[0]), { status: 'Läuft', wer: 'Du' });
  assert.deepEqual(W.verlaufZeile(k, echt, echt.verlauf[1]), { status: 'Erledigt', wer: 'Coder' });
  // Auftrag eines Agenten: sein Name
  assert.equal(W.vonText(k, auftrag('a3', { von: { agent: 'designer' }, echt: false })), 'Designer');
  // Frage, die angeblich der Inhaber angelegt hat: nie „Du“
  assert.equal(W.vonText(k, frage('f0', { von: { agent: 'inhaber' } })), 'unbestätigt');
  assert.equal(W.vonText(k, frage('f1')), 'Designer');
  // Antwort: „Du“ nur mit antwort_echt === true und nur für genau den Schritt der Antwort
  const antwort = { option: 'a', text: 'Variante A', von: 'inhaber', kanal: 'cockpit', zeit: t1 };
  const verlauf = [{ zeit: t0, status: 'offen', von: 'designer' }, { zeit: t1, status: 'beantwortet', von: 'inhaber' }];
  const ja = frage('f2', { status: 'beantwortet', antwort, antwort_echt: true, verlauf });
  const nein = frage('f3', { status: 'beantwortet', antwort, antwort_echt: false, verlauf });
  assert.deepEqual(W.verlaufZeile(k, ja, verlauf[0]), { status: 'Offen', wer: 'Designer' });
  assert.deepEqual(W.verlaufZeile(k, ja, verlauf[1]), { status: 'Beantwortet', wer: 'Du' });
  assert.deepEqual(W.verlaufZeile(k, nein, verlauf[1]), { status: 'Beantwortet', wer: 'unbestätigt' });
  assert.deepEqual(W.verlaufZeile(k, { ...ja, antwort_echt: undefined }, verlauf[1]), { status: 'Beantwortet', wer: 'unbestätigt' });
  // Kein Text enthält dann „Du“ oder „dir“ als Absender
  for (const e of [fremd, nein]) for (const v of e.verlauf) assert.ok(!/\b(Du|dir)\b/.test(W.verlaufZeile(k, e, v).wer));
  assert.ok(!/\b(Du|dir)\b/.test(W.vonText(k, fremd)));
});

test('Abschluss 4/6 (B1, K2): Verlauf eines Tickets – Freigegeben · Du nur mit geprüfter Freigabe, Ausgeführt · Wache, Abgelehnt/Zurückgezogen', () => {
  const k = kernMit([]);
  const t0 = vorStunden(3), tf = vorStunden(2), tz = vorStunden(1.5), tw = vorStunden(1);
  const v = [{ zeit: t0, status: 'offen', von: 'coder' }, { zeit: tf, status: 'beantwortet', von: 'inhaber' }];
  const frei = freigabe('t1', { status: 'beantwortet', ticket: ticket('ausgefuehrt', { freigegeben: tf, verbraucht: tw }),
    verlauf: [...v, { zeit: tw, status: 'beantwortet', von: 'wache', notiz: 'Ticket benutzt' }] });
  assert.deepEqual(W.verlaufZeile(k, frei, frei.verlauf[1]), { status: 'Freigegeben', wer: 'Du' });
  assert.deepEqual(W.verlaufZeile(k, frei, frei.verlauf[2]), { status: 'Ausgeführt', wer: 'Wache' });
  // Gefälschte Freigabe: der Server hat sie entfernt (freigegeben fehlt, Zustand offen) – kein „Freigegeben · Du“
  const falsch = freigabe('t2', { ticket: ticket('offen'), verlauf: v });
  assert.deepEqual(W.verlaufZeile(k, falsch, falsch.verlauf[1]), { status: 'Beantwortet', wer: 'unbestätigt' });
  // Lesende Instanz ohne Schlüssel: Stand unbekannt, also auch kein Nachweis
  const unbekannt = freigabe('t3', { status: 'beantwortet', ticket: ticket('unbekannt', { freigegeben: tf }), verlauf: v });
  assert.deepEqual(W.verlaufZeile(k, unbekannt, unbekannt.verlauf[1]), { status: 'Freigegeben', wer: 'unbestätigt' });
  const ab = freigabe('t4', { status: 'beantwortet', ticket: ticket('abgelehnt', { abgelehnt: tf }), verlauf: v });
  assert.deepEqual(W.verlaufZeile(k, ab, ab.verlauf[1]), { status: 'Abgelehnt', wer: 'unbestätigt' });
  const zurueck = freigabe('t5', { status: 'beantwortet', ticket: ticket('abgelehnt', { freigegeben: tf, zurueckgezogen: true }),
    verlauf: [...v, { zeit: tz, status: 'beantwortet', von: 'inhaber', notiz: 'Ticket zurückgezogen' }] });
  assert.deepEqual(W.verlaufZeile(k, zurueck, zurueck.verlauf[2]), { status: 'Zurückgezogen', wer: 'unbestätigt' });
});

test('Abschluss 6: Ersatztexte aus der Texttabelle des Design-Reviews (Liste, Status-Chip, Bezug, Esc, Stand nur im Tailnet)', () => {
  assert.equal(W.auftragListenText(auftrag('a1', { echt: true })), 'Auftrag von dir');
  assert.equal(W.auftragListenText(auftrag('a2', { echt: false })), 'Auftrag ohne Nachweis');
  assert.equal(W.auftragListenText(auftrag('a3')), 'Auftrag ohne Nachweis');
  assert.equal(W.statusText(auftrag('a4')), 'Läuft');
  assert.equal(W.statusText(frage('f1')), 'Offen');
  assert.equal(W.statusText(frage('f2', { status: 'beantwortet' })), 'Beantwortet');
  assert.equal(W.statusText(auftrag('a5', { status: 'erledigt' })), 'Erledigt');
  const Z = '2026-11-15T12:00:00Z';
  assert.equal(W.bezugText({ echt: true, erstellt: Z }), `Ergebnis zu deinem Auftrag vom ${dayTime(Z)}`);
  assert.equal(W.bezugText({ echt: false, erstellt: Z }), `Ergebnis zum Auftrag vom ${dayTime(Z)}`);
  assert.equal(W.bezugText(null), 'Ergebnis zum Auftrag');
  assert.deepEqual(W.VERWERFEN, { frage: 'Entwurf verwerfen?', ja: 'Verwerfen', nein: 'Weiter schreiben' });
  const auftr = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Auftrag.tsx'), 'utf8');
  assert.ok(!auftr.includes('Ja, verwerfen') && !auftr.includes('>Nein<') && !auftr.includes('deinem Auftrag'), 'Texte nur in arbeiten.ts');
  assert.match(auftr, /VERWERFEN\.ja/); assert.match(auftr, /bezugText\(/);
  const ui = fs.readFileSync(path.join(WEB, 'src/components/ui.tsx'), 'utf8');
  assert.ok(!ui.includes('nicht aus dem Cockpit'), 'Listenzeile über auftragListenText');
  assert.match(ui, /auftragListenText\(/);
  const inbox = fs.readFileSync(path.join(WEB, 'src/views/Inbox.tsx'), 'utf8');
  assert.match(inbox, /statusText\(e\)/);
  // K8: „Stand nur im Tailnet prüfbar“ verlinkt den Weg, wenn die Instanz eine Tailnet-Adresse kennt
  const ticket = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Ticket.tsx'), 'utf8');
  assert.match(ticket, /zustand === 'unbekannt' && url && <a className="nurlesen__a"[^>]*>Im Tailnet öffnen/);
});

// ───────────── Abschluss 5 (Design-Review S1–S4) ─────────────

test('Abschluss 5 (S3/S4): Sperr-Zeile – Tipp-Sperre vor Aufnahme; Text je Ort; sonst keine Zeile', () => {
  assert.equal(W.sperrZeile({ tippSperre: true, aufnahmeTipp: false }, 'senden'), 'Bitte erst prüfen, dann senden.');
  assert.equal(W.sperrZeile({ tippSperre: true, aufnahmeTipp: true }, 'freigeben'), 'Bitte erst prüfen, dann freigeben.');
  assert.equal(W.sperrZeile({ tippSperre: false, aufnahmeTipp: true }, 'senden'), 'Erst die Aufnahme beenden.');
  assert.equal(W.sperrZeile({ tippSperre: false, aufnahmeTipp: false }, 'senden'), null);
  assert.equal(W.SPERRE_AUFNAHME, 'Erst die Aufnahme beenden.');
});

test('Abschluss 5 (S1–S4): Stile – Restzeit nur direkte span grau, Ticket-Knöpfe unter 340 px untereinander, gesperrte D1k-Knöpfe lesbar und tippbar', () => {
  const css = fs.readFileSync(path.join(WEB, 'src/styles/arbeiten.css'), 'utf8');
  const komp = fs.readFileSync(path.join(WEB, 'src/styles/components.css'), 'utf8');
  // S2
  assert.match(css, /\.tk__uhr-t > span \{ font-size: 13px; color: var\(--ink-2\); \}/);
  assert.ok(!/\.tk__uhr-t span \{/.test(css), 'kein Selektor, der auch die span in <b> trifft');
  // S1: Container-Abfrage an .tk__unten, eine Spalte unter 340 px, DOM-Reihenfolge bleibt (kein order)
  assert.match(css, /\.tk__unten \{[^}]*container-type: inline-size/);
  assert.match(css, /@container \(width < 309px\) \{ \.tk__knoepfe \{ grid-template-columns: 1fr; \}/); // 340 px Karte = 309 px Inhalt von .tk__unten
  assert.match(css, /\.antw__senden, \.tk__knoepfe \.btn \{ transition: transform \.1s var\(--ease\), box-shadow \.12s; \}/, 'Fläche ohne Übergang (kein Aufblitzen)');
  assert.ok(!/\border:/.test(css), 'kein order');
  // S4: D1k-Knöpfe gesperrt – nur die Fläche gedämpft, keine Deckkraft, Tipps kommen an; D1j-Regel unverändert
  const regel = css.match(/\.antw__senden\[aria-disabled='true'\], \.tk__knoepfe \.btn\[aria-disabled='true'\] \{([^}]*)\}/);
  assert.ok(regel, 'eigene Regel für gesperrte D1k-Knöpfe');
  assert.match(regel[1], /opacity: 1/); assert.match(regel[1], /pointer-events: auto/);
  assert.match(css, /\.antw__senden\.btn-primary\[aria-disabled='true'\], \.tk__knoepfe \.btn-primary\[aria-disabled='true'\] \{[^}]*background: color-mix\(in oklab, var\(--marke-akzent\) 30%, var\(--panel-solid\)\); color: var\(--ink\)/);
  assert.match(komp, /\.btn\[aria-disabled='true'\] \{ opacity: \.55; pointer-events: none; \}/);
});

test('Abschluss 5 (S3): Sperr-Zeile steht unter dem Knopf (Antwort: vor dem Hinweis zur Inbox; Ticket: unter der Knopfzeile), Text aus sperrZeile', () => {
  const ant = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Antwort.tsx'), 'utf8');
  const tk = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Ticket.tsx'), 'utf8');
  const auf = fs.readFileSync(path.join(WEB, 'src/components/arbeiten/Auftrag.tsx'), 'utf8');
  for (const [name, s, knopf, danach] of [['Antwort', ant, 'antw__senden', 'antw__info'], ['Ticket', tk, 'tk__frei', 'tk__fuss'], ['Auftrag', auf, 'antw__senden', null]]) {
    const zeile = s.indexOf('className="sperrzeile"');
    assert.ok(zeile > s.indexOf(knopf), `${name}: Zeile nach dem Knopf`);
    if (danach) assert.ok(zeile < s.indexOf(danach), `${name}: Zeile vor ${danach}`);
    assert.match(s, /sperrZeile\(/);
    assert.ok(!s.includes('Bitte erst prüfen, dann'), `${name}: Text nur in arbeiten.ts`);
  }
  assert.ok(!tk.includes('tk__hinweis"><Icon name="info" size={16} />Bitte'), 'alte Zeile über dem Knopf entfernt');
});

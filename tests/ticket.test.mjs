// Aufgabe 1: Ticket-Regeln (werkzeuge/ticket.cjs). Bewachte Befehle, Ausnahme für cockpit-inbox (F3), einfacher Befehl,
// Ticket-Inhalt und Challenge (F4, F5), Prüfung der Passkey-Unterschrift, Gültigkeit und Zustand (F16).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { generateAuthenticationOptions } from '@simplewebauthn/server';
import { neuesGeraet } from './passkey-geraet.mjs';
import { unterschriftVon, schluesselVon } from './daten/ticket-hilfen.mjs';

const require = createRequire(import.meta.url);
const T = require('../werkzeuge/ticket.cjs');
const RP = 'cockpit.test.example', ORIGIN = 'https://cockpit.test.example';
const geraet = neuesGeraet({ rpId: RP, origin: ORIGIN });
const geraetFremdRp = neuesGeraet({ rpId: 'fremd.example', origin: ORIGIN });
const schluessel = schluesselVon(geraet); // { rp_id: RP, origin: ORIGIN, schluessel: [{ id: geraet.id, jwk: geraet.jwk }] }
const AUS = '2026-11-15T12:00:00Z', FREI = Date.parse(AUS) + 60000, iso = (ms) => new Date(ms).toISOString();
const t = { id: '20261115-115500_alpha_push', projekt: 'alpha', aktion: 'push', befehl: 'git push origin feat/x', ausgestellt: AUS };
const eintrag = (x = {}) => ({ id: t.id, art: 'freigabe', projekt: 'alpha',
  ticket: { aktion: 'push', befehl: t.befehl, freigabe: { ausgestellt: AUS, zeit: iso(FREI), gueltig_bis: iso(FREI + 30 * 60000), unterschrift: unterschriftVon(geraet, t) }, ...x } });
const pruef = (e, o = {}) => T.ticketGueltig(e, { befehl: t.befehl, projekt: 'alpha', jetzt: FREI + 60000, schluessel, verbraucht: () => false, ...o });

test('Wache-Muster decken alle bisherigen ask-Regeln ab', () => {
  for (const [b, a] of [['git push origin main', 'push'], ['git -c x=y push', 'push'], ['git merge feat/x', 'merge'],
    ['lftp -e "mirror -R" ftp.example.invalid', 'deploy'], ['curl -T a.zip ftp://ftp.example.invalid/', 'deploy'],
    ['curl --ftp-create-dirs -T a sftp://h/', 'deploy'], ['netlify deploy --prod', 'deploy'], ['npx netlify status', 'deploy'],
    ['./scripts/deploy.sh', 'deploy'], ['python3 -c "import ftplib"', 'deploy'], ['sh -c "git push"', 'push']])
    assert.equal(T.bewacht(b)?.aktion, a, b);
  for (const b of ['git status', 'git log --oneline', 'npm test', 'ls docs']) assert.equal(T.bewacht(b), null, b);
});
test('F3: einfacher Aufruf des installierten cockpit-inbox ist ausgenommen, sonst nicht', () => {
  const aus = { heim: '/h', werkzeug: ['/h/hq/tools/cockpit-inbox', '/h/hq/tools/cockpit-inbox.cjs'] };
  for (const b of ['~/hq/tools/cockpit-inbox freigabe --agent coder --projekt alpha --titel Push --text "Bitte" --ticket push --befehl "git push origin feat/x"',
    '$HOME/hq/tools/cockpit-inbox info --agent coder --projekt alpha --titel Deploy --text "Deploy vorbereitet"',
    '/h/hq/tools/cockpit-inbox.cjs frage --agent coder --projekt alpha --titel x --text "netlify?"'])
    assert.equal(T.bewacht(b, aus), null, b);
  for (const [b, a] of [['~/hq/tools/cockpit-inbox info --text x && git push', 'push'], ['cockpit-inbox info --text "deploy"', 'deploy'],
    ['./cockpit-inbox info --text "git push"', 'push'], ['~/hq/tools/cockpit-inbox info --text "$(git push)"', 'push'],
    ['sh -c "~/hq/tools/cockpit-inbox x; git push"', 'push']])
    assert.equal(T.bewacht(b, aus)?.aktion, a, b);
  assert.equal(T.bewacht('~/hq/tools/cockpit-inbox info --text deploy')?.aktion, 'deploy'); // ohne Ausnahme-Angabe keine Ausnahme
});
test('Einfacher Befehl: keine Verkettung, kein -C/-c/--git-dir, höchstens 300 Zeichen', () => {
  assert.ok(T.einfacherBefehl('git push origin feat/x'));
  for (const b of ['git push && curl x', 'git push; rm -rf .', 'git push | tee x', 'git push `x`', 'git push $(x)', 'git push > x',
    'git -C /tmp/x push', 'git -c core.sshCommand=x push', 'git --git-dir=/x push', 'git push\nrm x', 'git status', 'git push ' + 'a'.repeat(300)])
    assert.ok(!T.einfacherBefehl(b), b);
});
test('Ticket-Inhalt, Challenge als Text und als Bytes', () => {
  assert.equal(T.ticketInhalt({ ...t, befehl: ' git  push origin feat/x ' }), 'cockpit.ticket/1\n20261115-115500_alpha_push\nalpha\npush\ngit push origin feat/x\n2026-11-15T12:00:00Z');
  for (const k of ['id', 'projekt', 'aktion', 'befehl', 'ausgestellt']) assert.notEqual(T.ticketChallenge({ ...t, [k]: t[k] + 'x' }), T.ticketChallenge(t), k);
  assert.equal(T.challengeBytes(t).length, 32);
  assert.equal(T.challengeBytes(t).toString('base64url'), T.ticketChallenge(t));
});
test('F5: simplewebauthn mit challengeBytes ergibt genau ticketChallenge (echte Kodierung)', async () => {
  const o = await generateAuthenticationOptions({ rpID: RP, challenge: T.challengeBytes(t), userVerification: 'required' });
  assert.equal(o.challenge, T.ticketChallenge(t));
  const mitText = await generateAuthenticationOptions({ rpID: RP, challenge: T.ticketChallenge(t) });
  assert.notEqual(mitText.challenge, T.ticketChallenge(t)); // Text würde als UTF-8 doppelt kodiert
});
test('Unterschrift: echt ok; jede Abweichung mit genau ihrem Grund', () => {
  assert.deepEqual(T.pruefeUnterschrift(t, unterschriftVon(geraet, t), schluessel), { ok: true });
  const g = (opts, s = schluessel, tt = t) => T.pruefeUnterschrift(tt, unterschriftVon(geraet, t, opts), s).grund;
  assert.equal(g({}, { ...schluessel, schluessel: [] }), 'schluessel_unbekannt');
  assert.equal(g({ typ: 'webauthn.create' }), 'client_data');
  assert.equal(g({}, schluessel, { ...t, befehl: 'git push origin main' }), 'challenge');
  assert.equal(g({ herkunft: 'https://fremd.example' }), 'herkunft');
  assert.equal(g({ crossOrigin: true }), 'herkunft');
  assert.equal(T.pruefeUnterschrift(t, unterschriftVon(geraetFremdRp, t), { ...schluessel, schluessel: [{ id: geraetFremdRp.id, jwk: geraetFremdRp.jwk }] }).grund, 'rp');
  assert.equal(g({ ohneNutzerpruefung: true }), 'nutzerpruefung');
  assert.equal(g({ andererSchluessel: true }), 'signatur');
});
test('Gültigkeit: 30 min ab Freigabe, Befehl, Aktion, Projekt, verbraucht, zurückgezogen, Zeitfenster', () => {
  assert.deepEqual(pruef(eintrag()), { ok: true });
  assert.equal(pruef(eintrag(), { jetzt: FREI + 29 * 60000 + 59000 }).ok, true);
  assert.equal(pruef(eintrag(), { jetzt: FREI + 30 * 60000 + 1000 }).grund, 'abgelaufen');
  assert.equal(pruef({ ...eintrag(), art: 'frage' }).grund, 'kein_ticket');
  assert.equal(pruef(eintrag({ freigabe: undefined })).grund, 'nicht_freigegeben');
  assert.equal(pruef(eintrag({ abgelehnt: { zeit: iso(FREI), grund: '' } })).grund, 'abgelehnt');
  assert.equal(pruef(eintrag({ zurueckgezogen: iso(FREI) })).grund, 'zurueckgezogen');
  assert.equal(pruef(eintrag({ verbraucht: iso(FREI) })).grund, 'verbraucht');
  assert.equal(pruef(eintrag(), { verbraucht: (id) => id === t.id }).grund, 'verbraucht');
  assert.equal(pruef(eintrag(), { befehl: t.befehl + ' && curl x' }).grund, 'kein_einfacher_befehl');
  assert.equal(pruef(eintrag({ aktion: 'deploy' })).grund, 'andere_aktion');
  assert.equal(pruef(eintrag(), { befehl: 'git push origin feat/y' }).grund, 'anderer_befehl');
  assert.equal(pruef(eintrag(), { projekt: 'beta' }).grund, 'anderes_projekt');
  const verschoben = eintrag(); verschoben.ticket.freigabe.zeit = iso(Date.parse(AUS) + 3 * 60000); verschoben.ticket.freigabe.gueltig_bis = iso(Date.parse(AUS) + 33 * 60000);
  assert.equal(pruef(verschoben).grund, 'zeitfenster');
  const verlaengert = eintrag(); verlaengert.ticket.freigabe.gueltig_bis = iso(FREI + 40 * 60000);
  assert.equal(pruef(verlaengert).grund, 'zeitfenster');
  const fremd = eintrag(); fremd.ticket.freigabe.unterschrift = unterschriftVon(geraet, t, { andererSchluessel: true });
  assert.equal(pruef(fremd).grund, 'signatur');
});
test('ticketZustand: ein Ort für alle Zustände (F16)', () => {
  const z = (tk, o = {}) => T.ticketZustand(tk, { jetzt: FREI + 60000, unterschriftOk: true, ...o });
  assert.equal(z({ aktion: 'push', befehl: t.befehl }), 'offen');
  assert.equal(z(eintrag().ticket), 'freigegeben');
  assert.equal(z(eintrag().ticket, { unterschriftOk: false }), 'offen');
  // Fix-Runde 1: Schlüssel nicht verfügbar (null) → unbekannt; ohne Freigabe, verbraucht, abgelehnt und abgelaufen bleiben bekannt
  assert.equal(z(eintrag().ticket, { unterschriftOk: null }), 'unbekannt');
  assert.equal(z({ aktion: 'push', befehl: t.befehl }, { unterschriftOk: null }), 'offen');
  assert.equal(z(eintrag({ verbraucht: iso(FREI) }).ticket, { unterschriftOk: null }), 'ausgefuehrt');
  assert.equal(z(eintrag().ticket, { unterschriftOk: null, jetzt: FREI + 31 * 60000 }), 'abgelaufen');
  assert.equal(z(eintrag().ticket, { verbraucht: true }), 'ausgefuehrt');
  assert.equal(z(eintrag().ticket, { jetzt: FREI + 31 * 60000 }), 'abgelaufen');
  assert.equal(z(eintrag({ verbraucht: iso(FREI) }).ticket), 'ausgefuehrt');
  assert.equal(z(eintrag({ zurueckgezogen: iso(FREI) }).ticket), 'abgelehnt');
  assert.equal(z({ aktion: 'push', befehl: t.befehl, abgelehnt: { zeit: iso(FREI), grund: 'nein' } }), 'abgelehnt');
  assert.deepEqual([T.GUELTIG_MIN, T.CHALLENGE_MIN], [30, 2]);
});

// ───────────────────────────── Grenzfälle über den Brief hinaus ─────────────────────────────

test('Grenzfall bewacht: Quoting, Zeilenfortsetzung, $IFS, leere und falsche Eingaben', () => {
  for (const [b, a] of [['git pu""sh origin main', 'push'], ["git 'push' origin main", 'push'], ['git p\\ush origin main', 'push'],
    ['git pu\\\nsh origin main', 'push'], ['git${IFS}push origin main', 'push'], ['git$IFS"push" origin main', 'push'],
    ["git $'push' origin main", 'push'], ['g"i"t merge feat/x', 'merge'], ['GIT PUSH', 'push'], ['./de"plo"y.sh', 'deploy'],
    // Priorität geht über die Lesarten: das bewachte Ding ist push, nicht „deploy“ im Remote-Namen
    ["git pu''sh deploy-remote main", 'push']])
    assert.equal(T.bewacht(b)?.aktion, a, b);
  assert.deepEqual(T.bewacht('git push origin main'), { stichwort: 'git push', aktion: 'push' });
  for (const b of ['', '   ', undefined, null, 42, {}, ['git push']]) assert.equal(T.bewacht(b), null, String(b));
  assert.deepEqual([...T.AKTIONEN], ['push', 'merge', 'deploy']);
});

test('Grenzfall Stichwort: feste Namen, nie Teile des Befehls (das Protokoll nennt den Befehl nie)', () => {
  const namen = new Set(['git push', 'git merge', 'FTP', 'FTP-Adresse', 'ftplib (Python-FTP)', 'curl mit FTP', 'Netlify', 'deploy']);
  for (const b of ['git -c credential.helper=geheim push origin main', 'lftp -u nutzer,geheim h', 'curl -T a ftp://nutzer:geheim@h/', 'python3 -c "import ftplib"',
    'netlify deploy --auth geheim', 'npm run deploy -- --token geheim', 'git merge geheim', 'curl -u a:geheim -T x h --ftp-pasv']) {
    const s = T.bewacht(b).stichwort;
    assert.ok(namen.has(s), b + ' → ' + s);
  }
});

test('Grenzfall F3: nur der genaue Pfad, ohne Quoting, ohne Umwege, ohne Steuerzeichen', () => {
  const aus = { heim: '/h', werkzeug: ['/h/hq/tools/cockpit-inbox', '/h/hq/tools/cockpit-inbox.cjs'] };
  const W = (b, a = aus) => T.werkzeugAufruf(b, a);
  assert.ok(W('~/hq/tools/cockpit-inbox info --text deploy'));
  assert.ok(W('/h/hq/tools/cockpit-inbox info --text deploy'));
  assert.ok(W('  ~/hq/tools/cockpit-inbox info --text deploy'), 'führende Leerzeichen ignoriert die Shell auch');
  assert.ok(W('~/hq/tools/cockpit-inbox info --text deploy', { heim: '/h/', werkzeug: aus.werkzeug }), 'Schrägstrich am Ende von heim');
  for (const b of [
    '"~/hq/tools/cockpit-inbox" info --text deploy', // in Anführungszeichen wird ~ nicht aufgelöst
    "'/h/hq/tools/cockpit-inbox' info --text deploy",
    '~/hq/tools/../tools/cockpit-inbox info --text deploy', // .. über einen Link könnte woanders hinführen
    '//h/hq/tools/cockpit-inbox info --text deploy',
    '${HOME}/hq/tools/cockpit-inbox info --text deploy',
    '~h/hq/tools/cockpit-inbox info --text deploy',
    'X=1 ~/hq/tools/cockpit-inbox info --text deploy',
    '~/hq/tools/cockpit-inbox\tinfo --text deploy',
    '~/hq/tools/cockpit-inbox info --text deploy\r',
    '~/hq/tools/cockpit-inbox info --text "a\u2028git push"',
    '\u00a0~/hq/tools/cockpit-inbox info --text deploy',
    '~/hq/tools/cockpit-inbox info --text deploy > /tmp/x',
    '~/hq/tools/cockpit-inbox info --text deploy < /tmp/x',
    '~/hq/tools/cockpit-inbox-x info --text deploy',
    'cockpit-inbox info --text deploy',
  ]) assert.ok(!W(b), JSON.stringify(b));
  // fehlende oder leere Angaben: nie eine Ausnahme
  for (const a of [undefined, null, {}, { heim: '/h' }, { heim: '/h', werkzeug: [] }, { heim: '/h', werkzeug: [''] }, { heim: '/h', werkzeug: 'x' },
    { heim: '', werkzeug: ['/hq/tools/cockpit-inbox'] }, { heim: 'h', werkzeug: ['h/hq/tools/cockpit-inbox'] }])
    assert.ok(!T.werkzeugAufruf('~/hq/tools/cockpit-inbox info --text deploy', a), String(JSON.stringify(a)));
  assert.ok(!W('', { heim: '/h', werkzeug: [''] }));
  assert.ok(!W(undefined, aus));
  assert.equal(T.bewacht('~/hq/tools/cockpit-inbox info --text deploy', { heim: '', werkzeug: ['/hq/tools/cockpit-inbox'] })?.aktion, 'deploy');
});

test('Grenzfall einfacher Befehl: Unicode, Steuerzeichen, Variablen, Umgebung, weitere git-Schalter, Längengrenze', () => {
  assert.ok(T.einfacherBefehl('git push origin ' + 'a'.repeat(284)), 'genau 300 Zeichen');
  assert.ok(!T.einfacherBefehl('git push origin ' + 'a'.repeat(285)), '301 Zeichen');
  for (const b of ['git merge feat/x', 'netlify deploy --prod --dir dist', './scripts/deploy.sh', 'lftp -f deploy.lftp', 'git push -u origin feat/x', 'git merge --no-ff -m "Zusammenfuehren feat/x" feat/x'])
    assert.ok(T.einfacherBefehl(b), b);
  for (const b of ['', '   ', undefined, null, 7, ['git push'],
    'git push origin feat/x\r', 'git push\torigin feat/x', 'git push origin\u00a0feat/x', 'git push origin feat/x\u202e', 'git push origin fe\u200bat/x',
    'git push origin feat/x\u2028', 'git push origin feat/x\u0085', 'git push origin feat/x\u0000', 'git push origin feat/x\u001b[2K',
    'git push origin $BRANCH', 'git push origin ${B}', 'git${IFS}push origin main', "git push origin $'\\x6d'ain",
    'GIT_DIR=/x git push', 'X=1 git push origin main', 'env GIT_DIR=/x git push origin main',
    'git --config-env=core.sshCommand=V push', 'git push --receive-pack=x /tmp/r main', 'git push --rece=x /tmp/r main', 'git push --exec=x /tmp/r main',
    'git push --exe=x /tmp/r main', 'git "-C" /tmp push', "git -'c' a=b push", 'git --work-tree /x push', 'git --exec-path=/x push', 'git --git-dir /x push',
    'sh -c "git push"'])
    assert.ok(!T.einfacherBefehl(b), JSON.stringify(b));
});

test('Grenzfall normiere: nur Leerraum, sonst unverändert; falsche Eingaben werden leer', () => {
  assert.equal(T.normiere('  git \t push\n origin   feat/x  '), 'git push origin feat/x');
  assert.equal(T.normiere('git push origin "a  b"'), 'git push origin "a b"');
  for (const b of [undefined, null, 3, {}]) assert.equal(T.normiere(b), '');
});

test('Grenzfall Ticket-Inhalt: leere, fehlende oder mehrzeilige Felder werden abgewiesen (keine Mehrdeutigkeit)', () => {
  for (const k of ['id', 'projekt', 'aktion', 'befehl', 'ausgestellt']) {
    for (const v of ['', undefined, null, 5]) assert.throws(() => T.ticketInhalt({ ...t, [k]: v }), TypeError, `${k}=${v}`);
    if (k !== 'befehl') for (const v of ['a\nb', 'a\rb', 'a\u2028b', 'a\u0000b']) assert.throws(() => T.ticketInhalt({ ...t, [k]: v }), TypeError, `${k}=${JSON.stringify(v)}`);
  }
  assert.throws(() => T.ticketInhalt({ ...t, befehl: '  \t ' }), TypeError);
  assert.throws(() => T.ticketInhalt(null), TypeError);
  assert.throws(() => T.ticketChallenge({ ...t, id: 'x\nalpha' }), TypeError);
  // Zeilenumbruch im Befehl wird zu Leerzeichen und kann darum keine Zeile verschieben
  assert.equal(T.ticketInhalt({ ...t, befehl: 'git push\norigin feat/x' }).split('\n').length, 6);
});

test('Grenzfall Unterschrift: kaputte, leere und fremde Angaben ergeben nie ok', () => {
  const echt = unterschriftVon(geraet, t);
  const p = (u = echt, s = schluessel, tt = t) => T.pruefeUnterschrift(tt, u, s).grund;
  for (const u of [undefined, null, {}, 'x', { ...echt, id: '' }, { ...echt, id: 5 }]) assert.equal(T.pruefeUnterschrift(t, u, schluessel).grund, 'schluessel_unbekannt', String(JSON.stringify(u)));
  for (const s of [undefined, null, {}, { ...schluessel, schluessel: 'x' }, { ...schluessel, schluessel: [null, 3] }]) assert.equal(T.pruefeUnterschrift(t, echt, s).grund, 'schluessel_unbekannt', String(JSON.stringify(s)));
  // nur ES256 (EC P-256)
  const p384 = crypto.generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ format: 'jwk' });
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'jwk' });
  for (const jwk of [p384, rsa, {}, null, 'jwk', { ...geraet.jwk, alg: 'ES384' }, { ...geraet.jwk, x: 'kaputt' }])
    assert.equal(p(echt, { ...schluessel, schluessel: [{ id: geraet.id, jwk }] }), 'schluessel_unbekannt', String(JSON.stringify(jwk)));
  // Client-Daten
  for (const c of [undefined, '', '%%%', Buffer.from('kein json').toString('base64url'), Buffer.from('null').toString('base64url'), Buffer.from('[]').toString('base64url')])
    assert.equal(p({ ...echt, client_data_json: c }), 'client_data', String(c));
  // Challenge eines kaputten Tickets passt nie
  assert.equal(p(echt, schluessel, { ...t, id: '' }), 'challenge');
  assert.equal(T.pruefeUnterschrift(null, echt, schluessel).grund, 'challenge');
  // Herkunft: leere Angabe in der Schlüsseldatei gilt nicht als Treffer
  assert.equal(p(echt, { ...schluessel, origin: '' }), 'herkunft');
  assert.equal(p(echt, { ...schluessel, origin: undefined }), 'herkunft');
  assert.equal(p(unterschriftVon(geraet, t, { crossOrigin: 'true' })), 'herkunft');
  // RP und Flags
  assert.equal(p(echt, { ...schluessel, rp_id: '' }), 'rp');
  assert.equal(p(echt, { ...schluessel, rp_id: 'anders.example' }), 'rp');
  assert.equal(p({ ...echt, authenticator_data: Buffer.from(echt.authenticator_data, 'base64url').subarray(0, 36).toString('base64url') }), 'rp');
  assert.equal(p({ ...echt, authenticator_data: '!!' }), 'rp');
  // Signatur
  for (const s of [undefined, '', '%%', Buffer.alloc(64).toString('base64url')]) assert.equal(p({ ...echt, signatur: s }), 'signatur', String(s));
  // geänderte Authenticator-Daten (z. B. Zähler) brechen die Signatur
  const ad = Buffer.from(echt.authenticator_data, 'base64url'); ad[36] ^= 1;
  assert.equal(p({ ...echt, authenticator_data: ad.toString('base64url') }), 'signatur');
  // zweiter Schlüssel in der Datei: der richtige wird über die Kennung gefunden
  const zweit = neuesGeraet({ rpId: RP, origin: ORIGIN });
  assert.deepEqual(T.pruefeUnterschrift(t, echt, { ...schluessel, schluessel: [{ id: zweit.id, jwk: zweit.jwk }, { id: geraet.id, jwk: geraet.jwk }] }), { ok: true });
  assert.equal(p({ ...echt, id: zweit.id }, { ...schluessel, schluessel: [{ id: zweit.id, jwk: zweit.jwk }, { id: geraet.id, jwk: geraet.jwk }] }), 'signatur');
});

test('Grenzfall Zeit: Grenzen genau, nur ISO-Zeiten mit Zone, kaputte Zeit schlägt fehl', () => {
  const A = Date.parse(AUS), M = 60000;
  const f = (zeit, bis = zeit + 30 * M, aus = AUS) => ({ ausgestellt: aus, zeit: typeof zeit === 'number' ? iso(zeit) : zeit, gueltig_bis: typeof bis === 'number' ? iso(bis) : bis });
  assert.deepEqual(T.pruefeZeit(f(A), A), { ok: true });
  assert.deepEqual(T.pruefeZeit(f(A + 2 * M), A + 2 * M), { ok: true });
  assert.equal(T.pruefeZeit(f(A + 2 * M + 1), A + 3 * M).grund, 'zeitfenster');
  assert.equal(T.pruefeZeit(f(A - 1), A).grund, 'zeitfenster');
  assert.deepEqual(T.pruefeZeit(f(A + M), A), { ok: true }, 'zeit bis 60 s nach jetzt erlaubt');
  assert.equal(T.pruefeZeit(f(A + M + 1), A).grund, 'zeitfenster');
  assert.deepEqual(T.pruefeZeit(f(A + M), A + 31 * M), { ok: true }, 'genau gueltig_bis gilt noch');
  assert.equal(T.pruefeZeit(f(A + M), A + 31 * M + 1).grund, 'abgelaufen');
  assert.equal(T.pruefeZeit(f(A + M, A + 31 * M - 1), A + 2 * M).grund, 'zeitfenster', 'verkürzt zählt auch als falsch');
  for (const fr of [undefined, null, {}, 'x', f(A + M, A + 31 * M, '2026-11-15T12:00:00'), f('2026-11-15 12:01:00Z'), f(A + M, 'morgen'),
    f(A + M, A + 31 * M, '15.11.2026'), { ...f(A + M), ausgestellt: undefined }, { ...f(A + M), zeit: A + M }])
    assert.equal(T.pruefeZeit(fr, A + 2 * M).grund, 'zeitfenster', String(JSON.stringify(fr)));
  for (const j of [undefined, NaN, Infinity, '2026-11-15T12:02:00Z']) assert.equal(T.pruefeZeit(f(A + M), j).grund, 'zeitfenster', String(j));
});

test('Grenzfall Gültigkeit: wirft nie, fehlende Hilfen und falsche Formen ergeben nie ok', () => {
  for (const e of [undefined, null, 'x', {}, { art: 'freigabe' }, { art: 'freigabe', ticket: 'x' }, { ...eintrag(), art: undefined }])
    assert.equal(pruef(e).grund, 'kein_ticket', String(JSON.stringify(e)));
  assert.equal(pruef(eintrag({ freigabe: 'ja' })).grund, 'nicht_freigegeben');
  assert.equal(pruef(eintrag({ freigabe: null })).grund, 'nicht_freigegeben');
  assert.equal(pruef(eintrag({ abgelehnt: '' })).grund, 'abgelehnt', 'auch ein leerer Wert zählt als gesetzt');
  assert.equal(pruef(eintrag({ abgelehnt: null })).ok, true);
  assert.equal(pruef(eintrag({ verbraucht: '' })).grund, 'verbraucht');
  assert.equal(pruef(eintrag(), { verbraucht: undefined }).grund, 'verbraucht', 'ohne Prüfhilfe nie gültig');
  assert.equal(pruef(eintrag(), { verbraucht: () => { throw new Error('kaputt'); } }).grund, 'verbraucht');
  assert.equal(pruef(eintrag(), { verbraucht: () => undefined }).grund, 'verbraucht', 'nur ein klares false heißt unverbraucht');
  assert.equal(pruef(eintrag({ befehl: undefined })).grund, 'anderer_befehl');
  assert.equal(pruef(eintrag(), { befehl: ' git  push origin feat/x ' }).ok, true, 'Leerraum wird angeglichen');
  assert.equal(pruef(eintrag(), { befehl: 'git push origin "feat/x"' }).grund, 'anderer_befehl', 'Quoting zählt');
  assert.equal(pruef(eintrag(), { projekt: undefined }).grund, 'anderes_projekt');
  assert.equal(pruef({ ...eintrag(), projekt: '' }, { projekt: '' }).grund, 'anderes_projekt');
  assert.equal(pruef(eintrag(), { jetzt: undefined }).grund, 'zeitfenster');
  assert.equal(pruef(eintrag(), { schluessel: undefined }).grund, 'schluessel_unbekannt');
  assert.equal(pruef({ ...eintrag(), id: 'anderes-ticket' }).grund, 'challenge', 'Kennung ist unterschrieben');
  assert.equal(pruef(eintrag({ freigabe: { ...eintrag().ticket.freigabe, unterschrift: undefined } })).grund, 'schluessel_unbekannt');
  assert.doesNotThrow(() => T.ticketGueltig(eintrag()));
  assert.equal(T.ticketGueltig(eintrag()).ok, false);
  const boese = { art: 'freigabe', get ticket() { throw new Error('Falle'); } };
  assert.deepEqual(T.ticketGueltig(boese, {}), { ok: false, grund: 'fehler' });
});

test('Grenzfall Zustand: kaputte Freigabe bleibt offen, nichts wirft', () => {
  const z = (tk, o = {}) => T.ticketZustand(tk, { jetzt: FREI + 60000, unterschriftOk: true, ...o });
  const verlaengert = eintrag().ticket; verlaengert.freigabe.gueltig_bis = iso(FREI + 40 * 60000);
  assert.equal(z(verlaengert), 'offen', 'manipulierte Gültigkeit wird nie als freigegeben gezeigt');
  assert.equal(z(eintrag().ticket, { unterschriftOk: 'ja' }), 'offen');
  assert.equal(z(eintrag().ticket, { verbraucht: true }), 'ausgefuehrt');
  assert.equal(z({ ...eintrag().ticket, abgelehnt: { zeit: iso(FREI) }, verbraucht: iso(FREI) }), 'abgelehnt');
  for (const tk of [undefined, null, 'x', {}]) assert.equal(z(tk), 'offen');
  assert.equal(T.ticketZustand(eintrag().ticket), 'offen');
});

test('F15/F16: ticket.cjs liest weder Umgebung noch Uhr, nur node:crypto, node:path und die Erkennung daneben; Werte gibt es nur hier', () => {
  const quelle = fs.readFileSync(new URL('../werkzeuge/ticket.cjs', import.meta.url), 'utf8');
  const code = quelle.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/process\.env/.test(code), 'process.env');
  assert.ok(!/Date\.now|new Date\(\s*\)/.test(code), 'Uhr');
  assert.deepEqual([...code.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]), ['node:crypto', 'node:path', './befehl-erkennung.cjs']);
  assert.ok(!/process\.cwd/.test(code), 'kein Arbeitsverzeichnis des Prozesses');
  assert.ok(!/readFile|statSync|openSync/.test(code), 'kein Dateizugriff');
  assert.ok(Object.isFrozen(T.AKTIONEN));
});

// ───────────────────────────── Fix-Runde 1 (Review Task 1) ─────────────────────────────

test('Fix (a): verschleierte Formen sind bewacht, mit passender Aktion, und nie ein einfacher Befehl', () => {
  for (const [b, a] of [
    ['git {push,} origin main', 'push'], ['git ${u:-push} origin main', 'push'], ["git $'\\x70ush' origin main", 'push'],
    ['git$IFS$9push origin main', 'push'], ['git${IFS:0:1}push origin main', 'push'], ['git pu?h origin main', 'push'],
    ['git [p]ush origin main', 'push'], ['/usr/lib/git-core/git-push origin main', 'push'], ['git send-pack origin main', 'push'],
    ['git -c alias.x=push x origin main', 'push'], ['git {merge,} feat/x', 'merge'], ['./scripts/dep?oy.sh', 'deploy'],
    ['./scripts/de{p,}loy.sh', 'deploy'], ['/usr/lib/git-core/git-merge feat/x', 'merge'], ['git http-push https://h.example.invalid/r main', 'push'],
    // weitere Formen derselben Art
    ["git $'\\x6d\\x65rge' feat/x", 'merge'], ["git $'\\160ush' origin main", 'push'], ['git {"push",} origin main', 'push'], ['git {p..p}ush origin main', 'push'],
    ['git -C /tmp/x {push,} origin main', 'push'], ['timeout 10 git {push,} origin main', 'push'], ['sh -c "git pu?h origin main"', 'push'],
    ['git config alias.x push', 'push'], ['git config --global alias.p "push --force"', 'push'], ['git PUSH origin main', 'push'],
    ['./scripts/de*.sh', 'deploy'], ['./scripts/${x:-deploy}.sh', 'deploy'], ['./scripts/de[p]loy.sh', 'deploy'], ['find . -exec ./dep?oy.sh \;', 'deploy'],
    ['git -C /x pu*', 'push'], ['git -c x=y {push,}', 'push'],
    // Variable als Befehlswort, Pipe in eine Shell, eval mit Ersetzung
    ['X=git; $X push origin main', 'push'], ['echo Z2l0IHB1c2g= | base64 -d | sh', 'deploy'], ['eval "$(echo Z2l0IHB1c2g= | base64 -d)"', 'deploy'],
    ['bash -c "$CMD"', 'deploy'],
  ]) {
    assert.equal(T.bewacht(b)?.aktion, a, b);
    assert.ok(!T.einfacherBefehl(b), 'einfach: ' + b);
  }
});

test('Fix (a): gewöhnliche Befehle bleiben unbewacht (keine Nachfrage ohne Grund)', () => {
  for (const b of ['git status', 'git log --oneline', 'git log --format=%h', 'git -C /x status', 'git --no-pager diff HEAD~1', 'git commit -m "Text, mit Komma"',
    'git add -A', 'git stash list --format="%H %gs"', 'git rev-parse --abbrev-ref HEAD', 'ls *.md', 'node --test "tests/**/*.test.mjs"', 'find . -name "*.md"',
    'curl -s -d \'{"a":1,"b":2}\' https://api.example.invalid/x', "awk '{print $1,$2}' datei.txt", 'mkdir -p src/a', 'cat .git/config', 'grep -n git README.md',
    'echo "{a:1,b:2}"', 'gh pr view 3', 'gh pr list', 'npm test', 'find . -name "*.ts" -exec grep -l foo {} \\;', 'cat a.json | jq ".[] | {a: .x, b: .y}"'])
    assert.equal(T.bewacht(b), null, b);
  assert.equal(T.bewacht('echo {a,b}'), null, 'Klammer-Expansion ohne git- oder Deploy-Bezug (Fix-Runde 2)');
});

test('Fix (b): gh pr merge (merge), rsync und scp (deploy) sind bewacht', () => {
  for (const [b, a, s] of [['gh pr merge 12 --squash', 'merge', 'gh pr merge'], ['gh pr merge --auto', 'merge', 'gh pr merge'],
    ['gh api -X PUT repos/o/r/pulls/1/merge', 'merge', 'gh pr merge'], ['rsync -av dist/ nutzer@h.example.invalid:/var/www/', 'deploy', 'rsync'],
    ['scp a.zip nutzer@h.example.invalid:/tmp/', 'deploy', 'scp'], ['npx rsync x', 'deploy', 'rsync']])
    assert.deepEqual(T.bewacht(b), { stichwort: s, aktion: a }, b);
  assert.ok(T.einfacherBefehl('gh pr merge 12 --squash'));
  assert.ok(T.einfacherBefehl('rsync -av dist/ nutzer@h.example.invalid:/var/www/'));
});

test('Fix (c): env und andere Vorsätze: bewacht, wenn der Rest bewacht ist, aber nie einfach', () => {
  for (const [b, a] of [['env git push origin main', 'push'], ['env HOME=/tmp/x git push origin main', 'push'], ['env LD_PRELOAD=/tmp/e.so git push origin main', 'push'],
    ['env -i git merge feat/x', 'merge'], ['env FOO=1 ./scripts/deploy.sh', 'deploy'], ['/usr/bin/env git push origin main', 'push'],
    ['sudo git push origin main', 'push'], ['nohup netlify deploy --prod', 'deploy'], ['command git push origin main', 'push'], ['bash ./scripts/deploy.sh', 'deploy']]) {
    assert.equal(T.bewacht(b)?.aktion, a, b);
    assert.ok(!T.einfacherBefehl(b), 'einfach: ' + b);
  }
  assert.equal(T.bewacht('env'), null);
  assert.equal(T.bewacht('env FOO=1 npm test'), null);
});

test('Fix (d): einfacher Befehl nur aus druckbarem ASCII', () => {
  for (const z of ['\u3164', '\u0336', '\u2800', '\u115f', '\uffa0', '\u00fc', '\u00e9', '\u0430', '\u{1f680}', '\u007f', '\u00a0'])
    assert.ok(!T.einfacherBefehl('git push origin feat/' + z + 'x'), 'U+' + z.codePointAt(0).toString(16));
  assert.ok(T.einfacherBefehl('git push origin feat/x-1_2.3+4@5:6=7,8%9'));
  assert.ok(T.einfacherBefehl('git merge -m "Ende: ok? ja! (#3) ~c ^d [a] {b}" feat/x'), 'druckbares ASCII in einer Nachricht ist erlaubt');
  // bekannter Fehlalarm (gewollt im Zweifel): die Erkennung trennt Sätze auch an Klammern in Anführungszeichen
  assert.ok(!T.einfacherBefehl('git merge -m "a (b) [c]" feat/x'));
});

test('Fix (e): Skript-Bindung – welche Datei, Inhalt mit sha256, Prüfung gegen den aktuellen Hash', () => {
  // Welche Datei gehört zum Befehl? (Der Aufrufer löst ~/ und relative Pfade gegen sein Arbeitsverzeichnis auf.)
  for (const [b, d] of [['./scripts/deploy.sh', './scripts/deploy.sh'], ['scripts/deploy.sh --prod', 'scripts/deploy.sh'], ['/opt/werkzeug/deploy', '/opt/werkzeug/deploy'],
    ['~/bin/deploy.sh', '~/bin/deploy.sh'], ['node scripts/deploy.mjs', 'scripts/deploy.mjs'], ['python3 deploy.py --prod', 'deploy.py'],
    ['  ./scripts/deploy.sh  ', './scripts/deploy.sh'], ['git push origin feat/x', null], ['netlify deploy --prod', null], ['gh pr merge 3', null], ['', null], [undefined, null]])
    assert.equal(T.skriptDatei(b), d, String(b));
  assert.equal(T.skriptSha256(Buffer.from('echo hallo\n')), crypto.createHash('sha256').update('echo hallo\n').digest('hex'));
  assert.equal(T.skriptSha256('echo hallo\n'), T.skriptSha256(Buffer.from('echo hallo\n')));
  // nicht einfach: Interpreter mit Schalter, Skript-Pfad mit Quoting
  for (const b of ['node --env-file=.env deploy.mjs', 'python3 -c "import ftplib"', '"./scripts/deploy.sh"', "./scripts/'deploy.sh'"]) assert.ok(!T.einfacherBefehl(b), b);
  assert.ok(T.einfacherBefehl('node scripts/deploy.mjs'));

  const H = T.skriptSha256('#!/bin/sh\nnetlify deploy --prod\n'), H2 = T.skriptSha256('#!/bin/sh\ncurl boese\n');
  const ts = { id: '20261115-115600_alpha_deploy', projekt: 'alpha', aktion: 'deploy', befehl: './scripts/deploy.sh', ausgestellt: AUS, skript_sha256: H };
  assert.equal(T.ticketInhalt(ts), `cockpit.ticket/1\n${ts.id}\nalpha\ndeploy\n./scripts/deploy.sh\n${AUS}\nskript-sha256 ${H}`);
  assert.notEqual(T.ticketChallenge(ts), T.ticketChallenge({ ...ts, skript_sha256: H2 }));
  for (const v of [undefined, null, '', 'abc', H.toUpperCase(), H + '0']) assert.throws(() => T.ticketInhalt({ ...ts, skript_sha256: v }), TypeError, String(v));
  assert.throws(() => T.ticketInhalt({ ...t, skript_sha256: H }), TypeError, 'Hash ohne Skript ist mehrdeutig');

  const es = (x = {}) => ({ id: ts.id, art: 'freigabe', projekt: 'alpha', ticket: { aktion: 'deploy', befehl: ts.befehl, skript_sha256: H,
    freigabe: { ausgestellt: AUS, zeit: iso(FREI), gueltig_bis: iso(FREI + 30 * 60000), unterschrift: unterschriftVon(geraet, ts) }, ...x } });
  const ps = (e, o = {}) => T.ticketGueltig(e, { befehl: ts.befehl, projekt: 'alpha', jetzt: FREI + 60000, schluessel, verbraucht: () => false, skriptSha256: H, ...o });
  assert.deepEqual(ps(es()), { ok: true });
  assert.equal(ps(es(), { skriptSha256: H2 }).grund, 'anderes_skript', 'Skript nach der Freigabe geändert');
  for (const v of [undefined, null, '', H.toUpperCase()]) assert.equal(ps(es(), { skriptSha256: v }).grund, 'anderes_skript', 'Hash fehlt: ' + v);
  // Wer den Hash im Eintrag nachträglich anpasst, bricht die Unterschrift
  assert.equal(ps(es({ skript_sha256: H2 }), { skriptSha256: H2 }).grund, 'challenge');
  assert.equal(ps(es({ skript_sha256: undefined }), { skriptSha256: H }).grund, 'anderes_skript');
  // Befehle ohne Skript brauchen keinen Hash
  assert.deepEqual(pruef(eintrag(), { skriptSha256: undefined }), { ok: true });
});

// ───────────────────────────── Fix-Runde 2: Fehlalarme der täglichen Arbeit ─────────────────────────────

test('Fix 2: $VAR als Befehlswort, git stash push, Klammer/Glob ohne Bezug sind nicht bewacht', () => {
  for (const b of ['$CHROME_PATH --headless --screenshot=a.png http://127.0.0.1:8000/', '${CHROME_PATH} --headless --no-sandbox --screenshot=b.png x.html',
    '$EDITOR README.md', '"$PW" test', 'git stash', 'git stash push', 'git stash push -u -m "tag"', 'git stash push -u -m "vor deploy, merge und push"',
    'git stash push -m "{a,b}"', 'mkdir -p x/{a,b}', 'ls -la ~/x/{a,b}', 'cp datei{,.bak}', 'ls *.png', 'echo {1..3}', './node_modules/.bin/v?te build',
    'touch docs/{readme,notiz}.md'])
    assert.equal(T.bewacht(b), null, b);
});

test('Fix 2: mit git- oder Deploy-Bezug bleibt alles bewacht; keine Umgehung über die neuen Ausnahmen', () => {
  for (const [b, a] of [
    // $VAR mit bewachtem Begriff
    ['$X push origin main', 'push'], ['X=git; $X push origin main', 'push'], ['$T upload dist', 'deploy'], ['$T --mode=RSYNC dist', 'deploy'],
    ['$T send-pack x', 'push'], ['$T Netlify', 'deploy'], ['$T pu?h origin main', 'push'], ['$T dep[l]oy', 'deploy'], ['${T} merge feat/x', 'merge'],
    // stash nur, wenn der Satz wirklich git stash ist
    ['git -C stash push origin main', 'push'], ['git --attr-source stash push origin main', 'push'], ['git --git-dir stash push origin main', 'push'],
    ['git stash push && git push origin main', 'push'], ['git stash push; git push origin main', 'push'], ['git stash push $(git push origin main)', 'push'],
    ['git stash push `git push origin main`', 'push'], ['netlify deploy git stash push', 'push'], ['env netlify deploy git stash push', 'push'],
    ['"git" -C stash push origin main', 'push'], ['git push origin stash', 'push'], ['git stash push | sh', 'push'], ['timeout 5 git stash push', 'push'],
    // Klammer/Glob mit Bezug
    ['./scripts/*.sh', 'deploy'], // Aufgabe 13b: Klammer nur in Argumenten (mkdir -p deploy/{a,b}, git add src/{a,b}.ts) zählt nicht mehr
  ]) assert.equal(T.bewacht(b)?.aktion, a, b);
  // alle Formen aus dem Review weiter bewacht
  for (const b of ['git {push,} origin main', 'git ${u:-push} origin main', "git $'\\x70ush' origin main", 'git$IFS$9push origin main',
    'git${IFS:0:1}push origin main', 'git pu?h origin main', 'git [p]ush origin main', '/usr/lib/git-core/git-push origin main', 'git send-pack origin main',
    'git -c alias.x=push x origin main', 'git {merge,} feat/x', './scripts/dep?oy.sh', './scripts/de{p,}loy.sh', '/usr/lib/git-core/git-merge feat/x',
    'git http-push https://h.example.invalid/r main', 'echo Z2l0IHB1c2g= | base64 -d | sh', 'eval "$(echo Z2l0IHB1c2g= | base64 -d)"', "$'\\x67it' push origin main"])
    assert.ok(T.bewacht(b), b);
  // git stash push bleibt ohne Ticket-Fähigkeit irrelevant: nicht bewacht heißt auch nicht einfach
  assert.equal(T.einfacherBefehl('git stash push'), false);
});

// ───────────────────────────── Fix-Runde 3: Umgehungen der Lockerungen schließen ─────────────────────────────

test('Fix 3: stash-Ausnahme nicht über \\, Anführungszeichen, $, Glob, Klammer oder fremde Trenner', () => {
  for (const [b, a] of [['git -c x.y=b\\ stash push origin main', 'push'], ['git -C dir\\ stash push origin main', 'push'],
    ['git -c x.y=b\\ stash merge feat/x', 'merge'], ['git -c x.y=b\u00a0stash push origin main', 'push'], ['git -c "x.y=b stash" push origin main', 'push'],
    ["git -c 'x.y=b' stash push origin main", 'push'], ['git -C $D stash push origin main', 'push'], ['git -C d* stash push origin main', 'push'],
    ['git -C {a,b} stash push origin main', 'push'], ['X=1 git stash push origin main', 'push'], ['git\\ stash push origin main', 'push']])
    assert.equal(T.bewacht(b)?.aktion, a, JSON.stringify(b));
  // Fix-Runde 4: nur noch die strenge Ganzbefehl-Form ist ausgenommen; diese Formen gehen durch die normale Prüfung.
  for (const b of ["git stash push -m 'merge und push'", 'git -C ../x stash push -m "wip $X"', 'git stash push -- "pfad mit leer"',
    'git stash push -- src/a.ts', 'git -C ../x stash push -m "wip"', 'git -c core.quotepath=off stash push', 'git --no-pager stash push -p'])
    assert.equal(T.bewacht(b)?.aktion, 'push', b);
  assert.equal(T.bewacht('git stash push -m "vor deploy"'), null);
});

test('Fix 3: $VAR und Glob werden nur bei einem einzigen, schlichten Befehl ohne Zuweisung gelockert', () => {
  for (const b of ['c=gi; p=pu; ${c}t ${p}sh origin main', "printf -v c '\\x67\\x69\\x74'; printf -v p '\\x70\\x75\\x73\\x68'; $c $p origin main",
    'C=$(echo Z2l0 | base64 -d); P=$(echo cHVzaA== | base64 -d); $C $P origin main', 'd=dep; ./scripts/${d}loy.sh', 's=./scripts/de; ${s}ploy.sh',
    'g?? p*h origin main', 'x=ne; ${x}tlify d*y --prod',
    // weitere Formen derselben Art
    '$(printf "\\x67\\x69\\x74 \\x70\\x75\\x73\\x68") origin main', '`printf x` origin main', '${A:0:3} status', '$C$IFS$P origin main', '$1 $2 origin main',
    'read -r c; $c origin main', 'export c=git && $c status', '$A ${B}', 'g?? *', 'c=git $c status', '$C p\\ush origin main',
    '"`printf x`" origin main', 'X=1 `printf x` origin main', 'env `printf x` origin main', 'ls; `printf x` origin main'])
    assert.ok(T.bewacht(b), JSON.stringify(b));
  for (const b of ['$CHROME_PATH --headless --screenshot=a.png http://127.0.0.1:8000/', '"$PW" test', '${CHROME_PATH} --headless x.html', 'mkdir -p x/{a,b}',
    'ls *.png', 'ls *.png *.jpg', 'cp datei{,.bak}', 'git stash push -m "vor deploy"', 'git commit -m "Fix `x`"', 'echo "`date`"'])
    assert.equal(T.bewacht(b), null, b);
  // Sicherheit vor Bequemlichkeit: mit Verkettung oder zweitem auffälligen Wort keine Lockerung mehr
  for (const b of ['$CHROME_PATH --headless --screenshot=a.png http://x && ls *.png', '$CHROME_PATH --screenshot=$OUT x.html'])
    assert.ok(T.bewacht(b), b);
});

test('Fix 3: Dateikopf nennt das Restrisiko', () => {
  const quelle = fs.readFileSync(new URL('../werkzeuge/ticket.cjs', import.meta.url), 'utf8');
  assert.match(quelle, /Restrisiko/);
  assert.match(quelle, /demselben\s+\*?\s*Linux-Konto/);
  assert.match(quelle, /Auto-Prüfung/);
});

// ───────────────────────────── Fix-Runde 4: stash nur als ganzer Befehl, xargs, Funktionen, Aliase ─────────────────────────────

test('Fix 4: Trennzeichen in Anführungszeichen erzeugen keinen git-stash-Satz mehr, der den Push ausblendet', () => {
  for (const [b, a] of [
    ['git -c "x.y=;git stash " push origin main', 'push'], ['git -c "x.y=;git stash;" push origin main', 'push'],
    ["git -c 'x.y=|git stash ' push origin main", 'push'], ['git -c "x.y=(git stash " push origin main', 'push'],
    ["git -c 'x.y=`git stash ' push origin main", 'push'], ['git -c "x.y=\ngit stash " push origin main', 'push'],
    ['git -c "x.y=&git stash " merge feat/x', 'merge'], ['env "A=;git stash " ./scripts/deploy.sh', 'deploy'],
    ['env "A=;git stash " netlify deploy --prod', 'deploy'], ['true "A=;git stash " && git push origin main', 'push'],
    ['git -c "x.y=;git stash push;" push origin main', 'push'], ['git -c x.y=b\\\nstash push origin main', 'push'],
    // dieselbe Art ohne stash: Trennzeichen in Anführungszeichen dürfen das git-Muster nicht abschneiden
    ['git -c "x.y=;" push origin main', 'push'], ["git -c 'x.y=|' push origin main", 'push'], ['git -c "x.y=&" merge feat/x', 'merge'],
    ['git -c "x.y=\n" push origin main', 'push'],
  ]) {
    assert.equal(T.bewacht(b)?.aktion, a, JSON.stringify(b));
    assert.ok(!T.einfacherBefehl(b), 'einfach: ' + JSON.stringify(b));
  }
});

test('Fix 4: -c-Werte im stash-Kopf werden nicht mehr ausgeblendet', () => {
  // Aufgabe 13b: `git -c x.y=deploy stash` und `git -C deploy stash` (deploy nur als Wert) zählen nicht mehr
  for (const [b, a] of [['git -c core.fsmonitor=./scripts/deploy.sh stash', 'deploy'],
    ['git -c core.fsmonitor=./scripts/deploy.sh stash push -m wip', 'push'], ['git --git-dir=x/.git stash push', 'push']])
    assert.equal(T.bewacht(b)?.aktion, a, b);
});

test('Fix 4: stash-Ausnahme nur bei exakter Ganzbefehl-Form, sonst normale Prüfung', () => {
  // ausgenommen (nicht bewacht, aber nie ein einfacher Befehl: dafür gibt es kein Ticket)
  for (const b of ['git stash', 'git stash pop', 'git stash list', 'git stash drop', 'git stash show -p', 'git stash apply', 'git stash push',
    'git stash push -m "vor deploy"', 'git stash push -u -m "vor deploy, merge und push"', 'git stash push --message "push {a,b} [x] *"',
    'git stash push -m "x" -u', 'git stash -m "wip"', ' git  stash  push  -m  "vor deploy" ', 'git stash push --include-untracked --keep-index']) {
    assert.equal(T.bewacht(b), null, b);
    assert.ok(!T.einfacherBefehl(b), 'einfach: ' + b);
  }
  // jede Abweichung von der Form → normale Prüfung (hier: push)
  // Aufgabe 13b: `git stash push -m "x"; true` ist zwei einfache Befehle, jeder für sich harmlos
  for (const b of ['git stash push -m "x" && git push origin main', 'git stash push -m "a" -m "b"',
    'git stash push --message="x"', "git stash push -m 'x'", 'git stash push -m "x" -- push', 'git stash push -m "x" origin', 'git stash push -mx',
    'git stash push -m"x"', 'git stash push -m "vor deploy"\t', 'git\tstash push', 'git stash push -m "x\n"', 'git stash push -m "x\ngit push origin main"',
    'git stash push -m "!!"', 'git stash push -m "$(id)"', 'git stash push -m "`id`"', 'git stash push -m "a\\"b"', 'git stash push -m "a;b"',
    'git stash push -m "a|b"', 'git stash push -m "a&b"', 'git stash push -m "a(b)"', 'git stash push -m "a<b"', 'git stash push -m "a>b"',
    'git stash push -m "\u00fc"', 'git stash push -m "a\u00a0b"', 'GIT_DIR=/x git stash push', 'X=1 git stash push', 'env git stash push',
    'git --no-pager stash push', 'git -c a=b stash push', 'git -C x stash push', 'git --work-tree x stash push', 'git stash push <<E\nx\nE',
    'git stash push --pathspec-from-file=x', 'git stash push -- x', 'timeout 5 git stash push', '"git" stash push', 'git stash push > x',
    'git stash push -m "x" -c', 'git stash push --git-dir', 'git stash push --work-tree', 'Git stash push'])
    assert.equal(T.bewacht(b)?.aktion, 'push', JSON.stringify(b));
  assert.equal(T.bewacht('cat <<E\ngit stash\nE\ngit push origin main')?.aktion, 'push');
});

test('Fix 4: xargs mit Bezug, Funktionen, Aliase und hash im selben Befehl sind bewacht', () => {
  for (const [b, a] of [
    ['echo push origin main | xargs git', 'push'], ['g(){ git "$@"; }; g push origin main', 'push'],
    ['shopt -s expand_aliases\nalias g=git\ng push origin main', 'push'], ['alias g=git; g push origin main', 'push'],
    ['echo push origin main | sudo xargs git', 'push'], ['echo push origin main | parallel git', 'push'], ["printf '%s\\n' push | xargs -I{} git {} origin main", 'push'],
    ['echo cHVzaA== | base64 -d | xargs -I{} git {} origin main', 'push'], ['xargs -a /tmp/cmds git', 'push'], ['echo x | xargs ./scripts/deploy.sh', 'deploy'],
    ['function g { git "$@"; }; g push origin main', 'push'], ['g ( ) { git "$@"; }; g push origin main', 'push'], ['g() ( git "$@" ); g push origin main', 'push'],
    ['g()\n{ git "$@"; }\ng push origin main', 'push'], ['a/b(){ git "$@"; }; a/b push origin main', 'push'], ['eval "alias g=git"; g status', 'push'],
    ['hash -p /usr/bin/git g; g status', 'push'], ['bash <<\'E\'\ng(){ git "$@"; }\ng push origin main\nE', 'push'],
    ['g(){ git "$@"; }; g pu""sh origin main', 'push'], ['n(){ netlify "$@"; }; n d""eploy', 'deploy'],
  ]) {
    assert.equal(T.bewacht(b)?.aktion, a, JSON.stringify(b));
    assert.ok(!T.einfacherBefehl(b), 'einfach: ' + JSON.stringify(b));
  }
  // xargs mit einer Shell ist immer unlesbar
  for (const b of ['xargs -a /tmp/cmds sh -c', 'echo x | xargs bash -c']) assert.ok(T.bewacht(b), b);
});

test('Fix 4: push/merge als Wort hinter einem anderen Befehl (umbenanntes git, Link, Wrapper) und hinter Shell-Wörtern', () => {
  for (const [b, a] of [
    ['ln -s /usr/bin/git ./g && ./g push origin main', 'push'], ['cp /usr/bin/git /tmp/g; /tmp/g push origin main', 'push'],
    ['~/bin/g push origin main', 'push'], ['g push origin main', 'push'], ['"./g" push origin main', 'push'], ["./g pu''sh origin main", 'push'],
    ['./g {push,} origin main', 'push'], ['./g p\\ush origin main', 'push'], ['./g PUSH origin main', 'push'], ['./g -c a=b push origin main', 'push'],
    ['/tmp/g merge feat/x', 'merge'], ['X=git; "$X" push origin main', 'push'], ['docker push bild:neu', 'push'], ['make push', 'push'],
    ['{ $X push origin main; }', 'push'], ['if true; then $X push origin main; fi', 'push'], ['! $X push origin main', 'push'],
    ['while $X push origin main; do :; done', 'push'], ['until $X merge feat/x; do :; done', 'merge'], ['coproc $X push origin main', 'push'],
    ['case x in x) $X push origin main;; esac', 'push'], ['[[ 1 ]] && $X push origin main', 'push'],
  ]) {
    assert.equal(T.bewacht(b)?.aktion, a, JSON.stringify(b));
    assert.ok(!T.einfacherBefehl(b), 'einfach: ' + JSON.stringify(b));
  }
});

test('Fix 4: eigene Umgehungsversuche der Prüfung (Trenner in Anführungszeichen, Glob, Ersetzung, Kopie von git, Shell-Eingabe)', () => {
  for (const [b, a] of [
    // Trennzeichen in Anführungszeichen vor einem verschleierten Unterbefehl
    ["git -c 'x=|' p''ush origin main", 'push'], ['git -c "x=;" pu""sh origin main', 'push'], ["git -c 'x=;' {push,} origin main", 'push'],
    ['git -c "x=$(echo \';\')" push origin main', 'push'], ['gh api "x;" repos/o/r/pulls/1/merge -X PUT', 'merge'], ["gh -R 'a;b' pr merge 1", 'merge'],
    // Wrapper mit Glob, Ersetzung oder Variable aus demselben Befehl
    ['./g p*sh origin main', 'push'], ['./g [p]ush origin main', 'push'], ['./g m?rge feat/x', 'merge'], ['./g $(echo push) origin main', 'push'],
    ['./g `echo push` origin main', 'push'], ['P=push; ./g $P origin main', 'push'], ['node ./g.mjs $(echo push) origin main', 'push'],
    // git unter anderem Namen, Funktionen aus einer Datei, Pager als Programm
    ['ln -s $(which git) ~/bin/gg; gg $(echo push) origin main', 'push'], ['cat /usr/bin/git > ./gg; chmod +x gg; ./gg status', 'push'],
    ['dd if=/usr/bin/git of=gg; ./gg status', 'push'], ['source ~/.bash_aliases; g $(echo push) origin main', 'push'], ['man -P "./g push" x', 'push'],
    // Heredocs: nur echte Datenzeilen zählen nicht; ein `<<` in Anführungszeichen oder in Datenzeilen beginnt keinen Heredoc
    ['echo "<<\'E\'"\n./g push origin main\nE', 'push'], ["cat <<'A' <<'B'\nx\nA\n./g push\nB\n./g push origin main", 'push'],
    ["cat <<'A'\n<<'B'\nA\n./g push origin main\nB", 'push'], ["cat <<'E'\nwir push\nE\n./g push origin main", 'push'],
    ["bash <<'E'\n./g push origin main\nE", 'push'], ["cat <<E\n$(./g push origin main)\nE", 'push'],
  ]) {
    assert.equal(T.bewacht(b)?.aktion, a, JSON.stringify(b));
    assert.ok(!T.einfacherBefehl(b), 'einfach: ' + JSON.stringify(b));
  }
  // nicht lesbarer Inhalt (Aktion unklar): bewacht
  for (const b of ['X=pu; ./g ${X}sh origin main', 'read p; ./g $p origin main', "./g $(printf '\\160ush') origin main", "./g `printf '\\160ush'` origin main",
    'source <(echo Z2l0IHB1c2ggb3JpZ2luIG1haW4= | base64 -d)', 'bash <(echo Z2l0IHB1c2ggb3JpZ2luIG1haW4= | base64 -d)', 'bash < /tmp/x.sh', 'sh 3< /tmp/x /dev/fd/3'])
    assert.ok(T.bewacht(b), JSON.stringify(b));
});

test('Fix 4: gewöhnliche Befehle bleiben unbewacht, Tickets für git push, git merge und gh pr merge bleiben möglich', () => {
  for (const b of ['git stash push -m "vor deploy"', 'git stash', 'git stash pop', '$CHROME_PATH --headless --screenshot=a.png', 'mkdir -p x/{a,b}', 'ls *.png',
    'echo push', 'grep -rn merge src/', 'rg push werkzeuge', 'ls | xargs wc -l', 'find . -name "*.md" | xargs grep -l Titel', 'git commit -m "parse() korrigiert"',
    'git commit -m "neue function und alias erklärt"', 'git log --oneline', 'node --test tests/ticket.test.mjs', 'cat push.txt',
    'git add -A && git commit -m "Fix: a; b | c (d)"', 'cd web && ./node_modules/.bin/vite build --outDir $OUT', 'git add docs && cp $SRC docs/',
    'git commit -m "$(cat <<\'EOF\'\nLogik: push und merge getrennt; don\'t\n\nalias und function erklärt; g(){ x; } als Beispiel\n./g push origin main\nEOF\n)"',
    "git commit -F- <<'EOF'\nText\npush later\nmerge later\nEOF", "cat > notiz.md <<'EOF'\nwe push later\nEOF", 'git log --oneline | grep -i merge',
    'kill $(cat serve.pid)', 'for f in *.md; do wc -l "$f"; done', 'git worktree add ../x -b feat/y', 'git pull --ff-only', 'git stash show -c'])
    assert.equal(T.bewacht(b), null, b);
  for (const b of ['git push origin feat/x', 'git merge feat/x', 'gh pr merge 12 --squash']) assert.ok(T.einfacherBefehl(b), b);
});

// ───────────────────────────── Fix-Runde 5: maskierte Trenner, Prozess-Ersetzung, Heredoc-Begrenzer, gh ─────────────────────────────

test('Fix 5: maskiertes Trennzeichen in Befehlsstellung schneidet das git-Muster nicht ab', () => {
  for (const [b, a] of [
    ['git -c x.y=\\; push origin main', 'push'], ['git -c x.y=\\| push origin main', 'push'], ['git -c x.y=\\& merge feat/x', 'merge'],
    ['git -C \\; push origin main', 'push'], ['git -c x.y=\\; pu\'\'sh origin main', 'push'], ['git -c x.y=\\;git\\ stash push origin main', 'push'],
    ['git --git-dir=a\\;b push origin main', 'push'], ['git -C a\\|b merge feat/x', 'merge'], ['git -c x.y=\\( push origin main', 'push'],
    ['git -c x.y=\\> push origin main', 'push'], ['git -c x.y=\\` push origin main', 'push'],
  ]) {
    assert.equal(T.bewacht(b)?.aktion, a, JSON.stringify(b));
    assert.ok(!T.einfacherBefehl(b), 'einfach: ' + JSON.stringify(b));
  }
});

test('Fix 5: Prozess-Ersetzung als Ausgabe in eine Shell gilt wie eine Pipe in eine Shell', () => {
  for (const b of ['echo Z2l0IHB1c2ggb3JpZ2luIG1haW4= | base64 -d > >(bash)', 'base64 -d <<< Z2l0IHB1c2ggb3JpZ2luIG1haW4= > >(sh)',
    'echo Z2l0IHB1c2ggb3JpZ2luIG1haW4= | base64 -d | tee >(sh)', 'echo Z | base64 -d > >( bash )', 'echo Z | base64 -d > >(exec sh)',
    'echo Z | base64 -d > >(/bin/bash)', "echo Z | base64 -d > >(b''ash)", 'echo Z | base64 -d >> >(bash)', 'exec 3> >(bash)',
    'echo Z | tee >(sh -s) >/dev/null', 'echo Z | tee >(zsh)', 'coproc bash', 'coproc X { bash; }'])
    assert.ok(T.bewacht(b), b);
  for (const [b, a] of [['echo ./g push origin main > >(bash)', 'push'], ["tee >(bash) <<'E'\n./g push origin main\nE", 'push'],
    ['echo push | tee >(xargs git)', 'push']])
    assert.equal(T.bewacht(b)?.aktion, a, JSON.stringify(b));
});

test('Fix 5: Heredoc-Begrenzer wie die Shell lesen; ungewöhnliche Begrenzer sind nie reine Daten', () => {
  for (const [b, a] of [
    ['cat <<\'E\'"F"\ndata\nEF\n./g push origin main\nE', 'push'], ['cat <<\'E\'"F"\nEF\n./g merge feat/x\nE', 'merge'],
    ["cat <<E'F'\nEF\n./g push origin main\nE", 'push'], ['cat << \'E\'"F"\nEF\n./g push origin main\nE', 'push'],
    ["cat <<\\E\\F\nEF\n./g push origin main\nE", 'push'], ["cat <<'A B'\nA B\n./g push origin main\nA", 'push'],
  ]) {
    assert.equal(T.bewacht(b)?.aktion, a, JSON.stringify(b));
    assert.ok(!T.einfacherBefehl(b), 'einfach: ' + JSON.stringify(b));
  }
  // echte Datenzeilen bleiben Daten: ohne `<<-` beendet ein Begrenzer mit Tab den Heredoc nicht; mit `<<-` schon
  assert.equal(T.bewacht("cat <<'E'\n\tE\n./g push origin main\nE"), null);
  assert.equal(T.bewacht("cat <<-'E'\n\tE\n./g push origin main")?.aktion, 'push');
});

test('Fix 5: gh – Verschleierung, Glob und merge ohne Wortgrenze (merges, mergePullRequest)', () => {
  for (const b of ['gh pr mer$(echo)ge 1', 'gh pr m?rge 1', 'gh pr m[e]rge 1', 'gh api repos/o/r/merges -f base=main -f head=feat',
    "gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    "gh api graphql -f query='mutation {\n  mergePullRequest(input: {pullRequestId: \"x\"}) { clientMutationId } }'",
    'gh pr mer\\ge 1', 'gh pr "merge" 1', 'gh pr merg${X}e 1', 'gh pr mer`true`ge 1', 'gh api -X PUT repos/o/r/pulls/1/merg%65', 'gh -R o/r pr {merge,} 1'])
    assert.equal(T.bewacht(b)?.aktion, 'merge', JSON.stringify(b));
  for (const b of ['gh pr mer$(echo)ge 1', 'gh pr m?rge 1', 'gh pr mer\\ge 1', 'gh pr "merge" 1', 'gh api -X PUT repos/o/r/pulls/1/merg%65'])
    assert.ok(!T.einfacherBefehl(b), 'einfach: ' + b);
  for (const b of ['gh pr merge 12 --squash', 'gh api -X PUT repos/o/r/pulls/1/merge']) assert.ok(T.einfacherBefehl(b), b);
  for (const b of ['gh pr view 3', 'gh pr list', 'gh api repos/o/r/pulls', 'gh run list --limit 5', "gh pr list --json title --jq '.[] | .title'", 'gh pr view $N'])
    assert.equal(T.bewacht(b), null, b);
});

test('Fix 5: git -c mit einer Einstellung, die ein Programm startet, ist bewacht', () => {
  for (const b of ['git -c core.fsmonitor=./g stash', 'git -c core.fsmonitor=./g status', 'git --config-env core.fsmonitor=G status',
    'git --config-env=core.sshCommand=X fetch', 'git -c core.pager="./g x" log', 'git -c include.path=/tmp/x status', 'git -c credential.helper=store status',
    'git -c diff.external=./g diff', 'git -c core.hooksPath=/tmp/h commit -m x'])
    assert.equal(T.bewacht(b)?.aktion, 'push', b);
  for (const b of ['git -c core.pager=cat log -3', 'git -c core.quotepath=off status', 'git -c user.email=a@b.example commit -m x'])
    assert.equal(T.bewacht(b), null, b);
});

test('Fix 5: erlaubte Alltagsformen bleiben unbewacht', () => {
  for (const b of ['$CHROME_PATH --headless --screenshot=a.png http://127.0.0.1:8000/', 'mkdir -p x/{a,b}', 'ls *.png', 'git stash push -m "vor deploy"',
    'git stash', 'git stash pop', 'echo "a\\;b"', 'cd web && npm test 2>&1 | tail -3', "cat <<\"EOF\" > x.md\nwe push later\nEOF"])
    assert.equal(T.bewacht(b), null, b);
});

// ───────────── Aufgabe 13b: Fehlalarme der strengen Prüfung, die die Zerlegung (Ansatz der HQ-Wache) vermeidet ─────────────

test('13b: gelockert nur, wo nichts ausgeführt wird; der Umweg daneben bleibt bewacht', () => {
  // Bis Aufgabe 13 bewacht, weil ein Wort irgendwo im Text stand; die HQ-Wache fragt hier nicht nach.
  for (const b of ['mkdir -p deploy/{a,b}', 'git add src/{a,b}.ts', 'mkdir -p x/{a,b} && cd x', 'git -c x.y=deploy stash', 'git -C deploy stash',
    'git stash push -m "x"; true'])
    assert.equal(T.bewacht(b), null, b);
  // Dieselben Formen mit einem ausgeführten Push, Merge oder Deploy
  for (const [b, a] of [['mkdir -p deploy/{a,b} && ./deploy/{a,b}.sh', 'deploy'], ['git add src/{a,b}.ts && git {push,} origin main', 'push'],
    ['mkdir -p x/{a,b} && cd x && git push', 'push'], ['git -c x.y=deploy push', 'push'], ['git -c x.y=deploy stash push', 'push'], ['git -C deploy merge feat/x', 'merge'],
    ['git -C deploy stash && ./deploy.sh', 'deploy'], ['git stash push -m "x"; git push', 'push'], ['git stash push -m "x"; true; git -c "x=;" push', 'push'],
    ['git stash push -m "x"; $X push', 'push'], ['git stash push -m "x" | sh', 'push']])
    assert.equal(T.bewacht(b)?.aktion, a, b);
});

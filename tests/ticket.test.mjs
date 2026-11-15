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
  for (const b of ['git merge feat/x', 'netlify deploy --prod --dir dist', './scripts/deploy.sh', 'lftp -f deploy.lftp', 'git push -u origin feat/x', 'git merge --no-ff -m "Zusammenführen feat/x" feat/x'])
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

test('F15/F16: ticket.cjs liest weder Umgebung noch Uhr, nur node:crypto; Werte gibt es nur hier', () => {
  const quelle = fs.readFileSync(new URL('../werkzeuge/ticket.cjs', import.meta.url), 'utf8');
  const code = quelle.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/process\.env/.test(code), 'process.env');
  assert.ok(!/Date\.now|new Date\(\s*\)/.test(code), 'Uhr');
  assert.deepEqual([...code.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]), ['node:crypto']);
  assert.ok(Object.isFrozen(T.AKTIONEN));
});

// Identitätsquelle (Teil 3 der Sicherheitsprüfung): „tailscale“ oder „cloudflare-access“, per Konfiguration, ausschließlich.
// Cloudflare-Tokens sind hier selbst signiert (eigenes RSA-Schlüsselpaar als „Team-Schlüssel“), die Schlüssel-Adresse
// wird über eine Abruf-Attrappe bedient. Es geht kein Aufruf nach außen.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { pruefeAccessJwt, erstelleSchluesselbund } from '../server/auth/identitaet.mjs';
import { pruefeConfig, ConfigFehler } from '../server/config.mjs';
import { erzeugeEinladung } from '../server/auth/einladung.mjs';
import { aufraeumen } from './hilfen.mjs';
import { baueHeim, testConfig, starteApp, schreibeOberflaeche, LOGIN } from './fixture.mjs';
import { neuesGeraet } from './passkey-geraet.mjs';

const TEAM = 'https://testteam.cloudflareaccess.com';
const AUD = 'a'.repeat(32) + '0123456789abcdef0123456789abcdef';
const EMAIL = 'inhaber@example.com';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

function neuerSchluessel(kid) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' } };
}
/** Baut ein Token wie Cloudflare Access (Kopf, Inhalt, RS256-Signatur). */
function token(s, inhalt = {}, kopf = {}) {
  const jetzt = Math.floor(Date.now() / 1000);
  const k = b64({ alg: 'RS256', kid: s.kid, typ: 'JWT', ...kopf });
  const p = b64({ aud: [AUD], email: EMAIL, exp: jetzt + 600, iat: jetzt - 5, nbf: jetzt - 5, iss: TEAM, type: 'app', sub: 'u-1', country: 'DE', ...inhalt });
  return `${k}.${p}.${crypto.sign('sha256', Buffer.from(`${k}.${p}`), s.privateKey).toString('base64url')}`;
}
/** Abruf-Attrappe: liefert die aktuellen Team-Schlüssel und zählt die Abrufe. */
function attrappe(schluessel) {
  const z = { abrufe: 0, aus: false, schluessel };
  z.abruf = async (url, opt) => {
    z.abrufe++;
    assert.equal(url, `${TEAM}/cdn-cgi/access/certs`);
    assert.equal(opt.method, 'GET'); assert.equal(opt.redirect, 'error');
    if (z.aus) throw Object.assign(new Error('weg'), { name: 'TypeError' });
    return { status: 200, json: async () => ({ keys: z.schluessel.map((s) => s.jwk) }) };
  };
  return z;
}

const A = neuerSchluessel('kid-aktuell');
const B = neuerSchluessel('kid-neu');
const FREMD = neuerSchluessel('kid-aktuell'); // gleiche Kennung, anderer Schlüssel

test('Cloudflare-JWT: Signatur, Aussteller, Zielgruppe, Ablauf, Art und E-Mail werden geprüft', async () => {
  let jetzt = Date.now();
  const z = attrappe([A]);
  const bund = erstelleSchluesselbund({ teamDomain: TEAM, abruf: z.abruf, uhr: () => jetzt });
  const opt = { teamDomain: TEAM, aud: [AUD], emails: [EMAIL], schluesselbund: bund, uhr: () => jetzt };
  const s = Math.floor(jetzt / 1000);

  assert.deepEqual(await pruefeAccessJwt(token(A), opt), { ok: true, login: EMAIL });
  assert.deepEqual(await pruefeAccessJwt(token(A, { email: 'Inhaber@Example.com' }), opt), { ok: true, login: EMAIL }, 'Groß-/Kleinschreibung');
  const faelle = [
    ['fehlt', ''], ['format', 'abc'], ['format', 'a.b'], ['format', 'a.b.c.d'], ['format', 'x'.repeat(17000) + '.a.b'],
    ['signatur', token(FREMD)],
    ['signatur', (() => { const t = token(A).split('.'); t[1] = b64({ aud: [AUD], email: 'angreifer@example.com', exp: s + 600, iss: TEAM }); return t.join('.'); })()],
    ['algorithmus', token(A, {}, { alg: 'none' }).split('.').slice(0, 2).join('.') + '.AA'],
    ['algorithmus', (() => { // HS256 mit dem öffentlichen Schlüssel als Geheimnis (Algorithmus-Verwechslung)
      const k = b64({ alg: 'HS256', kid: A.kid }); const p = b64({ aud: [AUD], email: EMAIL, exp: s + 600, iss: TEAM });
      const pem = crypto.createPublicKey({ key: A.jwk, format: 'jwk' }).export({ type: 'spki', format: 'pem' });
      return `${k}.${p}.${crypto.createHmac('sha256', pem).update(`${k}.${p}`).digest('base64url')}`;
    })()],
    ['algorithmus', token(A, {}, { typ: 'at+jwt' })],
    ['schluessel_unbekannt', token(neuerSchluessel('kid-unbekannt'))],
    ['aussteller', token(A, { iss: 'https://anderesteam.cloudflareaccess.com' })],
    ['zielgruppe', token(A, { aud: ['f'.repeat(64)] })],
    ['zielgruppe', token(A, { aud: [] })],
    ['abgelaufen', token(A, { exp: s - 31 })],
    ['abgelaufen', token(A, { exp: undefined })],
    ['abgelaufen', token(A, { exp: String(s + 600) })],
    ['noch_nicht_gueltig', token(A, { nbf: s + 120 })],
    ['noch_nicht_gueltig', token(A, { iat: s + 120 })],
    ['typ', token(A, { type: 'org' })],
    ['email_nicht_freigegeben', token(A, { email: 'fremd@example.com' })],
    ['email_nicht_freigegeben', token(A, { email: undefined, common_name: 'dienst.access', sub: '' })], // Dienst-Token
  ];
  for (const [grund, t] of faelle) assert.deepEqual(await pruefeAccessJwt(t, opt), { ok: false, grund }, grund);
  assert.equal((await pruefeAccessJwt(token(A, { exp: s - 10 }), opt)).ok, true, '30 s Spiel für die Uhr');
  assert.equal((await pruefeAccessJwt(token(A, { aud: AUD }), opt)).ok, true, 'aud auch als Zeichenkette');
  // Ablauf über die Zeit
  const t = token(A, { exp: s + 60 });
  jetzt += 91 * 1000;
  assert.deepEqual(await pruefeAccessJwt(t, opt), { ok: false, grund: 'abgelaufen' });
});

test('Cloudflare-Schlüssel: Zwischenspeicher, Nachladen bei neuer Kennung (höchstens einmal je Minute), Ausfall lehnt ab', async () => {
  let jetzt = Date.now();
  const z = attrappe([A]);
  const bund = erstelleSchluesselbund({ teamDomain: TEAM, abruf: z.abruf, uhr: () => jetzt });
  const opt = () => ({ teamDomain: TEAM, aud: [AUD], emails: [EMAIL], schluesselbund: bund, uhr: () => jetzt });
  for (let i = 0; i < 5; i++) assert.equal((await pruefeAccessJwt(token(A), opt())).ok, true);
  assert.equal(z.abrufe, 1, 'einmal geladen');
  // Schlüsselwechsel bei Cloudflare: neues Token mit neuer Kennung
  z.schluessel = [A, B];
  assert.equal((await pruefeAccessJwt(token(B), opt())).grund, 'schluessel_unbekannt', 'innerhalb der ersten Minute kein Nachladen');
  jetzt += 61 * 1000;
  assert.equal((await pruefeAccessJwt(token(B), opt())).ok, true, 'nach einer Minute nachgeladen');
  assert.equal(z.abrufe, 2);
  for (let i = 0; i < 5; i++) await pruefeAccessJwt(token(neuerSchluessel('kid-x' + i)), opt());
  assert.equal(z.abrufe, 2, 'Unsinns-Kennungen lösen kein Dauer-Nachladen aus');
  // Ausfall der Schlüssel-Adresse von Anfang an: nie durchwinken
  const z2 = attrappe([A]); z2.aus = true;
  const bund2 = erstelleSchluesselbund({ teamDomain: TEAM, abruf: z2.abruf, uhr: () => jetzt });
  assert.deepEqual(await pruefeAccessJwt(token(A), { ...opt(), schluesselbund: bund2 }), { ok: false, grund: 'schluessel_nicht_erreichbar' });
  // Schlüssel unter 2048 Bit oder falscher Art werden nicht übernommen
  const klein = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
  const z3 = attrappe([{ kid: 'k', jwk: { ...klein.publicKey.export({ format: 'jwk' }), kid: 'k' } }, { kid: 'e', jwk: { kty: 'EC', kid: 'e', crv: 'P-256', x: 'a', y: 'b' } }]);
  const bund3 = erstelleSchluesselbund({ teamDomain: TEAM, abruf: z3.abruf, uhr: () => jetzt });
  assert.equal((await pruefeAccessJwt(token({ kid: 'k', privateKey: klein.privateKey }), { ...opt(), schluesselbund: bund3 })).ok, false);
});

test('Konfiguration: Quelle ausdrücklich, Cloudflare nur mit Team-Domain, AUD und E-Mails; „keine“ nur auf localhost', () => {
  const basis = (auth) => pruefeConfig({ mandant: 't', home: '/h', register: 'r', inbox: 'i', port: 7400, auth });
  const cf = { quelle: 'cloudflare-access', rp_id: 'cockpit.example.app', origin: 'https://cockpit.example.app', cloudflare: { team_domain: TEAM + '/', aud: AUD, emails: ['Inhaber@Example.com'] } };
  const c = basis(cf);
  assert.equal(c.auth.quelle, 'cloudflare-access');
  assert.deepEqual([c.auth.cloudflare.team_domain, c.auth.cloudflare.aud, c.auth.cloudflare.emails], [TEAM, [AUD], [EMAIL]]);
  assert.equal(c.auth.tailscale_pruefen, false); assert.deepEqual(c.auth.tailscale_logins, []);
  assert.equal(basis({ rp_id: 'x.example', origin: 'https://x.example', tailscale_logins: ['a@b.c'] }).auth.quelle, 'tailscale', 'Standard bleibt tailscale');
  assert.equal(basis({ rp_id: 'localhost', origin: 'http://localhost:7400', tailscale_pruefen: false }).auth.quelle, 'keine', 'alte Schreibweise');
  const schlecht = [
    { ...cf, cloudflare: { ...cf.cloudflare, team_domain: 'https://testteam.example.com' } },
    { ...cf, cloudflare: { ...cf.cloudflare, team_domain: 'http://testteam.cloudflareaccess.com' } },
    { ...cf, cloudflare: { ...cf.cloudflare, aud: [] } }, { ...cf, cloudflare: { ...cf.cloudflare, aud: 'kurz' } },
    { ...cf, cloudflare: { ...cf.cloudflare, emails: [] } }, { ...cf, cloudflare: undefined },
    { ...cf, quelle: 'beides' }, { ...cf, tailscale_pruefen: false },
    { rp_id: 'x.example', origin: 'https://x.example', tailscale_pruefen: false },
    { rp_id: 'x.example', origin: 'https://x.example', quelle: 'keine' },
    { rp_id: 'x.example', origin: 'https://x.example', quelle: 'tailscale', tailscale_logins: [] },
  ];
  for (const a of schlecht) assert.throws(() => basis(a), ConfigFehler, JSON.stringify(a));
});

// ───────── Am HTTP-Dienst ─────────
let f, a, z;
const CF_ORIGIN = 'https://cockpit.test.example';
before(async () => {
  f = baueHeim('cf');
  schreibeOberflaeche(f.heim);
  z = attrappe([A]);
  const config = testConfig(f.heim, null, {
    auth: { quelle: 'cloudflare-access', rp_id: 'cockpit.test.example', origin: CF_ORIGIN, cloudflare: { team_domain: TEAM, aud: [AUD], emails: [EMAIL, 'zweite@example.com'] } },
  });
  a = await starteApp(config, { abruf: z.abruf });
});
after(async () => { await a.stopp(); aufraeumen(f.heim); });
const mit = (jwt, extra = {}) => ({ ts: null, kopf: { ...(jwt ? { 'cf-access-jwt-assertion': jwt } : {}), 'cf-ray': '8f00aa-FRA', 'cf-connecting-ip': '203.0.113.9', ...extra } });

test('Cloudflare-Betrieb: ohne gültiges Token kein Versuch, Tailscale-Kopfzeile zählt nicht, Passkey bleibt Pflicht', async () => {
  assert.equal(a.app.server.address().address, '127.0.0.1', 'hört weiter nur auf 127.0.0.1');
  // Tailscale-Kopfzeile allein (z. B. selbst gesetzt): abgelehnt
  const ts = await a.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {}, ts: LOGIN });
  assert.equal(ts.status, 403); assert.equal(ts.json.fehler, 'zugang_nicht_freigegeben');
  for (const jwt of [null, token(FREMD), token(A, { email: 'fremd@example.com' }), token(A, { aud: ['f'.repeat(64)] }), token(A, { exp: Math.floor(Date.now() / 1000) - 120 })]) {
    assert.equal((await a.hole('/auth/registrierung/optionen', { methode: 'POST', json: {}, ...mit(jwt) })).status, 403);
    const st = (await a.hole('/auth/status', mit(jwt))).json;
    assert.deepEqual([st.quelle, st.tailscale, st.angemeldet], ['cloudflare-access', 'nicht_freigegeben', false]);
  }
  // Gültiges Token, aber ohne Passkey-Sitzung: /api bleibt zu
  for (const p of ['/api/kern', '/api/system', '/f/f00000000000000000000']) assert.equal((await a.hole(p, mit(token(A)))).status, 401, p);
  assert.equal((await a.hole('/auth/status', mit(token(A)))).json.tailscale, 'ok');
  assert.equal(z.abrufe, 1, 'Team-Schlüssel einmal geladen');
});

test('Cloudflare-Betrieb: Einladung → Passkey → Sitzung, die nur mit Token derselben E-Mail gilt', async () => {
  const geraet = neuesGeraet({ rpId: 'cockpit.test.example', origin: CF_ORIGIN });
  const einladung = erzeugeEinladung(a.app.zustand).token;
  const o = await a.hole('/auth/registrierung/optionen', { methode: 'POST', json: { einladung }, ...mit(token(A)) });
  assert.equal(o.status, 200);
  const r = await a.hole('/auth/registrierung/pruefen', { methode: 'POST', json: { einladung, vorgang: o.json.vorgang, antwort: geraet.registriere(o.json.optionen) }, ...mit(token(A)) });
  assert.equal(r.status, 200, r.text);
  const als = r.kopf.get('set-cookie').split(';')[0];
  assert.equal((await a.hole('/api/kern', { als, ...mit(token(A)) })).status, 200, 'Token + Passkey-Sitzung');
  assert.equal((await a.hole('/api/kern', { als, ...mit(null) })).status, 401, 'Sitzung ohne Token');
  assert.equal((await a.hole('/api/kern', { als, ...mit(token(A, { email: 'zweite@example.com' })) })).status, 401, 'Sitzung gilt nur für ihre E-Mail');
  assert.equal((await a.hole('/api/kern', { als, ts: LOGIN })).status, 401, 'Tailscale-Kopfzeile ersetzt das Token nicht');
  assert.equal((await a.hole('/api/kern', { als, ...mit(token(A, { exp: Math.floor(Date.now() / 1000) - 120 })) })).status, 401, 'abgelaufenes Token');
  // Dateien liefert auch die lesende Instanz aus (Lesen): Ansehen und Herunterladen (?download=1) mit Token + Passkey-Sitzung, sonst nicht
  const pdf = [...a.app.index.aktuell().dateien.values()].find((d) => d.name === 'angebot.pdf').id;
  const dl = await a.hole(`/f/${pdf}?download=1`, { als, ...mit(token(A)) });
  assert.equal(dl.status, 200); assert.match(dl.kopf.get('content-disposition'), /^attachment; filename="angebot\.pdf"/);
  assert.equal((await a.hole(`/f/${pdf}`, { als, ...mit(token(A)) })).kopf.get('content-disposition'), null, 'Ansehen bleibt inline');
  assert.equal((await a.hole(`/f/${pdf}?download=1`, { als, ...mit(null) })).status, 401, 'Download ohne Token');
  assert.equal((await a.hole(`/f/${pdf}?download=1`, mit(token(A)))).status, 401, 'Download ohne Passkey-Sitzung');
  // Anmeldung mit dem Passkey (zweite Sitzung)
  const ao = await a.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {}, ...mit(token(A)) });
  const ap = await a.hole('/auth/anmeldung/pruefen', { methode: 'POST', json: { vorgang: ao.json.vorgang, antwort: geraet.melde(ao.json.optionen) }, ...mit(token(A)) });
  assert.equal(ap.status, 200);
  assert.equal((await a.hole('/api/system', { als: ap.kopf.get('set-cookie').split(';')[0], ...mit(token(A)) })).status, 200);
});

test('Tailscale-Betrieb bleibt unverändert: Kopfzeile von Serve zählt, ein Cloudflare-Token ersetzt sie nicht', async () => {
  const f2 = baueHeim('ts'); schreibeOberflaeche(f2.heim);
  const b = await starteApp(testConfig(f2.heim, null), { abruf: async () => { throw new Error('kein Netz erwartet'); } });
  try {
    const als = (await b.richteEin()).cookie;
    assert.equal((await b.hole('/api/kern', { als })).status, 200);
    assert.equal((await b.hole('/api/kern', { als, ts: null, kopf: { 'cf-access-jwt-assertion': token(A) } })).status, 401);
    assert.equal((await b.hole('/auth/status')).json.quelle, 'tailscale');
  } finally { await b.stopp(); aufraeumen(f2.heim); }
});

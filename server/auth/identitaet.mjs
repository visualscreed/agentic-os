// Identitätsprüfung vor dem Passkey (erste von zwei Schichten, PLAN 3.5). Die Quelle wird per Konfiguration gewählt
// (auth.quelle) und gilt ausschließlich – eine Instanz glaubt nie zwei Quellen zugleich:
//   tailscale          Kopfzeile Tailscale-User-Login von Tailscale Serve, Konto aus auth.tailscale_logins.
//                      Serve entfernt eingehende Identitäts-Kopfzeilen und setzt sie neu; wer den Dienst direkt erreicht,
//                      kann sie aber selbst setzen. Deshalb: nur 127.0.0.1, Anfragen, die erkennbar über Cloudflare
//                      oder Funnel kamen, gelten nicht (Befund H4), und die Kopfzeile zählt nur von einer Verbindung
//                      des Proxys selbst: Der Client-Socket muss dem Konto auth.tailscale_proxy_uid gehören
//                      (Standard 0 = root, so läuft tailscaled; Befund M1, siehe herkunft.mjs).
//                      Quelle: https://tailscale.com/docs/features/tailscale-serve#identity-headers
//   cloudflare-access  JWT aus Cf-Access-Jwt-Assertion (Cloudflare Access vor einem Cloudflare Tunnel). Geprüft werden
//                      Signatur (RS256) gegen die Team-Schlüssel unter <team_domain>/cdn-cgi/access/certs, Aussteller (iss),
//                      Zielgruppe (aud), Ablauf (exp, nbf), Art (type = app) und die E-Mail gegen auth.cloudflare.emails.
//                      Quellen: https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
//                               https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/
//   keine              nur für lokale Tests (Adresse localhost), dann bleibt allein der Passkey.
// Der Passkey bleibt in jedem Fall Pflicht; diese Schicht entscheidet nur, wer es überhaupt versuchen darf.
import crypto from 'node:crypto';
import { verbindungsUid } from './herkunft.mjs';

/** Kopfzeilen, die Cloudflare (Tunnel, Access) bzw. Tailscale Funnel an weitergeleitete Anfragen hängt. */
export const FREMDE_WEGE = ['cf-ray', 'cf-connecting-ip', 'cf-access-jwt-assertion', 'cf-visitor', 'cf-ipcountry', 'tailscale-funnel-request'];
const SPIEL_MS = 30 * 1000;          // erlaubte Uhrenabweichung für exp, nbf, iat
const SCHLUESSEL_MS = 60 * 60 * 1000; // Team-Schlüssel so lange zwischenspeichern (Cloudflare wechselt alle 6 Wochen, alte gelten 7 Tage weiter)
const NACHLADEN_MS = 60 * 1000;       // unbekannte Kennung (kid): höchstens einmal je Minute neu laden
const MAX_JWT = 16 * 1024;
const B64URL = /^[A-Za-z0-9_-]+$/;

const kamUeberFremdenWeg = (req) => FREMDE_WEGE.some((h) => req.headers[h] !== undefined) || /cloudflare/i.test(String(req.headers['cdn-loop'] || ''));
const json64 = (teil) => { try { const j = JSON.parse(Buffer.from(teil, 'base64url').toString('utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } };

/** Team-Schlüssel von Cloudflare Access: laden, prüfen, zwischenspeichern. Fällt das Laden aus, wird abgelehnt (nie durchgewunken). */
export function erstelleSchluesselbund({ teamDomain, abruf = fetch, uhr = () => Date.now(), log }) {
  let schluessel = new Map(); let geladen = 0; let versucht = 0; let laeuft = null;
  const url = `${teamDomain}/cdn-cgi/access/certs`;

  async function lade() {
    versucht = uhr();
    try {
      const antwort = await abruf(url, { method: 'GET', redirect: 'error', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(3000) });
      if (antwort.status !== 200) throw Object.assign(new Error('status'), { code: 'STATUS_' + antwort.status });
      const j = await antwort.json();
      const neu = new Map();
      for (const k of Array.isArray(j && j.keys) ? j.keys : []) {
        if (!k || k.kty !== 'RSA' || typeof k.kid !== 'string' || !k.kid || k.kid.length > 200) continue;
        if ((k.alg && k.alg !== 'RS256') || (k.use && k.use !== 'sig')) continue;
        try {
          const key = crypto.createPublicKey({ key: { kty: 'RSA', n: k.n, e: k.e }, format: 'jwk' });
          if ((key.asymmetricKeyDetails?.modulusLength || 0) < 2048) continue;
          neu.set(k.kid, key);
        } catch { /* unbrauchbarer Schlüssel */ }
      }
      if (!neu.size) throw Object.assign(new Error('leer'), { code: 'KEINE_SCHLUESSEL' });
      schluessel = neu; geladen = uhr();
      log?.info('cloudflare_schluessel', { anzahl: neu.size });
    } catch (err) {
      log?.warn('cloudflare_schluessel_fehler', { grund: err.code || err.name });
    }
  }
  const ladeEinmal = () => { if (!laeuft) laeuft = lade().finally(() => { laeuft = null; }); return laeuft; };

  /** Liefert den Schlüssel zur Kennung, lädt bei Bedarf nach. */
  async function hole(kid) {
    if (!geladen || uhr() - geladen > SCHLUESSEL_MS) await ladeEinmal();
    if (!schluessel.has(kid) && uhr() - versucht > NACHLADEN_MS) await ladeEinmal();
    return schluessel.get(kid) || null;
  }
  return { hole, bereit: () => geladen > 0 };
}

/** Prüft ein Cloudflare-Access-JWT. Liefert { ok, login } oder { ok: false, grund }. */
export async function pruefeAccessJwt(token, { teamDomain, aud, emails, schluesselbund, uhr = () => Date.now() }) {
  if (typeof token !== 'string' || !token) return { ok: false, grund: 'fehlt' };
  if (token.length > MAX_JWT) return { ok: false, grund: 'format' };
  const teile = token.split('.');
  if (teile.length !== 3 || !teile.every((t) => B64URL.test(t))) return { ok: false, grund: 'format' };
  const kopf = json64(teile[0]); const inhalt = json64(teile[1]);
  if (!kopf || !inhalt) return { ok: false, grund: 'format' };
  // Nur RS256 (so signiert Access). Damit sind „none“ und HS256 mit dem öffentlichen Schlüssel als Geheimnis ausgeschlossen.
  if (kopf.alg !== 'RS256' || (kopf.typ !== undefined && kopf.typ !== 'JWT')) return { ok: false, grund: 'algorithmus' };
  if (typeof kopf.kid !== 'string' || !kopf.kid || kopf.kid.length > 200) return { ok: false, grund: 'schluessel_unbekannt' };
  const key = await schluesselbund.hole(kopf.kid);
  if (!key) return { ok: false, grund: schluesselbund.bereit() ? 'schluessel_unbekannt' : 'schluessel_nicht_erreichbar' };
  let echt = false;
  try { echt = crypto.verify('sha256', Buffer.from(`${teile[0]}.${teile[1]}`), { key, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(teile[2], 'base64url')); } catch { echt = false; }
  if (!echt) return { ok: false, grund: 'signatur' };
  // Erst nach geprüfter Signatur den Inhalt glauben
  if (inhalt.iss !== teamDomain) return { ok: false, grund: 'aussteller' };
  const zielgruppen = Array.isArray(inhalt.aud) ? inhalt.aud : [inhalt.aud];
  if (!zielgruppen.some((x) => typeof x === 'string' && aud.includes(x))) return { ok: false, grund: 'zielgruppe' };
  const jetzt = uhr();
  if (typeof inhalt.exp !== 'number' || jetzt >= inhalt.exp * 1000 + SPIEL_MS) return { ok: false, grund: 'abgelaufen' };
  if (inhalt.nbf !== undefined && (typeof inhalt.nbf !== 'number' || jetzt + SPIEL_MS < inhalt.nbf * 1000)) return { ok: false, grund: 'noch_nicht_gueltig' };
  if (inhalt.iat !== undefined && (typeof inhalt.iat !== 'number' || jetzt + SPIEL_MS < inhalt.iat * 1000)) return { ok: false, grund: 'noch_nicht_gueltig' };
  if (inhalt.type !== undefined && inhalt.type !== 'app') return { ok: false, grund: 'typ' };
  const email = typeof inhalt.email === 'string' ? inhalt.email.trim().toLowerCase() : '';
  if (!email || !emails.includes(email)) return { ok: false, grund: 'email_nicht_freigegeben' }; // auch: Dienst-Token ohne E-Mail
  return { ok: true, login: email };
}

/**
 * Erstellt die Identitätsprüfung der Instanz. `pruefe(req)` liefert { ok, login, grund }.
 * `fehlerCode` ist der Fehlername für die Antwort (die Oberfläche zeigt dazu den passenden Text).
 */
export function erstelleIdentitaet({ config, abruf = fetch, uhr = () => Date.now(), log }) {
  const a = config.auth;
  if (a.quelle === 'tailscale') {
    const proxyUid = a.tailscale_proxy_uid; // Benutzernummer des Proxys oder null (Prüfung ausgeschaltet)
    let gemeldet = -Infinity;
    return {
      quelle: 'tailscale', fehlerCode: 'tailscale_konto_nicht_freigegeben',
      async pruefe(req) {
        if (kamUeberFremdenWeg(req)) return { ok: false, login: '', grund: 'fremder_weg' };
        const login = String(req.headers['tailscale-user-login'] || '').trim().toLowerCase();
        if (!login) return { ok: false, login: '', grund: 'fehlt' };
        if (proxyUid !== null && proxyUid !== undefined) {
          const uid = verbindungsUid(req.socket);
          if (uid !== proxyUid) {
            // Höchstens eine Zeile je Minute, ohne Konto und ohne Inhalt: Ein lokaler Prozess hat die Kopfzeile selbst gesetzt.
            if (uhr() - gemeldet > 60000) { gemeldet = uhr(); log?.warn('kopfzeile_fremde_herkunft', { uid: uid === null ? 'unbekannt' : uid, erwartet: proxyUid }); }
            return { ok: false, login: '', grund: 'herkunft' };
          }
        }
        return a.tailscale_logins.includes(login) ? { ok: true, login } : { ok: false, login, grund: 'nicht_freigegeben' };
      },
    };
  }
  if (a.quelle === 'cloudflare-access') {
    const cf = a.cloudflare;
    const schluesselbund = erstelleSchluesselbund({ teamDomain: cf.team_domain, abruf, uhr, log });
    return {
      quelle: 'cloudflare-access', fehlerCode: 'zugang_nicht_freigegeben',
      async pruefe(req) {
        const roh = req.headers['cf-access-jwt-assertion'];
        const r = await pruefeAccessJwt(typeof roh === 'string' ? roh.trim() : '', { teamDomain: cf.team_domain, aud: cf.aud, emails: cf.emails, schluesselbund, uhr });
        return r.ok ? { ok: true, login: r.login } : { ok: false, login: '', grund: r.grund };
      },
    };
  }
  // keine: nur lokale Tests (die Konfiguration erlaubt das nur mit localhost-Adresse)
  return {
    quelle: 'keine', fehlerCode: 'zugang_nicht_freigegeben',
    async pruefe(req) { return kamUeberFremdenWeg(req) ? { ok: false, login: '', grund: 'fremder_weg' } : { ok: true, login: '' }; },
  };
}

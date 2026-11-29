// Konfiguration eines Mandanten. Alles, was vom Mandanten abhängt (Pfade, Namen, Adressen), steht in dieser Datei –
// im Code steht kein fester Pfad und kein Name (Kriterium E10).
import fs from 'node:fs';
import path from 'node:path';

export class ConfigFehler extends Error {}

const istText = (v) => typeof v === 'string' && v.length > 0;
const liste = (v) => (Array.isArray(v) ? v.filter(istText) : []);
/** Farbidentität eines Agenten: zwei oder drei Farben als #rrggbb ([dunkel, hell] oder [dunkel, hell, Körper]); alles andere entfällt
 *  (dann gilt der Standard-Satz). Ohne dritte Farbe gilt der helle Ton auch als Körperton. Gilt auch für Projekte im Register (server/projekte.mjs). */
export const farbSatz = (v) => (Array.isArray(v) && (v.length === 2 || v.length === 3) && v.every((w) => typeof w === 'string' && /^#[0-9a-f]{6}$/i.test(w)) ? v.map((w) => w.toLowerCase()) : null);

/** Standardort der Konfigurationsdatei: $XDG_CONFIG_HOME/agentic-os/<mandant>.json bzw. ~/.config/… */
export function configPfad(mandant, env = process.env) {
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(mandant || '')) throw new ConfigFehler('Mandant: nur Kleinbuchstaben, Ziffern und Bindestrich (höchstens 32 Zeichen).');
  const basis = env.XDG_CONFIG_HOME || path.join(env.HOME || '', '.config');
  return path.join(basis, 'agentic-os', `${mandant}.json`);
}

export function ladeConfig(datei) {
  let roh;
  try { roh = JSON.parse(fs.readFileSync(datei, 'utf8')); } catch (err) { throw new ConfigFehler(`Konfiguration nicht lesbar (${datei}): ${err.code || 'kein gültiges JSON'}`); }
  return pruefeConfig(roh, datei);
}

export function pruefeConfig(roh, datei = '') {
  const f = [];
  const c = roh && typeof roh === 'object' ? roh : {};
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(c.mandant || '')) f.push('mandant fehlt oder ist ungültig');
  if (!istText(c.home) || !path.isAbsolute(c.home)) f.push('home muss ein absoluter Pfad sein');
  const home = istText(c.home) ? path.resolve(c.home) : '';
  const expandiere = (p) => (p === '~' ? home : p.startsWith('~/') ? path.join(home, p.slice(2)) : path.resolve(p));
  for (const k of ['register', 'inbox']) if (!istText(c[k])) f.push(`${k} fehlt`);
  const port = Number(c.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) f.push('port muss zwischen 1024 und 65535 liegen');
  const a = c.auth && typeof c.auth === 'object' ? c.auth : {};
  if (!istText(a.rp_id)) f.push('auth.rp_id fehlt');
  let origin = null;
  try { origin = new URL(a.origin); } catch { f.push('auth.origin fehlt oder ist keine Adresse'); }
  if (origin && origin.origin !== String(a.origin).replace(/\/$/, '')) f.push('auth.origin darf nur aus Schema, Rechnername und Port bestehen');
  if (origin && istText(a.rp_id) && origin.hostname !== a.rp_id && !origin.hostname.endsWith('.' + a.rp_id)) f.push('auth.rp_id passt nicht zum Rechnernamen in auth.origin');
  if (origin && origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname)) f.push('auth.origin muss https sein (außer localhost)');
  // Identitätsquelle (server/auth/identitaet.mjs): genau eine je Instanz. Alt: tailscale_pruefen: false = „keine“.
  const QUELLEN = ['tailscale', 'cloudflare-access', 'keine'];
  const quelle = a.quelle === undefined ? (a.tailscale_pruefen === false ? 'keine' : 'tailscale') : a.quelle;
  if (!QUELLEN.includes(quelle)) f.push(`auth.quelle muss ${QUELLEN.join(', ')} sein`);
  if (a.quelle !== undefined && a.tailscale_pruefen === false && quelle !== 'keine') f.push('auth.tailscale_pruefen: false passt nicht zu auth.quelle');
  if (quelle === 'tailscale' && liste(a.tailscale_logins).length === 0) f.push('auth.tailscale_logins ist leer');
  if (quelle === 'keine' && origin && !['localhost', '127.0.0.1'].includes(origin.hostname)) f.push('auth.quelle „keine“ ist nur mit einer localhost-Adresse erlaubt (lokale Tests)');
  // Die Tailscale-Kopfzeile zählt nur von einer Verbindung des Proxys (server/auth/herkunft.mjs). 0 = root (tailscaled), "aus" schaltet die Prüfung ab.
  let proxyUid = 0;
  if (a.tailscale_proxy_uid === 'aus') proxyUid = null;
  else if (Number.isInteger(a.tailscale_proxy_uid) && a.tailscale_proxy_uid >= 0) proxyUid = a.tailscale_proxy_uid;
  else if (a.tailscale_proxy_uid !== undefined) f.push('auth.tailscale_proxy_uid muss eine Benutzernummer (0 = root) oder "aus" sein');
  const cfRoh = a.cloudflare && typeof a.cloudflare === 'object' ? a.cloudflare : {};
  const cf = {
    team_domain: istText(cfRoh.team_domain) ? cfRoh.team_domain.replace(/\/+$/, '').toLowerCase() : '',
    aud: (Array.isArray(cfRoh.aud) ? cfRoh.aud : [cfRoh.aud]).filter(istText),
    emails: liste(cfRoh.emails).map((e) => e.trim().toLowerCase()),
  };
  if (quelle === 'cloudflare-access') {
    if (!/^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.cloudflareaccess\.com$/.test(cf.team_domain)) f.push('auth.cloudflare.team_domain muss https://<team>.cloudflareaccess.com sein');
    if (!cf.aud.length || !cf.aud.every((x) => /^[A-Za-z0-9_-]{16,128}$/.test(x))) f.push('auth.cloudflare.aud fehlt oder ist ungültig (Application Audience Tag)');
    if (!cf.emails.length || !cf.emails.every((e) => /^[^\s@]+@[^\s@]+$/.test(e))) f.push('auth.cloudflare.emails ist leer oder ungültig');
    if (origin && origin.protocol !== 'https:') f.push('auth.origin muss bei cloudflare-access https sein');
  }
  const h = c.hindsight && typeof c.hindsight === 'object' ? c.hindsight : null;
  if (h) {
    try {
      const u = new URL(h.url);
      if (!['http:', 'https:'].includes(u.protocol) || u.username || u.search) f.push('hindsight.url ist ungültig');
      // Nur dieser Rechner: Ein Tippfehler darf Suchanfragen und Stände nicht an fremde Adressen schicken (Befund G6).
      else if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) f.push('hindsight.url muss auf diesen Rechner zeigen (127.0.0.1, localhost oder [::1])');
    } catch { f.push('hindsight.url fehlt'); }
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(h.bank || '')) f.push('hindsight.bank fehlt oder ist ungültig');
  }
  // Phase 2: Schreiben (Antworten, Aufträge, Tickets) nur mit Quelle tailscale (bzw. keine in lokalen Tests). Mit Cloudflare Access ist es immer aus –
  // hier als Konfigurationsfehler, zur Laufzeit noch einmal in server/schreiben/tor.mjs (schreibenErlaubt).
  const sRoh = c.schreiben && typeof c.schreiben === 'object' ? c.schreiben : {};
  const schreibAktiv = sRoh.aktiv === true;
  if (schreibAktiv && quelle !== 'tailscale' && quelle !== 'keine') f.push('schreiben ist nur über Tailscale erlaubt');
  if (schreibAktiv && !istText(sRoh.claude)) f.push('schreiben.claude fehlt');
  const spRoh = sRoh.sprache && typeof sRoh.sprache === 'object' ? sRoh.sprache : null;
  if (spRoh && !['python', 'ffmpeg', 'modell'].every((k) => istText(spRoh[k]))) f.push('schreiben.sprache braucht python, ffmpeg und modell');
  // Verweis der lesenden Instanz auf die schreibende (nur https, nur Schema, Rechner und Port)
  let tailnet = null;
  if (c.tailnet_url !== undefined && c.tailnet_url !== null) {
    try { tailnet = new URL(c.tailnet_url); } catch { tailnet = null; }
    if (!tailnet || tailnet.protocol !== 'https:' || tailnet.username || tailnet.password) { f.push('tailnet_url muss https sein'); tailnet = null; }
  }
  // Vorschau-Dienst für Entwürfe (server/vorschau.mjs): eigener Port auf 127.0.0.1; url = Adresse im Tailnet für den Link „Entwürfe“
  // (nur https, nur Schema, Rechner und Port: ein eigener Ursprung, nie ein Pfad unter der Cockpit-Adresse).
  const vRoh = c.vorschau && typeof c.vorschau === 'object' ? c.vorschau : null;
  let vorschau = null;
  if (vRoh) {
    const vPort = Number(vRoh.port);
    if (!Number.isInteger(vPort) || vPort < 1024 || vPort > 65535 || vPort === port) f.push('vorschau.port muss zwischen 1024 und 65535 liegen und sich von port unterscheiden');
    let vUrl = null;
    if (vRoh.url !== undefined && vRoh.url !== null) {
      try { vUrl = new URL(vRoh.url); } catch { vUrl = null; }
      if (!vUrl || vUrl.protocol !== 'https:' || vUrl.username || vUrl.password || vUrl.origin !== String(vRoh.url).replace(/\/$/, '')) { f.push('vorschau.url muss https sein und nur aus Schema, Rechnername und Port bestehen'); vUrl = null; }
      else if (origin && vUrl.origin === origin.origin) { f.push('vorschau.url braucht einen eigenen Ursprung (anderer Port als auth.origin)'); vUrl = null; }
    }
    vorschau = { port: vPort, url: vUrl ? vUrl.origin : null };
  }
  if (f.length) throw new ConfigFehler(`Konfiguration ungültig${datei ? ` (${datei})` : ''}:\n  - ${f.join('\n  - ')}`);

  const g = c.gedaechtnis && typeof c.gedaechtnis === 'object' ? c.gedaechtnis : {};
  const regeln = c.agent_regeln && typeof c.agent_regeln === 'object' ? c.agent_regeln : {};
  return Object.freeze({
    mandant: c.mandant,
    anzeige_name: istText(c.anzeige_name) ? c.anzeige_name.slice(0, 40) : c.mandant,
    home,
    expandiere,
    register: expandiere(c.register),
    inbox: expandiere(c.inbox),
    projekte_ordner: istText(c.projekte_ordner) ? expandiere(c.projekte_ordner) : null,
    skills: liste(c.skills).map(expandiere),
    hindsight: h ? { url: String(h.url).replace(/\/+$/, ''), bank: h.bank, zeitlimit_ms: Number(h.zeitlimit_ms) || 3000 } : null,
    gedaechtnis: {
      aktiv: Boolean(h) && g.aktiv === true,
      sperrworte: liste(g.sperrworte).map((w) => w.toLowerCase()),
      sperr_tags: liste(g.sperr_tags).map((w) => w.toLowerCase()),
      zeitlimit_ms: Number(g.zeitlimit_ms) || 4000,
    },
    sperren: liste(c.sperren).map(expandiere),
    sperrworte: liste(c.sperrworte).map((w) => w.toLowerCase()),
    agenten: (Array.isArray(c.agenten) ? c.agenten : []).filter((x) => x && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(x.id || '')).map((x) => ({
      id: x.id, name: istText(x.name) ? x.name.slice(0, 40) : x.id, rolle: istText(x.rolle) ? x.rolle.slice(0, 60) : '', kuerzel: (istText(x.kuerzel) ? x.kuerzel : x.id).slice(0, 2).toUpperCase(),
      ...(farbSatz(x.farbe) ? { farbe: farbSatz(x.farbe) } : {}),
    })),
    agent_regeln: {
      autoren: (Array.isArray(regeln.autoren) ? regeln.autoren : []).filter((r) => r && istText(r.enthaelt) && istText(r.agent)).map((r) => ({ enthaelt: r.enthaelt.toLowerCase(), agent: r.agent })),
      ordner: (Array.isArray(regeln.ordner) ? regeln.ordner : []).filter((r) => r && istText(r.enthaelt) && istText(r.agent)).map((r) => ({ enthaelt: r.enthaelt.toLowerCase(), agent: r.agent })),
      research: istText(regeln.research) ? regeln.research : null,
    },
    auth: {
      rp_id: a.rp_id,
      rp_name: istText(a.rp_name) ? a.rp_name : (istText(c.anzeige_name) ? c.anzeige_name : c.mandant),
      origin: origin.origin,
      quelle,
      tailscale_pruefen: quelle === 'tailscale',
      tailscale_logins: quelle === 'tailscale' ? liste(a.tailscale_logins).map((l) => l.toLowerCase()) : [],
      tailscale_proxy_uid: quelle === 'tailscale' ? proxyUid : null,
      cloudflare: quelle === 'cloudflare-access' ? Object.freeze({ team_domain: cf.team_domain, aud: Object.freeze(cf.aud), emails: Object.freeze(cf.emails) }) : null,
    },
    schreiben: {
      aktiv: schreibAktiv,
      hq_ordner: istText(sRoh.hq_ordner) ? expandiere(sRoh.hq_ordner) : path.dirname(expandiere(c.inbox)),
      claude: istText(sRoh.claude) ? expandiere(sRoh.claude) : null,
      bote_modell: istText(sRoh.bote_modell) ? sRoh.bote_modell : null,
      // Modell: ein Name (z. B. „small“) bleibt, wie er ist; ein Pfad wird aufgelöst.
      sprache: spRoh ? { python: expandiere(spRoh.python), ffmpeg: expandiere(spRoh.ffmpeg), modell: /^[~/]/.test(spRoh.modell) ? expandiere(spRoh.modell) : spRoh.modell, woerter: liste(spRoh.woerter) } : null,
    },
    tailnet_url: tailnet ? tailnet.origin : null,
    // Nur für die lesende Instanz: Schlüsseldatei der schreibenden (ticket-schluessel.json), um Ticket-Freigaben zu prüfen.
    ticket_schluessel_datei: istText(c.ticket_schluessel_datei) ? expandiere(c.ticket_schluessel_datei) : null,
    port,
    vorschau: vorschau ? Object.freeze(vorschau) : null,
    scan_sekunden: Math.max(5, Number(c.scan_sekunden) || 30),
    zustand: istText(c.zustand) ? expandiere(c.zustand) : path.join(home, '.local', 'share', 'agentic-os', c.mandant),
    web: istText(c.web) ? expandiere(c.web) : null,
  });
}

#!/usr/bin/env node
// Vorschau-Dienst für Entwürfe (0.5.2): liefert nur die Entwurfs-Ordner (design*/) der Projekte im Register aus, lesend,
// unter /<slug>/<ordner>/…, und hört nur auf 127.0.0.1:<vorschau.port>. Ins Tailnet kommt er über „tailscale serve“ auf einem
// eigenen Port (eigener Ursprung, nie ein Pfad unter der Cockpit-Adresse: sonst liefe ein Entwurf im Ursprung des Cockpits).
//   node server/vorschau.mjs <mandant>   (oder --config <datei>)
// Zugang wie beim Cockpit über die Identitätsquelle der Konfiguration (Tailscale-Konto aus auth.tailscale_logins, Herkunft vom Proxy);
// mit cloudflare-access startet der Dienst nicht. Sperren wie im Cockpit: Mindest-Sperrliste, sperren der Konfiguration,
// sperr_ordner des Registers, feste Finanz-Sperre (festGesperrt), Wortsperre; nichts Verstecktes, keine gesperrten Dateimuster
// (.env, Schlüssel …), keine Verweise aus dem Ordner heraus (realpath). Inline-Skripte einer Seite nur über ihren Hash in der CSP. Kein Ordner-Listing außer einfachen Indexseiten
// (Projekte, Entwurfs-Ordner je Projekt, Einstiegsseiten je Ordner). Unbekannte Seiten-Adressen ohne Endung fallen auf die
// nächste index.html darüber zurück (SPA-Rückfall wie bei den Prototyp-Servern).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ladeConfig, configPfad } from './config.mjs';
import { erstellePfadWaechter, namenGesperrt } from './sicherheit/pfade.mjs';
import { erstelleTextFilter } from './sicherheit/text.mjs';
import { ladeRegister } from './quellen/register.mjs';
import { erstelleIdentitaet } from './auth/identitaet.mjs';
import { festGesperrt } from './gemeinsam.mjs';
import { MIME } from './http/kopfzeilen.mjs';

/** Nur Ordner direkt im Repo, deren Name mit „design“ beginnt (und die das Register als Artefakt-Ordner führt). */
const ENTWURF = /^design[A-Za-z0-9._-]{0,40}$/;
/** Gebaute Prototypen liegen in dist/ und bringen Schriften in fonts/ mit: hier erlaubt, die übrigen gesperrten Namen bleiben gesperrt. */
const AUSNAHMEN = ['dist', 'fonts'];
const MAX_EINTRAEGE = 200;

export const CSP_VORSCHAU = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
  "media-src 'self' data: blob:", "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'", "frame-src 'self'", "object-src 'none'",
  "base-uri 'self'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');
/** CSP für eine HTML-Seite: Inline-Skripte der Seite (z. B. Farbschema vor dem ersten Bild) nur über ihren Hash, nie 'unsafe-inline'. */
export function cspFuerHtml(inhalt) {
  const hashes = [];
  for (const m of String(inhalt).matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    if (!m[1].trim()) continue;
    const h = `'sha256-${crypto.createHash('sha256').update(m[1], 'utf8').digest('base64')}'`;
    if (!hashes.includes(h) && hashes.length < 32) hashes.push(h);
  }
  return hashes.length ? CSP_VORSCHAU.replace("script-src 'self'", `script-src 'self' ${hashes.join(' ')}`) : CSP_VORSCHAU;
}
const MAX_HTML = 2 * 1024 * 1024;
export const CSP_INDEX = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const GRUND = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-cache',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
};

const html = (s) => String(s).replace(/[&<>"']/g, (z) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[z]);
const adresse = (teile) => '/' + teile.map(encodeURIComponent).join('/');

function seite(titel, zeilen, zurueck) {
  const liste = zeilen.length ? `<ul>${zeilen.map(([href, text]) => `<li><a href="${html(href)}">${html(text)}</a></li>`).join('')}</ul>` : '<p>Nichts zum Anzeigen.</p>';
  return `<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">`
    + `<title>${html(titel)}</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:44rem;padding:0 1rem}li{margin:.3rem 0}a{word-break:break-all}</style>`
    + `<h1>${html(titel)}</h1>${zurueck ? `<p><a href="${html(zurueck)}">← zurück</a></p>` : ''}${liste}</html>`;
}

/**
 * Zerlegt den Pfad einer Anfrage in Segmente (jedes einzeln dekodiert). null bei allem, was kein sauberer Pfad ist:
 * leere Segmente mitten im Pfad, „.“ und „..“ (auch kodiert), Schrägstriche oder Nullzeichen in einem Segment, kaputte Kodierung.
 */
export function zerlege(roh) {
  if (typeof roh !== 'string' || !roh.startsWith('/') || roh.length > 2048) return null;
  const ohneFrage = roh.split(/[?#]/)[0];
  const teile = ohneFrage.slice(1).split('/');
  const schluss = teile.length > 0 && teile[teile.length - 1] === '';
  if (schluss) teile.pop();
  const out = [];
  for (const t of teile) {
    let d;
    try { d = decodeURIComponent(t); } catch { return null; }
    if (!d || d === '.' || d === '..' || /[/\\\0]/.test(d)) return null;
    out.push(d);
  }
  return { teile: out, schluss };
}

export function erstelleVorschau(config, { log = null, identitaet = null, lokalOhneKonto = false } = {}) {
  // Nur Tailscale (Konto + Herkunft vom Proxy). „keine“ nur für lokale Proben mit ausdrücklichem Schalter, nie über die Kommandozeile.
  if (config.auth.quelle !== 'tailscale' && !(config.auth.quelle === 'keine' && lokalOhneKonto)) throw new Error('Der Vorschau-Dienst läuft nur auf der Tailscale-Instanz (auth.quelle tailscale).');
  const pfade = erstellePfadWaechter(config);
  const text = erstelleTextFilter(config);
  const id = identitaet || erstelleIdentitaet({ config, log });

  /** Projekte mit ihren Entwurfs-Ordnern (bei jeder Anfrage frisch aus dem Register; gesperrte entfallen). */
  function projekte() {
    const r = ladeRegister({ config, pfade, text });
    const out = new Map();
    for (const p of r.projekte) {
      if (festGesperrt(p.slug) || !p.repoAbs || p.repoGesperrt) continue;
      const ordner = new Map();
      for (const o of p.artefakt_ordner) {
        if (!ENTWURF.test(o) || text.hatSperrwort(o)) continue;
        const abs = pfade.pruefeInWurzel(path.join(p.repoAbs, o), p.repoAbs);
        if (!abs || pfade.istVersteckt(abs)) continue;
        try { if (fs.statSync(abs).isDirectory()) ordner.set(o, abs); } catch { /* fehlt */ }
      }
      if (ordner.size) out.set(p.slug, { name: p.name, ordner });
    }
    return out;
  }

  const erlaubt = (segmente, name) => !namenGesperrt(segmente, name, { ordnerAusnahmen: AUSNAHMEN })
    && !segmente.some((s) => text.hatSperrwort(s)) && !text.hatSperrwort(name);

  /** Echter Pfad zu `teile` unter `wurzel`, wenn er erlaubt ist und (nach Links) darin liegt; sonst null. */
  function ziel(wurzel, teile) {
    if (!teile.length) return pfade.pruefeInWurzel(wurzel, wurzel);
    if (!erlaubt(teile.slice(0, -1), teile[teile.length - 1])) return null;
    return pfade.pruefeDateiZiel(path.join(wurzel, ...teile), wurzel, erlaubt);
  }
  const istDatei = (abs) => { try { return fs.statSync(abs).isFile(); } catch { return false; } };
  const vorhanden = (abs) => { try { fs.lstatSync(abs); return true; } catch { return false; } };
  const istOrdner = (abs) => { try { return fs.statSync(abs).isDirectory(); } catch { return false; } };

  /** Einstiegsseiten eines Entwurfs-Ordners: Ordner mit index.html und weitere .html-Dateien (ohne Gesperrtes, höchstens 200). */
  function einstiege(wurzel) {
    const out = [];
    const lauf = (rel, tiefe) => {
      if (out.length >= MAX_EINTRAEGE || tiefe > 6) return;
      let eintraege = [];
      try { eintraege = fs.readdirSync(path.join(wurzel, ...rel), { withFileTypes: true }); } catch { return; }
      eintraege.sort((a, b) => a.name.localeCompare(b.name));
      if (rel.length && eintraege.some((d) => d.isFile() && d.name === 'index.html') && ziel(wurzel, [...rel, 'index.html'])) out.push([rel, true]);
      for (const d of eintraege) {
        if (out.length >= MAX_EINTRAEGE) return;
        if (d.isFile() && d.name.endsWith('.html') && !(rel.length && d.name === 'index.html') && ziel(wurzel, [...rel, d.name])) out.push([[...rel, d.name], false]);
        else if (d.isDirectory() && erlaubt(rel, d.name) && !['node_modules', 'src', 'assets'].includes(d.name)) lauf([...rel, d.name], tiefe + 1);
      }
    };
    lauf([], 0);
    return out;
  }

  function sende(req, res, status, kopf, inhalt) {
    res.writeHead(status, { ...GRUND, ...kopf });
    res.end(req.method === 'HEAD' ? undefined : inhalt);
  }
  const nichts = (req, res, status = 404) => sende(req, res, status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Security-Policy': CSP_INDEX }, status === 403 ? 'Kein Zugang.\n' : 'Nicht gefunden.\n');
  const index = (req, res, titel, zeilen, zurueck) => sende(req, res, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP_INDEX }, seite(titel, zeilen, zurueck));

  function sendeDatei(req, res, abs) {
    let st;
    try { st = fs.statSync(abs); } catch { return nichts(req, res); }
    const endung = path.extname(abs).toLowerCase();
    const typ = MIME[endung] || 'application/octet-stream';
    if (endung === '.html' && st.size <= MAX_HTML) {
      let inhalt;
      try { inhalt = fs.readFileSync(abs); } catch { return nichts(req, res); }
      return sende(req, res, 200, { 'Content-Type': typ, 'Content-Length': inhalt.length, 'Content-Security-Policy': cspFuerHtml(inhalt.toString('utf8')) }, inhalt);
    }
    res.writeHead(200, { ...GRUND, 'Content-Type': typ, 'Content-Length': st.size, 'Content-Security-Policy': CSP_VORSCHAU });
    if (req.method === 'HEAD') { res.end(); return; }
    const strom = fs.createReadStream(abs);
    strom.on('error', () => res.destroy());
    strom.pipe(res);
  }

  async function behandle(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sende(req, res, 405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, 'Nur lesen.\n');
    const wer = await id.pruefe(req);
    if (!wer.ok) return nichts(req, res, 403);
    const z = zerlege(req.url);
    if (!z) return nichts(req, res);
    const [slug, ordner, ...rest] = z.teile;
    const alle = projekte();
    if (!slug) return index(req, res, 'Entwürfe', [...alle].map(([s, p]) => [adresse([s]) + '/', `${p.name} (${s})`]));
    const p = alle.get(slug);
    if (!p) return nichts(req, res);
    if (!ordner) {
      if (!z.schluss) return sende(req, res, 301, { Location: adresse([slug]) + '/' }, '');
      return index(req, res, `Entwürfe: ${p.name}`, [...p.ordner.keys()].map((o) => [adresse([slug, o]) + '/', o]), '/');
    }
    const wurzel = p.ordner.get(ordner);
    if (!wurzel) return nichts(req, res);
    if (rest.length && !erlaubt(rest.slice(0, -1), rest[rest.length - 1])) return nichts(req, res);
    const abs = ziel(wurzel, rest);
    if (abs && istOrdner(abs)) {
      if (!z.schluss) return sende(req, res, 301, { Location: adresse([slug, ordner, ...rest]) + '/' }, '');
      const idx = ziel(wurzel, [...rest, 'index.html']);
      if (idx && istDatei(idx)) return sendeDatei(req, res, idx);
      if (!rest.length) {
        const zeilen = einstiege(wurzel).map(([teile, istOrd]) => [adresse([slug, ordner, ...teile]) + (istOrd ? '/' : ''), teile.join('/') + (istOrd ? '/' : '')]);
        return index(req, res, `${p.name}: ${ordner}`, zeilen, adresse([slug]) + '/');
      }
      return nichts(req, res);
    }
    if (abs && istDatei(abs)) return sendeDatei(req, res, abs);
    // SPA-Rückfall: nur für Seiten-Adressen ohne Endung, auf die nächste index.html darüber (bis zur Wurzel des Entwurfs-Ordners)
    const letzte = rest[rest.length - 1] || '';
    if (abs === null && rest.length && !path.extname(letzte) && !vorhanden(path.join(wurzel, ...rest))) {
      for (let n = rest.length - 1; n >= 0; n--) {
        const idx = ziel(wurzel, [...rest.slice(0, n), 'index.html']);
        if (idx && istDatei(idx)) return sendeDatei(req, res, idx);
      }
    }
    return nichts(req, res);
  }

  const server = http.createServer((req, res) => {
    behandle(req, res).catch(() => { if (!res.headersSent) nichts(req, res, 500); else res.destroy(); });
  });
  return {
    server,
    lausche: (port = config.vorschau?.port) => new Promise((ok, fehler) => {
      server.once('error', fehler);
      server.listen(port, '127.0.0.1', () => ok(server.address().port));
    }),
    schliesse: () => new Promise((ok) => { server.close(() => ok()); server.closeAllConnections(); }),
  };
}

async function haupt(argv) {
  const i = argv.indexOf('--config');
  const datei = i >= 0 ? argv[i + 1] : argv[0] ? configPfad(argv[0]) : null;
  if (!datei) { process.stderr.write('Aufruf: node server/vorschau.mjs <mandant>   (oder --config <datei>)\n'); return 2; }
  const config = ladeConfig(datei);
  if (!config.vorschau) { process.stderr.write('In der Konfiguration fehlt vorschau.port.\n'); return 2; }
  const v = erstelleVorschau(config);
  const port = await v.lausche();
  process.stdout.write(`Vorschau läuft auf 127.0.0.1:${port}\n`);
  const ende = async () => { await v.schliesse(); process.exit(0); };
  process.on('SIGTERM', ende); process.on('SIGINT', ende);
  return null;
}

const selbst = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
if (process.argv[1] && selbst(path.resolve(process.argv[1])) === selbst(fileURLToPath(import.meta.url))) {
  haupt(process.argv.slice(2)).then((c) => { if (c !== null) process.exitCode = c; }, (err) => { process.stderr.write(String(err.message || err) + '\n'); process.exitCode = 1; });
}

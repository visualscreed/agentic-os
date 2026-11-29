#!/usr/bin/env node
// Vorschau-Dienst für Entwürfe (0.5.2, Indexseiten und Vite-Rückfall 0.5.3): liefert nur die Entwurfs-Ordner (design*/) der Projekte im Register aus, lesend,
// unter /<slug>/<ordner>/…, und hört nur auf 127.0.0.1:<vorschau.port>. Ins Tailnet kommt er über „tailscale serve“ auf einem
// eigenen Port (eigener Ursprung, nie ein Pfad unter der Cockpit-Adresse: sonst liefe ein Entwurf im Ursprung des Cockpits).
//   node server/vorschau.mjs <mandant>   (oder --config <datei>)
// Zugang wie beim Cockpit über die Identitätsquelle der Konfiguration (Tailscale-Konto aus auth.tailscale_logins, Herkunft vom Proxy);
// mit cloudflare-access startet der Dienst nicht. Sperren wie im Cockpit: Mindest-Sperrliste, sperren der Konfiguration,
// sperr_ordner des Registers, feste Finanz-Sperre (festGesperrt), Wortsperre; nichts Verstecktes, keine gesperrten Dateimuster
// (.env, Schlüssel …), keine Verweise aus dem Ordner heraus (realpath). Inline-Skripte einer Seite nur über ihren Hash in der CSP. Kein Ordner-Listing außer
// den Indexseiten (Projekte; je Projekt eine Karte pro Entwurfs-Ordner mit Titel, Datum, „Prototyp öffnen“ und Vorschaubildern;
// „alle Dateien“ je Ordner unter ?dateien). Unbekannte Seiten-Adressen ohne Endung fallen auf die nächste index.html darüber zurück
// (SPA-Rückfall wie bei den Prototyp-Servern).
// Gebaute Prototypen mit Vite „base: '/'“ (0.5.3): Beim Ausliefern einer HTML-Seite aus einem dist-Ordner werden absolute Pfade
// (src="/…", href="/…") auf den dist-Ordner umgeschrieben. Was die App danach selbst absolut anfordert (CSS-url(), Vorlade-Links,
// Bilder, Seiten-Adressen nach einem Neuladen), ordnet der Dienst über den Referer (gleicher Ursprung) bzw. ein Hinweis-Cookie
// dem zuletzt geöffneten dist-Ordner zu. Beides ist nur ein Hinweis auf den Ordner: die Datei geht durch dieselben Prüfungen
// wie eine Anfrage unter /<slug>/<ordner>/…/dist/….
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

/**
 * Nur Ordner direkt im Repo, deren Name mit „design“ beginnt: alle solchen Ordner des Repos (0.5.3; das Register hinkt oft nach)
 * und die Artefakt-Ordner des Registers, die zum Muster passen. Alle übrigen Sperren gelten unverändert.
 */
const ENTWURF = /^design[A-Za-z0-9._-]{0,40}$/;
/** Gebaute Prototypen liegen in dist/ und bringen Schriften in fonts/ mit: hier erlaubt, die übrigen gesperrten Namen bleiben gesperrt. */
const AUSNAHMEN = ['dist', 'fonts'];
const MAX_EINTRAEGE = 200;
/** Technische Ordner: in den Indexseiten nie gezeigt (die Dateien darin bleiben über ihre Adresse erreichbar, wenn erlaubt). */
const TECHNIK = ['node_modules', 'src', 'assets', 'public', 'tools', 'fonts', 'brand', 'css', 'js', 'media', 'messwerte', 'dream-loop', 'beispieldaten', 'review-umsetzung'];
const BILD = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'];
const MEDIEN = [...BILD, '.pdf', '.mp4', '.webm'];
const MAX_VORSCHAUBILD = 1.5 * 1024 * 1024;
const MAX_TEXT = 64 * 1024;
/** Hinweis-Cookie: Adresse des zuletzt geöffneten dist-Ordners (nur der Pfad, kein Geheimnis). */
const APP_COOKIE = 'vorschau_app';
/** Markerdatei: Ein Entwurfs-Ordner mit dieser Datei erscheint nie in der Vorschau (Opt-out, 0.5.3). */
const KEINE_VORSCHAU = '.keine-vorschau';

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
export const CSP_INDEX = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const GRUND = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-cache',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
};

// Referrer-Policy same-origin (0.5.3): Der Dienst hat einen eigenen Ursprung; nur dorthin geht der Referer, nie nach außen.
// Er braucht ihn, um absolute Pfade eines dist-Prototyps dem richtigen Ordner zuzuordnen.

const html = (s) => String(s).replace(/[&<>"']/g, (z) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[z]);
const adresse = (teile) => '/' + teile.map(encodeURIComponent).join('/');
const datum = (ms) => (ms ? new Date(ms).toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

/** Ruhige Indexseiten im Stil des Cockpits: dunkel/hell nach System, Systemschrift, Tippflächen ab 44 px. Keine Skripte. */
const STIL = `:root{color-scheme:dark light;--bg:#05070c;--panel:rgba(255,255,255,.045);--panel-2:rgba(255,255,255,.08);--line:rgba(255,255,255,.1);--line-strong:#7b8892;--ink:#f2f5f3;--ink-2:#c6cfcb;--ink-3:#9ba7a2;--akzent:#ffb454;--auf-akzent:#1b1000;--fokus:#8db0ff}
@media (prefers-color-scheme:light){:root{--bg:#f4f6f8;--panel:#fff;--panel-2:#eef1f4;--line:rgba(10,20,30,.12);--line-strong:#6b7680;--ink:#0d1318;--ink-2:#36424b;--ink-3:#56636c;--akzent:#b25e00;--auf-akzent:#fff;--fokus:#2456c9}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%;text-size-adjust:100%;background:var(--bg)}
body{margin:0;font:16px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:var(--ink);background:var(--bg);-webkit-font-smoothing:antialiased}
main{max-width:56rem;margin:0 auto;padding:calc(20px + env(safe-area-inset-top,0px)) 16px calc(40px + env(safe-area-inset-bottom,0px))}
h1{font-size:28px;line-height:1.2;margin:8px 0 4px;letter-spacing:-.01em}h2{font-size:19px;line-height:1.3;margin:0}
p{margin:0}.leise{color:var(--ink-3);font-size:14px}.unter{color:var(--ink-2);margin:0 0 20px}
a{color:inherit}a:focus-visible{outline:2px solid var(--fokus);outline-offset:2px;border-radius:8px}
.zurueck{display:inline-flex;align-items:center;min-height:44px;padding:0 4px;color:var(--ink-2);text-decoration:none;font-size:15px}
.karten{display:grid;gap:14px;list-style:none;margin:0;padding:0}
.karte{display:grid;gap:12px;padding:18px;border-radius:20px;background:var(--panel);border:1px solid var(--line)}
.karte__kopf{display:grid;gap:4px}.karte__text{color:var(--ink-2);font-size:15px}
.knoepfe{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.knopf{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 18px;border-radius:999px;background:var(--akzent);color:var(--auf-akzent);font-weight:600;text-decoration:none}
.knopf--leise{background:var(--panel-2);color:var(--ink);border:1px solid var(--line-strong);font-weight:500}
.link{display:inline-flex;align-items:center;min-height:44px;padding:0 6px;color:var(--ink-3);font-size:14px}
.bilder{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.bilder a{display:block;border-radius:12px;overflow:hidden;border:1px solid var(--line);background:var(--panel-2);aspect-ratio:4/3}
.bilder img{display:block;width:100%;height:100%;object-fit:cover;object-position:top}
.dateien{list-style:none;margin:0;padding:0;display:grid}.dateien a{display:flex;align-items:center;min-height:44px;word-break:break-all}
.dateien li+li{border-top:1px solid var(--line)}.projekt{display:flex;flex-direction:column;justify-content:center;min-height:72px;text-decoration:none}
@media (min-width:900px){.karten--zwei{grid-template-columns:1fr 1fr}}`;

function rahmen(titel, inhalt) {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
    + `<meta name="robots" content="noindex"><meta name="color-scheme" content="dark light"><link rel="icon" href="data:,"><title>${html(titel)}</title><style>${STIL}</style></head>`
    + `<body><main>${inhalt}</main></body></html>`;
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


/** Schreibt absolute Pfade in Attributen (src="/…", href='/…') auf den dist-Ordner um; „//…“ (fremder Host) bleibt, wie es ist. */
export function schreibeAbsolutUm(inhalt, praefix) {
  // Zeichen, die ein Attribut beenden oder HTML bilden könnten, kodieren (encodeURIComponent lässt ' ( ) stehen)
  praefix = String(praefix).replace(/['"()<>&\s`]/g, (z) => '%' + z.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
  return String(inhalt).replace(/(\s(?:src|href|poster|action)\s*=\s*)(["'])\/(?![/\\])/gi, (m, attr, q) => `${attr}${q}${praefix}/`);
}

/** Erste Überschrift und erster Absatz eines Markdown-Texts, ohne Auszeichnung. */
export function markdownKopf(text) {
  const zeilen = String(text).split(/\r?\n/);
  let titel = null; let absatz = [];
  const glatt = (s) => s.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*_]+/g, '').replace(/\s+/g, ' ').trim();
  for (const z of zeilen) {
    const t = z.trim();
    if (!titel) { const m = /^#{1,3}\s+(.+?)\s*#*$/.exec(t); if (m) titel = glatt(m[1]); continue; }
    if (!t) { if (absatz.length) break; continue; }
    if (/^(#|>|\||```|---|[-*+] |\d+\. )/.test(t)) { if (absatz.length) break; continue; }
    absatz.push(t);
  }
  const text2 = glatt(absatz.join(' '));
  return { titel: titel ? titel.slice(0, 160) : null, absatz: text2 ? (text2.length > 280 ? text2.slice(0, 277).trimEnd() + ' …' : text2) : null };
}

export function erstelleVorschau(config, { log = null, identitaet = null, lokalOhneKonto = false } = {}) {
  // Nur Tailscale (Konto + Herkunft vom Proxy). „keine“ nur für lokale Proben mit ausdrücklichem Schalter, nie über die Kommandozeile.
  if (config.auth.quelle !== 'tailscale' && !(config.auth.quelle === 'keine' && lokalOhneKonto)) throw new Error('Der Vorschau-Dienst läuft nur auf der Tailscale-Instanz (auth.quelle tailscale).');
  const pfade = erstellePfadWaechter(config);
  const text = erstelleTextFilter(config);
  const id = identitaet || erstelleIdentitaet({ config, log });
  let eigenerUrsprung = null;
  try { if (config.vorschau?.url) eigenerUrsprung = new URL(config.vorschau.url).origin; } catch { /* keiner */ }

  /** Projekte mit ihren Entwurfs-Ordnern (bei jeder Anfrage frisch aus Register und Repo; gesperrte entfallen). */
  function projekte() {
    const r = ladeRegister({ config, pfade, text });
    const out = new Map();
    for (const p of r.projekte) {
      if (festGesperrt(p.slug) || !p.repoAbs || p.repoGesperrt || p.vorschau_aus === true) continue;
      // Kandidaten: alle design*-Ordner direkt im Repo und die passenden Artefakt-Ordner des Registers
      const kandidaten = new Set(p.artefakt_ordner);
      try { for (const d of fs.readdirSync(p.repoAbs, { withFileTypes: true })) if (d.isDirectory() && ENTWURF.test(d.name)) kandidaten.add(d.name); } catch { /* Repo nicht lesbar */ }
      const ordner = new Map();
      for (const o of [...kandidaten].sort()) {
        if (!ENTWURF.test(o) || text.hatSperrwort(o) || (p.vorschau_aus || []).includes(o)) continue;
        const abs = pfade.pruefeInWurzel(path.join(p.repoAbs, o), p.repoAbs);
        if (!abs || pfade.istVersteckt(abs) || vorhanden(path.join(abs, KEINE_VORSCHAU))) continue;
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
  const stat = (abs) => { try { return fs.statSync(abs); } catch { return null; } };
  const istDatei = (abs) => !!abs && !!stat(abs)?.isFile();
  const vorhanden = (abs) => { try { fs.lstatSync(abs); return true; } catch { return false; } };
  const istOrdner = (abs) => !!abs && !!stat(abs)?.isDirectory();
  const datei = (wurzel, teile) => { const abs = ziel(wurzel, teile); return istDatei(abs) ? abs : null; };
  const lesen = (abs) => { const st = stat(abs); if (!st || st.size > MAX_TEXT) return null; try { return fs.readFileSync(abs, 'utf8'); } catch { return null; } };
  /** Erlaubte Einträge eines Ordners (ohne Gesperrtes), sortiert. */
  function eintraege(wurzel, rel) {
    if (!ziel(wurzel, rel)) return [];
    let e = [];
    try { e = fs.readdirSync(path.join(wurzel, ...rel), { withFileTypes: true }); } catch { return []; }
    return e.filter((d) => erlaubt(rel, d.name)).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Startbarer Einstieg: prototype/dist/index.html, sonst prototype/index.html ohne Build-Schritt, sonst index.html bzw. erste .html. */
  function einstieg(wurzel) {
    if (datei(wurzel, ['prototype', 'dist', 'index.html'])) return { teile: ['prototype', 'dist'], ordner: true, art: 'gebaut' };
    const proto = datei(wurzel, ['prototype', 'index.html']);
    // Ohne Build-Schritt: lädt keine Quelltexte, die erst ein Bündler übersetzt (/src/…, .ts, .tsx, .jsx)
    if (proto && !/<script\b[^>]*\bsrc\s*=\s*["'][^"']*(?:\/src\/|\.tsx?["'?#]|\.jsx["'?#])/i.test(lesen(proto) || '<script src="/src/">')) return { teile: ['prototype'], ordner: true, art: 'direkt' };
    if (datei(wurzel, ['index.html'])) return { teile: [], ordner: true, art: 'seite' };
    const erste = eintraege(wurzel, []).find((d) => d.isFile() && d.name.endsWith('.html') && datei(wurzel, [d.name]));
    return erste ? { teile: [erste.name], ordner: false, art: 'seite' } : null;
  }

  /** Bilder, PDFs und Videos aus screenshots/ und dem Ordner selbst (je höchstens MAX_EINTRAEGE). */
  function medien(wurzel) {
    const out = [];
    for (const rel of [['screenshots'], []]) {
      for (const d of eintraege(wurzel, rel)) {
        if (out.length >= MAX_EINTRAEGE) break;
        const endung = path.extname(d.name).toLowerCase();
        if (!d.isFile() || !MEDIEN.includes(endung)) continue;
        const abs = datei(wurzel, [...rel, d.name]);
        if (abs) out.push({ teile: [...rel, d.name], bild: BILD.includes(endung), groesse: stat(abs)?.size || 0 });
      }
    }
    return out;
  }

  /** Letzte Änderung: jüngste Zeit des Ordners, seiner direkten Einträge und des Einstiegs. */
  function zuletzt(wurzel, start) {
    let ms = stat(wurzel)?.mtimeMs || 0;
    for (const d of eintraege(wurzel, [])) ms = Math.max(ms, stat(path.join(wurzel, d.name))?.mtimeMs || 0);
    if (start) { const abs = ziel(wurzel, start.ordner ? [...start.teile, 'index.html'] : start.teile); ms = Math.max(ms, (abs && stat(abs)?.mtimeMs) || 0); }
    return ms;
  }

  /** Karte eines Entwurfs-Ordners. */
  function karte(slug, o, wurzel) {
    const start = einstieg(wurzel);
    let titel = null; let absatz = null;
    for (const [name, mitText] of [['ARTEFAKT.md', true], ['SPEC.md', false]]) {
      const abs = datei(wurzel, [name]);
      const inhalt = abs && lesen(abs);
      if (!inhalt) continue;
      const k = markdownKopf(inhalt);
      if (k.titel && !titel) titel = text.rein(k.titel);
      if (mitText && k.absatz && !absatz) absatz = text.rein(k.absatz);
      if (titel) break;
    }
    const startUrl = start ? adresse([slug, o, ...start.teile]) + (start.ordner ? '/' : '') : null;
    return { ordner: o, titel, absatz, start, startUrl, medien: medien(wurzel), zuletzt: zuletzt(wurzel, start) };
  }

  function karteHtml(slug, k) {
    const bilder = k.medien.filter((m) => m.bild && m.groesse <= MAX_VORSCHAUBILD).slice(0, 2);
    const weitere = k.medien.filter((m) => !bilder.includes(m));
    const pdfs = k.medien.filter((m) => !m.bild && m.teile[m.teile.length - 1].toLowerCase().endsWith('.pdf')).slice(0, 5);
    const knopf = k.startUrl
      ? `<a class="knopf" href="${html(k.startUrl)}">Prototyp öffnen</a>`
      : '<span class="leise">Kein klickbarer Prototyp in diesem Ordner.</span>';
    const art = k.start ? { gebaut: 'gebauter Prototyp', direkt: 'Prototyp', seite: 'Seite' }[k.start.art] : null;
    return `<li class="karte"><div class="karte__kopf"><h2>${html(k.titel || k.ordner)}</h2>`
      + `<p class="leise">${html(k.ordner)}${k.zuletzt ? ` · geändert ${html(datum(k.zuletzt))}` : ''}${art ? ` · ${html(art)}` : ''}</p></div>`
      + (k.absatz ? `<p class="karte__text">${html(k.absatz)}</p>` : '')
      + (bilder.length ? `<div class="bilder">${bilder.map((b) => `<a href="${html(adresse([slug, k.ordner, ...b.teile]))}"><img src="${html(adresse([slug, k.ordner, ...b.teile]))}" alt="${html(b.teile[b.teile.length - 1])}" loading="lazy" decoding="async"></a>`).join('')}</div>` : '')
      + (pdfs.length ? `<ul class="dateien">${pdfs.map((d) => `<li><a href="${html(adresse([slug, k.ordner, ...d.teile]))}">${html(d.teile.join('/'))}</a></li>`).join('')}</ul>` : '')
      + `<div class="knoepfe">${knopf}<a class="link" href="${html(adresse([slug, k.ordner]))}/?dateien">alle Dateien${weitere.length ? ` (${k.medien.length} Bilder und Dokumente)` : ''}</a></div></li>`;
  }

  /** Rohansicht „alle Dateien“: Einstiegsseiten (.html) und Medien, ohne technische Ordner, höchstens 200. */
  function alleDateien(wurzel) {
    const out = [];
    const lauf = (rel, tiefe) => {
      if (out.length >= MAX_EINTRAEGE || tiefe > 6) return;
      for (const d of eintraege(wurzel, rel)) {
        if (out.length >= MAX_EINTRAEGE) return;
        const endung = path.extname(d.name).toLowerCase();
        if (d.isFile() && (endung === '.html' || MEDIEN.includes(endung)) && datei(wurzel, [...rel, d.name])) out.push([...rel, d.name]);
        else if (d.isDirectory() && !TECHNIK.includes(d.name)) lauf([...rel, d.name], tiefe + 1);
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
  const index = (req, res, titel, inhalt) => sende(req, res, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP_INDEX }, rahmen(titel, inhalt));

  /** dist-Ordner, in dem `rest` (Pfad unter dem Entwurfs-Ordner) liegt: Segmente bis einschließlich „dist“, sonst null. */
  const distTeile = (rest) => { const i = rest.indexOf('dist'); return i >= 0 ? rest.slice(0, i + 1) : null; };

  function sendeDatei(req, res, abs, app = null) {
    const st = stat(abs);
    if (!st) return nichts(req, res);
    const endung = path.extname(abs).toLowerCase();
    const typ = MIME[endung] || 'application/octet-stream';
    if (endung === '.html' && st.size <= MAX_HTML) {
      let inhalt;
      try { inhalt = fs.readFileSync(abs, 'utf8'); } catch { return nichts(req, res); }
      const kopf = {};
      if (app) {
        // Seite eines gebauten Prototyps: absolute Pfade auf den dist-Ordner, Hinweis-Cookie für spätere absolute Anfragen der App
        inhalt = schreibeAbsolutUm(inhalt, app);
        const https = (eigenerUrsprung || '').startsWith('https:') || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
        kopf['Set-Cookie'] = `${APP_COOKIE}=${encodeURIComponent(app)}; Path=/; SameSite=Strict; HttpOnly${https ? '; Secure' : ''}`;
      }
      const daten = Buffer.from(inhalt, 'utf8');
      return sende(req, res, 200, { ...kopf, 'Content-Type': typ, 'Content-Length': daten.length, 'Content-Security-Policy': cspFuerHtml(inhalt) }, daten);
    }
    res.writeHead(200, { ...GRUND, 'Content-Type': typ, 'Content-Length': st.size, 'Content-Security-Policy': CSP_VORSCHAU });
    if (req.method === 'HEAD') { res.end(); return; }
    const strom = fs.createReadStream(abs);
    strom.on('error', () => res.destroy());
    strom.pipe(res);
  }

  /**
   * dist-Ordner einer gebauten App, auf den eine absolute Anfrage (/assets/x.js) gemeint ist: zuerst aus dem Referer (nur gleicher
   * Ursprung: Host der Anfrage oder vorschau.url), sonst aus dem Hinweis-Cookie. Nur, wenn der Ordner jetzt erlaubt ist und eine
   * index.html hat. Liefert die Segmente [slug, ordner, …, 'dist'] oder null.
   */
  function appOrdner(req, alle) {
    const kandidaten = [];
    const ref = req.headers.referer;
    if (typeof ref === 'string' && ref.length <= 2048) {
      try {
        const u = new URL(ref);
        if ((req.headers.host && u.host === req.headers.host) || (eigenerUrsprung && u.origin === eigenerUrsprung)) kandidaten.push(u.pathname);
      } catch { /* kein gültiger Referer */ }
    }
    const keks = String(req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(APP_COOKIE + '='));
    if (keks) { try { kandidaten.push(decodeURIComponent(keks.slice(APP_COOKIE.length + 1))); } catch { /* kaputt */ } }
    for (const k of kandidaten) {
      const z = zerlege(k);
      if (!z) continue;
      const [slug, ordner, ...rest] = z.teile;
      const wurzel = alle.get(slug)?.ordner.get(ordner);
      const d = wurzel && distTeile(rest);
      if (d && datei(wurzel, [...d, 'index.html'])) return [slug, ordner, ...d];
    }
    return null;
  }

  async function behandle(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sende(req, res, 405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, 'Nur lesen.\n');
    const wer = await id.pruefe(req);
    if (!wer.ok) return nichts(req, res, 403);
    const z = zerlege(req.url);
    if (!z) return nichts(req, res);
    const frage = String(req.url).includes('?') ? new URLSearchParams(String(req.url).split('?')[1].split('#')[0]) : new URLSearchParams();
    const alle = projekte();
    if (!z.teile.length) return uebersicht(req, res, alle);
    if (!alle.has(z.teile[0])) {
      // Absolute Anfrage einer gebauten App (Vite base „/“): im zugehörigen dist-Ordner suchen, mit denselben Prüfungen
      const app = appOrdner(req, alle);
      if (!app) return nichts(req, res);
      return pfad(req, res, alle, { teile: [...app, ...z.teile], schluss: z.schluss }, frage, true);
    }
    return pfad(req, res, alle, z, frage, false);
  }

  function uebersicht(req, res, alle) {
    const liste = [...alle].map(([slug, p]) => {
      let neu = 0;
      for (const w of p.ordner.values()) neu = Math.max(neu, zuletzt(w, null));
      return { slug, name: p.name, anzahl: p.ordner.size, neu };
    }).sort((a, b) => b.neu - a.neu);
    const inhalt = `<h1>Entwürfe</h1><p class="unter">Klickbare Prototypen und Bilder aus den Entwurfs-Ordnern der Projekte.</p>`
      + (liste.length ? `<ul class="karten">${liste.map((p) => `<li><a class="karte projekt" href="${html(adresse([p.slug]))}/"><h2>${html(p.name)}</h2>`
        + `<span class="leise">${p.anzahl} ${p.anzahl === 1 ? 'Entwurf' : 'Entwürfe'}${p.neu ? ` · zuletzt ${html(datum(p.neu))}` : ''}</span></a></li>`).join('')}</ul>`
        : '<p>Nichts zum Anzeigen.</p>');
    return index(req, res, 'Entwürfe', inhalt);
  }

  function pfad(req, res, alle, z, frage, umgeleitet) {
    const [slug, ordner, ...rest] = z.teile;
    const p = alle.get(slug);
    if (!p) return nichts(req, res);
    if (!ordner) {
      if (!z.schluss) return sende(req, res, 301, { Location: adresse([slug]) + '/' }, '');
      const karten = [...p.ordner].map(([o, w]) => karte(slug, o, w)).sort((a, b) => b.zuletzt - a.zuletzt || b.ordner.localeCompare(a.ordner));
      const inhalt = `<a class="zurueck" href="/">← Alle Projekte</a><h1>${html(p.name)}</h1>`
        + `<p class="unter">${karten.length} ${karten.length === 1 ? 'Entwurf' : 'Entwürfe'}, der neueste oben. „Prototyp öffnen“ startet die klickbare Fassung.</p>`
        + `<ul class="karten karten--zwei">${karten.map((k) => karteHtml(slug, k)).join('')}</ul>`;
      return index(req, res, `Entwürfe: ${p.name}`, inhalt);
    }
    const wurzel = p.ordner.get(ordner);
    if (!wurzel) return nichts(req, res);
    if (rest.length && !erlaubt(rest.slice(0, -1), rest[rest.length - 1])) return nichts(req, res);
    const abs = ziel(wurzel, rest);
    const roh = () => {
      const zeilen = alleDateien(wurzel);
      const inhalt = `<a class="zurueck" href="${html(adresse([slug]))}/">← ${html(p.name)}</a><h1>${html(ordner)}</h1><p class="unter">Alle Seiten, Bilder und Dokumente in diesem Ordner.</p>`
        + (zeilen.length ? `<ul class="dateien">${zeilen.map((t) => `<li><a href="${html(adresse([slug, ordner, ...t]))}">${html(t.join('/'))}</a></li>`).join('')}</ul>` : '<p>Nichts zum Anzeigen.</p>');
      return index(req, res, `${p.name}: ${ordner}`, inhalt);
    };
    const app = (teile) => { const d = distTeile(teile); return d ? adresse([slug, ordner, ...d]) : null; };
    if (abs && istOrdner(abs)) {
      if (!rest.length && !umgeleitet && frage.has('dateien')) return roh();
      if (!z.schluss) return sende(req, res, 301, { Location: adresse([slug, ordner, ...rest]) + '/' }, '');
      const idx = ziel(wurzel, [...rest, 'index.html']);
      if (idx && istDatei(idx)) return sendeDatei(req, res, idx, app(rest));
      if (!rest.length && !umgeleitet) return roh();
      return nichts(req, res);
    }
    if (abs && istDatei(abs)) return sendeDatei(req, res, abs, app(rest));
    // SPA-Rückfall: nur für Seiten-Adressen ohne Endung, auf die nächste index.html darüber (bis zur Wurzel des Entwurfs-Ordners)
    const letzte = rest[rest.length - 1] || '';
    if (abs === null && rest.length && !path.extname(letzte) && !vorhanden(path.join(wurzel, ...rest))) {
      for (let n = rest.length - 1; n >= 0; n--) {
        const idx = ziel(wurzel, [...rest.slice(0, n), 'index.html']);
        if (idx && istDatei(idx)) return sendeDatei(req, res, idx, app(rest.slice(0, n)));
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

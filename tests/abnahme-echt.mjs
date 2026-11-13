#!/usr/bin/env node
// Abnahme mit den echten Daten eines Mandanten, ohne Dienst und ohne Spuren:
// lädt die echte Konfiguration, startet die Instanz kurz auf einem freien lokalen Port (nur 127.0.0.1) mit einem
// Wegwerf-Zustandsordner, meldet sich mit einem Software-Passkey an, ruft alle lesenden Adressen ab und prüft sie.
// Ausgegeben werden nur Zahlen, nie Inhalte. Der echte Zustand (Passkeys, Sitzungen) wird nicht angefasst.
// Aufruf: node tests/abnahme-echt.mjs <mandant>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ladeConfig, configPfad } from '../server/config.mjs';
import { erstelleApp } from '../server/http/server.mjs';
import { erzeugeEinladung } from '../server/auth/einladung.mjs';
import { neuesGeraet } from './passkey-geraet.mjs';
import { MUSTER, REPO } from './hilfen.mjs';

const mandant = process.argv[2];
if (!mandant) { console.error('Aufruf: node tests/abnahme-echt.mjs <mandant>'); process.exit(2); }
const echt = ladeConfig(configPfad(mandant));
fs.mkdirSync(path.join(REPO, '.tmp'), { recursive: true });
const tmp = fs.mkdtempSync(path.join(REPO, '.tmp', 'abnahme-'));
// Diese Abnahme spielt den Proxy selbst (Kopfzeile von diesem Prozess): Herkunftsprüfung auf das eigene Konto stellen (Befund M1).
const config = { ...echt, zustand: path.join(tmp, 'zustand'), auth: { ...echt.auth, tailscale_proxy_uid: process.getuid() } };
const zeilen = [];
const log = { info: (e, f) => zeilen.push({ e, ...f }), warn: (e, f) => zeilen.push({ e, ...f }), fehler: (e, f) => zeilen.push({ e, ...f }) };
const app = erstelleApp(config, { log });
const port = await app.lausche(0);
const basis = `http://127.0.0.1:${port}`;
const login = echt.auth.tailscale_logins[0];
let cookie = null;
async function hole(pfad, { json, ohneSitzung = false } = {}) {
  const h = { 'tailscale-user-login': login };
  if (cookie && !ohneSitzung) h.cookie = cookie;
  if (json !== undefined) { h['content-type'] = 'application/json'; h.origin = echt.auth.origin; }
  const r = await fetch(basis + pfad, { method: json !== undefined ? 'POST' : 'GET', headers: h, body: json !== undefined ? JSON.stringify(json) : undefined });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch { /* kein JSON */ }
  return { status: r.status, text, json: j, kopf: r.headers };
}
const bericht = {}; let ok = true;
const pruefe = (name, bedingung, wert) => { bericht[name] = wert === undefined ? bedingung : wert; if (!bedingung) { ok = false; bericht[name + ' ✖'] = true; } };

try {
  // E7: ohne Sitzung 401, nur 127.0.0.1
  const ohne = [];
  for (const p of ['/api/kern', '/api/artefakte', '/api/system', '/api/suche?q=a', '/api/gibt-es-nicht']) ohne.push((await hole(p, { ohneSitzung: true })).status);
  pruefe('E7 ohne Sitzung', ohne.every((s) => s === 401), ohne.join(','));
  const ss = execFileSync('ss', ['-ltnH', `sport = :${port}`], { encoding: 'utf8' }).trim();
  pruefe('E7 lauscht nur auf 127.0.0.1', ss.split('\n').length === 1 && ss.includes(`127.0.0.1:${port}`));

  // Anmelden (Einladung → Software-Passkey), nur im Wegwerf-Zustand
  const geraet = neuesGeraet({ rpId: echt.auth.rp_id, origin: echt.auth.origin });
  const einladung = erzeugeEinladung(app.zustand).token;
  const o = await hole('/auth/registrierung/optionen', { json: { einladung } });
  const r = await hole('/auth/registrierung/pruefen', { json: { einladung, vorgang: o.json.vorgang, antwort: geraet.registriere(o.json.optionen), name: 'Abnahme' } });
  cookie = (r.kopf.get('set-cookie') || '').split(';')[0];
  pruefe('Anmeldung', r.status === 200 && cookie.length > 20, r.status);

  // Alle lesenden Adressen abrufen
  const texte = [];
  const lies = async (p) => { const x = await hole(p); texte.push([p, x.text, x.status]); return x; };
  const k = (await lies('/api/kern')).json;
  await lies('/api/system');
  const liste = (await lies('/api/artefakte')).json;
  let dateien = 0; let berichte = 0; let abrufOk = 0; let abrufFehler = 0;
  for (const a of liste.artefakte) {
    const d = (await lies('/api/artefakte/' + a.id)).json;
    for (const f of d.dateien) {
      dateien++;
      if (['text', 'bericht', 'plan'].includes(f.art) && berichte < 60) { berichte++; await lies(`/api/datei/${f.id}/text`); }
    }
    // je Artefakt eine Datei wirklich abrufen (Kopfzeilen und Status prüfen, Inhalt verwerfen)
    const erste = d.dateien.find((f) => ['bild', 'pdf', 'video', 'dokument'].includes(f.art));
    if (erste) { const x = await fetch(`${basis}/f/${erste.id}`, { method: 'HEAD', headers: { cookie, 'tailscale-user-login': login } }); if (x.status === 200) abrufOk++; else abrufFehler++; }
  }
  for (const s of k.skills) await lies('/api/skills/' + encodeURIComponent(s.name));
  const woerter = ['a', 'e', 'i', 'n', 'kalender', 'design', 'plan', 'bericht', 'commit', 'skill', 'finanzen', 'trading', 'ledger', 'password', 'token', 'key', 'env', 'sk-ant', 'ghp', 'credentials', ...k.register.projekte.map((p) => p.slug)];
  for (const q of woerter) for (const t of ['alle', 'inbox', 'projekte', 'artefakte', 'skills', 'commits']) await lies(`/api/suche?q=${encodeURIComponent(q)}&typ=${t}&limit=14`);

  // E4: echte Daten aus mindestens drei Projekten und dem Research-Ordner
  const projekteMitDaten = k.register.projekte.filter((p) => (k.commits[p.slug] && (k.commits[p.slug].main || []).length) || (k.artefakte_letzte[p.slug] || []).length).length;
  pruefe('E4 Projekte im Register', k.register.projekte.length >= 3, k.register.projekte.length);
  pruefe('E4 Projekte mit Commits oder Artefakten', projekteMitDaten >= 3, projekteMitDaten);
  pruefe('E4 Artefakt-Einträge', liste.gesamt > 0, liste.gesamt);
  bericht['E4 Research-Einträge (Bericht/Plan)'] = liste.artefakte.filter((a) => a.art === 'bericht' || a.art === 'plan').length;
  bericht['Dateien in Details'] = dateien; bericht['Datei-Abrufe ok'] = abrufOk; bericht['Datei-Abrufe fehlgeschlagen'] = abrufFehler;
  bericht.Inbox = `${k.inbox.length} Einträge, ${k.fehler.length} fehlerhaft`; bericht.Skills = k.skills.length; bericht['Im Orbit'] = k.orbit.objekte.length;
  pruefe('Datei-Abrufe', abrufFehler === 0, `${abrufOk} ok`);

  // E5: Muster-Suche über alle Antworten
  let muster = 0; const musterWo = new Set();
  for (const [p, t] of texte) for (const m of MUSTER) if (m.test(t)) { muster++; musterWo.add(p.split('?')[0].replace(/[0-9a-f]{20}/, '…')); }
  pruefe('E5 Geheimnis-Muster in API-Antworten', muster === 0, muster ? `${muster} in ${[...musterWo].slice(0, 5).join(', ')}` : 0);
  // E6: gesperrte Themen
  const themen = new RegExp(echt.sperrworte.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '(?!)', 'i');
  let thema = 0; const themaWo = new Set();
  for (const [p, t] of texte) if (themen.test(t)) { thema++; themaWo.add(p.split('?')[0].replace(/[0-9a-f]{20}/, '…')); }
  pruefe('E6 gesperrte Themen in API-Antworten', thema === 0, thema ? `${thema} in ${[...themaWo].slice(0, 5).join(', ')}` : 0);
  const hs = zeilen.filter((z) => z.e === 'hindsight_abruf' || z.e === 'gedaechtnis_abruf');
  pruefe('E6 Hindsight nur mit der einen Bank', hs.every((z) => z.bank === echt.hindsight.bank), `${hs.length} Abrufe, Bank ${[...new Set(hs.map((z) => z.bank))].join(',') || '–'}`);
  pruefe('E6 Hindsight nur GET auf Stand-Dokumente', hs.every((z) => z.e === 'hindsight_abruf' && z.methode === 'GET' && /^stand:/.test(z.dokument)));
  // absolute Pfade des Mandanten dürfen nie erscheinen
  const mitHeim = texte.filter(([, t]) => t.includes(echt.home + '/')).length;
  pruefe('Kein absoluter Pfad in Antworten', mitHeim === 0, mitHeim);
  // E9: Quellen
  bericht.Quellen = k.system.quellen.map((q) => `${q.id}:${q.ok ? 'ok' : 'AUSFALL'}`).join(' ');
  const sys = (await hole('/api/system')).json;
  bericht['Ausgeblendet (Geheimnis-Muster / Thema)'] = `${sys.ausgeblendet.geheimnis} / ${sys.ausgeblendet.thema}`;
  bericht['Geprüfte Antworten'] = texte.length; bericht['Scan ms'] = sys.scan_ms;
  pruefe('Alle Antworten 200', texte.every(([, , s]) => s === 200), texte.filter(([, , s]) => s !== 200).length + ' andere');
} finally {
  await app.schliesse();
  fs.rmSync(tmp, { recursive: true, force: true });
}
for (const [n, w] of Object.entries(bericht)) console.log(`${String(n).padEnd(46)} ${w}`);
console.log(ok ? 'ERGEBNIS: bestanden' : 'ERGEBNIS: NICHT bestanden');
process.exit(ok ? 0 : 1);

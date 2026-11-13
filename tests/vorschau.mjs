#!/usr/bin/env node
// Vorschau der gebauten Oberfläche (web/dist) mit den Testdaten aus tests/fixture.mjs. Nur für Prüfungen am Browser:
// hört ausschließlich auf 127.0.0.1, beendet sich selbst nach --minuten (Standard 20) und räumt das Test-Home weg.
// Aufruf: node tests/vorschau.mjs [--port 7411] [--minuten 20] [--ohne-tailscale]
// Der Browser muss die Kopfzeile „Tailscale-User-Login: inhaber@example.com“ mitschicken (macht sonst „tailscale serve“);
// mit --ohne-tailscale entfällt diese Prüfung.
import net from 'node:net';
import path from 'node:path';
import { erstelleApp } from '../server/http/server.mjs';
import { erzeugeEinladung } from '../server/auth/einladung.mjs';
import { REPO, aufraeumen, schreibe } from './hilfen.mjs';
import { baueHeim, testConfig, starteHindsight, LOGIN } from './fixture.mjs';

/** Kleinstes gültiges PDF mit einer Textzeile (damit die PDF-Ansicht im Browser etwas zeigt). */
function kleinesPdf(text) {
  const inhalt = `BT /F1 24 Tf 72 720 Td (${text.replace(/[()\\]/g, '')}) Tj ET`;
  const obj = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${inhalt.length} >>\nstream\n${inhalt}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n'; const orte = [];
  obj.forEach((o, i) => { orte.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n` + orte.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${obj.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

const arg = (name, std) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : std; };
const frei = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

const port = Number(arg('port', 0)) || await frei();
const minuten = Number(arg('minuten', 20));
const f = baueHeim('vorschau');
schreibe(f.p('projects/alpha/design/angebot.pdf'), kleinesPdf('Angebot (Testseite)'), new Date(Date.now() - 3 * 86400000));
const hs = await starteHindsight();
const config = testConfig(f.heim, hs.url, {
  port, web: path.join(REPO, 'web/dist'),
  auth: { rp_id: 'localhost', origin: `http://localhost:${port}`, tailscale_pruefen: !process.argv.includes('--ohne-tailscale'), tailscale_logins: [LOGIN], tailscale_proxy_uid: 'aus' },
});
const app = erstelleApp(config, { still: true });
await app.lausche(port);
const einladung = erzeugeEinladung(app.zustand).token;
console.log(JSON.stringify({ adresse: `http://localhost:${port}/`, einladung: `http://localhost:${port}/einladung#t=${einladung}`, kopfzeile: { 'Tailscale-User-Login': LOGIN }, ids: f.ids, endet_in_minuten: minuten }));

let zu = false;
async function ende() { if (zu) return; zu = true; await app.schliesse(); await hs.stopp(); aufraeumen(f.heim); process.exit(0); }
process.on('SIGTERM', ende); process.on('SIGINT', ende);
setTimeout(ende, minuten * 60 * 1000);

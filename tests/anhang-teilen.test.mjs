// Anhänge herunterladen und teilen (25.11.2026): /f/<id>?download=1 liefert PDF, Bilder (ohne SVG) und Office-Dokumente als
// „attachment“ mit sauber kodiertem Dateinamen. Alles andere bleibt wie bisher: nur Kennungen aus dem Index, Passkey-Sitzung,
// gesperrte Orte und Finanzen nie, CSP und X-Frame-Options unverändert.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { aufraeumen, schreibe, PNG } from './hilfen.mjs';
import { baueHeim, testConfig, starteApp, schreibeOberflaeche } from './fixture.mjs';
import { anhangKopf, CSP_PDF, CSP_DATEI } from '../server/http/kopfzeilen.mjs';

let f, a, als;
const UMLAUT = 'Angebot Müller (v2) – Kunde\'s *Final*.pdf';

before(async () => {
  f = baueHeim('teilen');
  schreibeOberflaeche(f.heim);
  schreibe(f.p(`projects/alpha/design/${UMLAUT}`), '%PDF-1.4 umlaut');
  schreibe(f.p('projects/alpha/design/zeichen.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');
  schreibe(f.p('finanzen/trading/auszug.pdf'), '%PDF-1.4 finanzen');
  a = await starteApp(testConfig(f.heim, null));
  als = (await a.richteEin()).cookie;
  await a.hole('/api/kern', { als }); // Index aufbauen
});
after(async () => { await a.stopp(); aufraeumen(f.heim); });

const dateiId = (name) => { for (const d of a.app.index.aktuell().dateien.values()) if (d.name === name) return d.id; return null; };

test('anhangKopf: ASCII-Rückfall plus filename* nach RFC 5987, keine Steuerzeichen, keine Anführungszeichen', () => {
  assert.equal(anhangKopf('angebot.pdf'), `attachment; filename="angebot.pdf"; filename*=UTF-8''angebot.pdf`);
  const k = anhangKopf(UMLAUT);
  assert.equal(k, `attachment; filename="Angebot Muller (v2) _ Kunde's *Final*.pdf"; filename*=UTF-8''Angebot%20M%C3%BCller%20%28v2%29%20%E2%80%93%20Kunde%27s%20%2AFinal%2A.pdf`);
  // Header-Injection: Zeilenumbruch, Anführungszeichen, Backslash, Semikolon landen nie roh im Kopf
  const boese = anhangKopf('a"\r\nSet-Cookie: x=1;\\b.pdf');
  assert.ok(!/[\r\n]/.test(boese), boese);
  assert.match(boese, /^attachment; filename="a___Set-Cookie: x=1__b\.pdf"; filename\*=UTF-8''a%22%0D%0ASet-Cookie%3A%20x%3D1%3B%5Cb\.pdf$/);
  // nur RFC-5987-Zeichen im kodierten Teil
  for (const n of [UMLAUT, 'Ω≈ç√.pdf', '😀 bild.png', 'x\ud800y.pdf', '']) {
    const kopf = anhangKopf(n);
    const kodiert = kopf.split("filename*=UTF-8''")[1];
    assert.match(kodiert, /^[A-Za-z0-9!#$&+\-.^_`|~%]+$/, n);
    assert.match(kopf, /^attachment; filename="[\x20-\x7e]+"; /, n);
    assert.ok(!/"[^"]*"[^"]*"/.test(kopf.split('; filename*')[0].replace(/^attachment; filename=/, '')), 'genau ein Paar Anführungszeichen');
  }
  assert.match(anhangKopf(''), /filename="datei"/);
});

test('PDF: ohne Parameter inline wie bisher, mit ?download=1 als attachment – CSP und X-Frame-Options gleich', async () => {
  const id = dateiId('angebot.pdf');
  const inline = await a.hole(`/f/${id}`, { als });
  assert.equal(inline.status, 200);
  assert.equal(inline.kopf.get('content-disposition'), null, 'inline: kein Content-Disposition');
  const dl = await a.hole(`/f/${id}?download=1`, { als });
  assert.equal(dl.status, 200);
  assert.equal(dl.text, '%PDF-1.4 test');
  assert.equal(dl.kopf.get('content-type'), 'application/pdf');
  assert.equal(dl.kopf.get('content-disposition'), `attachment; filename="angebot.pdf"; filename*=UTF-8''angebot.pdf`);
  for (const r of [inline, dl]) {
    assert.equal(r.kopf.get('content-security-policy'), CSP_PDF);
    assert.equal(r.kopf.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(r.kopf.get('x-content-type-options'), 'nosniff');
    assert.equal(r.kopf.get('cross-origin-resource-policy'), 'same-origin');
  }
  // Umlaute und Sonderzeichen im Namen
  const u = await a.hole(`/f/${dateiId(UMLAUT)}?download=1`, { als });
  assert.equal(u.status, 200);
  assert.equal(u.kopf.get('content-disposition'), anhangKopf(UMLAUT));
  // HEAD liefert dieselben Kopfzeilen ohne Körper
  const kopf = await a.hole(`/f/${id}?download=1`, { als, methode: 'HEAD' });
  assert.equal(kopf.status, 200); assert.equal(kopf.roh.length, 0);
  assert.match(kopf.kopf.get('content-disposition'), /^attachment;/);
  // andere Werte des Parameters ändern nichts
  assert.equal((await a.hole(`/f/${id}?download=0`, { als })).kopf.get('content-disposition'), null);
});

test('Bilder (ohne SVG) und Dokumente gehen mit; SVG, Video, HTML, Markdown nicht', async () => {
  const png = await a.hole(`/f/${dateiId('kalender-a-390.png')}?download=1`, { als });
  assert.equal(png.status, 200); assert.ok(png.roh.equals(PNG));
  assert.match(png.kopf.get('content-disposition'), /^attachment; filename="kalender-a-390\.png"; filename\*=UTF-8''kalender-a-390\.png$/);
  assert.equal(png.kopf.get('content-security-policy'), CSP_DATEI); assert.equal(png.kopf.get('x-frame-options'), 'DENY');
  assert.equal((await a.hole(`/f/${dateiId('kalender-a-390.png')}`, { als })).kopf.get('content-disposition'), null, 'Bild inline wie bisher');
  const doc = await a.hole(`/f/${dateiId('onepager.docx')}?download=1`, { als });
  assert.equal(doc.status, 200); assert.match(doc.kopf.get('content-disposition'), /^attachment; filename="onepager\.docx"/);
  const docOhne = await a.hole(`/f/${dateiId('onepager.docx')}`, { als });
  assert.match(docOhne.kopf.get('content-disposition'), /^attachment; filename="onepager\.docx"/, 'Office immer als Download');
  for (const n of ['zeichen.svg', 'film.mp4', 'index.html', 'notiz.md']) {
    const id = dateiId(n);
    assert.ok(id, n + ' im Index');
    const r = await a.hole(`/f/${id}?download=1`, { als });
    assert.equal(r.status, 404, n);
    assert.equal(r.kopf.get('content-disposition'), null, n);
  }
  assert.equal((await a.hole(`/f/${dateiId('zeichen.svg')}`, { als })).status, 200, 'SVG inline bleibt (Text-Filter)');
});

test('Herunterladen nur mit Passkey-Sitzung, gleicher Herkunft und Kennung aus dem Index; Finanzen nie', async () => {
  const id = dateiId('angebot.pdf');
  assert.equal((await a.hole(`/f/${id}?download=1`)).status, 401);
  assert.equal((await a.hole(`/f/${id}?download=1`, { als: '__Host-aos-test=erfunden-erfunden-erfunden' })).status, 401);
  assert.equal((await a.hole(`/f/${id}?download=1`, { als, kopf: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  assert.equal((await a.hole(`/f/${id}?download=1`, { als, kopf: { 'sec-fetch-site': 'same-site' } })).status, 403);
  assert.equal((await a.hole(`/f/${id}?download=1`, { als, kopf: { 'sec-fetch-site': 'none' } })).status, 200, 'direkt geöffnet');
  assert.equal((await a.hole(`/f/${id}?download=1`, { als, kopf: { 'sec-fetch-site': 'same-origin' } })).status, 200, 'fetch aus dem Cockpit');
  assert.equal(dateiId('auszug.pdf'), null, 'Finanzen nicht im Index');
  assert.equal((await a.hole('/f/f00000000000000000000?download=1', { als })).status, 404);
  // nachträglich auf Finanzen getauscht: abgewiesen wie beim Ansehen
  const ziel = f.p('projects/alpha/design/angebot.pdf');
  const alt = fs.readFileSync(ziel);
  fs.unlinkSync(ziel); fs.symlinkSync(f.p('finanzen/trading/auszug.pdf'), ziel);
  try {
    const r = await a.hole(`/f/${id}?download=1`, { als });
    assert.equal(r.status, 404); assert.ok(!r.text.includes('finanzen'));
  } finally { fs.unlinkSync(ziel); fs.writeFileSync(ziel, alt); }
});

test('C6 Dateiname für den Download: ersetzt der Filter den Namen samt Endung, wird die Endung wieder angehängt', async () => {
  const { ladeName } = await import('../server/http/kopfzeilen.mjs');
  const { erstelleTextFilter } = await import('../server/sicherheit/text.mjs');
  const filter = erstelleTextFilter({ sperrworte: ['ledger'] });
  const geheim = 'pass' + 'word=' + 'SuperGeheim123.pdf';
  assert.equal(ladeName(geheim, filter.rein), '[ausgeblendet].pdf', 'Geheimnis samt Endung maskiert → Endung zurück');
  assert.equal(ladeName('mein-ledger.xlsx', filter.rein), '[ausgeblendet].xlsx', 'Wortsperre samt Endung');
  assert.equal(ladeName(['sk', 'ant', 'api03', 'TESTTESTTESTTESTTEST1234'].join('-') + '.pdf', filter.rein), '[ausgeblendet].pdf', 'Endung blieb stehen: nicht doppelt');
  assert.equal(ladeName('Angebot.PDF', filter.rein), 'Angebot.PDF', 'unverändert, Groß-/Kleinschreibung egal');
  assert.equal(ladeName('ohne', () => '[ausgeblendet]'), '[ausgeblendet]', 'ohne Endung nichts anhängen');
});

test('Inbox-Anhänge tragen die Dateigröße (für die Grenze beim Vorab-Laden)', async () => {
  const kern = (await a.hole('/api/kern', { als })).json;
  const mitAnhang = kern.inbox.flatMap((e) => e.anhaenge).filter((x) => x.datei);
  assert.ok(mitAnhang.length > 0, 'Fixture hat Anhänge');
  for (const x of mitAnhang) assert.ok(Number.isInteger(x.bytes) && x.bytes > 0, JSON.stringify(x));
});

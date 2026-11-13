// Sicherheitsregeln aus PLAN 3.6: Geheimnis-Filter, Wortsperre, Pfad-Wächter, Konfiguration.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { maskiere, ausschlussGrund, MASKE } from '../server/gemeinsam.mjs';
import { erstelleTextFilter } from '../server/sicherheit/text.mjs';
import { erstellePfadWaechter } from '../server/sicherheit/pfade.mjs';
import { pruefeConfig, ConfigFehler, configPfad } from '../server/config.mjs';
import { renderMarkdown } from '../server/markdown.mjs';
import { neuesHeim, aufraeumen, schreibe, GEHEIM, MUSTER, PNG } from './hilfen.mjs';

test('Geheimnis-Filter: bekannte Muster werden ersetzt, der Wert bleibt nie stehen', () => {
  const faelle = {
    anthropic: GEHEIM.anthropic, github: GEHEIM.github, schluessel: GEHEIM.schluessel, passwort: GEHEIM.passwort,
    githubPat: 'github' + '_pat_' + '11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz', aws: 'AKIA' + 'IOSFODNN7EXAMPLE', slack: 'xox' + 'b-1234567890-abcdefghij',
    tailscale: 'tskey' + '-auth-kTESTtestCNTRL-abcdefgh', jwt: 'eyJ' + 'hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N',
    zuweisung: 'API_KEY=' + 'a1B2c3D4e5F6g7H8i9J0', token: 'token: ' + 'Zx9Yw8Vu7Ts6Rq5Po4Nm', bearer: 'Bearer ' + 'abcDEF123456ghiJKL789012mnoPQR', url: 'https://nutzer:' + 'geheim123' + '@host.example/pfad',
  };
  for (const [name, wert] of Object.entries(faelle)) {
    const r = maskiere(`Vorher ${wert} nachher`);
    assert.ok(r.treffer >= 1, name + ' nicht erkannt');
    assert.ok(r.text.includes(MASKE), name);
    const kern = wert.split(/[=: ]/).pop().split('@')[0];
    assert.ok(kern.length < 8 || !r.text.includes(kern), `${name}: Wert steht noch im Text`);
    assert.ok(r.text.startsWith('Vorher ') && r.text.endsWith(' nachher'), name + ': Umgebung verändert');
  }
  for (const m of MUSTER) assert.ok(!m.test(maskiere(Object.values(GEHEIM).join(' | ')).text), 'Muster ' + m + ' noch sichtbar');
});

test('Geheimnis-Filter: nackte Präfixe verschwinden auch (Muster-Suche muss 0 Treffer liefern), normaler Text bleibt', () => {
  const r = maskiere('Die Muster ' + 'sk-' + 'ant-, gh' + 'p_ und BEGIN ' + 'PRIVATE KEY sowie pass' + 'word= werden gefiltert.');
  for (const m of MUSTER) assert.ok(!m.test(r.text), String(m));
  const harmlos = [
    'Kalender: Variante A als Token-Satz angelegt', 'Der Key Visual steht, Passwort wird nie gespeichert.', 'Commit 13521ff: Tests ergänzt (13 grün)',
    '20261112-160503_beispielshop_d2-farbwahl', 'Schlüssel zum Erfolg: weniger Text', 'https://vorschau.example/alpha?seite=2', 'Monkey-Patch für das Formular entfernt',
    'Frist 2026-11-14T18:00:00Z, Kennung a3f9c2d4e5b6a7c8d9e0', 'task-liste und desk-ansicht umbenannt',
  ];
  for (const h of harmlos) assert.deepEqual(maskiere(h), { text: h, treffer: 0 }, h);
  assert.deepEqual(maskiere(''), { text: '', treffer: 0 });
  assert.equal(maskiere(null).text, '');
});

test('Wortsperre: gesperrte Themen werden samt Pfad ersetzt und gezählt, der Schlussfilter hält JSON gültig', () => {
  const f = erstelleTextFilter({ sperrworte: ['finanzen', 'trading', 'ledger'] });
  assert.equal(f.rein('Siehe ~/finanzen/trading/ledger.md für Details'), `Siehe ${MASKE} für Details`);
  assert.equal(f.rein('Trading-Auswertung verlinkt'), `${MASKE} verlinkt`);
  assert.equal(f.rein('Kalender fertig'), 'Kalender fertig');
  assert.ok(f.zaehler.sperrwort >= 2);
  const json = JSON.stringify({ a: 'x "finanzen" y', b: ['Ledger', 'ok'], pfad: '/x/TRADING/y.png' });
  const sauber = f.schlussfilter(json);
  assert.doesNotThrow(() => JSON.parse(sauber));
  assert.ok(!/finanzen|trading|ledger/i.test(sauber));
  assert.equal(JSON.parse(sauber).b[1], 'ok');
  assert.equal(erstelleTextFilter({ sperrworte: [] }).rein('finanzen'), 'finanzen', 'ohne Liste keine Sperre');
  assert.equal(f.rein(`Zugang ${GEHEIM.anthropic}`), `Zugang ${MASKE}`);
});

test('Datei-Regeln: nur erlaubte Arten, nichts Verstecktes, keine gesperrten Ordner und Muster', () => {
  const ok = [[[], 'bild.png'], [['c5-screenshots'], 'seite-1.JPG'], [['d2'], 'entwurf.html'], [[], 'BERICHT.md'], [[], 'angebot.pdf'], [[], 'tabelle.xlsx'], [[], 'film.webm'], [[], 'logo.svg']];
  for (const [seg, name] of ok) assert.equal(ausschlussGrund(seg, name), null, name);
  const nein = [[[], '.env'], [[], 'produktion.env'], [[], 'config.local.php'], [[], 'config.local.png'], [['private'], 'kunde.png'], [['x', 'node_modules', 'y'], 'bild.png'],
    [['dist'], 'x.png'], [['vendor'], 'x.png'], [['exports'], 'k.pdf'], [['fonts'], 'x.svg'], [['.git'], 'x.png'], [['.versteckt'], 'bild.png'], [[], '.htaccess'],
    [[], 'zugang.key'], [[], 'server.pem'], [[], 'daten.sqlite'], [[], 'daten.sqlite3'], [[], 'daten.db'], [[], 'fehler.log'], [[], 'skript.sh'], [[], 'app.js'], [[], 'stil.css'],
    [[], 'daten.json'], [[], 'credentials.png'], [[], 'id_rsa.pdf'], [[], 'ohne-endung'], [['Private'], 'x.png'], [['NODE_MODULES'], 'x.png']];
  for (const [seg, name] of nein) assert.notEqual(ausschlussGrund(seg, name), null, seg.join('/') + '/' + name);
});

let heim;
before(() => {
  heim = neuesHeim('pfad');
  schreibe(path.join(heim, 'projects/a/design/bild.png'), PNG);
  schreibe(path.join(heim, 'finanzen/x.png'), PNG);
  schreibe(path.join(heim, '.claude/.credentials.json'), '{}');
  fs.symlinkSync(path.join(heim, 'finanzen/x.png'), path.join(heim, 'projects/a/design/link-finanz.png'));
  fs.symlinkSync(path.join(heim, '.claude/.credentials.json'), path.join(heim, 'projects/a/design/link-zugang.png'));
  fs.symlinkSync(path.join(heim, 'finanzen'), path.join(heim, 'projects/a/design/ordner'));
  fs.symlinkSync(path.join(heim, 'projects/a/design'), path.join(heim, 'projects/a/design-link'));
  fs.symlinkSync(path.join(heim, 'finanzen'), path.join(heim, 'geld'));
});
after(() => aufraeumen(heim));

const cfg = (extra = {}) => pruefeConfig({
  mandant: 'test', home: heim, register: '~/hq/cockpit/projekte.json', inbox: '~/hq/inbox', port: 7400,
  sperren: ['~/finanzen', '~/.claude/.credentials.json'], auth: { rp_id: 'x.example', origin: 'https://x.example', tailscale_logins: ['a@b.c'] }, ...extra,
});

test('Pfad-Wächter: realpath nach dem Auflösen von Symlinks, Sperrliste schlägt immer', () => {
  const w = erstellePfadWaechter(cfg());
  const wurzel = path.join(heim, 'projects/a/design');
  assert.equal(w.pruefeInWurzel(path.join(wurzel, 'bild.png'), wurzel), path.join(wurzel, 'bild.png'));
  assert.equal(w.pruefeInWurzel(path.join(wurzel, 'link-finanz.png'), wurzel), null, 'Symlink in gesperrten Ordner');
  assert.equal(w.pruefeInWurzel(path.join(wurzel, 'link-zugang.png'), wurzel), null, 'Symlink auf Zugangsdaten');
  assert.equal(w.pruefeInWurzel(path.join(wurzel, 'ordner/x.png'), wurzel), null, 'Ordner-Symlink');
  assert.equal(w.pruefeInWurzel(path.join(wurzel, '../../../finanzen/x.png'), wurzel), null, '../');
  assert.equal(w.pruefeInWurzel(path.join(heim, 'finanzen/x.png'), path.join(heim, 'finanzen')), null, 'gesperrte Wurzel');
  assert.equal(w.pruefeInWurzel(path.join(wurzel, 'fehlt.png'), wurzel), null);
  assert.equal(w.pruefeInWurzel(path.join(heim, 'projects/a/design-link/bild.png'), path.join(heim, 'projects/a/design-link')), path.join(wurzel, 'bild.png'), 'Symlink-Wurzel im Erlaubten');
  assert.equal(w.pruefeWurzel(path.join(heim, 'finanzen')), null);
  assert.equal(w.pruefeWurzel(path.join(heim, 'geld')), null, 'Symlink auf gesperrten Ordner als Wurzel');
  assert.equal(w.pruefeWurzel(path.join(heim, 'projects/a')), path.join(heim, 'projects/a'));
  assert.ok(w.istGesperrt(path.join(heim, '.local/share/agentic-os/test/passkeys.json')), 'eigener Zustand ist nie Quelle');
  assert.equal(w.kuerze(path.join(heim, 'projects/a')), '~/projects/a');
});

test('Konfiguration: Pflichtangaben, sichere Adressen, kein Betrieb ohne Tailscale-Liste', () => {
  const c = cfg();
  assert.equal(c.mandant, 'test');
  assert.equal(c.inbox, path.join(heim, 'hq/inbox'));
  assert.equal(c.zustand, path.join(heim, '.local/share/agentic-os/test'));
  assert.equal(c.gedaechtnis.aktiv, false, 'Gedächtnis-Suche ist ohne ausdrückliches Einschalten aus');
  assert.equal(c.auth.tailscale_pruefen, true);
  const schlecht = [
    { mandant: 'Mit Leerzeichen' }, { home: 'relativ' }, { port: 80 }, { port: 'x' }, { register: '' },
    { auth: { rp_id: 'x.example', origin: 'http://x.example', tailscale_logins: ['a@b.c'] } },
    { auth: { rp_id: 'anders.example', origin: 'https://x.example', tailscale_logins: ['a@b.c'] } },
    { auth: { rp_id: 'x.example', origin: 'https://x.example/pfad', tailscale_logins: ['a@b.c'] } },
    { auth: { rp_id: 'x.example', origin: 'https://x.example', tailscale_logins: [] } },
    { hindsight: { url: 'file:///etc/passwd', bank: 'b' } }, { hindsight: { url: 'http://127.0.0.1:9177', bank: '../x' } }, { hindsight: { url: 'http://u:p@127.0.0.1:9177', bank: 'b' } },
  ];
  for (const s of schlecht) assert.throws(() => cfg(s), ConfigFehler, JSON.stringify(s));
  assert.doesNotThrow(() => cfg({ auth: { rp_id: 'localhost', origin: 'http://localhost:7400', tailscale_pruefen: false } }));
  assert.throws(() => configPfad('../etc'), ConfigFehler);
  assert.equal(configPfad('kunde-1', { HOME: '/h' }), '/h/.config/agentic-os/kunde-1.json');
});

test('Markdown: kein eingebettetes HTML, keine Bilder, keine Skript-Links, Geheimnisse gefiltert', () => {
  const f = erstelleTextFilter({ sperrworte: ['trading'] });
  const { html } = renderMarkdown(`# Titel\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[klick](javascript:alert(1)) [ok](https://example.org) ![b](https://fremd.example/x.png)\n\nZugang ${GEHEIM.anthropic}\n\n| A | B |\n|---|---|\n| 1 | 2 |\n`, f);
  assert.ok(!/<script|<img|<[a-z]+[^>]*\sonerror=|href="javascript/i.test(html), html); // als Text maskiert ist es harmlos
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<a href="https:\/\/example\.org" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.match(html, /<div class="tablewrap"[^>]*><table>/);
  assert.ok(html.includes(MASKE) && !MUSTER[0].test(html));
});

// Befunde H1 bis H4 aus docs/sicherheitspruefung-opus.md: je ein Test, der auf bac0f27 rot war und nach der Behebung grün ist.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aufraeumen, schreibe, commit, GEHEIM, MUSTER, PNG } from './hilfen.mjs';
import { baueHeim, testConfig, starteApp, schreibeOberflaeche } from './fixture.mjs';

const ROH = /sk-ant-|ghp_|BEGIN [A-Z ]*PRIVATE KEY|password=|MIIEvTEST|hunter2|kurz1|finanzen|trading|ledger/i;
let f, a, als;

before(async () => {
  f = baueHeim('opus');
  schreibeOberflaeche(f.heim);
  const p = f.p;
  // H1: Nebendateien eines HTML-Entwurfs
  schreibe(p('projects/alpha/design/proto/notiz.md'), 'Zugang ' + GEHEIM.anthropic);
  schreibe(p('projects/alpha/design/proto/config.js'), 'const KEY = "' + GEHEIM.github + '";');
  schreibe(p('projects/alpha/design/proto/daten.json'), '{"zugang":"' + GEHEIM.anthropic + '"}');
  schreibe(p('projects/alpha/design/proto/trading-plan.json'), '{"a":1}');
  schreibe(p('projects/alpha/design/proto/ledger/stil.css'), 'a{}');
  schreibe(p('projects/alpha/design/proto/unter/tief.md'), GEHEIM.passwort);
  schreibe(p('projects/alpha/design/geheim-entwurf/index.html'), '<!doctype html><p>Zugang ' + GEHEIM.anthropic + ' für Trading</p>');
  // H2: Symlinks, deren Ziel in derselben Wurzel liegt, aber gesperrt ist oder eine andere Art hat
  fs.symlinkSync(p('projects/alpha/design/.env'), p('projects/alpha/design/harmlos.png'));
  fs.symlinkSync(p('projects/alpha/design/private/kunde.png'), p('projects/alpha/design/kunde-link.png'));
  fs.symlinkSync(p('projects/alpha/docs/notiz.md'), p('projects/alpha/docs/notiz-als-bild.png'));
  fs.symlinkSync(p('projects/alpha/design/proto/zugang.env'), p('projects/alpha/design/proto/neben.css'));
  // H3: Skill-Commit mit gesperrten Dateien und einem privaten Schlüssel
  const sk = p('.claude/skills');
  schreibe(path.join(sk, 'memory-filing/.env'), 'DB_PASSWORD=hunter2\n');
  schreibe(path.join(sk, 'memory-filing/config.local.php'), '<?php $db_pass = "kurz1";\n');
  schreibe(path.join(sk, 'memory-filing/credentials.json'), '{"x":"kurz1"}\n');
  schreibe(path.join(sk, 'memory-filing/references/zugang.txt'), GEHEIM.schluessel + '\n');
  schreibe(path.join(sk, 'memory-filing/references/regeln.md'), 'Regel eins\n');
  commit(sk, 'skill(memory-filing): geändert durch coder, Sitzung s-9', new Date(Date.now() - 10 * 60000).toISOString(), 'hq');

  a = await starteApp(testConfig(f.heim, null));
  als = (await a.richteEin()).cookie;
  await a.app.index.hole();
});
after(async () => { await a.stopp(); aufraeumen(f.heim); });

const dateiId = (name) => { for (const d of a.app.index.aktuell().dateien.values()) if (d.name === name) return d.id; return null; };
async function entwurfBasis(ordnerTeil) {
  for (const d of a.app.index.aktuell().dateien.values()) {
    if (d.art === 'entwurf' && d.abs.includes(ordnerTeil)) {
      const z = (await a.hole('/api/entwurf/' + d.id, { als })).json;
      return z.url.replace(/[^/]+$/, '');
    }
  }
  throw new Error('Entwurf fehlt: ' + ordnerTeil);
}

test('H1 Entwurfs-Pfad: kein Markdown, keine gesperrten Namen, Text-Arten laufen durch den Geheimnis-Filter', async () => {
  const basis = await entwurfBasis('/design/proto/');
  for (const n of ['notiz.md', 'unter/tief.md', 'trading-plan.json', 'ledger/stil.css']) {
    const r = await a.hole(basis + n);
    assert.equal(r.status, 404, n);
  }
  for (const n of ['config.js', 'daten.json']) {
    const r = await a.hole(basis + n);
    assert.equal(r.status, 200, n);
    assert.ok(!ROH.test(r.text), `${n}: Geheimnis steht roh in der Antwort`);
    assert.ok(r.text.includes('[ausgeblendet]'), n);
    assert.match(r.kopf.get('content-security-policy'), /sandbox allow-scripts/);
  }
  const html = await a.hole((await entwurfBasis('/geheim-entwurf/')) + 'index.html');
  assert.equal(html.status, 200);
  assert.ok(!ROH.test(html.text), 'Entwurf selbst ungefiltert');
  // Was vorher ging, geht weiter
  for (const n of ['index.html', 'stil.css', 'app.js', 'fonts/schrift.woff2']) assert.equal((await a.hole(basis + n)).status, 200, n);
  for (const m of MUSTER) assert.ok(!m.test((await a.hole(basis + 'config.js')).text));
});

test('H2 Symlink-Ziele gelten nur, wenn das Ziel selbst die Datei-Regeln erfüllt und dieselbe Art hat', async () => {
  for (const n of ['harmlos.png', 'kunde-link.png', 'notiz-als-bild.png']) assert.equal(dateiId(n), null, `${n} gelistet`);
  assert.equal((await a.hole((await entwurfBasis('/design/proto/')) + 'neben.css')).status, 404, 'Nebendatei als Symlink auf .env');
  assert.ok(dateiId('angebot-link.pdf'), 'erlaubter Symlink bleibt');
  // Auch ein nachträglich getauschtes Ziel wird beim Abruf abgewiesen
  const id = dateiId('angebot-link.pdf');
  const link = f.p('projects/alpha/design/angebot-link.pdf');
  fs.unlinkSync(link); fs.symlinkSync(f.p('projects/alpha/design/produktion.env'), link);
  try {
    const r = await a.hole('/f/' + id, { als });
    assert.equal(r.status, 404);
    assert.ok(!r.text.includes('GEHEIM=1'));
  } finally { fs.unlinkSync(link); fs.symlinkSync(f.p('projects/alpha/design/angebot.pdf'), link); }
});

test('H3 Skill-Diff: keine gesperrten Dateien, kein Körper eines privaten Schlüssels', async () => {
  const k = (await a.hole('/api/skills/memory-filing', { als })).json;
  const namen = k.diff.map((d) => d.datei);
  assert.ok(namen.includes('memory-filing/references/regeln.md'), 'normale Datei fehlt: ' + namen);
  for (const n of ['memory-filing/.env', 'memory-filing/config.local.php', 'memory-filing/credentials.json']) assert.ok(!namen.includes(n), n + ' im Diff');
  const t = JSON.stringify(k.diff);
  assert.ok(!ROH.test(t), 'Geheimnis im Diff');
});

test('H4 Tailscale-Betrieb: Anfragen über Cloudflare oder Funnel gelten nicht als geprüft, auch mit gültiger Sitzung', async () => {
  assert.equal((await a.hole('/api/kern', { als })).status, 200);
  for (const kopf of [{ 'cf-connecting-ip': '203.0.113.9' }, { 'cf-ray': '8f00aa-FRA' }, { 'cf-access-jwt-assertion': 'x.y.z' }, { 'tailscale-funnel-request': '?1' }]) {
    const r = await a.hole('/api/kern', { als, kopf });
    assert.ok(r.status === 401 || r.status === 403, `${JSON.stringify(kopf)} → ${r.status}`);
    const st = (await a.hole('/auth/status', { kopf })).json;
    assert.equal(st.angemeldet, false);
    assert.equal((await a.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {}, kopf })).status, 403);
  }
});

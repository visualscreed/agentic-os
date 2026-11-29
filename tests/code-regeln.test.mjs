// Regeln am Quelltext selbst: E10 (kein fester Pfad, kein Name), E8 (Kindprozesse nur über zwei Tore, keine Claude-Bibliothek),
// Schreiben nur über zustand.mjs, wenige Abhängigkeiten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './hilfen.mjs';

function dateien(ordner, endungen, ohne = []) {
  const out = [];
  const lauf = (o) => {
    let e = [];
    try { e = fs.readdirSync(o, { withFileTypes: true }); } catch { return; }
    for (const d of e) {
      const abs = path.join(o, d.name);
      if (d.isDirectory()) { if (!['node_modules', 'dist', '.git', '.tmp'].includes(d.name)) lauf(abs); continue; }
      if (endungen.some((x) => d.name.endsWith(x)) && !ohne.some((x) => abs.includes(x))) out.push(abs);
    }
  };
  lauf(path.join(REPO, ordner));
  return out;
}
const lies = (p) => fs.readFileSync(p, 'utf8');
const rel = (p) => path.relative(REPO, p);

// „Code“ = alles, was läuft oder ausgeliefert wird. Nicht dazu gehören Tests, Doku, Entwürfe und die Mandanten-Texte
// unter werkzeuge/vorbereitet (CLAUDE.md-Abschnitt usw. sind Inhalte dieses einen Mandanten, kein Code).
const CODE = [
  ...dateien('server', ['.mjs']),
  ...dateien('werkzeuge', ['.cjs', '.sh']),
  ...dateien('web/src', ['.ts', '.tsx', '.css', '.json']),
  ...dateien('web/public', ['.webmanifest', '.svg', '.css']),
  ...['web/index.html', 'web/vite.config.ts', 'systemd/agentic-os@.service', 'systemd/agentic-os-vorschau@.service', 'config/cockpit.example.json', 'package.json', 'web/package.json'].map((p) => path.join(REPO, p)).filter((p) => fs.existsSync(p)),
];

test('E10 Im Code steht kein fester Pfad und kein Name eines Mandanten oder Projekts', () => {
  assert.ok(CODE.length > 25, 'Code-Dateien gefunden: ' + CODE.length);
  const verboten = [/\/home\/ubuntu/, /\/home\/[a-z]+\/(?!beispiel)/, /tristan/i, /beispielshop/i, /mtr[- ]tours/i, /beispielakademie/i, /beispielfirma-ideen/i, /tailbeispiel/i, /instance-2026/i];
  for (const p of CODE) {
    const t = lies(p);
    for (const v of verboten) assert.ok(!v.test(t), `${rel(p)} enthält ${v}`);
  }
});

test('E10 Pfade kommen aus der Konfiguration: der Server nutzt das Heimatverzeichnis des Prozesses nur für Git', () => {
  for (const p of dateien('server', ['.mjs'])) {
    const t = lies(p);
    assert.ok(!/os\.homedir\(\)/.test(t), `${rel(p)}: os.homedir()`);
    if (!p.endsWith('quellen/hilfen.mjs') && !p.endsWith('config.mjs')) assert.ok(!/process\.env\.HOME/.test(t), `${rel(p)}: process.env.HOME`);
  }
});

test('E8 Phase 2: Kindprozesse nur über hilfen.mjs (Git, lesend) und kind.mjs (ohne Shell), keine Claude-Bibliothek', () => {
  const mitKind = dateien('server', ['.mjs']).filter((p) => /child_process/.test(lies(p))).map(rel).sort();
  assert.deepEqual(mitKind, ['server/kind.mjs', 'server/quellen/hilfen.mjs']);
  const k = lies(path.join(REPO, 'server/kind.mjs'));
  assert.match(k, /shell: false/);
  assert.ok(!/\bexec(Sync)?\(/.test(k));
  for (const p of [...dateien('server', ['.mjs']), ...dateien('web/src', ['.ts', '.tsx'])]) assert.ok(!/anthropic|claude-agent-sdk|@anthropic-ai/i.test(lies(p)), rel(p));
  // Git-Befehle unverändert nur lesend (wie bisher)
  const h = lies(path.join(REPO, 'server/quellen/hilfen.mjs'));
  assert.match(h, /execFile\('git', \['--no-pager'/);
  assert.equal((h.match(/execFile\(/g) || []).length, 1);
  const befehle = new Set();
  for (const p of dateien('server', ['.mjs'])) for (const m of lies(p).matchAll(/git\([^,]+,\s*\['([a-z-]+)'/g)) befehle.add(m[1]);
  assert.deepEqual([...befehle].sort(), ['for-each-ref', 'log', 'rev-list', 'rev-parse', 'show', 'symbolic-ref', 'worktree']);
  assert.match(lies(path.join(REPO, 'server/quellen/git.mjs')), /\['worktree', 'list', '--porcelain'\]/);
});

test('claude startet nur der Bote, über das Kindprozess-Tor, mit fester Werkzeugliste', () => {
  const mit = dateien('server', ['.mjs']).filter((p) => /schreiben\.claude/.test(lies(p))).map(rel).sort();
  assert.deepEqual(mit, ['server/config.mjs', 'server/schreiben/bote.mjs']);
  const bote = lies(path.join(REPO, 'server/schreiben/bote.mjs'));
  assert.match(bote, /'--tools', 'ListAgents,SendMessage'/);
  // SendMessage nur über das Hook-allow (Review 6): nie ohne Rückfrage erlaubt
  assert.match(bote, /'--allowedTools', 'ListAgents',/);
  assert.ok(!/allowedTools[^\n]*SendMessage/.test(bote), 'SendMessage steht nicht in --allowedTools');
});

test('Der Server schreibt ausschließlich über zustand.mjs in seinen eigenen Zustandsordner, kein fs.watch', () => {
  const schreibend = /\b(writeFile|writeFileSync|appendFile|appendFileSync|renameSync|rename\(|unlink|rmSync|rm\(|mkdirSync|mkdir\(|chmodSync|symlink|copyFile|truncate|createWriteStream)\b/;
  const treffer = dateien('server', ['.mjs']).filter((p) => schreibend.test(lies(p))).map(rel);
  assert.deepEqual(treffer, ['server/zustand.mjs']);
  for (const p of dateien('server', ['.mjs'])) assert.ok(!/fs\.watch|watchFile/.test(lies(p).replace(/^\s*\/\/.*$/gm, '')), rel(p));
});

test('Netz: der Server ruft nur Hindsight aus der Konfiguration auf (GET Stand-Dokumente, POST recall) und bei Cloudflare Access die Team-Schlüssel, sonst nichts', () => {
  const mitAbruf = dateien('server', ['.mjs']).filter((p) => /(?<![-\w])fetch\b(?!-)|https?\.request|net\.connect|dgram/.test(lies(p))).map(rel).sort();
  assert.deepEqual(mitAbruf, ['server/auth/identitaet.mjs', 'server/gedaechtnis.mjs', 'server/quellen/hindsight.mjs']);
  const id = lies(path.join(REPO, 'server/auth/identitaet.mjs')).replace(/^\s*\/\/.*$/gm, '');
  assert.equal((id.match(/abruf\(/g) || []).length, 1, 'genau ein Abruf');
  assert.match(id, /const url = `\$\{teamDomain\}\/cdn-cgi\/access\/certs`;/);
  assert.equal((id.match(/method: '([A-Z]+)'/g) || []).join(), "method: 'GET'");
  const h = lies(path.join(REPO, 'server/quellen/hindsight.mjs'));
  assert.equal((h.match(/method: '([A-Z]+)'/g) || []).join(), "method: 'GET'");
  assert.ok(!/recall|\/mcp|reflect|retain|DELETE|PATCH/.test(h.replace(/^\/\/.*$/gm, '')), 'Stand-Adapter kennt nur das Dokument-Lesen');
  const g = lies(path.join(REPO, 'server/gedaechtnis.mjs'));
  assert.equal((g.match(/memories\/recall/g) || []).length, 1);
  assert.ok(!/\/mcp|reflect|retain|documents/.test(g.replace(/^\/\/.*$/gm, '')));
  for (const p of dateien('server', ['.mjs'])) assert.ok(!/https?:\/\/(?!lokal|x['/])[a-z0-9.-]+\.[a-z]{2,}/i.test(lies(p).replace(/^\s*\/\/.*$/gm, '')), `${rel(p)} enthält eine feste Internet-Adresse`);
});

test('Abhängigkeiten des Servers: genau zwei, fest versioniert', () => {
  const p = JSON.parse(lies(path.join(REPO, 'package.json')));
  assert.deepEqual(p.dependencies, { '@simplewebauthn/server': '14.1.0', 'markdown-it': '15.0.3' });
  assert.equal(p.devDependencies, undefined);
  assert.ok(fs.existsSync(path.join(REPO, 'package-lock.json')));
});

test('Sprache (Aufgabe 14): ffmpeg und Python startet nur sprache.mjs über das Kindprozess-Tor; whisper.py ohne Netz, ohne Schreiben, ohne Namen', () => {
  const mit = dateien('server', ['.mjs']).filter((p) => /\.(python|ffmpeg)\b/.test(lies(p))).map(rel).sort();
  assert.deepEqual(mit, ['server/config.mjs', 'server/sprache.mjs']);
  const sp = lies(path.join(REPO, 'server/sprache.mjs'));
  assert.equal((sp.match(/kind\.fuehreAus\(/g) || []).length, 2);
  assert.match(sp, /\['-I', SKRIPT, roh, sp\.modell, woerter\]/);
  assert.match(sp, /HF_HUB_OFFLINE: '1', OMP_NUM_THREADS: '2' \}, zeitlimit_ms, schwer: true/);
  assert.match(sp, /'-protocol_whitelist', 'file', '-f', demuxer, '-i', tonDatei/);
  assert.match(sp, /finally \{\s*for \(const rel of \[tonRel, rohRel\]\)[^\n]*zustand\.loesche\(rel\)/);
  // Protokoll nur Dauer und Ergebnis: genau eine Zeile, ohne Text
  assert.deepEqual(sp.match(/log\?\.\w+\(.*$/gm), ["log?.info('sprache', { dauer_ms: Date.now() - t0, ergebnis });"]);
  const py = lies(path.join(REPO, 'server/sprache/whisper.py'));
  assert.deepEqual([...py.matchAll(/^(?:import|from) (\S+)/gm)].map((m) => m[1]).sort(), ['faster_whisper', 'numpy', 'sys']);
  assert.ok(!/open\(|tofile|urllib|requests|socket|subprocess|os\.system|download_root/.test(py), 'kein Schreiben, kein Netz, keine Programme');
  assert.match(py, /WhisperModel\(modell, device='cpu', compute_type='int8', cpu_threads=2\)/);
  assert.match(py, /language='de', initial_prompt=woerter or None, vad_filter=True/);
  for (const v of [/\/home\//, /tristan/i, /beispielshop/i, /mtr[- ]tours/i, /beispielfirma/i]) assert.ok(!v.test(py), `whisper.py enthält ${v}`);
});

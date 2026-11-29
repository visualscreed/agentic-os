// P5 (0.5.3): Prüfung vor jedem Push (werkzeuge/vor-push.cjs, git pre-push-Hook). Test-Repo in .tmp, falsches Register,
// falsche Mandanten-Konfiguration, falsches tailscale. Die verbotenen Begriffe stehen nur hier im Test, nie im Werkzeug.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { neuesHeim, aufraeumen, schreibe, git, REPO } from './hilfen.mjs';

const VOR_PUSH = path.join(REPO, 'werkzeuge', 'vor-push.cjs');
const NULL = '0000000000000000000000000000000000000000';
// Testbegriffe (frei erfunden); keiner davon darf je in der Ausgabe des Werkzeugs stehen
const BEGRIFFE = {
  slug: 'kunde-zett', name: 'Zettelwerk Gmbh', tailnet: 'tailq7w9e.ts.net', maschine: 'rechner-77.tailq7w9e.ts.net',
  domain: 'cockpit.geheimnetz.example', vorschau: 'vorschau.geheimnetz.example', zusatz: 'Schattenwort',
};
let heim; let bin; let binOhne;

function lauf(repo, argv, { stdin = '', env = {}, ohneTailscale = false } = {}) {
  const r = spawnSync(process.execPath, [VOR_PUSH, ...argv], {
    cwd: repo, input: stdin, encoding: 'utf8',
    env: { PATH: `${ohneTailscale ? binOhne : bin + path.delimiter + process.env.PATH}`, HOME: heim, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env },
  });
  return { code: r.status, out: r.stdout, err: r.stderr, alles: r.stdout + r.stderr };
}
const kopf = (repo) => git(repo, ['rev-parse', 'HEAD']).trim();
const keinBegriff = (text) => {
  const t = text.toLowerCase();
  for (const [k, v] of Object.entries(BEGRIFFE)) assert.ok(!t.includes(v.toLowerCase()), `Ausgabe nennt den Begriff ${k}: ${text}`);
  assert.ok(!t.includes(heim.toLowerCase()), 'Ausgabe nennt das Heimatverzeichnis');
};

/** Neues Repo mit Remote (bare) und einem ersten, schon gepushten Commit. */
function neuesRepo(name, ersterInhalt = 'start\n') {
  const repo = path.join(heim, 'projects', name);
  const remote = path.join(heim, 'remotes', name + '.git');
  fs.mkdirSync(remote, { recursive: true });
  git(remote, ['init', '-q', '--bare', '-b', 'main']);
  git(heim, ['init', '-q', '-b', 'main', repo]);
  schreibe(path.join(repo, '.gitignore'), 'node_modules/\n# Interne Arbeitsunterlagen (nur lokal, nicht im öffentlichen Repo)\ndocs/intern/\ndocs/probe-*.md\n\n');
  schreibe(path.join(repo, 'liesmich.txt'), ersterInhalt);
  git(repo, ['add', '-A']); git(repo, ['commit', '-q', '-m', 'Start']);
  git(repo, ['remote', 'add', 'origin', remote]);
  git(repo, ['push', '-q', 'origin', 'main']);
  return { repo, remote };
}
function neuerCommit(repo, dateien, nachricht = 'Änderung') {
  for (const [rel, inhalt] of Object.entries(dateien)) schreibe(path.join(repo, rel), inhalt);
  git(repo, ['add', '-A', '-f']); git(repo, ['commit', '-q', '-m', nachricht]);
  return kopf(repo);
}

before(() => {
  heim = neuesHeim('vorpush');
  const register = {
    schema: 'cockpit.projekte/1',
    projekte: [
      { slug: 'eigenes', name: 'Eigenes Werk', repo: '~/projects/eigen' },
      { slug: BEGRIFFE.slug, name: BEGRIFFE.name, repo: '~/projects/fremd' },
      { slug: 'ab', name: 'X', repo: null }, // kurze Kennung: nur als ganzes Wort; Name „X“ zu kurz
      { slug: 'hq', name: 'HQ', repo: null }, // „hq“ ist kein verbotener Begriff
    ],
    sperr_worte: ['ledger'],
  };
  schreibe(path.join(heim, 'hq/cockpit/projekte.json'), JSON.stringify(register));
  const konf = {
    mandant: 'test', home: heim, register: '~/hq/cockpit/projekte.json', inbox: '~/hq/inbox', port: 7999,
    auth: { quelle: 'tailscale', rp_id: BEGRIFFE.domain, origin: `https://${BEGRIFFE.domain}`, tailscale_logins: ['geheim-konto@example.invalid'] },
    vorschau: { port: 7998, url: `https://${BEGRIFFE.vorschau}:8443` },
  };
  schreibe(path.join(heim, '.config/agentic-os/test.json'), JSON.stringify(konf));
  schreibe(path.join(heim, '.config/agentic-os/push-sperrliste.txt'), `# Kommentar\n\n${BEGRIFFE.zusatz}\n`);
  bin = path.join(heim, 'bin');
  schreibe(path.join(bin, 'tailscale'), `#!/bin/sh\n[ "$1 $2" = "status --json" ] || exit 3\necho '${JSON.stringify({ Self: { DNSName: BEGRIFFE.maschine + '.' }, MagicDNSSuffix: BEGRIFFE.tailnet })}'\n`);
  fs.chmodSync(path.join(bin, 'tailscale'), 0o755);
  // PATH ohne tailscale: nur node und git
  binOhne = path.join(heim, 'bin-ohne');
  fs.mkdirSync(binOhne);
  fs.symlinkSync(process.execPath, path.join(binOhne, 'node'));
  const gitPfad = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  fs.symlinkSync(gitPfad, path.join(binOhne, 'git'));
});
after(() => aufraeumen(heim));

test('vor-push: sauberer Commit geht durch', () => {
  const { repo } = neuesRepo('eigen1');
  const alt = kopf(repo);
  const neu = neuerCommit(repo, { 'a.txt': 'Hallo Welt, alles gut. Brauchen, Gebrauch.\n' });
  const r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/main ${neu} refs/heads/main ${alt}\n` });
  assert.equal(r.code, 0, r.alles);
});

test('vor-push: jeder Fund mit Datei:Zeile und Art, nie mit dem Begriff selbst', () => {
  const { repo } = neuesRepo('eigen2');
  const alt = kopf(repo);
  const token = 'ghp_' + 'A1b2C3d4'.repeat(5);
  const zeilen = [
    'erste Zeile ohne Fund',
    `Projekt ${BEGRIFFE.slug} erwähnt`,
    `Kunde ${BEGRIFFE.name.toUpperCase()} erwähnt`,
    `Adresse https://${BEGRIFFE.maschine}/x`,
    `nur das Netz ${BEGRIFFE.tailnet}`,
    `Cockpit ${BEGRIFFE.domain}`,
    `Vorschau ${BEGRIFFE.vorschau}`,
    `Pfad ${heim}/projects/x`,
    `Wort ${BEGRIFFE.zusatz.toLowerCase()} hier`,
    `token = ${token}`,
    'Thema ledger hier (im Code frei: das Repo setzt die Sperre selbst um)',
    `Ordner x${heim.replace(/\//g, '-')}-projekte`,
    'credentials: \'same-origin\', Präfix sk-ant- und ghp_ allein, password: "x"',
    '-----BEGIN ' + 'PRIVATE KEY-----',
  ];
  const neu = neuerCommit(repo, { 'docs/notiz.md': zeilen.join('\n') + '\n' });
  const r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/main ${neu} refs/heads/main ${alt}\n` });
  assert.equal(r.code, 1, r.alles);
  keinBegriff(r.alles);
  assert.ok(!r.alles.includes(token), 'Geheimnis nicht ausgeben');
  const erwartet = [
    [2, 'Projekt-Kennung (Register)'], [3, 'Projektname (Register)'], [4, 'Tailnet-Name (tailscale)'], [5, 'Tailnet-Name (tailscale)'],
    [6, 'Domain (Mandanten-Konfiguration)'], [7, 'Domain (Mandanten-Konfiguration)'], [8, 'Heimatverzeichnis'], [9, 'Begriff (lokale Sperrliste)'],
    [10, 'Geheimnis-Muster'], [12, 'Heimatverzeichnis'], [14, 'Geheimnis-Muster'],
  ];
  for (const [z, art] of erwartet) assert.ok(r.err.includes(`docs/notiz.md:${z}  ${art}`), `${z} ${art}\n${r.err}`);
  for (const z of [1, 11, 13]) assert.ok(!r.err.includes(`docs/notiz.md:${z} `), `${z}\n${r.err}`);
  assert.match(r.err, /Push abgebrochen/);
  assert.match(r.err, /VOR_PUSH_UEBERSPRINGEN=1/);
});

test('vor-push: Commit-Nachricht, Dateiname und gesperrte Pfade', () => {
  const { repo } = neuesRepo('eigen3');
  const alt = kopf(repo);
  neuerCommit(repo, { 'a.txt': 'x\n' }, `Fix für ${BEGRIFFE.name}\n\nDetails zu ${BEGRIFFE.slug}\nThema Ledger`);
  neuerCommit(repo, { 'ledger/a.txt': 'x\n' });
  neuerCommit(repo, { [`notizen/${BEGRIFFE.slug}-plan.txt`]: 'neutral\n' });
  neuerCommit(repo, { 'docs/intern/release.md': 'neutral\n', 'docs/probe-2026.md': 'neutral\n', 'design-v9/index.html': 'neutral\n', 'docs/belege/bild.txt': 'neutral\n' });
  const neu = kopf(repo);
  const r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/main ${neu} refs/heads/main ${alt}\n` });
  assert.equal(r.code, 1, r.alles);
  keinBegriff(r.alles);
  assert.match(r.err, /Commit-Nachricht:1 {2}Projektname \(Register\)/);
  assert.match(r.err, /Commit-Nachricht:3 {2}Projekt-Kennung \(Register\)/);
  assert.match(r.err, /Commit-Nachricht:4 {2}Sperrwort \(Register\)/);
  assert.match(r.err, /\[Dateiname ausgeblendet\] {2}Sperrwort \(Register\) im Dateinamen/);
  assert.match(r.err, /\[Dateiname ausgeblendet\] {2}Projekt-Kennung \(Register\) im Dateinamen/);
  for (const p of ['docs/intern/release.md', 'docs/probe-2026.md', 'design-v9/index.html', 'docs/belege/bild.txt']) assert.ok(r.err.includes(`${p}  gesperrter Pfad`), p + '\n' + r.err);
});

test('vor-push: eigenes Projekt ist frei, gelöschte Zeilen zählen nicht, Löschen eines Branches geht durch', () => {
  const { repo } = neuesRepo('eigen', 'x');
  const alt = kopf(repo);
  // Register führt dieses Repo als ~/projects/eigen → Kennung und Name des eigenen Projekts sind erlaubt
  const neu = neuerCommit(repo, { 'a.txt': 'eigenes und Eigenes Werk\n' });
  let r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/main ${neu} refs/heads/main ${alt}\n` });
  assert.equal(r.code, 0, r.alles);
  // gelöschte Zeile mit Begriff: kein Fund
  const { repo: r2 } = neuesRepo('eigen4', `${BEGRIFFE.zusatz}\n`);
  const alt2 = kopf(r2);
  fs.writeFileSync(path.join(r2, 'liesmich.txt'), 'neu\n');
  git(r2, ['commit', '-q', '-am', 'weg']);
  r = lauf(r2, ['origin', 'x'], { stdin: `refs/heads/main ${kopf(r2)} refs/heads/main ${alt2}\n` });
  assert.equal(r.code, 0, r.alles);
  r = lauf(r2, ['origin', 'x'], { stdin: `(delete) ${NULL} refs/heads/alt ${alt2}\n` });
  assert.equal(r.code, 0, r.alles);
});

test('vor-push: neuer Branch prüft nur Commits, die das Ziel noch nicht hat; ohne Remote-Stand alle', () => {
  const { repo } = neuesRepo('eigen5', `alt ${BEGRIFFE.zusatz}\n`); // schon gepusht: zählt nicht
  git(repo, ['checkout', '-q', '-b', 'neu']);
  let neu = neuerCommit(repo, { 'b.txt': 'sauber\n' });
  let r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/neu ${neu} refs/heads/neu ${NULL}\n` });
  assert.equal(r.code, 0, r.alles);
  neu = neuerCommit(repo, { 'c.txt': `neu ${BEGRIFFE.zusatz}\n` });
  r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/neu ${neu} refs/heads/neu ${NULL}\n` });
  assert.equal(r.code, 1, r.alles);
  assert.match(r.err, /c\.txt:1 {2}Begriff/);
  assert.ok(!/liesmich\.txt/.test(r.err), 'Commit von origin/main nicht noch einmal');
  // anderes Ziel ohne Stand (z. B. neue Adresse): alle Commits, auch der erste
  r = lauf(repo, ['spiegel', 'x'], { stdin: `refs/heads/neu ${neu} refs/heads/neu ${NULL}\n` });
  assert.equal(r.code, 1);
  assert.match(r.err, /liesmich\.txt:1 {2}Begriff/);
});

test('vor-push: Notausgang nur mit VOR_PUSH_UEBERSPRINGEN=1, mit Hinweis', () => {
  const { repo } = neuesRepo('eigen6');
  const alt = kopf(repo);
  const neu = neuerCommit(repo, { 'a.txt': `${BEGRIFFE.zusatz}\n` });
  const stdin = `refs/heads/main ${neu} refs/heads/main ${alt}\n`;
  assert.equal(lauf(repo, ['origin', 'x'], { stdin, env: { VOR_PUSH_UEBERSPRINGEN: 'ja' } }).code, 1);
  const r = lauf(repo, ['origin', 'x'], { stdin, env: { VOR_PUSH_UEBERSPRINGEN: '1' } });
  assert.equal(r.code, 0);
  assert.match(r.err, /übersprungen/i);
});

test('vor-push: ohne tailscale kein Fehler, die übrigen Prüfungen laufen weiter', () => {
  const { repo } = neuesRepo('eigen7');
  const alt = kopf(repo);
  const neu = neuerCommit(repo, { 'a.txt': `${BEGRIFFE.maschine}\n${BEGRIFFE.zusatz}\n` });
  const r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/main ${neu} refs/heads/main ${alt}\n`, ohneTailscale: true });
  assert.equal(r.code, 1, r.alles);
  assert.ok(!/a\.txt:1 /.test(r.err), 'ohne tailscale kein Tailnet-Begriff');
  assert.match(r.err, /a\.txt:2 {2}Begriff \(lokale Sperrliste\)/);
  assert.ok(!/ENOENT|spawn/i.test(r.alles), r.alles);
});

test('vor-push: Installation im gemeinsamen git-Ordner (auch aus einem Worktree), echter Push wird geprüft', () => {
  const { repo, remote } = neuesRepo('eigen8');
  const wt = path.join(heim, 'projects', 'eigen8-wt');
  git(repo, ['worktree', 'add', '-q', '-b', 'arbeit', wt]);
  let r = lauf(wt, ['--installieren']);
  assert.equal(r.code, 0, r.alles);
  const hook = path.join(repo, '.git', 'hooks', 'pre-push');
  assert.ok(fs.existsSync(hook), 'Hook im gemeinsamen git-Ordner');
  assert.ok(fs.statSync(hook).mode & 0o100, 'ausführbar');
  assert.match(fs.readFileSync(hook, 'utf8'), /vor-push\.cjs/);
  assert.equal(spawnSync('git', ['-C', repo, 'config', '--get', 'core.hooksPath']).status, 1, 'kein core.hooksPath');
  // wiederholbar
  assert.equal(lauf(repo, ['--installieren']).code, 0);
  const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, HOME: heim, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const push = (ordner, ref) => spawnSync('git', ['-C', ordner, 'push', '-q', 'origin', ref], { encoding: 'utf8', env });
  schreibe(path.join(wt, 'b.txt'), `${BEGRIFFE.zusatz}\n`);
  git(wt, ['add', '-A']); git(wt, ['commit', '-q', '-m', 'mit Fund']);
  let p = push(wt, 'arbeit');
  assert.notEqual(p.status, 0, 'Push mit Fund bricht ab');
  assert.match(p.stderr, /b\.txt:1 {2}Begriff \(lokale Sperrliste\)/);
  assert.equal(spawnSync('git', ['-C', remote, 'rev-parse', '--verify', '-q', 'refs/heads/arbeit']).status, 1, 'nichts angekommen');
  fs.writeFileSync(path.join(wt, 'b.txt'), 'sauber\n');
  git(wt, ['commit', '-q', '--amend', '-am', 'sauber']);
  p = push(wt, 'arbeit');
  assert.equal(p.status, 0, p.stderr);
  // fremder Hook wird nicht überschrieben; core.hooksPath wird nicht gesetzt, nur gemeldet
  const { repo: r2 } = neuesRepo('eigen9');
  schreibe(path.join(r2, '.git/hooks/pre-push'), '#!/bin/sh\nexit 0\n');
  r = lauf(r2, ['--installieren']);
  assert.equal(r.code, 1);
  assert.match(r.err, /eigener pre-push-Hook/);
  assert.equal(fs.readFileSync(path.join(r2, '.git/hooks/pre-push'), 'utf8'), '#!/bin/sh\nexit 0\n');
  const { repo: r3 } = neuesRepo('eigen10');
  git(r3, ['config', 'core.hooksPath', 'anderswo']);
  r = lauf(r3, ['--installieren']);
  assert.equal(r.code, 1);
  assert.match(r.err, /core\.hooksPath/);
});

test('vor-push: package.json bietet hooks:installieren, Werkzeug liest Muster aus cockpit-inbox.cjs', () => {
  const p = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  assert.equal(p.scripts['hooks:installieren'], 'node werkzeuge/vor-push.cjs --installieren');
  const t = fs.readFileSync(VOR_PUSH, 'utf8');
  assert.match(t, /require\('\.\/cockpit-inbox\.cjs'\)/);
  assert.ok(!/sk-ant-|ghp_|BEGIN [A-Z ]*PRIVATE/.test(t), 'keine kopierten Muster');
  assert.ok(!/'config',\s*'core\.hooksPath',\s*'[^']/.test(t), 'setzt nie core.hooksPath');
});

// ---- Review 0.5.3 ----

test('Review 1: hinzugefügte Zeile, die mit „++ “ beginnt (im Diff „+++ …“), wird geprüft', () => {
  const { repo } = neuesRepo('r1');
  const alt = kopf(repo);
  const neu = neuerCommit(repo, { 'a.txt': `erste\n++ ${BEGRIFFE.zusatz}\n--- ${BEGRIFFE.slug}\nletzte\n` });
  const r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/main ${neu} refs/heads/main ${alt}\n` });
  assert.equal(r.code, 1, r.alles);
  assert.match(r.err, /a\.txt:2 {2}Begriff \(lokale Sperrliste\)/);
  assert.match(r.err, /a\.txt:3 {2}Projekt-Kennung \(Register\)/);
  keinBegriff(r.alles);
});

test('Review 2: .gitattributes (-diff, binary, textconv) verbergen nichts; Binärdateien roh geprüft, zu große nicht prüfbar', () => {
  const { repo } = neuesRepo('r2');
  git(repo, ['config', 'diff.leer.textconv', 'sh -c true']);
  const alt = kopf(repo);
  const bild = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]), Buffer.from(`meta ${BEGRIFFE.domain} `), Buffer.alloc(64)]);
  schreibe(path.join(repo, 'bild.png'), bild);
  neuerCommit(repo, {
    '.gitattributes': 'versteckt.txt -diff\nbinaer.txt binary\nleer.txt diff=leer\n',
    'versteckt.txt': `x\n${BEGRIFFE.zusatz}\n`, 'binaer.txt': `${BEGRIFFE.slug}\n`, 'leer.txt': `ok\n${BEGRIFFE.name}\n`,
  });
  const neu = kopf(repo);
  let r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/main ${neu} refs/heads/main ${alt}\n` });
  assert.equal(r.code, 1, r.alles);
  assert.match(r.err, /versteckt\.txt:2 {2}Begriff \(lokale Sperrliste\)/);
  assert.match(r.err, /binaer\.txt:1 {2}Projekt-Kennung \(Register\)/);
  assert.match(r.err, /leer\.txt:2 {2}Projektname \(Register\)/);
  assert.match(r.err, /bild\.png {2}Domain \(Mandanten-Konfiguration\) \(Binärdatei\)/);
  keinBegriff(r.alles);
  // über der Größengrenze: nicht prüfbar → Abbruch
  const { repo: r2 } = neuesRepo('r2b');
  const alt2 = kopf(r2);
  schreibe(path.join(r2, 'gross.bin'), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.alloc(4096)]));
  git(r2, ['add', '-A']); git(r2, ['commit', '-q', '-m', 'gross']);
  r = lauf(r2, ['origin', 'x'], { stdin: `refs/heads/main ${kopf(r2)} refs/heads/main ${alt2}\n`, env: { VOR_PUSH_MAX_BINAER: '1000' } });
  assert.equal(r.code, 1, r.alles);
  assert.match(r.err, /gross\.bin {2}nicht prüfbar \(Binärdatei über/);
  assert.equal(lauf(r2, ['origin', 'x'], { stdin: `refs/heads/main ${kopf(r2)} refs/heads/main ${alt2}\n` }).code, 0, 'unter der Standardgrenze sauber');
});

test('Review 3: Autor und Committer, Nachricht annotierter Tags, Ref-Namen', () => {
  const { repo } = neuesRepo('r3');
  const alt = kopf(repo);
  schreibe(path.join(repo, 'a.txt'), 'x\n');
  git(repo, ['add', '-A']);
  git(repo, ['-c', `user.name=${BEGRIFFE.name}`, '-c', `user.email=kontakt@${BEGRIFFE.domain}`, 'commit', '-q', '-m', 'sauber']);
  const neu = kopf(repo);
  let r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/main ${neu} refs/heads/main ${alt}\n` });
  assert.equal(r.code, 1, r.alles);
  assert.match(r.err, /Autor\/Committer {2}Projektname \(Register\)/);
  assert.match(r.err, /Autor\/Committer {2}Domain \(Mandanten-Konfiguration\)/);
  keinBegriff(r.alles);
  // annotierter Tag auf einem schon gepushten Commit: nur die Tag-Nachricht zählt
  git(repo, ['tag', '-a', 'v1', '-m', `Ausgabe für ${BEGRIFFE.slug}`, alt]);
  const tag = git(repo, ['rev-parse', 'v1']).trim();
  r = lauf(repo, ['origin', 'x'], { stdin: `refs/tags/v1 ${tag} refs/tags/v1 0000000000000000000000000000000000000000\n` });
  assert.equal(r.code, 1, r.alles);
  assert.match(r.err, /Tag-Nachricht:1 {2}Projekt-Kennung \(Register\)/);
  keinBegriff(r.alles);
  // Ref-Namen
  git(repo, ['checkout', '-q', '-b', `${BEGRIFFE.slug}-x`, alt]);
  r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/${BEGRIFFE.slug}-x ${alt} refs/heads/neu-${BEGRIFFE.zusatz} 0000000000000000000000000000000000000000\n` });
  assert.equal(r.code, 1, r.alles);
  assert.match(r.err, /\[Ref ausgeblendet\] {2}Projekt-Kennung \(Register\) im Ref-Namen/);
  assert.match(r.err, /\[Ref ausgeblendet\] {2}Begriff \(lokale Sperrliste\) im Ref-Namen/);
  keinBegriff(r.alles);
});

test('Review 4/7: Porcelain-Einstellungen (noprefix, mnemonicPrefix, relative) und Aufruf aus einem Unterordner ändern nichts', () => {
  const { repo } = neuesRepo('r4');
  for (const [k, v] of [['diff.noprefix', 'true'], ['diff.mnemonicPrefix', 'true'], ['diff.relative', 'true'], ['color.diff', 'always']]) git(repo, ['config', k, v]);
  const alt = kopf(repo);
  const neu = neuerCommit(repo, { 'unter/x.txt': 'x\n', 'oben.txt': `${BEGRIFFE.zusatz}\n` });
  const r = lauf(path.join(repo, 'unter'), ['origin', 'x'], { stdin: `refs/heads/main ${neu} refs/heads/main ${alt}\n` });
  assert.equal(r.code, 1, r.alles);
  assert.match(r.err, / oben\.txt:1 {2}Begriff \(lokale Sperrliste\)/);
});

test('Review 5/6: kurze Kennungen nur als ganzes Wort, „hq“ frei; Nachricht auch über Zeilenumbrüche', () => {
  const { repo } = neuesRepo('r5');
  const alt = kopf(repo);
  const neu = neuerCommit(repo, { 'a.txt': 'Kennung ab.\nabc, Gabel, tab_ab2\ndas hq und HQ\n' }, `Fix für ${BEGRIFFE.name.split(' ')[0]}\n${BEGRIFFE.name.split(' ')[1]} erledigt`);
  const r = lauf(repo, ['origin', 'x'], { stdin: `refs/heads/main ${neu} refs/heads/main ${alt}\n` });
  assert.equal(r.code, 1, r.alles);
  assert.match(r.err, /a\.txt:1 {2}Projekt-Kennung \(Register\)/);
  assert.ok(!/a\.txt:[23] /.test(r.err), r.err);
  assert.match(r.err, /Commit-Nachricht {2}Projektname \(Register\) über einen Zeilenumbruch/);
  keinBegriff(r.alles);
});

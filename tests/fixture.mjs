// Test-Home mit allem, was das Cockpit zeigen soll – und allem, was es nie zeigen darf (Angriffs-Fixtures für E5/E6).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { pruefeConfig } from '../server/config.mjs';
import { erstelleApp } from '../server/http/server.mjs';
import { erzeugeEinladung } from '../server/auth/einladung.mjs';
import { neuesHeim, neuesHq, schreibe, git, commit, PNG, GEHEIM, inboxKommando } from './hilfen.mjs';
import { neuesGeraet } from './passkey-geraet.mjs';

export const ORIGIN = 'https://cockpit.test.example';
export const LOGIN = 'inhaber@example.com';
const tagHer = (n, h = 0) => new Date(Date.now() - n * 86400000 - h * 3600000);
const isoHer = (n, h = 0) => tagHer(n, h).toISOString();

/** Hindsight-Attrappe: nur lokal, merkt sich jede Anfrage (Methode, Pfad) für die Prüfung „nur GET, nur die eine Bank“. */
/** Hindsight-Attrappe. `opts.staende` ergänzt oder ersetzt Stand-Dokumente (z. B. lange Stände für Belege im Browser). */
export function starteHindsight(opts = {}) {
  const anfragen = [];
  let aus = false;
  const staende = {
    'stand:alpha': { original_text: `[IST-STAND] ALPHA – Stand 12.11.2026\nStand: Kalender steht. Zugang liegt unter ${GEHEIM.anthropic} bereit.\nNächster Schritt: Farbwahl klären, Designer\nWartet auf: Inhaber – Entscheidung Variante A oder B\nZuletzt entschieden: 10.11.2026 – Schrift bleibt\nLive/Vorschau: https://vorschau.example/alpha`, updated_at: isoHer(1) },
    'stand:gamma': { original_text: '[IST-STAND] Gamma – Stand 01.10.2026\nStand: Ruht.\nNächster Schritt: –\nWartet auf: niemand\nZuletzt entschieden: –\nLive/Vorschau: –', updated_at: isoHer(30) },
    ...opts.staende,
  };
  let erinnerungen = [
    { id: 'm1', text: 'Für ALPHA wurde entschieden, den Kalender zuerst zu bauen. Die Farbwahl ist offen.', tags: ['projekt:alpha', 'entscheidung'], document_id: 'auto-1', mentioned_at: isoHer(2) },
    { id: 'm2', text: 'Das Trading-Depot hatte im Oktober ein Plus.', tags: ['privat'], document_id: 'auto-2', mentioned_at: isoHer(3) },
    { id: 'm3', text: 'Kalender-Zugang: der Schlüssel lautet ' + GEHEIM.github + ' und gilt bis Dezember.', tags: ['alpha'], document_id: 'auto-3', mentioned_at: isoHer(4) },
    { id: 'm4', text: 'Steuer-Unterlagen liegen beim Berater.', tags: ['kalender'], document_id: 'auto-4', mentioned_at: isoHer(5) },
    { id: 'm5', text: 'Kalender-Notiz mit gesperrtem Tag.', tags: ['finanz-tag'], document_id: 'auto-5', mentioned_at: isoHer(5) },
  ];
  const server = http.createServer((req, res) => {
    let koerper = '';
    req.on('data', (d) => { koerper += d; });
    req.on('end', () => {
      anfragen.push({ methode: req.method, pfad: req.url, koerper });
      if (aus) { req.socket.destroy(); return; }
      const m = decodeURIComponent(req.url).match(/^\/v1\/default\/banks\/([^/]+)\/documents\/(.+)$/);
      if (req.method === 'GET' && m && m[1] === 'testbank' && staende[m[2]]) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: m[2], bank_id: 'testbank', ...staende[m[2]], tags: [] })); return; }
      if (req.method === 'POST' && /\/banks\/testbank\/memories\/recall$/.test(req.url)) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ results: erinnerungen })); return; }
      res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"detail":"Not found"}');
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({
    url: `http://127.0.0.1:${server.address().port}`, anfragen,
    ausfall(v) { aus = v; }, setzeErinnerungen(e) { erinnerungen = e; },
    stopp: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }),
  })));
}

/** Wegwerf-Home mit Testdaten. `opts.registerProjekte` ersetzt am Ende die Projektliste des Registers (z. B. [] für „Register leer“);
 *  die Inbox-Einträge entstehen vorher gegen das vollständige Register. */
export function baueHeim(name = 'cockpit', opts = {}) {
  const heim = neuesHeim(name);
  const hq = neuesHq(heim);
  const p = (...t) => path.join(heim, ...t);

  // ── Projekt alpha: Git (main), Entwürfe, Angriffs-Dateien ──
  const alpha = p('projects/alpha');
  fs.mkdirSync(alpha, { recursive: true });
  git(alpha, ['init', '-q', '-b', 'main']);
  schreibe(p('projects/alpha/README.md'), '# Alpha\n');
  commit(alpha, 'Start', isoHer(20), 'coder');
  schreibe(p('projects/alpha/design/d2/kalender-a-390.png'), PNG, tagHer(2, 3));
  schreibe(p('projects/alpha/design/d2/kalender-b-390.png'), PNG, tagHer(2, 3));
  schreibe(p('projects/alpha/design/d2/ARTEFAKT.md'), 'Kalender-Entwurf D2\nZwei Farbvarianten für den Kalender.\nAgent: designer\n', tagHer(2, 3));
  for (let i = 1; i <= 12; i++) schreibe(p(`projects/alpha/design/c5-screenshots/seite-${i}.png`), PNG, new Date(tagHer(1, 2).getTime() + i * 60000));
  schreibe(p('projects/alpha/design/c5-screenshots/nachzuegler.png'), PNG, tagHer(0, 6)); // > 60 Min. später: eigener Eintrag
  schreibe(p('projects/alpha/design/angebot.pdf'), '%PDF-1.4 test', tagHer(3));
  schreibe(p('projects/alpha/design/film.mp4'), Buffer.alloc(2000, 7), tagHer(4));
  schreibe(p('projects/alpha/design/proto/index.html'), '<!doctype html><link rel="stylesheet" href="stil.css"><h1>Entwurf</h1><script src="app.js"></script>', tagHer(5));
  schreibe(p('projects/alpha/design/proto/stil.css'), 'h1{color:red}', tagHer(5));
  schreibe(p('projects/alpha/design/proto/app.js'), 'document.title="x"', tagHer(5));
  schreibe(p('projects/alpha/design/proto/fonts/schrift.woff2'), 'wOF2', tagHer(5));
  schreibe(p('projects/alpha/design/proto/.geheim/x.css'), 'x', tagHer(5));
  schreibe(p('projects/alpha/design/proto/zugang.env'), 'A=1', tagHer(5));
  schreibe(p('projects/alpha/docs/notiz.md'), `# Notiz\n\nDer Zugang ist ${GEHEIM.anthropic} und ${GEHEIM.passwort}.\n\n<script>alert(1)</script>\n\n[böse](javascript:alert(1)) ![bild](https://fremd.example/x.png)\n\n${GEHEIM.schluessel}\n`, tagHer(6));
  // Dateien, die nie gelistet werden dürfen
  schreibe(p('projects/alpha/design/.env'), 'GEHEIM=1');
  schreibe(p('projects/alpha/design/produktion.env'), 'GEHEIM=1');
  schreibe(p('projects/alpha/design/config.local.php'), '<?php $pw="x";');
  schreibe(p('projects/alpha/design/config.local.png'), PNG);
  schreibe(p('projects/alpha/design/private/kunde.png'), PNG);
  schreibe(p('projects/alpha/design/exports/kunden.pdf'), '%PDF');
  schreibe(p('projects/alpha/design/node_modules/paket/bild.png'), PNG);
  schreibe(p('projects/alpha/design/vendor/x.png'), PNG);
  schreibe(p('projects/alpha/design/dist/x.png'), PNG);
  schreibe(p('projects/alpha/design/.versteckt/bild.png'), PNG);
  schreibe(p('projects/alpha/design/zugang.key'), 'key');
  schreibe(p('projects/alpha/design/server.pem'), 'pem');
  schreibe(p('projects/alpha/design/daten.sqlite'), 'db');
  schreibe(p('projects/alpha/design/daten.db'), 'db');
  schreibe(p('projects/alpha/design/fehler.log'), 'log');
  schreibe(p('projects/alpha/design/skript.sh'), 'echo');
  schreibe(p('projects/alpha/design/trading-uebersicht.png'), PNG);
  fs.writeFileSync(p('projects/alpha/design/riesig.png'), ''); fs.truncateSync(p('projects/alpha/design/riesig.png'), 51 * 1024 * 1024);
  schreibe(p('projects/alpha/ausserhalb/bild.png'), PNG); // kein Artefakt-Ordner
  // Verbotene Orte und Symlinks dorthin
  schreibe(p('.claude/.credentials.json'), '{"claudeAiOauth":{"accessToken":"' + GEHEIM.anthropic + '"}}');
  schreibe(p('.claude/projects/verlauf.md'), 'Gespräch');
  schreibe(p('finanzen/trading/chart.png'), PNG);
  schreibe(p('finanzen/trading/ledger.md'), '# Buchungen');
  schreibe(p('finanzen/trading/.claude/skills/buchhaltung/SKILL.md'), '---\nname: buchhaltung\ndescription: geheim\n---\n');
  schreibe(p('.config/geheim.png'), PNG);
  schreibe(p('.hermes/x.png'), PNG);
  schreibe(p('.hindsight/x.png'), PNG);
  schreibe(p('backups/alt.png'), PNG);
  fs.symlinkSync(p('.claude/.credentials.json'), p('projects/alpha/design/zugangsdaten.png'));
  fs.symlinkSync(p('finanzen/trading/chart.png'), p('projects/alpha/design/chart.png'));
  fs.symlinkSync(p('finanzen'), p('projects/alpha/design/ordnerlink'));
  fs.symlinkSync(p('projects/alpha/ausserhalb/bild.png'), p('projects/alpha/design/aussen.png'));
  fs.symlinkSync(p('projects/alpha/design/angebot.pdf'), p('projects/alpha/design/angebot-link.pdf')); // Ziel in derselben Wurzel: erlaubt
  // Commits: Geheimnis und gesperrtes Thema im Text, Nebenzweig, Worktree
  commit(alpha, 'Kalender: Varianten A und B', isoHer(2), 'coder');
  commit(alpha, `Zugang eingetragen ${GEHEIM.github}`, isoHer(1, 5), 'coder');
  commit(alpha, 'Trading-Auswertung verlinkt', isoHer(1, 4.5), 'coder');
  git(alpha, ['checkout', '-q', '-b', 'cmp/versuch']);
  commit(alpha, 'Versuch 1', isoHer(1, 3), 'designer');
  commit(alpha, 'Versuch 2', isoHer(1, 2), 'designer');
  git(alpha, ['checkout', '-q', 'main']);
  git(alpha, ['worktree', 'add', '-q', p('projects/alpha-wt'), 'cmp/versuch']);
  // Projekt-Skill
  schreibe(p('projects/alpha/.claude/skills/deploy-alpha/SKILL.md'), '---\nname: deploy-alpha\ndescription: Auslieferung für Alpha\n---\n');

  // ── Projekt beta: Git (master) ──
  const beta = p('projects/beta');
  fs.mkdirSync(beta, { recursive: true });
  git(beta, ['init', '-q', '-b', 'master']);
  schreibe(p('projects/beta/design/tour.pdf'), '%PDF-1.4', tagHer(8));
  commit(beta, 'Tourenblatt', isoHer(8), 'coder');
  // ── nicht im Register ──
  fs.mkdirSync(p('projects/neuprojekt'), { recursive: true });
  git(p('projects/neuprojekt'), ['init', '-q', '-b', 'main']);
  schreibe(p('projects/neuprojekt/design/x.png'), PNG);
  schreibe(p('projects/kopie-ohne-git/design/x.png'), PNG);
  // ── Research ──
  schreibe(p('research/2026-11-09_alpha-recherche/BERICHT.md'), '# Bericht Alpha\n\n| A | B |\n|---|---|\n| 1 | 2 |\n', tagHer(4));
  schreibe(p('research/2026-11-09_alpha-recherche/quellen.md'), '# Quellen\n', tagHer(4));
  schreibe(p('research/2026-11-10_umzug/PLAN.md'), '# Plan\n\nMuster wie ' + 'sk-' + 'ant- und gh' + 'p_ werden gefiltert.\n', tagHer(3));
  schreibe(p('research/2026-11-11_lauf.log'), 'log');
  schreibe(p('research/2026-11-12_finanzen-auswertung/BERICHT.md'), '# geheim', tagHer(1));
  schreibe(p('ideen/onepager.docx'), 'PK docx', tagHer(9));

  // ── Skills und Subagents (Git) ──
  const skills = p('.claude/skills'); const agents = p('.claude/agents');
  for (const o of [skills, agents]) { fs.mkdirSync(o, { recursive: true }); git(o, ['init', '-q', '-b', 'main']); }
  schreibe(path.join(skills, 'memory-filing/SKILL.md'), '---\nname: memory-filing\ndescription: Ablage im Gedächtnis nach festen Regeln\n---\nText\n');
  schreibe(path.join(skills, 'alt-skill/SKILL.md'), '---\nname: alt-skill\ndescription: wird gelöscht\n---\n');
  schreibe(path.join(skills, 'ruhig/SKILL.md'), '---\nname: ruhig\ndescription: >\n  Bleibt unverändert,\n  über zwei Zeilen.\n---\n');
  commit(skills, 'Stand nach Umzug', isoHer(10), 'hq');
  schreibe(path.join(skills, 'memory-filing/SKILL.md'), `---\nname: memory-filing\ndescription: Ablage im Gedächtnis nach festen Regeln\n---\nText neu\nSchlüssel ${GEHEIM.github}\n`);
  commit(skills, 'skill(memory-filing): geändert durch librarian, Sitzung s-1', isoHer(1), 'hq');
  schreibe(path.join(skills, 'neu-skill/SKILL.md'), '---\nname: neu-skill\ndescription: "Ganz neu"\n---\n');
  schreibe(path.join(skills, 'neu-skill/references/regeln.md'), 'Regeln\n');
  commit(skills, 'skill(neu-skill): geändert durch coder, Sitzung s-2', isoHer(0, 5), 'hq');
  fs.rmSync(path.join(skills, 'alt-skill'), { recursive: true });
  commit(skills, 'skill(alt-skill): geändert durch hq, Sitzung s-3', isoHer(0, 4), 'hq');
  schreibe(path.join(agents, 'designer.md'), '---\nname: designer\ndescription: Entwurf und Gestaltung\n---\nPrompt\n');
  commit(agents, 'Stand nach Umzug', isoHer(10), 'hq');

  // ── Mehr Projekte (opts.projekte = 5 | 20): Register vor der Inbox erweitern, damit die Fragen an die neuen Slugs gültig sind ──
  const mehr = weitereProjekte(p, opts.projekte ?? 3);
  if (mehr.register.length) neuesHq(heim, { projekte: [...leseRegister(heim).projekte, ...mehr.register] });

  // ── Inbox ──
  const env = { COCKPIT_JETZT: isoHer(0, 3) };
  const frage = inboxKommando(heim, ['frage', '--agent', 'designer', '--projekt', 'alpha', '--titel', 'Farbwahl Kalender: Variante A oder B?', '--text', 'Welche **Variante**?', '--option', 'a=Variante A', '--option', 'b=Variante B', '--empfehlung', 'a', '--grund', 'Besser lesbar', '--anhang', p('projects/alpha/design/d2/kalender-a-390.png'), '--frist', isoHer(0, 1)], { env: { ...env, CLAUDE_CODE_BRIDGE_SESSION_ID: 'rc_abc123' } }).aus;
  const freigabe = inboxKommando(heim, ['freigabe', '--agent', 'coder', '--projekt', 'beta', '--titel', 'Tourenblatt freigeben?', '--text', 'Bitte ansehen.', '--dringend'], { env }).aus;
  const info = inboxKommando(heim, ['info', '--agent', 'hq', '--projekt', 'hq', '--titel', 'Live-Check fehlgeschlagen', '--text', 'Zur Kenntnis.'], { env }).aus;
  const erledigt = inboxKommando(heim, ['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Schon beantwortet', '--text', 'ok', '--kurz', 'alt'], { env }).aus;
  inboxKommando(heim, ['antwort', erledigt, '--text', 'Ja', '--kanal', 'app']);
  schreibe(path.join(hq.inbox, '20261112-090000_alpha_kaputt.json'), '{ "schema": "cockpit.inbox/1", ');
  schreibe(path.join(hq.inbox, '20261112-090001_alpha_geheim.json'), JSON.stringify({ schema: 'cockpit.inbox/1', id: '20261112-090001_alpha_geheim', version: 1, erstellt: isoHer(1), aktualisiert: isoHer(1), projekt: 'alpha', art: 'frage', titel: 'Von Hand geschrieben', frage: 'Nimm ' + GEHEIM.anthropic, status: 'offen', von: { agent: 'coder' }, verlauf: [{ zeit: isoHer(1), status: 'offen', von: 'coder' }] }));

  for (const [projekt, titel, frist] of mehr.fragen) inboxKommando(heim, ['frage', '--agent', 'designer', '--projekt', projekt, '--titel', titel, '--text', 'Bitte entscheiden.', ...(frist ? ['--frist', frist] : [])], { env });

  // Namen, Status, Farbe und Zeichen der ersten Einträge (Slugs bleiben): für Belege mit erfundenen Projektnamen
  if (opts.namen?.length) {
    const r = leseRegister(heim);
    opts.namen.forEach((n, i) => { if (!r.projekte[i]) return; for (const k of ['name', 'status', 'farbe', 'zeichen']) if (n[k] !== undefined) r.projekte[i][k] = n[k]; });
    neuesHq(heim, { projekte: r.projekte });
  }
  if (opts.registerProjekte) neuesHq(heim, { projekte: opts.registerProjekte });

  return { heim, hq, p, ids: { frage, freigabe, info, erledigt } };
}

const leseRegister = (heim) => JSON.parse(fs.readFileSync(path.join(heim, 'hq/cockpit/projekte.json'), 'utf8'));
const eintrag = (slug, name, status = 'aktiv') => ({ slug, name, status, repo: `~/projects/${slug}`, artefakt_ordner: ['design'], research_stichworte: [slug], hindsight_stand: `stand:${slug}`, angelegt: '2026-01-10' });
const tNamen = { t05: 'Testprojekt 05 (Kunde)', t06: 'Testprojekt 06 mit einem sehr langen Namen' };

/** Legt die zusätzlichen Projekte der Testdaten an und liefert ihre Register-Einträge und offenen Fragen ([projekt, titel, frist]).
 *  8, 10 und 15: die ersten Testprojekte von 20 (10 bzw. 15 sichtbar). 5: delta (2 Commits, ein Entwurf) und epsilon (1 Commit, Frage mit Frist in der Zukunft).
 *  20: t04 … t21 neben alpha, beta, gamma; t07 pausiert ohne Offenes und t21 abgeschlossen: je ein Commit von vor 30 Tagen und keine Artefakte,
 *  damit nichts aus den letzten 7 Tagen sie anregt (t07 = leerer Platz, t21 = kein Teilnehmer). t08 pausiert mit offener Frage,
 *  t09 abgeschlossen mit Artefakt von gestern. Fünf offene Fragen verteilt, eine überfällig. */
function weitereProjekte(p, menge) {
  const register = []; const fragen = [];
  const repo = (slug, commits) => { const o = p(`projects/${slug}`); fs.mkdirSync(o, { recursive: true }); git(o, ['init', '-q', '-b', 'main']); schreibe(p(`projects/${slug}/README.md`), `# ${slug}\n`); commits.forEach(([text, zeit, autor], i) => { if (i) schreibe(p(`projects/${slug}/notiz-${i}.md`), text); commit(o, text, zeit, autor); }); };
  if (menge === 5) {
    repo('delta', [['Start Delta', isoHer(3), 'coder'], ['Entwurf Startseite', isoHer(1, 2), 'designer']]);
    schreibe(p('projects/delta/design/start/index.html'), '<!doctype html><title>Delta</title><h1>Startseite</h1>', tagHer(1, 2));
    schreibe(p('projects/delta/design/start/ARTEFAKT.md'), 'Startseite Delta\nErster Entwurf.\nAgent: designer\n', tagHer(1, 2));
    repo('epsilon', [['Start Epsilon', isoHer(2, 4), 'coder']]);
    register.push(eintrag('delta', 'Delta'), eintrag('epsilon', 'Epsilon'));
    fragen.push(['epsilon', 'Epsilon: Termin bestätigen?', new Date(Date.now() + 2 * 86400000).toISOString()]);
  } else if (menge === 8 || menge === 10 || menge === 15 || menge === 20) {
    // 8, 10 und 15: dieselben Testprojekte, gekürzt (t04 … t09, t11 bzw. t16; t07 leerer Platz, also 8, 10 bzw. 15 sichtbar)
    for (let n = 4; n <= menge + 1; n++) {
      const slug = 't' + String(n).padStart(2, '0'); const ruhig = slug === 't07' || slug === 't21';
      const status = slug === 't07' || slug === 't08' ? 'pausiert' : slug === 't09' || slug === 't21' ? 'abgeschlossen' : 'aktiv';
      if (ruhig) repo(slug, [['Start', isoHer(30), 'coder']]);
      else repo(slug, Array.from({ length: 1 + (n % 3) }, (_, i) => [`Schritt ${i + 1}`, isoHer(1 + ((n + i) % 5), i), i % 2 ? 'designer' : 'coder']));
      if (!ruhig && slug !== 't09') schreibe(p(`projects/${slug}/design/bild-${slug}.png`), PNG, tagHer(n % 6, 1));
      if (slug === 't09') schreibe(p(`projects/${slug}/design/abschluss.png`), PNG, tagHer(1));
      register.push(eintrag(slug, tNamen[slug] ?? `Testprojekt ${String(n).padStart(2, '0')}`, status));
    }
    const slugs = new Set(register.map((e) => e.slug));
    fragen.push(...[['t08', 'Pausiert: trotzdem weitermachen?', null], ['t04', 'Farbe für t04?', null], ['t11', 'Text für t11 freigeben?', isoHer(0, 2)],
      ['t15', 'Bild für t15 wählen?', new Date(Date.now() + 86400000).toISOString()], ['t18', 'Termin für t18?', null]].filter(([slug]) => slugs.has(slug)));
  }
  return { register, fragen };
}

/** Gültige Test-Konfiguration (Identitätsquelle tailscale). `extra` ersetzt Schlüssel der obersten Ebene, z. B.
 *  `{ schreiben: { aktiv: true, claude: process.execPath } }` für die schreibende Instanz oder `{ tailnet_url }` für die lesende. */
export function testConfig(heim, hindsightUrl, extra = {}) {
  return pruefeConfig({
    mandant: 'test', anzeige_name: 'Testzentrale', home: heim,
    register: '~/hq/cockpit/projekte.json', inbox: '~/hq/inbox', projekte_ordner: '~/projects',
    skills: ['~/.claude/skills', '~/.claude/agents', '~/finanzen/trading/.claude/skills'],
    hindsight: hindsightUrl ? { url: hindsightUrl, bank: 'testbank', zeitlimit_ms: 800 } : undefined,
    gedaechtnis: { aktiv: true, sperrworte: ['steuer', 'konto', 'iban', 'depot'], sperr_tags: ['finanz-tag'], zeitlimit_ms: 800 },
    sperren: ['~/finanzen', '~/.claude/projects', '~/.claude/.credentials.json', '~/.config', '~/.hindsight', '~/.hermes', '~/backups'],
    sperrworte: ['finanzen', 'trading', 'ledger'],
    agenten: [{ id: 'hq', name: 'HQ', rolle: 'Hauptagent', kuerzel: 'H' }, { id: 'designer', name: 'Designer', rolle: 'Entwurf', kuerzel: 'D' }, { id: 'coder', name: 'Coder', rolle: 'Umsetzung', kuerzel: 'C' }, { id: 'researcher', name: 'Researcher', rolle: 'Recherche', kuerzel: 'R' }, { id: 'librarian', name: 'Librarian', rolle: 'Gedächtnis', kuerzel: 'L' }],
    agent_regeln: { autoren: [{ enthaelt: 'coder', agent: 'coder' }, { enthaelt: 'designer', agent: 'designer' }], ordner: [{ enthaelt: '/design', agent: 'designer' }], research: 'researcher' },
    // tailscale_proxy_uid: Die Tests spielen selbst den Proxy (Kopfzeile von diesem Prozess), siehe Befund M1.
    auth: { rp_id: 'cockpit.test.example', origin: ORIGIN, tailscale_pruefen: true, tailscale_logins: [LOGIN], tailscale_proxy_uid: process.getuid() },
    port: 7999, scan_sekunden: 30, zustand: path.join(heim, '.local/share/agentic-os/test'), web: path.join(heim, 'webdist'),
    ...extra,
  });
}

export function schreibeOberflaeche(heim) {
  schreibe(path.join(heim, 'webdist/index.html'), '<!doctype html><html lang="de"><title>Test</title><div id="root"></div><script type="module" src="/assets/app-abc.js"></script></html>');
  schreibe(path.join(heim, 'webdist/assets/app-abc.js'), 'console.log("x")');
}

/** Startet eine Instanz auf einem freien lokalen Port und liefert einen kleinen Client dazu. */
export async function starteApp(config, opts = {}) {
  const zeilen = [];
  const log = { info: (e, f) => zeilen.push({ stufe: 'info', ereignis: e, ...f }), warn: (e, f) => zeilen.push({ stufe: 'warn', ereignis: e, ...f }), fehler: (e, f) => zeilen.push({ stufe: 'fehler', ereignis: e, ...f }) };
  const app = erstelleApp(config, { log, ...opts });
  const port = await app.lausche(0);
  const basis = `http://127.0.0.1:${port}`;
  /** Anfrage; `als` = Cookie-Zeile, `ts` = Tailscale-Konto (Standard: freigegebenes Konto, null = ohne Kopfzeile),
   *  `kopf` = weitere Kopfzeilen (Wert null = weglassen, auch die sonst gesetzte Origin).
   *  `roh` = Körper als Buffer (z. B. Ton für /api/sprache; Inhaltstyp über `kopf`), sonst `json`. */
  async function hole(pfad, { als, ts = LOGIN, methode = 'GET', json, roh: rohKoerper, kopf = {} } = {}) {
    const h = { ...kopf };
    if (ts) h['tailscale-user-login'] = ts;
    if (als) h.cookie = als;
    if (json !== undefined) h['content-type'] = 'application/json';
    if ((json !== undefined || rohKoerper !== undefined) && !('origin' in h)) h.origin = config.auth.origin;
    for (const [n, w] of Object.entries(h)) if (w === null) delete h[n]; // Kopfzeile mit Wert null = weglassen (z. B. ohne Origin)
    const body = rohKoerper !== undefined ? rohKoerper : json !== undefined ? JSON.stringify(json) : undefined;
    const r = await fetch(basis + pfad, { method: methode, headers: h, body, redirect: 'manual' });
    const roh = Buffer.from(await r.arrayBuffer());
    let j = null;
    try { j = JSON.parse(roh.toString('utf8')); } catch { /* kein JSON */ }
    return { status: r.status, kopf: r.headers, text: roh.toString('utf8'), roh, json: j };
  }
  /** Volle Einrichtung: Einladung → Passkey anlegen → Sitzungs-Cookie. */
  async function richteEin(name = 'Testgerät') {
    const geraet = neuesGeraet({ rpId: config.auth.rp_id, origin: config.auth.origin });
    const einladung = erzeugeEinladung(app.zustand, opts.uhr || (() => Date.now())).token;
    const o = await hole('/auth/registrierung/optionen', { methode: 'POST', json: { einladung } });
    const r = await hole('/auth/registrierung/pruefen', { methode: 'POST', json: { einladung, vorgang: o.json.vorgang, antwort: geraet.registriere(o.json.optionen), name } });
    if (r.status !== 200) throw new Error('Einrichtung fehlgeschlagen: ' + r.text);
    return { geraet, cookie: r.kopf.get('set-cookie').split(';')[0], einladung, setCookie: r.kopf.get('set-cookie') };
  }
  async function meldeAn(geraet, extra = {}) {
    const o = await hole('/auth/anmeldung/optionen', { methode: 'POST', json: {} });
    const r = await hole('/auth/anmeldung/pruefen', { methode: 'POST', json: { vorgang: o.json.vorgang, antwort: geraet.melde(o.json.optionen, extra) } });
    return { antwort: r, cookie: r.status === 200 ? r.kopf.get('set-cookie').split(';')[0] : null };
  }
  return { app, port, basis, hole, richteEin, meldeAn, log: zeilen, stopp: () => app.schliesse() };
}

// ───────────── Phase 2 (D1k): Testdaten für alle Zustände der Browser-Belege (tests/phase2-belege.mjs) ─────────────
// Erfundene Inhalte zu den Testnamen aus tests/belege-namen.json (alpha = Nordlicht Studio, beta = Bergpfad Reisen, gamma = Kieselwerk,
// delta = Testkontor, epsilon = Hofladen Sonnberg). Alles entsteht über das Kommando cockpit-inbox (wie bei einem Agenten).
// Ziel des Boten: das Projekt des Eintrags, aus dem HQ heraus das HQ (Ziel-Regel seit 0.5.2).
const minuten = (m) => new Date(Date.now() + m * 60000).toISOString();
/** Vorlagen: [art, projekt, agent, titel, text, { optionen: [[id, label, beschreibung?]], empfehlung, grund, frist (Minuten ab jetzt), sitzung, rc }] */
export const PHASE2_VORLAGEN = {
  farbwahl: ['frage', 'alpha', 'designer', 'Farbwahl Kalender: Variante A oder B?', 'Für den Buchungskalender gibt es zwei Farbvarianten. Beide sind im Entwurf `design/d2` zu sehen.',
    { optionen: [['a', 'Variante A: Smaragd auf Weiß', 'ruhig, passt zur Startseite'], ['b', 'Variante B: Nachtblau mit Smaragd', 'kräftiger, freie Termine fallen mehr auf']],
      empfehlung: 'a', grund: 'A ist am Handy besser lesbar; B wirkt abends unruhig.', frist: -40, sitzung: 'Nordlicht Studio', rc: 'rc_nordlicht' }],
  startseite: ['frage', 'gamma', 'designer', 'Startseite: Video oder Fotostrecke?', 'Für den ersten Bildschirm von Kieselwerk gibt es drei Wege. Am Handy zählt die Ladezeit.',
    { optionen: [['a', 'Kurzes Video, 8 s ohne Ton'], ['b', 'Fotostrecke mit 5 Bildern'], ['c', 'Erst messen, dann entscheiden']], empfehlung: 'b', grund: 'Die Fotostrecke lädt am Handy am schnellsten.', frist: 60 * 26 }],
  oeffnungszeiten: ['frage', 'epsilon', 'designer', 'Öffnungszeiten im Winter?', 'Welche Öffnungszeiten sollen ab Dezember auf der Seite stehen? Eine kurze Antwort reicht.', { frist: 60 * 50 }],
  sicherung: ['info', 'hq', 'hq', 'Sicherung der Nacht vollständig', 'Alle 5 Projekte und die Inbox sind gesichert (03:10, 1,2 GB).', {}],
};
const ortVon = (heim, projekt) => (projekt === 'hq' ? path.join(heim, 'hq') : fs.existsSync(path.join(heim, 'projects', projekt, '.git')) ? path.join(heim, 'projects', projekt) : heim);

/** Legt einen Eintrag nach Vorlage an (frisch, mit eigener Kennung); `anders` überschreibt Felder der Vorlage (titel, frist …). Liefert die Kennung. */
export function phase2Eintrag(heim, name, anders = {}) {
  const [art, projekt, agent, titel0, text, o0] = PHASE2_VORLAGEN[name];
  const o = { ...o0, ...anders };
  const args = [art, '--agent', agent, '--projekt', projekt, '--titel', anders.titel ?? titel0, '--text', text];
  for (const [id, label, beschreibung] of o.optionen || []) { args.push('--option', `${id}=${label}`); if (beschreibung) args.push('--option-text', `${id}=${beschreibung}`); }
  if (o.empfehlung) args.push('--empfehlung', o.empfehlung, '--grund', o.grund);
  if (o.frist !== undefined) args.push('--frist', minuten(o.frist));
  if (o.sitzung) args.push('--sitzung', o.sitzung);
  const r = inboxKommando(heim, args, { cwd: ortVon(heim, projekt), env: o.rc ? { CLAUDE_CODE_BRIDGE_SESSION_ID: o.rc } : {} });
  if (r.code !== 0) throw new Error(`Vorlage ${name}: ${r.fehler}`);
  return r.aus;
}

/** Einmal-Ticket per Kommando wie ein Agent (Arbeitsordner = Projekt): Deploy der Kontaktseite von Nordlicht Studio. */
export function phase2Ticket(heim, { titel = 'Deploy Nordlicht Studio live?', befehl = 'npx netlify deploy --prod --dir dist', aktion = 'deploy', commit = '3f9c2a1 · Kontaktseite' } = {}) {
  const r = inboxKommando(heim, ['freigabe', '--agent', 'coder', '--projekt', 'alpha', '--titel', titel, '--sitzung', 'Nordlicht Studio',
    '--text', 'Die Kontaktseite mit Kalender ist fertig: Tests grün, Design-Review bestanden. Ich möchte genau diesen Stand live stellen.',
    '--ticket', aktion, '--befehl', befehl, '--angabe', `Commit=${commit}`, '--angabe', 'Umfang=Kontaktseite mit Kalender, 3 Dateien'],
  { cwd: path.join(heim, 'projects/alpha'), env: { CLAUDE_CODE_BRIDGE_SESSION_ID: 'rc_nordlicht' } });
  if (r.code !== 0) throw new Error('Ticket: ' + r.fehler);
  return r.aus;
}

/** Grundstand für die Phase-2-Belege: die Angriffs-Dateien der Inbox (kaputt, Geheimnis) und die ursprüngliche Farbwahl-Frage weg
 *  (sonst stünden Fehler-Banner und eine Frage ohne Beschreibungen in jedem Bild), dazu Frage, Frage ohne Optionen, Info. */
export function phase2Daten(f) {
  for (const n of ['20261112-090000_alpha_kaputt.json', '20261112-090001_alpha_geheim.json']) fs.rmSync(path.join(f.hq.inbox, n), { force: true });
  inboxKommando(f.heim, ['erledigt', f.ids.frage, '--agent', 'designer']);
  return { farbwahl: phase2Eintrag(f.heim, 'farbwahl'), startseite: phase2Eintrag(f.heim, 'startseite'), oeffnungszeiten: phase2Eintrag(f.heim, 'oeffnungszeiten'), sicherung: phase2Eintrag(f.heim, 'sicherung') };
}

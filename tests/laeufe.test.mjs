// Release 0.5.0 „in Arbeit“ (Plan docs/plaene/2026-11-24-arbeitet-gerade.md, Stufe 1 + 2; design-v12/SPEC.md §12, §13).
// Q1: beschäftigte Reiter aus dem Sitzungsregister; Q2: Laufmarken (werkzeuge/lauf.cjs) mit Herkunftsprüfung (server/laeufe.mjs);
// Hook SubagentStop (werkzeuge/hooks/lauf-ende.cjs); Filter der lesenden Instanz; Finanz-Sperre. Alle Namen sind erfunden,
// alles liegt in Test-Heimen unter .tmp/ (nie ~/hq/laeufe, nie ~/.claude).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { neuesHeim, neuesHq, aufraeumen, hilfsProzess, registerEintrag, procStartVon, REPO } from './hilfen.mjs';
import { leseSitzungen } from '../server/schreiben/sitzungen.mjs';
import { erlaubteSitzungen, leseLaufmarken, inArbeit, nurLaeuft, MAX_DAUER_MS } from '../server/laeufe.mjs';
import { projektLage, teilnehmer } from '../server/projekte.mjs';

const require = createRequire(import.meta.url);
const LAUF = path.join(REPO, 'werkzeuge', 'lauf.cjs');
const HOOK = path.join(REPO, 'werkzeuge', 'hooks', 'lauf-ende.cjs');
const lauf = require(LAUF);

const heime = []; const prozesse = [];
const heimNeu = () => { const h = neuesHeim('laeufe'); heime.push(h); neuesHq(h); return h; };
const prozess = (tmux) => { const p = hilfsProzess({ tmux }); prozesse.push(p); return p; };
after(() => { for (const p of prozesse) p.beende(); for (const h of heime) aufraeumen(h); });

const SLUGS = new Set(['alpha', 'beta', 'gamma']);
const JETZT = Date.parse('2026-11-25T10:00:00Z');
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const ordnerVon = (heim) => path.join(heim, 'hq', 'laeufe');
let zaehler = 0;
/** Marke direkt schreiben (wie das Werkzeug). */
function marke(heim, felder, name) {
  const o = ordnerVon(heim);
  fs.mkdirSync(o, { recursive: true, mode: 0o700 });
  const m = { schema: 1, projekt: 'alpha', rolle: 'designer', start: iso(JETZT - 14 * 60000), ende: null, pid: 4242, procStart: '777', ...felder };
  const n = name || `20261125-094600_${m.projekt}_${m.rolle}_${String(++zaehler).padStart(6, '0')}.json`;
  fs.writeFileSync(path.join(o, n), JSON.stringify(m));
  return path.join(o, n);
}
const sitzung = (felder) => ({ pid: 4242, sessionId: 's1', sock: '/x.sock', tmux: 'rc-hq', name: 'Chat', cwd: '/home/test/hq', status: 'idle', statusZeit: JETZT - 60000, startZeit: 0, ...felder });
const lebtImmer = () => true;

test('erlaubteSitzungen: rc-finanzen, gesperrte Chat-Namen und Orte unter ~/finanzen (auch über Verweis) fallen weg', () => {
  const heim = heimNeu();
  fs.mkdirSync(path.join(heim, 'finanzen', 'trading'), { recursive: true });
  fs.mkdirSync(path.join(heim, 'projects'), { recursive: true });
  fs.symlinkSync(path.join(heim, 'finanzen', 'trading'), path.join(heim, 'projects', 'harmlos'));
  const liste = [
    sitzung({ pid: 10, tmux: 'rc-alpha', cwd: path.join(heim, 'projects', 'alpha') }),
    sitzung({ pid: 11, tmux: 'rc-finanzen', cwd: path.join(heim, 'projects', 'alpha') }),
    sitzung({ pid: 12, tmux: 'rc-alpha', cwd: path.join(heim, 'finanzen', 'trading') }),
    sitzung({ pid: 13, tmux: 'rc-hq', cwd: path.join(heim, 'projects', 'harmlos') }),
    sitzung({ pid: 14, tmux: 'rc-alpha', name: 'trading-abend', cwd: path.join(heim, 'projects', 'alpha') }),
    sitzung({ pid: 15, tmux: 'rc-alpha', cwd: 'relativ' }),
    sitzung({ pid: 16, tmux: 'rc-beta', cwd: path.join(heim, 'geheim') }),
  ];
  const ok = erlaubteSitzungen(liste, { home: heim, ortGesperrt: (o) => o.startsWith(path.join(heim, 'geheim')) });
  assert.deepEqual(ok.map((s) => s.pid), [10]);
});

test('Q1: busy-Reiter je Slug zusammengefasst, rc-hq → HQ, unbekannte Slugs und idle zählen nicht', () => {
  const sitzungen = [
    sitzung({ pid: 1, tmux: 'rc-alpha', status: 'busy', statusZeit: JETZT - 3 * 60000 }),
    sitzung({ pid: 2, tmux: 'rc-alpha', status: 'busy', statusZeit: JETZT - 60000 }),
    sitzung({ pid: 3, tmux: 'rc-beta', status: 'idle' }),
    sitzung({ pid: 4, tmux: 'rc-hq', status: 'busy', statusZeit: JETZT - 2 * 60000 }),
    sitzung({ pid: 5, tmux: 'rc-unbekannt', status: 'busy' }),
    sitzung({ pid: 6, tmux: 'rc-alpha-zwei', status: 'busy' }),
  ];
  const a = inArbeit({ sitzungen, marken: [], slugs: SLUGS, jetzt: JETZT });
  assert.deepEqual([...a.projekte.keys()], ['alpha']);
  assert.deepEqual(a.projekte.get('alpha'), { laeuft: true, laeufe: [{ quelle: 'reiter', rolle: null, von: null, seit: new Date(JETZT - 3 * 60000).toISOString() }] });
  assert.deepEqual(a.hq, { laeuft: true, laeufe: [{ quelle: 'reiter', rolle: null, von: null, seit: new Date(JETZT - 2 * 60000).toISOString() }] });
  assert.deepEqual(inArbeit({ sitzungen: [], marken: [], slugs: SLUGS, jetzt: JETZT }).hq, { laeuft: false, laeufe: [] });
});

test('Q2: Laufmarke zählt nur mit Herkunft (Schema, Slug, offen, ≤ 4 Std., Prozess lebt, Sitzung unter rc-hq oder rc-<projekt>)', () => {
  const heim = heimNeu();
  const hq = sitzung({ pid: 4242, tmux: 'rc-hq' });
  const reiter = sitzung({ pid: 5151, tmux: 'rc-alpha' });
  const sitzungen = [hq, reiter];
  marke(heim, {}); // gültig: Designer vom HQ an alpha
  marke(heim, { pid: 5151, rolle: 'coder', start: iso(JETZT - 3 * 60000) }); // gültig: Umsetzung vom Reiter alpha
  marke(heim, { pid: 5151, projekt: 'beta' }); // Reiter alpha schreibt für beta → nein
  marke(heim, { projekt: 'hq', rolle: 'researcher' }); // HQ selbst → ja
  marke(heim, { pid: 5151, projekt: 'hq', rolle: 'librarian' }); // Reiter für hq → nein
  marke(heim, { ende: iso(JETZT - 60000) }); // beendet
  marke(heim, { start: iso(JETZT - MAX_DAUER_MS - 1000) }); // zu alt
  marke(heim, { start: iso(JETZT + 10 * 60000) }); // Zukunft
  marke(heim, { projekt: 'unbekannt' });
  marke(heim, { projekt: 'finanzen' });
  marke(heim, { pid: 9999 }); // keine geprüfte Sitzung
  marke(heim, { rolle: 'hacker' }, '20261125-094600_alpha_designer_aaaaaa.json'); // Rolle falsch
  marke(heim, { text: 'Auftrag: geheim' }); // zusätzliches Feld
  fs.writeFileSync(path.join(ordnerVon(heim), '20261125-094600_alpha_designer_bbbbbb.json'), 'x'.repeat(3000)); // zu groß
  fs.symlinkSync(marke(heim, {}, 'ziel.json'), path.join(ordnerVon(heim), '20261125-094600_alpha_designer_cccccc.json')); // Verweis
  fs.writeFileSync(path.join(ordnerVon(heim), 'fremd.json'), JSON.stringify({ schema: 1 }));
  const m = leseLaufmarken(ordnerVon(heim), { sitzungen, slugs: SLUGS, jetzt: JETZT, lebt: lebtImmer });
  assert.deepEqual(m.map((x) => [x.ort, x.rolle, x.von]).sort(), [['alpha', 'coder', 'reiter'], ['alpha', 'designer', 'hq'], ['hq', 'researcher', 'hq']]);
  // Prozess tot oder Startzeit falsch → nichts
  assert.deepEqual(leseLaufmarken(ordnerVon(heim), { sitzungen, slugs: SLUGS, jetzt: JETZT, lebt: () => false }), []);
  // Ordner ist ein Verweis → nichts
  fs.symlinkSync(ordnerVon(heim), path.join(heim, 'verweis'));
  assert.deepEqual(leseLaufmarken(path.join(heim, 'verweis'), { sitzungen, slugs: SLUGS, jetzt: JETZT, lebt: lebtImmer }), []);
  // Ergebnis je Ort, älteste zuerst, nur erlaubte Felder
  const a = inArbeit({ sitzungen: [], marken: m, slugs: SLUGS, jetzt: JETZT });
  assert.deepEqual(a.projekte.get('alpha').laeufe, [
    { quelle: 'lauf', rolle: 'designer', von: 'hq', seit: new Date(JETZT - 14 * 60000).toISOString() },
    { quelle: 'lauf', rolle: 'coder', von: 'reiter', seit: new Date(JETZT - 3 * 60000).toISOString() },
  ]);
  assert.equal(a.hq.laeuft, true);
});

test('Höchstens 5 Läufe je Ort, älteste zuerst', () => {
  const marken = Array.from({ length: 7 }, (_, i) => ({ ort: 'alpha', rolle: 'coder', von: 'hq', seitMs: JETZT - i * 60000 }));
  const a = inArbeit({ sitzungen: [], marken, slugs: SLUGS, jetzt: JETZT }).projekte.get('alpha');
  assert.equal(a.laeufe.length, 5);
  assert.equal(a.laeufe[0].seit, new Date(JETZT - 6 * 60000).toISOString());
});

test('teilnehmer/projektLage: laufendes pausiertes und abgeschlossenes Projekt wird sichtbar; Felder laeuft/laeufe', () => {
  const projekte = [{ slug: 'alpha', name: 'Alpha', status: 'aktiv' }, { slug: 'beta', name: 'Beta', status: 'pausiert' }, { slug: 'gamma', name: 'Gamma', status: 'abgeschlossen' }];
  const ohne = projektLage({ projekte, inbox: [], objekte: [], jetzt: JETZT });
  assert.deepEqual(ohne.map((p) => p.slug), ['alpha']);
  assert.equal(ohne[0].laeuft, false);
  assert.deepEqual(teilnehmer({ projekte, inbox: [], objekte: [] }).map((t) => t.p.slug), ['alpha', 'beta'], 'pausiert hält den Platz');
  const arbeit = new Map([['beta', { laeuft: true, laeufe: [{ quelle: 'lauf', rolle: 'researcher', von: 'hq', seit: 'x' }] }], ['gamma', { laeuft: true, laeufe: [] }]]);
  const mit = projektLage({ projekte, inbox: [], objekte: [], jetzt: JETZT, arbeit });
  assert.deepEqual(mit.map((p) => [p.slug, p.gedaempft, p.laeuft, p.platz.index]), [['alpha', false, false, 0], ['beta', true, true, 1], ['gamma', true, true, 2]]);
  assert.equal(mit[1].laeufe[0].rolle, 'researcher');
});

test('nurLaeuft (lesende Instanz): keine Rolle, keine Zeiten, kein laeufe', () => {
  assert.deepEqual(nurLaeuft({ slug: 'a', laeuft: true, laeufe: [{ quelle: 'lauf', rolle: 'designer', von: 'hq', seit: 'x' }] }), { slug: 'a', laeuft: true });
  assert.deepEqual(nurLaeuft({ laeuft: false, laeufe: [] }), { laeuft: false });
  assert.deepEqual(nurLaeuft(undefined), { laeuft: false });
});

// ───────────── Werkzeug lauf und Hook ─────────────

/** Ruft ein Werkzeug als Kind dieses Testprozesses auf; dieser Prozess steht im Test-Register als „Claude-Sitzung“. */
function rufe(heim, datei, args, eingabe) {
  const r = spawnSync(process.execPath, [datei, ...args], {
    input: eingabe, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: heim, COCKPIT_HQ: path.join(heim, 'hq'), XDG_STATE_HOME: path.join(heim, '.state') },
  });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const ichImRegister = (heim) => registerEintrag(heim, { pid: process.pid, procStart: procStartVon(process.pid), slug: 'hq', cwd: path.join(heim, 'hq') });

test('lauf start/ende: Datei ≤ 2 KB ohne Auftragstext, Ordner 700, Datei 600, pid/procStart der aufrufenden Sitzung', () => {
  const heim = heimNeu();
  // ohne Sitzung im Register: nichts geschrieben
  const ohne = rufe(heim, LAUF, ['start', '--projekt', 'alpha', '--rolle', 'designer']);
  assert.equal(ohne.code, 3, ohne.err);
  assert.equal(fs.existsSync(ordnerVon(heim)), false);
  ichImRegister(heim);
  const r = rufe(heim, LAUF, ['start', '--projekt', 'alpha', '--rolle', 'designer']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, lauf.KENNUNG);
  assert.equal(fs.statSync(ordnerVon(heim)).mode & 0o777, 0o700);
  const datei = path.join(ordnerVon(heim), `${r.out}.json`);
  assert.equal(fs.statSync(datei).mode & 0o777, 0o600);
  assert.ok(fs.statSync(datei).size <= 2048);
  const m = JSON.parse(fs.readFileSync(datei, 'utf8'));
  assert.deepEqual(Object.keys(m).sort(), ['ende', 'pid', 'procStart', 'projekt', 'rolle', 'schema', 'start']);
  assert.equal(m.pid, process.pid);
  assert.equal(m.procStart, procStartVon(process.pid));
  assert.equal(m.ende, null);
  // ungültige Aufrufe
  for (const a of [['start', '--projekt', 'finanzen', '--rolle', 'coder'], ['start', '--projekt', 'unbekannt', '--rolle', 'coder'], ['start', '--projekt', 'alpha', '--rolle', 'chef'], ['start', '--projekt', '../x', '--rolle', 'coder'], ['ende', '../../etc/passwd'], ['nix']]) {
    const x = rufe(heim, LAUF, a);
    assert.notEqual(x.code, 0, a.join(' '));
  }
  assert.equal(rufe(heim, LAUF, ['start', '--projekt', 'hq', '--rolle', 'sonstiges']).code, 0);
  // ende
  assert.equal(rufe(heim, LAUF, ['ende', r.out]).out, 'beendet');
  assert.match(JSON.parse(fs.readFileSync(datei, 'utf8')).ende, /^2\d{3}-/);
  assert.equal(rufe(heim, LAUF, ['ende', r.out]).out, 'war schon beendet');
  assert.equal(rufe(heim, LAUF, ['ende', '20261125-094600_alpha_designer_ffffff']).code, 1);
});

test('Hook lauf-ende (SubagentStop): schließt nur offene Marken dieser Sitzung zur passenden Rolle; nie Ausgabe, immer 0', () => {
  const heim = heimNeu();
  ichImRegister(heim);
  const d = rufe(heim, LAUF, ['start', '--projekt', 'alpha', '--rolle', 'designer']).out;
  const c = rufe(heim, LAUF, ['start', '--projekt', 'beta', '--rolle', 'coder']).out;
  const fremd = marke(heim, { pid: 1234, procStart: '1', rolle: 'designer', start: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') });
  const offen = (k) => JSON.parse(fs.readFileSync(path.join(ordnerVon(heim), `${k}.json`), 'utf8')).ende === null;
  const stop = (agent_type) => rufe(heim, HOOK, [], JSON.stringify({ session_id: 'x', hook_event_name: 'SubagentStop', stop_hook_active: false, agent_id: 'a1', agent_type, last_assistant_message: 'fertig' }));
  for (const t of ['', 'Explore']) { const r = stop(t); assert.equal(r.code, 0); assert.equal(r.out, ''); }
  assert.ok(offen(d) && offen(c), 'leerer Typ und fremde Rolle schließen nichts');
  let r = stop('designer');
  assert.deepEqual([r.code, r.out], [0, '']);
  assert.ok(!offen(d) && offen(c));
  assert.equal(JSON.parse(fs.readFileSync(fremd, 'utf8')).ende, null, 'Marke einer anderen Sitzung bleibt offen');
  r = stop('general-purpose');
  assert.ok(!offen(c));
  // kaputte Eingabe, anderes Ereignis
  for (const e of ['kein json', JSON.stringify({ hook_event_name: 'Stop', agent_type: 'designer' })]) assert.deepEqual([rufe(heim, HOOK, [], e).code, rufe(heim, HOOK, [], e).out], [0, '']);
  assert.equal(lauf.rolleVonAgent('Plan'), 'sonstiges');
  assert.equal(lauf.rolleVonAgent('  '), null);
});

test('Ende zu Ende: echte Prozesse unter tmux rc-hq/rc-alpha/rc-finanzen, Register, Marken → in Arbeit nur mit Herkunft', () => {
  const heim = heimNeu();
  const hq = prozess('rc-hq'); const alpha = prozess('rc-alpha'); const fin = prozess('rc-finanzen');
  registerEintrag(heim, { ...hq, slug: 'hq', status: 'idle', cwd: path.join(heim, 'hq') });
  registerEintrag(heim, { ...alpha, slug: 'alpha', status: 'busy', cwd: path.join(heim, 'projects', 'alpha') });
  registerEintrag(heim, { ...fin, slug: 'finanzen', status: 'busy', cwd: path.join(heim, 'finanzen') });
  const jetzt = Date.now();
  const start = iso(jetzt - 5 * 60000);
  marke(heim, { pid: hq.pid, procStart: hq.procStart, projekt: 'beta', rolle: 'researcher', start });
  marke(heim, { pid: hq.pid, procStart: String(Number(hq.procStart) + 1), projekt: 'gamma', start }); // falsche Startzeit
  marke(heim, { pid: fin.pid, procStart: fin.procStart, projekt: 'alpha', start }); // Schreiber im Finanz-Reiter
  const sitzungen = erlaubteSitzungen(leseSitzungen(heim), { home: heim });
  assert.deepEqual(sitzungen.map((s) => s.tmux).sort(), ['rc-alpha', 'rc-hq']);
  const marken = leseLaufmarken(ordnerVon(heim), { sitzungen, slugs: SLUGS, jetzt });
  const a = inArbeit({ sitzungen, marken, slugs: SLUGS, jetzt });
  assert.deepEqual([...a.projekte.keys()].sort(), ['alpha', 'beta']);
  assert.equal(a.hq.laeuft, false);
  assert.deepEqual(a.projekte.get('beta').laeufe.map((l) => [l.quelle, l.rolle, l.von]), [['lauf', 'researcher', 'hq']]);
  const text = JSON.stringify({ hq: a.hq, p: [...a.projekte] });
  for (const verboten of [String(hq.pid), String(alpha.pid), String(fin.pid), 'sock', 'sessionId', 'finanzen', heim, 'chat-']) assert.ok(!text.includes(verboten), verboten);
});

// ───────────── Schnittstelle /api/kern: schreibende und lesende Instanz ─────────────

test('/api/kern: Tailscale (schreibend) liefert laeufe; lesende Instanz nur laeuft; busy rc-finanzen hinterlässt keine Spur', async () => {
  const { baueHeim, testConfig, starteApp } = await import('./fixture.mjs');
  const { schreibenErlaubt } = await import('../server/schreiben/tor.mjs');
  const f = baueHeim('laeufe-http'); heime.push(f.heim);
  // Projekt mit Repo im gesperrten Ordner (Review 1): zählt nie, auch nicht über eine HQ-Marke
  const regDatei = path.join(f.heim, 'hq/cockpit/projekte.json');
  const reg = JSON.parse(fs.readFileSync(regDatei, 'utf8'));
  reg.projekte.push({ slug: 'kasse', name: 'Kasse', status: 'aktiv', repo: '~/finanzen/kasse', artefakt_ordner: [], research_stichworte: [], angelegt: '2026-01-10' });
  fs.writeFileSync(regDatei, JSON.stringify(reg));
  const hq = prozess('rc-hq'); const fin = prozess('rc-finanzen'); const fin2 = prozess('rc-alpha');
  registerEintrag(f.heim, { ...hq, slug: 'hq', status: 'busy', statusUpdatedAt: Date.now() - 120000, cwd: path.join(f.heim, 'hq'), name: 'HQ-Chat' });
  registerEintrag(f.heim, { ...fin, slug: 'finanzen', status: 'busy', cwd: path.join(f.heim, 'projects', 'alpha'), name: 'Depot' });
  registerEintrag(f.heim, { ...fin2, slug: 'alpha', status: 'busy', cwd: path.join(f.heim, 'finanzen', 'trading'), name: 'Abend' });
  marke(f.heim, { pid: hq.pid, procStart: hq.procStart, projekt: 'beta', rolle: 'designer', start: iso(Date.now() - 14 * 60000) });
  marke(f.heim, { pid: hq.pid, procStart: hq.procStart, projekt: 'finanzen', rolle: 'coder', start: iso(Date.now() - 60000) }, '20261125-094600_finanzen_coder_abcdef.json');
  marke(f.heim, { pid: hq.pid, procStart: hq.procStart, projekt: 'kasse', rolle: 'coder', start: iso(Date.now() - 60000) }, '20261125-094600_kasse_coder_abcdef.json');

  const schreibend = await starteApp(testConfig(f.heim, null, { schreiben: { aktiv: true, claude: process.execPath } }));
  const lesend = await starteApp(testConfig(f.heim, null, { port: 7998 }));
  try {
    assert.equal(schreibenErlaubt({ auth: { quelle: 'cloudflare-access' }, schreiben: { aktiv: true } }), false, 'Cloudflare ist immer lesend');
    const k = (await schreibend.hole('/api/kern', { als: (await schreibend.richteEin()).cookie })).json;
    const beta = k.orbit.projekte.find((p) => p.slug === 'beta');
    assert.ok(beta, 'pausiertes Projekt mit Lauf ist sichtbar');
    assert.equal(beta.gedaempft, true);
    assert.equal(beta.laeuft, true);
    assert.deepEqual(beta.laeufe.map((l) => [l.quelle, l.rolle, l.von]), [['lauf', 'designer', 'hq']]);
    assert.equal(k.orbit.hq.laeuft, true);
    assert.deepEqual(k.orbit.hq.laeufe.map((l) => l.quelle), ['reiter']);
    assert.equal(k.orbit.projekte.find((p) => p.slug === 'alpha').laeuft, false, 'Chat mit Ort unter ~/finanzen zählt nicht');
    const l = (await lesend.hole('/api/kern', { als: (await lesend.richteEin()).cookie })).json;
    for (const p of l.orbit.projekte) { assert.ok(!('laeufe' in p), p.slug); assert.equal(typeof p.laeuft, 'boolean'); }
    assert.deepEqual(l.orbit.hq, { laeuft: true });
    assert.equal(l.orbit.projekte.find((p) => p.slug === 'beta').laeuft, true);
    const lText = JSON.stringify({ p: l.orbit.projekte, hq: l.orbit.hq });
    for (const verboten of ['designer', 'researcher', 'reiter', '"seit"', '"rolle"', '"von"']) assert.ok(!lText.includes(verboten), `lesend: ${verboten}`);
    for (const text of [JSON.stringify(k), JSON.stringify(l)]) {
      for (const verboten of [String(hq.pid), String(fin.pid), String(fin2.pid), 'cc-socks', 'HQ-Chat', 'Depot', 'Abend', 'rc-finanzen', 'rc-hq']) assert.ok(!text.includes(verboten), verboten);
    }
    assert.ok(!k.orbit.projekte.some((p) => p.slug === 'kasse' && p.laeuft), 'Repo im gesperrten Ordner: kein in Arbeit');
    // Zähler: genau beta + HQ, nichts aus dem Finanz-Reiter
    assert.equal(k.orbit.projekte.filter((p) => p.laeuft).length + (k.orbit.hq.laeuft ? 1 : 0), 2);
  } finally { await schreibend.stopp(); await lesend.stopp(); }
});

test('installieren.cjs (nur in ein Test-HQ): Startdatei lauf, lauf.cjs daneben, Hook lauf-ende.cjs mit --hooks; installiertes Werkzeug läuft', () => {
  const heim = heimNeu();
  const ziel = path.join(heim, 'hq-neu');
  const r = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/installieren.cjs'), '--hq', ziel, '--hooks'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim } });
  assert.equal(r.status, 0, r.stderr);
  for (const [d, modus] of [['tools/lauf', 0o700], ['tools/lauf.cjs', 0o600], ['tools/hooks/lauf-ende.cjs', 0o700]]) assert.equal(fs.statSync(path.join(ziel, d)).mode & 0o777, modus, d);
  assert.equal(fs.existsSync(path.join(ziel, 'laeufe')), false, 'Ordner entsteht erst beim ersten Lauf');
  fs.mkdirSync(path.join(ziel, 'cockpit'), { recursive: true });
  fs.copyFileSync(path.join(heim, 'hq', 'cockpit', 'projekte.json'), path.join(ziel, 'cockpit', 'projekte.json'));
  ichImRegister(heim);
  const x = spawnSync(path.join(ziel, 'tools', 'lauf'), ['start', '--projekt', 'gamma', '--rolle', 'researcher'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim } });
  assert.equal(x.status, 0, x.stderr);
  assert.ok(fs.existsSync(path.join(ziel, 'laeufe', `${x.stdout.trim()}.json`)), 'Marke liegt im HQ des installierten Werkzeugs');
  const h = spawnSync(process.execPath, [path.join(ziel, 'tools', 'hooks', 'lauf-ende.cjs')], { input: JSON.stringify({ hook_event_name: 'SubagentStop', agent_type: 'researcher' }), encoding: 'utf8', env: { PATH: process.env.PATH, HOME: heim, XDG_STATE_HOME: path.join(heim, '.state') } });
  assert.deepEqual([h.status, h.stdout], [0, '']);
  assert.notEqual(JSON.parse(fs.readFileSync(path.join(ziel, 'laeufe', `${x.stdout.trim()}.json`), 'utf8')).ende, null);
});

test('Review: Werkzeug aus gesperrter Sitzung oder für Projekt im gesperrten Ordner schreibt nichts; ende nur eigene Marken (sonst --fremd)', () => {
  const heim = heimNeu();
  const regDatei = path.join(heim, 'hq/cockpit/projekte.json');
  const reg = JSON.parse(fs.readFileSync(regDatei, 'utf8'));
  reg.projekte.push({ slug: 'kasse', name: 'Kasse', status: 'aktiv', repo: '~/finanzen/kasse' });
  fs.writeFileSync(regDatei, JSON.stringify(reg));
  // Sitzung mit Ort unter ~/finanzen
  fs.mkdirSync(path.join(heim, 'finanzen', 'trading'), { recursive: true });
  registerEintrag(heim, { pid: process.pid, procStart: procStartVon(process.pid), slug: 'hq', cwd: path.join(heim, 'finanzen', 'trading') });
  assert.equal(rufe(heim, LAUF, ['start', '--projekt', 'alpha', '--rolle', 'coder']).code, 3);
  // Sitzung unter rc-finanzen
  registerEintrag(heim, { pid: process.pid, procStart: procStartVon(process.pid), slug: 'finanzen', cwd: path.join(heim, 'hq') });
  assert.equal(rufe(heim, LAUF, ['start', '--projekt', 'alpha', '--rolle', 'coder']).code, 3);
  assert.equal(fs.existsSync(ordnerVon(heim)), false, 'keine Datei aus gesperrter Sitzung');
  ichImRegister(heim);
  assert.equal(rufe(heim, LAUF, ['start', '--projekt', 'kasse', '--rolle', 'coder']).code, 2, 'Repo im gesperrten Ordner');
  // fremde Marke nur mit --fremd
  const fremd = path.basename(marke(heim, { pid: 1234, procStart: '1', start: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') }), '.json');
  assert.equal(rufe(heim, LAUF, ['ende', fremd]).code, 1);
  assert.equal(rufe(heim, LAUF, ['ende', fremd, '--fremd']).out, 'beendet');
  // Ordner als Verweis: ende bricht ab
  const echt = path.join(heim, 'anderswo'); fs.renameSync(ordnerVon(heim), echt); fs.symlinkSync(echt, ordnerVon(heim));
  assert.equal(rufe(heim, LAUF, ['ende', fremd, '--fremd']).code, 1);
});

test('Review: Hook bleibt still und endet mit 0, wenn lauf.cjs fehlt oder die Sitzung in ~/finanzen liegt', () => {
  const heim = heimNeu();
  const allein = path.join(heim, 'hooks'); fs.mkdirSync(allein);
  fs.copyFileSync(HOOK, path.join(allein, 'lauf-ende.cjs'));
  const ein = JSON.stringify({ hook_event_name: 'SubagentStop', agent_type: 'designer', cwd: path.join(heim, 'hq') });
  const r = rufe(heim, path.join(allein, 'lauf-ende.cjs'), [], ein);
  assert.deepEqual([r.code, r.out], [0, '']);
  // Finanz-Ort: nichts geschlossen, nichts protokolliert
  ichImRegister(heim);
  const k = rufe(heim, LAUF, ['start', '--projekt', 'alpha', '--rolle', 'designer']).out;
  const f = rufe(heim, HOOK, [], JSON.stringify({ hook_event_name: 'SubagentStop', agent_type: 'designer', cwd: path.join(heim, 'finanzen', 'x') }));
  assert.deepEqual([f.code, f.out], [0, '']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ordnerVon(heim), `${k}.json`), 'utf8')).ende, null);
  // zu große Eingabe
  const g = rufe(heim, HOOK, [], 'x'.repeat(2 * 1024 * 1024));
  assert.deepEqual([g.code, g.out], [0, '']);
});

test('Review: Cloudflare mit schreiben.aktiv ist eine ungültige Konfiguration (lesende Instanz bleibt lesend)', async () => {
  const { pruefeConfig } = await import('../server/config.mjs');
  assert.throws(() => pruefeConfig({ mandant: 'cf', home: heimNeu(), register: '~/hq/cockpit/projekte.json', inbox: '~/hq/inbox', port: 7997, auth: { quelle: 'cloudflare-access', rp_id: 'c.example', origin: 'https://c.example', cloudflare: { team_domain: 'https://t.cloudflareaccess.com', aud: ['a'.repeat(32)], emails: ['x@example.com'] } }, schreiben: { aktiv: true, claude: '/bin/true' } }), /nur über Tailscale/);
});

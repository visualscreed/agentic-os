// Release 0.4.1: Bote weckt den richtigen Chat. Der Server liest das Register der laufenden Claude-Sitzungen
// (<home>/.claude/sessions/<pid>.json, nur diese Dateien, nie *.key), wählt den Chat des Reiters (fragender oder zuletzt aktiver)
// und rechnet die Ref, unter der ListAgents ihn zeigt: sha256("session:" + Socket-Pfad), erste Hex-Zeichen (Spike B3),
// dazu die Variante sha256("session:sid:" + sessionId) (Server-Flag tengu_session_stable_address).
// Alle Namen sind erfunden; die Register-Dateien liegen im Test-Home unter .tmp/.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { refVon, refKandidaten, leseSitzungen, waehleZiel, lebt } from '../server/schreiben/sitzungen.mjs';
import { neuesHeim, aufraeumen, hilfsProzess, registerEintrag, procStartVon } from './hilfen.mjs';

const heime = [];
const prozesse = [];
const heimNeu = () => { const h = neuesHeim('sitzungen'); heime.push(h); return h; };
const prozess = () => { const p = hilfsProzess(); prozesse.push(p); return p; };
after(() => { for (const p of prozesse) p.beende(); for (const h of heime) aufraeumen(h); });

test('Ref-Formel: sha256("session:" + Socket-Pfad), 12 Hex; Variante „session:sid:<Session-ID>“ (feste Beispiele)', () => {
  // Beispiel aus dem Spike (B3): ListAgents zeigte für diesen Socket die Ref 9837ad.
  assert.equal(refVon('session:/run/user/1001/cc-socks/11539.sock'), '9837add7fabe');
  assert.equal(refVon('session:/run/user/1001/cc-socks/11539.sock').slice(0, 6), '9837ad');
  assert.equal(refVon('session:/run/user/1001/cc-socks/980865.sock').slice(0, 6), 'c47aa6');
  // Erfundenes Beispiel
  assert.deepEqual(refKandidaten({ sock: '/run/user/4242/cc-socks/31337.sock', sessionId: '00000000-1111-5222-8333-444444444444' }),
    ['c489665dbbb6', '9ba8fce704da']);
  for (const f of [{}, { sock: '', sessionId: 'x' }, { sock: 'relativ.sock', sessionId: 'x' }, { sock: '/a.sock', sessionId: null }]) {
    assert.deepEqual(refKandidaten(f), [], JSON.stringify(f));
  }
});

test('lebt: nur ein laufender Prozess mit derselben Startzeit (procStart) – tote und wiederverwendete PIDs nicht', () => {
  const p = prozess();
  assert.equal(lebt(p.pid, p.procStart), true);
  assert.equal(lebt(p.pid, Number(p.procStart)), true, 'procStart auch als Zahl');
  assert.equal(lebt(p.pid, String(Number(p.procStart) + 1)), false, 'PID wiederverwendet');
  assert.equal(lebt(p.pid, undefined), false, 'ohne procStart kein Nachweis');
  for (const pid of [0, -1, 1.5, '12', null, 2 ** 40]) assert.equal(lebt(pid, '1'), false, String(pid));
  const t = hilfsProzess(); t.beende();
  return new Promise((ok) => setTimeout(() => { assert.equal(lebt(t.pid, t.procStart), false); ok(); }, 100));
});

test('leseSitzungen: nur lebende Einträge, nur die nötigen Felder; fehlender Ordner → leer', () => {
  const heim = heimNeu();
  assert.deepEqual(leseSitzungen(heim), []);
  const a = prozess(); const b = prozess();
  registerEintrag(heim, { ...a, slug: 'alpha', name: 'alpha-grund', sessionId: 'aaaaaaaa-0000-5000-8000-000000000001', startedAt: 1000, statusUpdatedAt: 5000, status: 'busy' });
  registerEintrag(heim, { ...b, slug: 'alpha', name: 'Neuer Chat', sessionId: 'aaaaaaaa-0000-5000-8000-000000000002', startedAt: 2000, statusUpdatedAt: 4000, cwd: path.join(heim, 'projects/alpha') });
  const s = leseSitzungen(heim).sort((x, y) => x.startZeit - y.startZeit);
  assert.equal(s.length, 2);
  assert.deepEqual(Object.keys(s[0]).sort(), ['cwd', 'name', 'pid', 'sessionId', 'sock', 'startZeit', 'status', 'statusZeit', 'tmux']);
  assert.deepEqual(s.map((x) => [x.pid, x.tmux, x.name, x.statusZeit, x.startZeit]), [[a.pid, 'rc-alpha', 'alpha-grund', 5000, 1000], [b.pid, 'rc-alpha', 'Neuer Chat', 4000, 2000]]);
  assert.equal(s[1].sock, `/run/user/${process.getuid()}/cc-socks/${b.pid}.sock`);
  assert.equal(s[1].cwd, path.join(heim, 'projects/alpha'));
  // Zeiten auch als ISO-Text
  registerEintrag(heim, { ...b, slug: 'alpha', startedAt: '2026-11-17T10:00:00Z', statusUpdatedAt: '2026-11-17T11:00:00Z' });
  const b2 = leseSitzungen(heim).find((x) => x.pid === b.pid);
  assert.deepEqual([b2.startZeit, b2.statusZeit], [Date.parse('2026-11-17T10:00:00Z'), Date.parse('2026-11-17T11:00:00Z')]);
});

test('leseSitzungen: manipulierte oder kaputte Registerdateien werden übersprungen; *.key wird nie geöffnet', () => {
  const heim = heimNeu();
  const ordner = path.join(heim, '.claude', 'sessions');
  const gut = prozess();
  registerEintrag(heim, { ...gut, slug: 'alpha', name: 'gut' });
  const tot = hilfsProzess(); tot.beende();
  registerEintrag(heim, { ...tot, slug: 'alpha', name: 'tot' });
  // Wiederverwendete PID: lebt, aber andere Startzeit
  const rec = prozess();
  registerEintrag(heim, { ...rec, procStart: String(Number(rec.procStart) + 7), slug: 'alpha', name: 'recycelt' });
  // Falsche Typen und Formen (jeweils unter der PID eines lebenden Prozesses)
  const falsch = [
    { pid: 'x' }, { sessionId: 42 }, { sessionId: 'a b' }, { tmux: 7 }, { tmux: 'rc-alpha\n:x' }, { messagingSocketPath: 'relativ.sock' },
    { messagingSocketPath: '/run/x.txt' }, { messagingSocketPath: '/run/\u0000.sock' }, { name: { x: 1 } }, { statusUpdatedAt: 'gestern' }, { startedAt: [] },
    { procStart: { x: 1 } }, { cwd: 5 }, { status: 'x'.repeat(100) },
  ];
  for (const extra of falsch) {
    const p = prozess();
    registerEintrag(heim, { ...p, slug: 'alpha', name: 'falsch', extra });
  }
  // PID im Inhalt passt nicht zum Dateinamen
  const q = prozess();
  registerEintrag(heim, { ...q, slug: 'alpha', name: 'umbenannt' });
  fs.renameSync(path.join(ordner, `${q.pid}.json`), path.join(ordner, `${gut.pid + 100000}.json`));
  // Verweis (Symlink) auf einen gültigen Eintrag, zu große Datei, kaputtes JSON, JSON ohne Objekt, Ordner statt Datei
  const v = prozess();
  const echt = path.join(heim, 'echt.json');
  fs.writeFileSync(echt, JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(ordner, `${gut.pid}.json`), 'utf8')), pid: v.pid, procStart: v.procStart }));
  fs.symlinkSync(echt, path.join(ordner, `${v.pid}.json`));
  const gross = prozess();
  registerEintrag(heim, { ...gross, slug: 'alpha', name: 'gross', extra: { polster: 'x'.repeat(20000) } });
  fs.writeFileSync(path.join(ordner, '777001.json'), '{ kaputt');
  fs.writeFileSync(path.join(ordner, '777002.json'), '[1,2]');
  fs.mkdirSync(path.join(ordner, '777003.json'));
  fs.writeFileSync(path.join(ordner, 'notiz.json'), '{}');
  // *.key darf nie geöffnet oder gelesen werden
  const geoeffnet = [];
  const orig = { openSync: fs.openSync, readFileSync: fs.readFileSync };
  fs.openSync = (p, ...r) => { geoeffnet.push(String(p)); return orig.openSync(p, ...r); };
  fs.readFileSync = (p, ...r) => { if (typeof p !== 'number') geoeffnet.push(String(p)); return orig.readFileSync(p, ...r); };
  let s;
  try { s = leseSitzungen(heim); } finally { Object.assign(fs, orig); }
  assert.deepEqual(s.map((x) => x.name), ['gut']);
  assert.ok(geoeffnet.length > 0, 'Spion hat Zugriffe gesehen');
  assert.ok(!geoeffnet.some((p) => p.endsWith('.key')), 'nie eine .key-Datei');
  assert.ok(geoeffnet.every((p) => p.startsWith('/proc/') || p.startsWith(ordner + path.sep)), 'nur Register und /proc');
});

test('leseSitzungen: höchstens 500 Registerdateien werden gelesen – kein Absturz bei vielen Dateien', () => {
  const heim = heimNeu();
  const ordner = path.join(heim, '.claude', 'sessions');
  fs.mkdirSync(ordner, { recursive: true });
  for (let i = 0; i < 600; i++) fs.writeFileSync(path.join(ordner, `${900000 + i}.json`), '{}');
  const gut = prozess();
  registerEintrag(heim, { ...gut, slug: 'alpha', name: 'gut' });
  // Kein Absturz, keine Ausnahme; ob „gut“ dabei ist, hängt von der Reihenfolge ab – höchstens 500 Dateien werden gelesen.
  const s = leseSitzungen(heim);
  assert.ok(Array.isArray(s) && s.length <= 1);
});

// ───── Wahl des Chats ─────
const chat = (pid, extra = {}) => ({ pid, sessionId: `s-${pid}`, sock: `/run/user/1/cc-socks/${pid}.sock`, tmux: 'rc-alpha', name: `chat-${pid}`, cwd: null, status: 'idle', statusZeit: 0, startZeit: 0, ...extra });

test('Wahl: Antwort → genau der fragende Chat (auch neben Grundprozess und anderem Chat); beendet → zuletzt aktiver', () => {
  const grund = chat(10, { startZeit: 100, statusZeit: 900 });
  const x = chat(11, { startZeit: 200, statusZeit: 300 });
  const y = chat(12, { startZeit: 300, statusZeit: 500 });
  const andere = chat(13, { tmux: 'rc-beta', startZeit: 400, statusZeit: 999 });
  const alle = [grund, x, y, andere];
  assert.deepEqual(waehleZiel(alle, { slug: 'alpha', anlass: 'antwort', sessionId: 's-11' }), { sitzung: x, ziel: 'fragender' });
  assert.deepEqual(waehleZiel(alle, { slug: 'alpha', anlass: 'antwort', sessionId: 's-10' }), { sitzung: grund, ziel: 'fragender' }, 'auch der Grundprozess, wenn er gefragt hat');
  // Fragender Chat beendet (kein lebender Eintrag) → zuletzt aktiver Chat, nicht der Grundprozess (obwohl dessen Status neuer ist)
  assert.deepEqual(waehleZiel([grund, y, andere], { slug: 'alpha', anlass: 'antwort', sessionId: 's-11' }), { sitzung: y, ziel: 'zuletzt_aktiv' });
  // Fragender Chat lebt, aber in einem anderen Reiter → zählt nicht
  assert.deepEqual(waehleZiel(alle, { slug: 'alpha', anlass: 'antwort', sessionId: 's-13' }), { sitzung: y, ziel: 'zuletzt_aktiv' });
  // Ohne Kennung (alte Einträge) → zuletzt aktiver
  for (const sid of [null, undefined, '', 5]) assert.deepEqual(waehleZiel(alle, { slug: 'alpha', anlass: 'antwort', sessionId: sid }), { sitzung: y, ziel: 'zuletzt_aktiv' }, String(sid));
});

test('Wahl: Auftrag und Ticket → zuletzt aktiver Chat (neueste Statusänderung, bei Gleichstand neuester Start); Grundprozess nur allein', () => {
  const grund = chat(10, { startZeit: 100, statusZeit: 900 });
  const x = chat(11, { startZeit: 200, statusZeit: 500 });
  const y = chat(12, { startZeit: 300, statusZeit: 500 });
  for (const anlass of ['auftrag', 'ticket']) {
    assert.deepEqual(waehleZiel([grund, x, y], { slug: 'alpha', anlass, sessionId: 's-11' }), { sitzung: y, ziel: 'zuletzt_aktiv' }, anlass);
    assert.deepEqual(waehleZiel([x, grund], { slug: 'alpha', anlass }), { sitzung: x, ziel: 'zuletzt_aktiv' });
    assert.deepEqual(waehleZiel([grund], { slug: 'alpha', anlass }), { sitzung: grund, ziel: 'zuletzt_aktiv' }, 'nur der Grundprozess');
    assert.deepEqual(waehleZiel([], { slug: 'alpha', anlass }), { sitzung: null, ziel: 'keins' });
  }
  // Neueste Statusänderung gewinnt
  const z = chat(14, { startZeit: 250, statusZeit: 800 });
  assert.equal(waehleZiel([grund, x, y, z], { slug: 'alpha', anlass: 'auftrag' }).sitzung, z);
});

test('Wahl: Finanz-Sperre und Ortsprüfung – rc-finanzen, trading-*/finanzen-Namen, gesperrter Ort, fremder Reiter nie', () => {
  const nie = [
    chat(20, { tmux: 'rc-finanzen', statusZeit: 999 }),
    chat(21, { name: 'trading-abend', statusZeit: 998 }),
    chat(22, { name: 'Finanzen Notiz', statusZeit: 997 }),
    chat(23, { cwd: '/x/finanzen/trading', statusZeit: 996 }),
    chat(24, { tmux: 'rc-alpha-entwurf', statusZeit: 995 }),
  ];
  const ortOk = (cwd) => cwd === null || !cwd.includes('finanzen');
  assert.deepEqual(waehleZiel(nie, { slug: 'alpha', anlass: 'auftrag', ortOk }), { sitzung: null, ziel: 'keins' });
  for (const n of nie) assert.deepEqual(waehleZiel([n], { slug: 'alpha', anlass: 'antwort', sessionId: n.sessionId, ortOk }), { sitzung: null, ziel: 'keins' }, n.name);
  const gut = chat(25, { statusZeit: 1 });
  assert.equal(waehleZiel([...nie, gut], { slug: 'alpha', anlass: 'auftrag', ortOk }).sitzung, gut);
  // Gesperrter oder ungültiger Slug: nie ein Ziel
  for (const slug of ['finanzen', 'Finanzen', 'trading-x', '../x', '', null]) {
    assert.deepEqual(waehleZiel([chat(26, { tmux: `rc-${slug}` })], { slug, anlass: 'auftrag' }), { sitzung: null, ziel: 'keins' }, String(slug));
  }
});

test('Ende-zu-Ende im Register: zwei Chats + Grundprozess im selben Reiter → fragender bzw. zuletzt aktiver Chat', () => {
  const heim = heimNeu();
  const g = prozess(); const x = prozess(); const y = prozess(); const f = prozess();
  registerEintrag(heim, { ...g, slug: 'alpha', name: 'alpha-grund', sessionId: 'aaaaaaaa-0000-5000-8000-00000000000a', startedAt: 1000, statusUpdatedAt: 9000 });
  registerEintrag(heim, { ...x, slug: 'alpha', name: 'Frage-Chat', sessionId: 'aaaaaaaa-0000-5000-8000-00000000000b', startedAt: 2000, statusUpdatedAt: 3000 });
  registerEintrag(heim, { ...y, slug: 'alpha', name: 'Neuer Chat', sessionId: 'aaaaaaaa-0000-5000-8000-00000000000c', startedAt: 3000, statusUpdatedAt: 4000 });
  registerEintrag(heim, { ...f, tmux: 'rc-finanzen:@0.%0', name: 'trading-1a', sessionId: 'aaaaaaaa-0000-5000-8000-00000000000d', startedAt: 4000, statusUpdatedAt: 99999 });
  const s = leseSitzungen(heim);
  assert.equal(waehleZiel(s, { slug: 'alpha', anlass: 'antwort', sessionId: 'aaaaaaaa-0000-5000-8000-00000000000b' }).sitzung.pid, x.pid);
  assert.equal(waehleZiel(s, { slug: 'alpha', anlass: 'auftrag' }).sitzung.pid, y.pid);
  assert.equal(waehleZiel(s, { slug: 'finanzen', anlass: 'auftrag' }).sitzung, null);
  assert.equal(procStartVon(x.pid), x.procStart);
});

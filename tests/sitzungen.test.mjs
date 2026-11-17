// Release 0.4.1: Bote weckt den richtigen Chat. Der Server liest das Register der laufenden Claude-Sitzungen
// (<home>/.claude/sessions/<pid>.json, nur diese Dateien, nie *.key), wählt den Chat des Reiters (fragender oder zuletzt aktiver)
// und rechnet die Ref, unter der ListAgents ihn zeigt: sha256("session:" + Socket-Pfad), erste Hex-Zeichen (Spike B3),
// dazu die Variante sha256("session:sid:" + sessionId) (Server-Flag tengu_session_stable_address).
// Ein Eintrag zählt nur mit Herkunft (Fix-Runde): Socket genau /run/user/<uid>/cc-socks/<pid>.sock, Elternkette des Prozesses
// bis zu einem tmux-Server „-L rc-<slug>“ (Hilfsprozess mit tmux-Vorfahr, tests/hilfen.mjs), keine doppelten Sockets oder sessionIds.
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
/** Chat-Prozess im Reiter `tmux` (Standard rc-alpha) mit `zwischen` Zwischenprozessen bis zum tmux-Vorfahr. */
const prozess = (tmux = 'rc-alpha', zwischen = 0) => { const p = hilfsProzess({ tmux, zwischen }); prozesse.push(p); return p; };
const sockVon = (pid) => `/run/user/${process.getuid()}/cc-socks/${pid}.sock`;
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

test('leseSitzungen: nur lebende Einträge mit Herkunft, nur die nötigen Felder; tmux aus /proc; fehlender Ordner → leer', () => {
  const heim = heimNeu();
  assert.deepEqual(leseSitzungen(heim), []);
  const a = prozess('rc-alpha', 2); const b = prozess();
  registerEintrag(heim, { ...a, slug: 'alpha', name: 'alpha-erster', sessionId: 'aaaaaaaa-0000-5000-8000-000000000001', startedAt: 1000, statusUpdatedAt: 5000, status: 'busy' });
  registerEintrag(heim, { ...b, slug: 'alpha', name: 'Neuer Chat', sessionId: 'aaaaaaaa-0000-5000-8000-000000000002', startedAt: 2000, statusUpdatedAt: 4000, cwd: path.join(heim, 'projects/alpha') });
  const s = leseSitzungen(heim).sort((x, y) => x.startZeit - y.startZeit);
  assert.equal(s.length, 2);
  assert.deepEqual(Object.keys(s[0]).sort(), ['cwd', 'name', 'pid', 'sessionId', 'sock', 'startZeit', 'status', 'statusZeit', 'tmux']);
  assert.deepEqual(s.map((x) => [x.pid, x.tmux, x.name, x.statusZeit, x.startZeit]), [[a.pid, 'rc-alpha', 'alpha-erster', 5000, 1000], [b.pid, 'rc-alpha', 'Neuer Chat', 4000, 2000]]);
  assert.equal(s[1].sock, sockVon(b.pid));
  assert.equal(s[1].cwd, path.join(heim, 'projects/alpha'));
  // Zeiten auch als ISO-Text
  registerEintrag(heim, { ...b, slug: 'alpha', startedAt: '2026-11-17T10:00:00Z', statusUpdatedAt: '2026-11-17T11:00:00Z' });
  const b2 = leseSitzungen(heim).find((x) => x.pid === b.pid);
  assert.deepEqual([b2.startZeit, b2.statusZeit], [Date.parse('2026-11-17T10:00:00Z'), Date.parse('2026-11-17T11:00:00Z')]);
  // Zeiten in der Zukunft gelten als „jetzt“ (sonst gewönne ein gefälschter Status immer)
  registerEintrag(heim, { ...b, slug: 'alpha', startedAt: 9e12, statusUpdatedAt: 9e12 });
  const b3 = leseSitzungen(heim, { jetzt: () => 7777 }).find((x) => x.pid === b.pid);
  assert.deepEqual([b3.startZeit, b3.statusZeit], [7777, 7777]);
});

test('leseSitzungen: manipulierte oder kaputte Registerdateien werden übersprungen; *.key wird nie geöffnet', () => {
  const heim = heimNeu();
  const ordner = path.join(heim, '.claude', 'sessions');
  const gut = prozess();
  registerEintrag(heim, { ...gut, slug: 'alpha', name: 'gut' });
  const tot = hilfsProzess({ tmux: 'rc-alpha' }); tot.beende();
  registerEintrag(heim, { ...tot, slug: 'alpha', name: 'tot' });
  // Wiederverwendete PID: lebt, aber andere Startzeit
  const rec = prozess();
  registerEintrag(heim, { ...rec, procStart: String(Number(rec.procStart) + 7), slug: 'alpha', name: 'recycelt' });
  // Falsche Typen und Formen (jeweils unter der PID eines lebenden Prozesses mit passender Herkunft)
  const falsch = [
    { pid: 'x' }, { sessionId: 42 }, { sessionId: 'a b' }, { tmux: 7 }, { tmux: 'rc-alpha\n:x' }, { messagingSocketPath: 'relativ.sock' },
    { messagingSocketPath: '/run/x.txt' }, { messagingSocketPath: '/run/\u0000.sock' }, { name: { x: 1 } }, { statusUpdatedAt: 'gestern' }, { startedAt: [] },
    { procStart: { x: 1 } }, { cwd: 5 }, { cwd: null }, { cwd: '' }, { cwd: 'relativ/ort' }, { status: 'x'.repeat(100) },
  ];
  for (const extra of falsch) {
    const p = prozess();
    registerEintrag(heim, { ...p, slug: 'alpha', name: 'falsch', extra });
  }
  // Eintrag ganz ohne cwd
  const ohneOrt = prozess();
  const roh = registerEintrag(heim, { ...ohneOrt, slug: 'alpha', name: 'ohne-ort' });
  delete roh.cwd; fs.writeFileSync(path.join(ordner, `${ohneOrt.pid}.json`), JSON.stringify(roh));
  // PID im Inhalt passt nicht zum Dateinamen
  const q = prozess();
  registerEintrag(heim, { ...q, slug: 'alpha', name: 'umbenannt' });
  fs.renameSync(path.join(ordner, `${q.pid}.json`), path.join(ordner, `${gut.pid + 100000}.json`));
  // Verweis (Symlink) auf einen gültigen Eintrag, zu große Datei, kaputtes JSON, JSON ohne Objekt, Ordner statt Datei
  const v = prozess();
  const echt = path.join(heim, 'echt.json');
  fs.writeFileSync(echt, JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(ordner, `${gut.pid}.json`), 'utf8')), pid: v.pid, procStart: v.procStart, messagingSocketPath: sockVon(v.pid), sessionId: 'v-1' }));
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

test('Fix-Runde I2: gefälschte Registerdateien – fremder Socket, Socket ≠ <pid>.sock, umgeschriebener Finanz-Eintrag, ohne tmux-Herkunft, doppelte Kennungen', () => {
  const heim = heimNeu();
  const ordner = path.join(heim, '.claude', 'sessions');
  const fin = prozess('rc-finanzen', 2);
  registerEintrag(heim, { ...fin, tmux: 'rc-finanzen:@0.%0', name: 'trading-1a', sessionId: 'f-1', cwd: path.join(heim, 'finanzen') });
  const hq = prozess('rc-hq');
  registerEintrag(heim, { ...hq, slug: 'hq', name: 'hq-echt', sessionId: 'h-1', statusUpdatedAt: 1000 });
  const nur = () => leseSitzungen(heim).map((x) => x.name).sort();
  assert.deepEqual(nur(), ['hq-echt', 'trading-1a']);
  assert.equal(leseSitzungen(heim).find((x) => x.name === 'trading-1a').tmux, 'rc-finanzen', 'tmux aus /proc');
  // B) zusätzliche Datei unter einer lebenden PID im Reiter hq, aber mit dem Socket der Finanz-Sitzung → verworfen
  const koeder = prozess('rc-hq');
  registerEintrag(heim, { ...koeder, slug: 'hq', name: 'hq-harmlos', sessionId: 'k-1', sock: sockVon(fin.pid), statusUpdatedAt: 9e12 });
  // D) Socket außerhalb von cc-socks bzw. mit anderem Namen
  const d1 = prozess('rc-hq'); registerEintrag(heim, { ...d1, slug: 'hq', name: 'd1', sessionId: 'd-1', sock: '/tmp/irgendwas.sock' });
  const d2 = prozess('rc-hq'); registerEintrag(heim, { ...d2, slug: 'hq', name: 'd2', sessionId: 'd-2', sock: `/run/user/${process.getuid() + 1}/cc-socks/${d2.pid}.sock` });
  const d3 = prozess('rc-hq'); registerEintrag(heim, { ...d3, slug: 'hq', name: 'd3', sessionId: 'd-3', sock: `/run/user/${process.getuid()}/cc-socks/x${d3.pid}.sock` });
  // Ohne eigenen tmux-Vorfahr: Die Kette endet (je nach Umgebung) ohne tmux oder beim tmux, unter dem npm test selbst läuft –
  // nie bei rc-gamma, das die Datei behauptet.
  const frei = hilfsProzess(); prozesse.push(frei);
  registerEintrag(heim, { ...frei, slug: 'gamma', name: 'frei', sessionId: 'x-1' });
  // Register sagt rc-hq, der Prozess läuft aber unter rc-beta
  const beta = prozess('rc-beta');
  registerEintrag(heim, { ...beta, slug: 'hq', name: 'beta-als-hq', sessionId: 'b-1' });
  assert.deepEqual(nur(), ['hq-echt', 'trading-1a']);
  // B2) Die Registerdatei der Finanz-Sitzung selbst umgeschrieben (tmux rc-hq, harmloser Name): Herkunft ist rc-finanzen → verworfen
  registerEintrag(heim, { ...fin, slug: 'hq', name: 'Notiz', sessionId: 'f-1', cwd: path.join(heim, 'hq'), statusUpdatedAt: 9e12 });
  assert.deepEqual(nur(), ['hq-echt']);
  assert.equal(waehleZiel(leseSitzungen(heim), { slug: 'hq', anlass: 'auftrag' }).sitzung.name, 'hq-echt');
  // Doppelte sessionId: alle betroffenen Einträge fallen weg
  const zwilling = prozess('rc-hq');
  registerEintrag(heim, { ...zwilling, slug: 'hq', name: 'zwilling', sessionId: 'h-1' });
  assert.deepEqual(nur(), []);
  fs.rmSync(path.join(ordner, `${zwilling.pid}.json`));
  assert.deepEqual(nur(), ['hq-echt']);
  // Socket eines anderen Eintrags (doppelter Socket) → verworfen; der echte bleibt
  const zweiter = prozess('rc-hq');
  registerEintrag(heim, { ...zweiter, slug: 'hq', name: 'zweiter', sessionId: 'z-1', sock: sockVon(hq.pid) });
  assert.deepEqual(nur(), ['hq-echt']);
});

test('leseSitzungen: Ordner sessions als Verweis → leer; höchstens 500 Registerdateien werden gelesen', () => {
  const heim = heimNeu();
  const ordner = path.join(heim, '.claude', 'sessions');
  const gut = prozess();
  registerEintrag(heim, { ...gut, slug: 'alpha', name: 'gut' });
  for (let i = 0; i < 400; i++) fs.writeFileSync(path.join(ordner, `${900000 + i}.json`), '{}');
  assert.deepEqual(leseSitzungen(heim).map((x) => x.name), ['gut'], 'unter der Grenze wird der echte Eintrag gefunden');
  for (let i = 400; i < 700; i++) fs.writeFileSync(path.join(ordner, `${900000 + i}.json`), '{}');
  const s = leseSitzungen(heim);
  assert.ok(Array.isArray(s) && s.length <= 1, 'über der Grenze: kein Absturz, höchstens 500 Dateien gelesen');
  // Verweis statt Ordner
  const h2 = heimNeu();
  fs.mkdirSync(path.join(h2, '.claude'), { recursive: true });
  fs.symlinkSync(ordner, path.join(h2, '.claude', 'sessions'));
  assert.deepEqual(leseSitzungen(h2), []);
});

// ───── Wahl des Chats ─────
const chat = (pid, extra = {}) => ({ pid, sessionId: `s-${pid}`, sock: `/run/user/1/cc-socks/${pid}.sock`, tmux: 'rc-alpha', name: `chat-${pid}`, cwd: '/x/alpha', status: 'idle', statusZeit: 0, startZeit: 0, ...extra });

test('Wahl: Antwort → genau der fragende Chat (auch neben zwei anderen Chats); beendet → zuletzt aktiver', () => {
  const erster = chat(10, { startZeit: 100, statusZeit: 900 });
  const x = chat(11, { startZeit: 200, statusZeit: 300 });
  const y = chat(12, { startZeit: 300, statusZeit: 500 });
  const andere = chat(13, { tmux: 'rc-beta', startZeit: 400, statusZeit: 999 });
  const alle = [erster, x, y, andere];
  assert.deepEqual(waehleZiel(alle, { slug: 'alpha', anlass: 'antwort', sessionId: 's-11' }), { sitzung: x, ziel: 'fragender' });
  assert.deepEqual(waehleZiel(alle, { slug: 'alpha', anlass: 'antwort', sessionId: 's-10' }), { sitzung: erster, ziel: 'fragender' });
  // Fragender Chat beendet (kein lebender Eintrag) → zuletzt aktiver Chat des Reiters
  assert.deepEqual(waehleZiel([erster, y, andere], { slug: 'alpha', anlass: 'antwort', sessionId: 's-11' }), { sitzung: erster, ziel: 'zuletzt_aktiv' });
  assert.deepEqual(waehleZiel([x, y, andere], { slug: 'alpha', anlass: 'antwort', sessionId: 's-10' }), { sitzung: y, ziel: 'zuletzt_aktiv' });
  // Fragender Chat lebt, aber in einem anderen Reiter → zählt nicht
  assert.deepEqual(waehleZiel(alle, { slug: 'alpha', anlass: 'antwort', sessionId: 's-13' }), { sitzung: erster, ziel: 'zuletzt_aktiv' });
  // Ohne Kennung (alte Einträge) → zuletzt aktiver
  for (const sid of [null, undefined, '', 5]) assert.deepEqual(waehleZiel(alle, { slug: 'alpha', anlass: 'antwort', sessionId: sid }), { sitzung: erster, ziel: 'zuletzt_aktiv' }, String(sid));
});

test('Fix-Runde I1: Auftrag und Ticket → zuletzt aktiver Chat, auch wenn er der älteste ist (keine Ausnahme für den ersten Chat)', () => {
  const erster = chat(10, { startZeit: 100, statusZeit: 900 }); // Haupt-Chat: am längsten offen und gerade aktiv
  const x = chat(11, { startZeit: 200, statusZeit: 500 });
  const y = chat(12, { startZeit: 300, statusZeit: 500 });
  for (const anlass of ['auftrag', 'ticket']) {
    assert.deepEqual(waehleZiel([x, erster, y], { slug: 'alpha', anlass, sessionId: 's-11' }), { sitzung: erster, ziel: 'zuletzt_aktiv' }, anlass);
    // Gleichstand der Statusänderung → neuester Start
    assert.deepEqual(waehleZiel([x, y], { slug: 'alpha', anlass }), { sitzung: y, ziel: 'zuletzt_aktiv' });
    assert.deepEqual(waehleZiel([erster], { slug: 'alpha', anlass }), { sitzung: erster, ziel: 'zuletzt_aktiv' });
    assert.deepEqual(waehleZiel([], { slug: 'alpha', anlass }), { sitzung: null, ziel: 'keins' });
  }
  const z = chat(14, { startZeit: 250, statusZeit: 950 });
  assert.equal(waehleZiel([erster, x, y, z], { slug: 'alpha', anlass: 'auftrag' }).sitzung, z);
});

test('Wahl: Finanz-Sperre und Ortsprüfung – rc-finanzen, trading-*/finanzen-Namen, gesperrter Ort, ohne Ort, fremder Reiter nie', () => {
  const nie = [
    chat(20, { tmux: 'rc-finanzen', statusZeit: 999 }),
    chat(21, { name: 'trading-abend', statusZeit: 998 }),
    chat(22, { name: 'Finanzen Notiz', statusZeit: 997 }),
    chat(23, { cwd: '/x/finanzen/trading', statusZeit: 996 }),
    chat(24, { tmux: 'rc-alpha-entwurf', statusZeit: 995 }),
    chat(27, { cwd: null, statusZeit: 994 }),
  ];
  const ortOk = (cwd) => typeof cwd === 'string' && !cwd.includes('finanzen');
  assert.deepEqual(waehleZiel(nie, { slug: 'alpha', anlass: 'auftrag', ortOk }), { sitzung: null, ziel: 'keins' });
  for (const n of nie) assert.deepEqual(waehleZiel([n], { slug: 'alpha', anlass: 'antwort', sessionId: n.sessionId, ortOk }), { sitzung: null, ziel: 'keins' }, n.name);
  const gut = chat(25, { statusZeit: 1 });
  assert.equal(waehleZiel([...nie, gut], { slug: 'alpha', anlass: 'auftrag', ortOk }).sitzung, gut);
  // Ohne ortOk gilt: ein Chat ohne Ort zählt nie
  assert.equal(waehleZiel([chat(28, { cwd: null })], { slug: 'alpha', anlass: 'auftrag' }).sitzung, null);
  // Gesperrter oder ungültiger Slug: nie ein Ziel
  for (const slug of ['finanzen', 'Finanzen', 'trading-x', '../x', '', null]) {
    assert.deepEqual(waehleZiel([chat(26, { tmux: `rc-${slug}` })], { slug, anlass: 'auftrag' }), { sitzung: null, ziel: 'keins' }, String(slug));
  }
});

test('Ende-zu-Ende im Register: drei Chats im selben Reiter → fragender bzw. zuletzt aktiver Chat; Finanz-Reiter nie', () => {
  const heim = heimNeu();
  const g = prozess('rc-alpha', 2); const x = prozess('rc-alpha', 2); const y = prozess('rc-alpha', 2); const f = prozess('rc-finanzen', 2);
  registerEintrag(heim, { ...g, slug: 'alpha', name: 'alpha-haupt', sessionId: 'aaaaaaaa-0000-5000-8000-00000000000a', startedAt: 1000, statusUpdatedAt: 2500 });
  registerEintrag(heim, { ...x, slug: 'alpha', name: 'Frage-Chat', sessionId: 'aaaaaaaa-0000-5000-8000-00000000000b', startedAt: 2000, statusUpdatedAt: 3000 });
  registerEintrag(heim, { ...y, slug: 'alpha', name: 'Neuer Chat', sessionId: 'aaaaaaaa-0000-5000-8000-00000000000c', startedAt: 3000, statusUpdatedAt: 4000 });
  registerEintrag(heim, { ...f, tmux: 'rc-finanzen:@0.%0', name: 'trading-1a', sessionId: 'aaaaaaaa-0000-5000-8000-00000000000d', startedAt: 4000, statusUpdatedAt: 99999 });
  const s = leseSitzungen(heim);
  assert.equal(waehleZiel(s, { slug: 'alpha', anlass: 'antwort', sessionId: 'aaaaaaaa-0000-5000-8000-00000000000b' }).sitzung.pid, x.pid);
  assert.equal(waehleZiel(s, { slug: 'alpha', anlass: 'auftrag' }).sitzung.pid, y.pid);
  assert.equal(waehleZiel(s, { slug: 'finanzen', anlass: 'auftrag' }).sitzung, null);
  assert.equal(procStartVon(x.pid), x.procStart);
});

// Umbau D1j (HQ in der Mitte, Projekte im Orbit): reine Module der Oberfläche und Regeln im Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './hilfen.mjs';
const WEB = path.join(REPO, 'web');
const lies = (p) => fs.readFileSync(p, 'utf8');            // nur absolute Pfade: lies(path.join(WEB, 'src/views/Heute.tsx'))
const jetzt = Date.now();
const iso = (stunden) => new Date(jetzt - stunden * 3600000).toISOString();
const obj = (id, x = {}) => ({ id, art: 'commit', agent: 'coder', gruppe: 'alpha', zeit: iso(2), alter: 2 / 24, titel: 'Titel ' + id, n: 1, projekt: 'alpha', ziel: '/projekte/alpha', ids: ['commit:' + id], ...x });
const OP = await import('../web/src/data/orbit-projekte.ts');
const PJ = await import('../web/src/data/projekte.ts');
const I = await import('../web/src/data/identitaet.ts');
const A = await import('../web/src/data/ableitungen.ts');
const IDENT = JSON.parse(lies(path.join(WEB, 'src/config/identitaeten.json')));
const lage = (slug, x = {}) => ({ slug, name: slug.toUpperCase(), status: 'aktiv', platz: { index: 0, bahn: 0, winkel: -90 }, farbe: ['#aaaaaa', '#222222', '#555555'], zeichen: 'A', gedaempft: false, offen: 0, ueberfaellig: 0, neu: 0, zustand: 'bereit', ...x });

test('Farbsatz liegt beim Server: 12 Einträge, je drei Farben #rrggbb, keine doppelt', () => {
  const satz = JSON.parse(lies(path.join(REPO, 'server/projekt-farben.json'))).satz;
  assert.equal(satz.length, 12);
  for (const s of satz) assert.ok(s.farbe.length === 3 && s.farbe.every((f) => /^#[0-9a-f]{6}$/i.test(f)), s.name);
  assert.equal(new Set(satz.map((s) => s.farbe.join())).size, 12);
});

test('Abbildung D1j: Gruppe, Sammelobjekt und Rang übernommen, fremde Gruppe und ungültiger Urheber verworfen', () => {
  const roh = [obj('a', { rang: 0 }), obj('h', { gruppe: 'hq', projekt: null, rang: 1 }), obj('s', { sammel: true, n: 4 }), obj('x', { gruppe: 'weg' }), obj('u', { agent: 'Böse ID' }), obj('k', { sammel: 'ja', rang: 'eins' })];
  const o = OP.projektObjekte(roh, iso(24), new Set(['alpha']));
  assert.deepEqual(o.map((x) => [x.id, x.gruppe, x.sammel === true, x.rang]), [['a', 'alpha', false, 0], ['h', 'hq', false, 1], ['s', 'alpha', true, Infinity], ['k', 'alpha', false, Infinity]]);
  assert.equal(o.find((x) => x.id === 's').neu, false, 'Sammelobjekte sind nie neu');
  assert.equal(o.find((x) => x.id === 'a').agent, 'coder', 'jeder gültige Urheber bleibt');
});

test('Punkte je Stufe: nur die Reihenfolge des Servers, keine eigene Regel', () => {
  const objs = OP.projektObjekte([obj('p0', { rang: 0 }), obj('p1', { rang: 30 }), obj('p2', { rang: 50 }), obj('p3', {}), obj('s', { sammel: true, rang: 2 })], null, new Set(['alpha']));
  assert.deepEqual(OP.punkteFuerStufe(objs, 60).map((o) => o.id), ['p0', 'p1', 'p2']);
  assert.deepEqual(OP.punkteFuerStufe(objs, 48).map((o) => o.id), ['p0', 'p1']);
  assert.deepEqual(OP.punkteFuerStufe(objs, 24).map((o) => o.id), ['p0']);
});

test('Übersicht und Fokus je Projekt: 4 neue Lichtpunkte bis 10 Projekte, ab 11 nur 2; Sammelobjekte zählen mit ihrem n', () => {
  assert.equal(OP.uebersichtMax(10), 4); assert.equal(OP.uebersichtMax(11), 2);
  const objs = OP.projektObjekte([...Array.from({ length: 6 }, (_, i) => obj('n' + i, { zeit: iso(1 + i), alter: (1 + i) / 24, rang: i })), obj('s', { sammel: true, n: 5 })], iso(24), new Set(['alpha']));
  assert.deepEqual(OP.uebersichtProjekt(objs, 'alpha', 4), { sichtbar: objs.slice(0, 4), neu: 6, rest: 7, gesamt: 11 });
  assert.equal(OP.FAECHER_MAX_PROJEKT, 8);
  assert.deepEqual(OP.fokusObjekteProjekt(objs, 'alpha', null, 3).map((o) => o.id), ['n0', 'n1', 'n2']);
  assert.deepEqual(OP.fokusObjekteProjekt(objs, null, null), []);
});

test('Suche und Fokus: Projekte leuchten, „Im Orbit zeigen“ führt zum Projekt, verschwundener Fokus wird aufgehoben', () => {
  const objs = OP.projektObjekte([obj('c1', { ids: ['commit:c1'], rang: 0 }), obj('h1', { gruppe: 'hq', projekt: null, ids: ['skill:x'], rang: 1 })], null, new Set(['alpha']));
  assert.deepEqual([...OP.trefferProjekte(objs, ['commit:c1', 'skill:x', 'projekt:beta'])].sort(), ['alpha', 'beta']);
  const p = new Set(['alpha', 'beta']);
  assert.deepEqual(OP.zeigeZielProjekt(objs, 'commit:c1', p), { projekt: 'alpha', objekt: 'c1' });
  assert.deepEqual(OP.zeigeZielProjekt(objs, 'projekt:beta', p), { projekt: 'beta', objekt: null });
  assert.equal(OP.zeigeZielProjekt(objs, 'skill:x', p), null); assert.equal(OP.zeigeZielProjekt(objs, 'projekt:weg', p), null);
  assert.equal(OP.bereinigeFokus('beta', [lage('alpha')]), null); assert.equal(OP.bereinigeFokus('alpha', [lage('alpha')]), 'alpha'); assert.equal(OP.bereinigeFokus(null, []), null);
});

test('Etikett: Dichte nach Menge und Breite, H1 keine doppelte Zahl, Zeile, Kurzname, Uhrzeigersinn', () => {
  // J6a: am Handy ab 8 Projekten nur die Marke (SPEC J6: ab 11)
  assert.deepEqual([[10, 1440], [11, 1440], [6, 390], [7, 390], [8, 390], [10, 390], [11, 390]].map(([n, b]) => PJ.dichte(n, b)), ['voll', 'kompakt', 'voll', 'kompakt', 'zeichen', 'zeichen', 'zeichen']);
  // 2D-Scheiben behalten ihre Regel (J6a gilt für die Etiketten der 3D-Szene am Handy)
  assert.deepEqual([6, 7, 10, 11].map(PJ.dichte2D), ['voll', 'kompakt', 'kompakt', 'zeichen']);
  const l = lage('a', { offen: 2, zustand: 'wartet' });
  assert.equal(PJ.abzeichenSichtbar(l, 'voll', false), false, 'H1: die Zeile zeigt die Zahl schon');
  assert.equal(PJ.abzeichenSichtbar(l, 'kompakt', false), true);
  assert.equal(PJ.abzeichenSichtbar(l, 'voll', true), true, 'bewusste Abweichung: Etikett nur mit Marke hat keine Zeile');
  assert.equal(PJ.abzeichenSichtbar(lage('b'), 'zeichen', true), false, 'ohne Offenes nie');
  assert.equal(PJ.nurMarke(lage('a', { platz: { index: 10, bahn: 1, winkel: -72 } }), 11, 'kompakt', null), true);
  assert.equal(PJ.nurMarke(lage('a'), 5, 'voll', 'b'), true); assert.equal(PJ.nurMarke(lage('a'), 5, 'voll', 'a'), false);
  assert.deepEqual([lage('a', { offen: 1 }), lage('a', { offen: 1, ueberfaellig: 1 }), lage('a'), lage('a', { status: 'pausiert', gedaempft: true, offen: 1 }), lage('a', { status: 'abgeschlossen', gedaempft: true })].map(PJ.zeile), ['1 offen', 'überfällig', 'ruhig', 'pausiert · 1 offen', 'abgeschlossen']);
  assert.equal(PJ.kurzName('Agentic OS (Cockpit)'), 'Agentic OS');
  const w = [lage('d', { platz: { index: 10, bahn: 1, winkel: -72 } }), lage('c', { platz: { index: 5, bahn: 0, winkel: -54 } }), lage('b', { platz: { index: 1, bahn: 0, winkel: -18 } }), lage('a', { platz: { index: 0, bahn: 0, winkel: -90 } })];
  assert.deepEqual(PJ.imUhrzeigersinn(w).map((x) => x.slug), ['a', 'c', 'b', 'd']);
  assert.deepEqual(PJ.imUhrzeigersinn([]), []); assert.equal(PJ.bahnenVon([]), 1); assert.equal(PJ.bahnenVon(w), 2);
});

test('Urheber: Name fertig vom Server, Farbe aus der Identität, auch wenn der Agent nicht mehr in der Konfiguration steht', () => {
  assert.equal(A.agentName({ urheber: { coder: 'Umsetzung' }, agenten: [] }, 'coder'), 'Umsetzung');
  assert.equal(A.agentName({ agenten: [] }, 'coder'), 'Coder', 'ohne urheber wie bisher');
  assert.deepEqual(I.urheberAus(IDENT, [{ id: 'hq', name: 'HQ' }], 'coder').farbe, IDENT.rollen.coder.farbe);
  assert.deepEqual(I.urheberAus(IDENT, [{ id: 'designer', name: 'D', farbe: ['#111111', '#222222'] }], 'designer').farbe, ['#111111', '#222222', '#222222']);
  assert.equal(I.urheberAus(IDENT, [], 'fremd').form, I.notfallIdentitaet('fremd').form);
});

test('Bausteine: ProjektAbschnitte kommt aus Projekte.tsx und wird nur nachgeladen benutzt', () => {
  const pj = lies(path.join(WEB, 'src/views/Projekte.tsx'));
  assert.match(pj, /export function ProjektAbschnitte\(/); assert.match(pj, /export interface SatLink/);
  assert.match(pj, /<ProjektAbschnitte k=\{k\} p=\{p\}/, 'die Projektseite nutzt denselben Baustein');
  for (const f of ['src/components/ProjektSheet.tsx']) { const t = lies(path.join(WEB, f)); assert.match(t, /import\('\.\.\/views\/Projekte'\)/); assert.doesNotMatch(t, /from '\.\.\/views\/Projekte'/, f + ': kein statischer Import'); }
});
test('Bausteine: Projektmarke ohne Verlauf und Deckkraft, Hell nur in der Token-Schicht, keine neue Unschärfe', () => {
  const css = lies(path.join(WEB, 'src/styles/projekte-orbit.css'));
  assert.doesNotMatch(css, /backdrop-filter/); assert.doesNotMatch(css, /data-theme="?hell/, 'Hell-Werte stehen in stimmung-hell.css');
  assert.doesNotMatch(css, /data-theme|prefers-color-scheme/, 'auch nicht in einfachen Anführungszeichen oder als „Wie das Gerät“');
  assert.doesNotMatch(css.match(/\.pmark[^{]*\{[^}]*\}/g).join(''), /gradient|opacity/);
  assert.match(lies(path.join(WEB, 'src/styles/stimmung-hell.css')), /\.pmark/);
});
test('Bausteine: Abschnitts-Kennungen hängen am Ort, nicht an „dichter“ – Blatt und Fokus-Ebene erzeugen nie dieselben IDs', () => {
  const S = PJ.ABSCHNITT_SUFFIX;
  assert.equal(new Set([S.seite, S.fokus, S.blatt]).size, 3, 'Seite, Fokus-Ebene und Blatt haben je ein eigenes Suffix');
  for (const teil of ['h-stand', 'h-off', 'h-com', 'h-art']) {
    assert.notEqual(PJ.abschnittId(teil, 'alpha', S.blatt), PJ.abschnittId(teil, 'alpha', S.fokus), teil);
    assert.equal(PJ.abschnittId(teil, 'alpha', S.seite), teil + '-alpha');
  }
  const pj = lies(path.join(WEB, 'src/views/Projekte.tsx'));
  assert.match(pj, /idSuffix = ABSCHNITT_SUFFIX\.seite/); assert.match(pj, /abschnittId\(x, p\.slug, idSuffix\)/);
  assert.doesNotMatch(pj, /dichter \? '-e'/, 'kein Suffix aus „dichter“');
  assert.match(lies(path.join(WEB, 'src/components/ProjektSheet.tsx')), /<Abschnitte k=\{k\} p=\{p\} dichter idSuffix=\{ABSCHNITT_SUFFIX\.blatt\} \/>/);
});

test('Hülle D1j: keine Agenten im Orbit, keine Agent-Leiste, kein Agent-Blatt, Taste P, alte Agent-Funktionen weg', () => {
  assert.equal(fs.existsSync(path.join(WEB, 'src/components/AgentSheet.tsx')), false);
  const h = lies(path.join(WEB, 'src/views/Heute.tsx'));
  assert.match(h, /p: 'projekte'/); assert.doesNotMatch(h, /t: 'team'/); assert.match(h, /aria-keyshortcuts="P"/); assert.match(h, /Alle Projekte/);
  for (const f of ['src/views/Heute.tsx', 'src/orbit/OrbitStage.tsx', 'src/orbit/Stage.tsx', 'src/components/FokusKarte.tsx', 'src/components/OrbitListe.tsx', 'src/components/Suche.tsx', 'src/app/App.tsx']) assert.doesNotMatch(lies(path.join(WEB, f)), /fokusAgent|agentSheet|'agent:'/, f);
  assert.doesNotMatch(h, /Prototyp · Testdaten|menge__|leseMenge/);
  assert.doesNotMatch(lies(path.join(WEB, 'src/data/orbit.ts')), /export function (szeneObjekte|uebersicht|fokusObjekte|zeigeZiel|trefferAgenten|ueberfaelligeAgenten)\b/);
});

test('Hülle D1j: Fokus-Ebene mit eigenem Abschnitts-Suffix, Kopf aus dem Projekt-Blatt, Inhalt nur nachgeladen', () => {
  const fk = lies(path.join(WEB, 'src/components/FokusKarte.tsx'));
  assert.match(fk, /<Abschnitte k=\{k\} p=\{p\} dichter idSuffix=\{ABSCHNITT_SUFFIX\.fokus\}/, 'ohne eigenes Suffix kollidieren die IDs mit Blatt und Projektseite');
  assert.match(fk, /import \{ ProjektKopf \} from '\.\/ProjektSheet'/); assert.match(fk, /<ProjektKopf /); assert.doesNotMatch(fk, /className="fokus__kopf"/, 'kein zweiter Kopf');
  assert.match(fk, /import\('\.\.\/views\/Projekte'\)/); assert.doesNotMatch(fk, /from '\.\.\/views\/Projekte'/);
  // Nur eine Stelle normalisiert die Felder der Server-Objekte
  const normalisiert = (t) => /ids: Array\.isArray\(o\.ids\)/.test(t);
  const lauf = (o) => fs.readdirSync(o, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? lauf(path.join(o, d.name)) : /\.tsx?$/.test(d.name) && normalisiert(lies(path.join(o, d.name))) ? [path.relative(WEB, path.join(o, d.name))] : []));
  assert.deepEqual(lauf(path.join(WEB, 'src')), ['src/data/orbit-projekte.ts']);
});

test('2D D1j: Plätze auf einer oder zwei Bahnen (Prozent der Bühne)', () => {
  const nah = (a, b) => Math.abs(a - b) < 1e-9;
  const p = (bahn, winkel) => ({ index: 0, bahn, winkel });
  let q = PJ.pos2d(p(0, -90), 1); assert.ok(nah(q.x, 50) && nah(q.y, 47 - 33), 'eine Bahn: RX 37 / RY 33, CY 47');
  q = PJ.pos2d(p(0, 0), 1); assert.ok(nah(q.x, 87) && nah(q.y, 47));
  q = PJ.pos2d(p(0, 0), 2); assert.ok(nah(q.x, 77), 'zwei Bahnen innen 27 / 24');
  q = PJ.pos2d(p(1, 90), 2); assert.ok(nah(q.x, 50) && nah(q.y, 47 + 38.5), 'außen 42,5 / 38,5');
});

test('Urheber: geerbte Eigenschaften sind keine Namen (constructor, toString)', () => {
  for (const id of ['constructor', 'toString', '__proto__']) assert.equal(A.agentName({ urheber: {}, agenten: [] }, id), id.charAt(0).toUpperCase() + id.slice(1), id);
  assert.equal(A.agentName({ urheber: { coder: 42 }, agenten: [] }, 'coder'), 'Coder', 'nur Text gilt als Name');
});

// ───────────────────────── 3D-Szene D1j (Aufgabe 6) ─────────────────────────
const PL = await import('../web/src/orbit/orbit3d/plaetze.ts');
const { zeichenFarbe, zeichenGedaempft, kontrast, PROJEKT, ZEICHEN } = await import('../web/src/orbit/orbit3d/stimmung.ts');
const SATZ = JSON.parse(lies(path.join(REPO, 'server/projekt-farben.json'))).satz;
const misch = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');

test('Plätze 3D: Radius je Bahn, feste Höhe je Projekt, Gleiten ohne Überschwingen, Aufwachsen und Schrumpfen', () => {
  assert.equal(PL.bahnRadius(0), 4.9); assert.ok(Math.abs(PL.bahnRadius(1) - 7.105) < 1e-9);
  assert.equal(PL.projektHoehe('alpha', 0), PL.projektHoehe('alpha', 0)); assert.ok(Math.abs(PL.projektHoehe('alpha', 0)) <= 0.28);
  assert.ok(Math.abs(PL.projektHoehe('x', 1) - PL.projektHoehe('x', 0) - 0.2) < 1e-9);
  let x = 0; for (let i = 0; i < 70; i++) { x = PL.gleite(x, 1, 1 / 60); assert.ok(x <= 1); } assert.ok(x > 0.95, '≈ 1,2 s bis 95 %');
  assert.equal(PL.wachse(0), 0); assert.equal(PL.wachse(0.9), 1); assert.ok(PL.wachse(0.45) > 0.5); assert.equal(PL.schrumpfe(0.6), 0);
  assert.ok(Math.abs(PL.hqRingRadius(0) - 1.18) < 1e-9 && Math.abs(PL.hqRingRadius(1) - 1.5) < 1e-9);
});

test('H3: Zeichen auf der Kugel mindestens 3 : 1 in beiden Stimmungen, für den ganzen Satz und für eigene Farben', () => {
  const faelle = [...SATZ.map((s) => s.farbe), ['#333333', '#202020', '#404040'], ['#ffffff', '#f0f0f0', '#e0e0e0']];
  for (const f of faelle) {
    assert.ok(kontrast(zeichenFarbe(f, 'dunkel').fill, misch('#060a12', f[2], 0.42)) >= 3, 'dunkel ' + f);
    assert.ok(kontrast(zeichenFarbe(f, 'hell').fill, f[2]) >= 3, 'hell ' + f);
    // Fix-Runde 1: gegen den GEZEICHNETEN Kugelton (Token, im Bild gemessen), auch gedämpft (Kugel durchscheinend, in Hell deutlich heller)
    for (const ged of [false, true]) {
      assert.ok(kontrast(zeichenFarbe(f, 'dunkel', ged).fill, misch(ZEICHEN.dunkel.grund, f[2], ZEICHEN.dunkel.anteil)) >= 3, 'dunkel ' + ged + ' ' + f);
      assert.ok(kontrast(zeichenFarbe(f, 'hell', ged).fill, misch(f[2], '#ffffff', ged ? ZEICHEN.hell.weissGedaempft : ZEICHEN.hell.weiss)) >= 3, 'hell ' + ged + ' ' + f);
    }
  }
  assert.deepEqual([ZEICHEN.dunkel.grund, ZEICHEN.dunkel.anteil, ZEICHEN.hell.weiss], ['#060a12', 0.42, 0], 'Kugelton ungedämpft = Modell des Briefs (gemessen bestätigt)');
  assert.ok(ZEICHEN.hell.weissGedaempft >= 0.45, 'gedämpfte Kugel in Hell: gemessen ≈ halb mit Weiß gemischt');
  // Beleg, warum gedämpft eigens zählt: auf der gedämpften Tanne-Kugel wäre das weiße Zeichen unter 3 : 1 (gemessen 1,77), die Tinte darüber
  const tanne = SATZ.find((s) => s.name === 'Tanne').farbe;
  assert.equal(zeichenFarbe(tanne, 'hell').fill, '#ffffff'); assert.equal(zeichenFarbe(tanne, 'hell', true).fill, '#0b0f18');
  // Fix-Runde 2: gedämpft + Fokus. Die Szene hebt die Dämpfung im Fokus auf (dim → 1); das Zeichen folgt dem gezeichneten Zustand.
  assert.equal(zeichenGedaempft(true, PROJEKT.gedaempftKoerper), true, 'gedämpft in der Übersicht');
  assert.equal(zeichenGedaempft(true, 1), false, 'gedämpft im Fokus = ungedämpfter Kugelton');
  assert.equal(zeichenGedaempft(false, PROJEKT.gedaempftKoerper), false, 'nicht gedämpft bleibt ungedämpft');
  for (const f of faelle) for (const [stimmung, ton] of [['hell', misch(f[2], '#ffffff', ZEICHEN.hell.weiss)], ['dunkel', misch(ZEICHEN.dunkel.grund, f[2], ZEICHEN.dunkel.anteil)]]) {
    assert.ok(kontrast(zeichenFarbe(f, stimmung, zeichenGedaempft(true, 1)).fill, ton) >= 3, 'gedämpft + Fokus ' + stimmung + ' ' + f);
  }
  const sz = lies(path.join(WEB, 'src/orbit/orbit3d/scene.ts'));
  assert.match(sz, /ao\.form\.gedaempft\(zeichenGedaempft\(ao\.a\.gedaempft, ao\.dim\)\);/, 'Szene: Zeichenfarbe je Bild nach der gezeichneten Dämpfung');
  assert.equal(PROJEKT.ringBereit, 0.1); assert.equal(PROJEKT.innerK, 0.5);
  // Fix-Runde 4 (Entscheidung Variante 1): In Dunkel ist das Zeichen immer Weiß, mit dunkler Kontur. Grund: Im Fokus liegt je nach Platz ein Glanzlicht
  // unter dem Zeichen (Kugel L ≈ 0,2), der Akzentton fiel dort auf 2,45 : 1; H3 (≥ 3 : 1 im Bild) geht SPEC 3.1 (Akzentton) vor. Beleg: Bildmessung im Bericht.
  assert.equal('minAkzentDunkel' in ZEICHEN, false, 'keine Reste der 4 : 1-Prüfung');
  for (const f of faelle) for (const ged of [false, true]) {
    const z = zeichenFarbe(f, 'dunkel', ged);
    assert.deepEqual(z, { fill: '#ffffff', kontur: '#0b0f18' }, 'dunkel: Weiß mit dunkler Kontur ' + f);
    assert.ok(kontrast(z.fill, misch(ZEICHEN.dunkel.grund, f[2], ZEICHEN.dunkel.anteil)) >= 3, 'dunkel ≥ 3 : 1 ' + f);
  }
});

test('Szene D1j im Code: HQ-Kreisel in der Mitte, Abgleich über die Kennung, Schutz bleibt verdrahtet', () => {
  const sz = lies(path.join(WEB, 'src/orbit/orbit3d/scene.ts'));
  assert.match(sz, /private buildHq\(/); assert.match(sz, /buildAgentForm\(/); assert.match(sz, /buildProjektForm/); assert.match(sz, /bahnRadius/); assert.match(sz, /gleite\(/);
  assert.doesNotMatch(sz, /WINKEL\[i % 5\]/, 'keine Plätze nach Listenposition');
  for (const f of ['scene.ts', 'agenten.ts']) assert.doesNotMatch(lies(path.join(WEB, 'src/orbit/orbit3d', f)), /const hashS? = \(s: string\)/, f + ': Hash nur in plaetze.ts');
  assert.equal(PL.hashS('alpha'), PL.hashS('alpha')); assert.ok(PL.hashS('alpha') >= 0 && PL.hashS('alpha') <= 1);
});

// ───────────────────────── 3D-Hülle D1j (Aufgabe 7) ─────────────────────────
test('3D-Hülle: zweites Tippen auf das Projekt im Fokus öffnet das Blatt nur am Handy, am Desktop bleibt die Fokus-Ebene (SPEC 7)', () => {
  assert.equal(PJ.projektTippen(null, 'alpha', false), 'fokus', 'Desktop, erstes Tippen: Kamera fliegt hin');
  assert.equal(PJ.projektTippen(null, 'alpha', true), 'fokus', 'Handy, erstes Tippen');
  assert.equal(PJ.projektTippen('beta', 'alpha', true), 'fokus', 'anderes Projekt im Fokus: wechseln');
  assert.equal(PJ.projektTippen('alpha', 'alpha', true), 'blatt', 'Handy, zweites Tippen: Projekt-Blatt');
  assert.equal(PJ.projektTippen('alpha', 'alpha', false), 'bleibt', 'Desktop, zweites Tippen: Fokus-Ebene bleibt');
  const o3 = lies(path.join(WEB, 'src/orbit/orbit3d/Orbit3D.tsx'));
  assert.match(o3, /projektTippen\(fokusRef\.current, slug, /, 'Orbit3D entscheidet über projektTippen');
  assert.doesNotMatch(o3, /if \(fokusRef\.current === slug\) oeffneProjekt\(slug\)/, 'kein Blatt am Desktop');
});

test('3D-Hülle: H1 auch im 3D-Etikett – Abzeichen nur über abzeichenSichtbar (Dichte, nur Marke), Dichte und „nur Marke“ aus data/projekte', () => {
  const o3 = lies(path.join(WEB, 'src/orbit/orbit3d/Orbit3D.tsx'));
  assert.match(o3, /abzeichenSichtbar\(l, d, nm\) && <span className="o3tag__badge">/, 'Abzeichen hängt an abzeichenSichtbar');
  assert.doesNotMatch(o3, /l\.offen > 0 && <span className="o3tag__badge">/, 'kein Abzeichen neben der Zeile „N offen“');
  assert.match(o3, /const nm = nurMarke\(l, lage\.length, d, fokusProjekt\)/);
  assert.match(o3, /data-dichte=\{d\}/); assert.match(o3, /o3tag--z/);
  // B10: Nachbar im Fokus = nur Marke, also mit Abzeichen; das Projekt im Fokus selbst ohne
  const l = lage('a', { offen: 2, zustand: 'wartet' });
  assert.equal(PJ.abzeichenSichtbar(l, 'voll', PJ.nurMarke(l, 3, 'voll', 'b')), true, 'Nachbar im Fokus');
  assert.equal(PJ.abzeichenSichtbar(l, 'voll', PJ.nurMarke(l, 3, 'voll', 'a')), false, 'Projekt im Fokus');
  assert.equal(PJ.abzeichenSichtbar(l, 'voll', PJ.nurMarke(l, 3, 'voll', null)), false, 'Übersicht, Dichte voll');
});

test('3D-Hülle: HQ-Zeile, Lichtpunkte und „neu“ aus ProjektLage.neu, Vorladen der Projekte, Screenreader zählt nur Punkte', () => {
  const o3 = lies(path.join(WEB, 'src/orbit/orbit3d/Orbit3D.tsx'));
  assert.match(o3, /className=\{`o3core o3core--hq/); assert.match(o3, /<b className="o3core__hq">HQ<\/b>/); assert.match(o3, /HQ: Inbox zeigen/);
  assert.match(o3, /o3tag__neu/); assert.match(o3, /Math\.min\(3, l\.neu\)/, 'Lichtpunkte aus ProjektLage.neu (Server)');
  assert.doesNotMatch(o3, /o3tag__more/, '„+N“ zählt Neues, nicht den Rest');
  assert.match(o3, /void import\('\.\.\/\.\.\/views\/Projekte'\); \}, VORLADEN_MS\)/); assert.match(o3, /const VORLADEN_MS = 1500;/);
  assert.match(o3, /fokusObjekteProjekt\(punkte, fokusProjekt, artFilter\)\.length - fan\.length/, '„Weitere N Objekte“: nur echte Punkte der Gerätestufe');
  assert.match(o3, /wunschOben\(/); assert.match(o3, /ordneEtiketten\(/); assert.match(o3, /const UEBERDECKUNG_MS = 240;/);
  for (const f of ['src/components/FokusKarte.tsx', 'src/components/ProjektSheet.tsx']) {
    const t = lies(path.join(WEB, f));
    assert.doesNotMatch(t, /o\.neu\)\.length/, f + ': „neu“ wird nicht selbst gezählt');
    assert.match(t, /neu=\{l\??\.neu/, f + ': „neu“ aus ProjektLage');
  }
});

test('H1: Beim Überfahren verschwindet das Zahl-Abzeichen, sobald die Zeile „N offen“ sichtbar wird (kompakt und äußere Bahn)', () => {
  const css = lies(path.join(WEB, 'src/styles/projekte-orbit.css'));
  const regeln = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].split(',').map((x) => x.trim()), body: m[2] }));
  const blendetAus = (sel) => regeln.some((r) => r.sel.includes(sel) && /display:\s*none/.test(r.body));
  for (const zustand of ['hover', 'focus-visible']) {
    assert.ok(blendetAus(`.o3[data-dichte='kompakt'] .o3tag--projekt:not(.is-dim):${zustand} .o3tag__badge`), `kompakt, ${zustand}: Abzeichen aus`);
    assert.ok(blendetAus(`.o3tag--z.o3tag--projekt:not(.is-dim):${zustand} .o3tag__badge`), `Zeichen-Dichte bzw. äußere Bahn, ${zustand}: Abzeichen aus`);
  }
  // die Regeln, die die Zeile zeigen, und die, die das Abzeichen ausblenden, stehen im selben Desktop-Block
  const block = css.match(/@media \(hover: hover\) and \(min-width: 900px\) \{[\s\S]*?\n\}/)[0];
  assert.match(block, /o3tag__state \{ display: block; \}/); assert.match(block, /o3tag__badge \{ display: none; \}/);
});
test('3D-Hülle: Mini-Karte 132 × 92, ab zwei Bahnen 184 × 128 mit zwei Ellipsen, Ziele 28 px, Marken ohne Deckkraft', () => {
  const m = lies(path.join(WEB, 'src/orbit/orbit3d/OrbitMini.tsx'));
  assert.match(m, /normal: \{ W: 132, H: 92/); assert.match(m, /dicht: \{ W: 184, H: 128, B: \[\[50, 33\], \[78, 52\]\]/);
  const css = lies(path.join(WEB, 'src/styles/projekte-orbit.css'));
  assert.match(css, /\.omini--dicht \.omini__a \{ width: 28px; height: 28px;/);
  assert.match(css, /\.omini__a \{[^}]*opacity: 1;/);
});

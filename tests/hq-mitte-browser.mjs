#!/usr/bin/env node
// Prüfung der Hülle D1j („HQ in der Mitte, Projekte im Orbit“) im echten Browser, 2D-Fassung. Nicht Teil von `npm test`.
// Läuft gegen den normalen Build (npm run build → web/dist) mit den Testdaten aus tests/fixture.mjs (Projekte alpha, beta, gamma;
// beta ist pausiert mit einer offenen Freigabe, also gedämpft). Der Orbit bleibt 2D, weil die Seite mit reduzierter Bewegung läuft
// (wie die Einstellung „System“ eines Geräts). Browser und Instanz: tests/pw-hilfen.mjs (Playwright aus PW_DIR, Standard .tmp/pw).
//
// Aufruf:  node tests/hq-mitte-browser.mjs [--web <dist>]
//          node tests/hq-mitte-browser.mjs --web3d <dist>   (nur 3D-Teil, gegen den Belege-Build: ORBIT_PRUEF=1 npm run build → .tmp/dist-pruef)
//
// Teile:
//   bild        390 × 844 und 1440 × 900: HQ-Kern mit „HQ“, je Projekt im Orbit genau eine Scheibe, gedämpfte Projekte erkennbar.
//   hq          Antippen des HQ: Desktop öffnet die Ebene „Als Nächstes“ und setzt den Fokus darauf, Handy scrollt zu „Als Nächstes“.
//   blatt       Antippen eines Projekts öffnet das Projekt-Blatt mit dem Projektinhalt (Abschnitt „Stand“) und „Projektseite öffnen“.
//   verdeckt    (nur 390) Blatt ganz oben: Bühne (Szene, Etiketten, Kopfzeile, Griff) unsichtbar; Blatt zurück: Bühne sichtbar, Leinwand unverändert
//   leiste      Taste P (Desktop): Ebene „Projekte“, Zeilen im Uhrzeigersinn wie im Bild, zuletzt „Alle Projekte“.
//   leer        Register ohne Projekte: HQ allein, keine Scheibe, „0 im Orbit“, keine Fehler in der Konsole.
//   bereinigung Projekt verschwindet nach einem Scan: das offene Blatt schließt, es bleibt kein Fokus zurück.
//   3d          (nur mit --web3d) Szene fest auf Stufe „niedrig“ (?tier=niedrig&adapt=0, Software-WebGL). 1440: HQ-Zeile mit „HQ“,
//               je Projekt ein Etikett, alpha mit Zeile „… offen“ und ohne Abzeichen (H1), beta gedämpft „pausiert · 1 offen“; Klick auf
//               alpha → Fokus-Ebene mit „Stand“ in höchstens 2 s, Mini-Karte, Nachbarn nur Marke; Pfeil rechts im Uhrzeigersinn; Esc zurück;
//               zweiter Klick am Desktop lässt die Fokus-Ebene stehen (kein Blatt); HQ → „Als Nächstes“.
//               390: Etiketten im freien Bereich (Kopfzeile, Griff, Suche, Navigation), Bühne unter dem Blatt unsichtbar (3D, gleiche Leinwand), zweites Tippen auf alpha → Projekt-Blatt.
//   Optional: --bilder <Ordner> legt Bilder der Prüfung „verdeckt“ ab (Ordner unter .tmp/, nicht ins Repo).
// Das Skript startet Instanz und Browser selbst und beendet beide am Ende (auch bei einem Fehler).
import path from 'node:path';
import { REPO } from './hilfen.mjs';
import { starteInstanz, starteBrowser, oeffne, schlaf, dreiD, fest } from './pw-hilfen.mjs';

const PJ = await import('../web/src/data/projekte.ts');
const arg = (name, std) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : std; };
const WEB = path.resolve(arg('web', path.join(REPO, 'web/dist')));
const WEB3D = arg('web3d', null) ? path.resolve(arg('web3d', '')) : null;
const GROESSEN = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];

const BILDER = arg('bilder', null) ? path.resolve(arg('bilder', '')) : null;

const fehler = [];
const pruefe = (ok, text) => { if (!ok) { fehler.push(text); console.log('  ✖ ' + text); } else console.log('  ✔ ' + text); return ok; };
const kernVon = (page) => page.evaluate(() => fetch('/api/kern').then((r) => r.json()));
async function seite(browser, s, groesse) {
  const q = await oeffne(browser, s, { ...groesse, ruhig: true });
  await q.page.waitForSelector('.stage .core', { timeout: 30000 });
  return q;
}
const warte = async (page, fn, arg, ms = 8000) => { try { await page.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; } };

const browser = await starteBrowser('chromium');
const instanzen = [];
try {
  if (WEB3D) await dreiDTeil(); else await zweiDTeil();
} catch (e) {
  fehler.push('Abbruch: ' + (e?.stack || e));
  console.log('  ✖ Abbruch: ' + (e?.message || e));
} finally {
  await browser.close();
  for (const s of instanzen) await s.stopp();
}
console.log(`\n${fehler.length} Abweichungen`);
process.exit(fehler.length ? 1 : 0);


/** Handy: Blatt ganz nach oben → Bühne unsichtbar (alle Kinder von .buehne), Blatt zurück → sichtbar. Die Leinwand der 3D-Szene bleibt dieselbe, ihre Größe ändert sich nicht. */
async function verdecktPruefen(page, w, name) {
  console.log(`[verdeckt] ${w} ${name}`);
  const sicht = () => page.evaluate(() => {
    const vis = (q) => { const e = document.querySelector(q); return e ? getComputedStyle(e).visibility : null; };
    const c = document.querySelector('.o3__canvas');
    return { verdeckt: document.querySelector('.heute').dataset.verdeckt, wrap: vis('.o3wrap'), kopf: vis('.kopf__titel'), griff: vis('.griff'), ziel: vis('.o3tag--projekt, .stage .orb'), buehne: vis('.buehne'),
      leinwand: c ? { id: (c.__id ||= Math.random()), b: c.width, h: c.height, cb: c.clientWidth, ch: c.clientHeight } : null };
  });
  await page.evaluate(() => window.scrollTo(0, 0)); await warte(page, () => document.querySelector('.heute').dataset.verdeckt === '0');
  const vor = await sicht();
  pruefe(vor.verdeckt === '0' && vor.wrap === 'visible' && vor.kopf === 'visible', `${w} ${name}: oben steht die Bühne (Szene ${vor.wrap}, Kopfzeile ${vor.kopf})`);
  await page.evaluate(() => document.getElementById('lage').scrollIntoView({ block: 'start', behavior: 'instant' }));
  const zu = await warte(page, () => document.querySelector('.heute').dataset.verdeckt === '1', null, 4000);
  await schlaf(300);
  const unter = await sicht();
  pruefe(zu && unter.wrap === 'hidden' && unter.kopf === 'hidden' && unter.ziel === 'hidden', `${w} ${name}: Blatt offen → Bühne unsichtbar (Szene ${unter.wrap}, Kopfzeile ${unter.kopf}, Etiketten/Scheiben ${unter.ziel})`);
  pruefe(unter.buehne === 'visible', `${w} ${name}: der Kasten der Bühne selbst bleibt (Hintergrund hinter den Rundungen des Blatts)`);
  if (BILDER) await page.screenshot({ path: path.join(BILDER, `390_verdeckt-${name}-offen.png`) });
  await page.evaluate(() => window.scrollTo(0, 0));
  const auf = await warte(page, () => document.querySelector('.heute').dataset.verdeckt === '0', null, 4000);
  await schlaf(300);
  const nach = await sicht();
  pruefe(auf && nach.wrap === 'visible' && nach.kopf === 'visible' && nach.ziel === 'visible', `${w} ${name}: Blatt zu → Bühne wieder sichtbar (Szene ${nach.wrap}, Kopfzeile ${nach.kopf})`);
  if (vor.leinwand) pruefe(JSON.stringify(vor.leinwand) === JSON.stringify(nach.leinwand) && JSON.stringify(unter.leinwand) === JSON.stringify(vor.leinwand), `${w} ${name}: dieselbe Leinwand in derselben Größe (${JSON.stringify(vor.leinwand)}), kein Neuaufbau`);
  if (BILDER) await page.screenshot({ path: path.join(BILDER, `390_verdeckt-${name}-zu.png`) });
}

async function zweiDTeil() {
  // ---------- Testdaten wie in der Fixture ----------
  const s = await starteInstanz(WEB, 'hq-mitte'); instanzen.push(s);
  for (const g of GROESSEN) {
    const w = g.width;
    console.log(`\n[bild] ${w} × ${g.height}`);
    const { page, ctx, konsole } = await seite(browser, s, g);
    const kern = await kernVon(page);
    const slugs = kern.orbit.projekte.map((p) => p.slug);
    pruefe(slugs.join() === 'alpha,beta,gamma', `${w}: Fixture: alpha, beta, gamma im Orbit (${slugs.join(', ')})`);
    pruefe(await page.evaluate(() => /HQ/.test(document.querySelector('.stage .core').textContent)), `${w}: Kern trägt „HQ“`);
    const orbs = await page.evaluate(() => [...document.querySelectorAll('.stage .orb[data-id]')].map((b) => ({ id: b.dataset.id, ged: b.classList.contains('orb--ged') })));
    pruefe(orbs.length === kern.orbit.projekte.length && orbs.every((o) => slugs.includes(o.id)), `${w}: je Projekt eine Scheibe (${orbs.map((o) => o.id).join(', ')})`);
    pruefe(orbs.find((o) => o.id === 'beta')?.ged === true && orbs.filter((o) => o.ged).length === 1, `${w}: beta gedämpft, sonst keines`);

    if (w < 900) await verdecktPruefen(page, w, '2d');

    console.log(`[hq] ${w}`);
    await page.click('.stage .core');
    if (w >= 900) {
      pruefe(await warte(page, () => !!document.querySelector('.heute[data-layer="next"]')), `${w}: HQ öffnet die Ebene „Als Nächstes“`);
      pruefe(await warte(page, () => document.activeElement?.id === 'lay-next'), `${w}: Fokus auf „Als Nächstes“ (#lay-next)`);
    } else {
      pruefe(await warte(page, () => { const t = document.getElementById('lay-next')?.getBoundingClientRect().top; return t !== undefined && t < 120; }), `${w}: HQ scrollt zu „Als Nächstes“ (oben im Bild)`);
    }

    console.log(`[blatt] ${w}`);
    await page.reload({ waitUntil: 'load' }); await page.waitForSelector('.stage .core');
    await page.click('.stage .orb[data-id="alpha"]');
    pruefe(await warte(page, () => { const b = document.querySelector('.sheet.is-open'); return !!b && /Stand/.test(b.textContent) && /Projektseite öffnen/.test(b.textContent); }), `${w}: alpha öffnet das Projekt-Blatt mit „Stand“ und „Projektseite öffnen“`);
    pruefe(await page.evaluate(() => document.querySelector('.stage .orb[data-id="alpha"]').getAttribute('aria-pressed') === 'true'), `${w}: Scheibe zeigt das offene Blatt an (aria-pressed)`);
    const doppelt = await page.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return ids.filter((id, i) => ids.indexOf(id) !== i); });
    pruefe(doppelt.length === 0, `${w}: keine doppelten IDs (${doppelt.join(', ') || 'keine'})`);

    if (w >= 900) {
      console.log(`[leiste] ${w}`);
      await page.keyboard.press('Escape'); await warte(page, () => !document.querySelector('.sheet.is-open'));
      await page.mouse.click(5, 5); // Fokus aus dem Blatt nehmen
      await page.keyboard.press('p');
      pruefe(await warte(page, () => !!document.querySelector('.heute[data-layer="projekte"]')), `${w}: Taste P öffnet die Ebene „Projekte“`);
      const zeilen = await page.evaluate(() => [...document.querySelectorAll('#lay-projekte .pz')].map((b) => b.querySelector('.pz__n span')?.textContent));
      const soll = PJ.imUhrzeigersinn(kern.orbit.projekte).map((p) => p.name);
      pruefe(JSON.stringify(zeilen) === JSON.stringify(soll), `${w}: Zeilen im Uhrzeigersinn (${zeilen.join(', ')})`);
      const letzte = await page.evaluate(() => { const l = [...document.querySelectorAll('#lay-projekte a, #lay-projekte button')].pop(); return { text: l?.textContent ?? '', href: l?.getAttribute('href') }; });
      pruefe(/Alle Projekte/.test(letzte.text) && letzte.href === '/projekte', `${w}: zuletzt „Alle Projekte“ → /projekte`);
    }
    pruefe(konsole.length === 0, `${w}: Konsole ohne Fehler${konsole.length ? ': ' + konsole.join(' | ') : ''}`);
    await ctx.close();
  }

  // ---------- Register leer ----------
  console.log('\n[leer] Register ohne Projekte');
  const leer = await starteInstanz(WEB, 'hq-mitte-leer', { registerProjekte: [] }); instanzen.push(leer);
  for (const g of GROESSEN) {
    const { page, ctx, konsole } = await seite(browser, leer, g);
    await schlaf(500);
    pruefe(await page.evaluate(() => /HQ/.test(document.querySelector('.stage .core').textContent)), `${g.width}: HQ sichtbar`);
    pruefe(await page.evaluate(() => document.querySelectorAll('.orb').length === 0), `${g.width}: keine Scheibe`);
    pruefe(await page.evaluate(() => /0 im Orbit/.test(document.getElementById('lay-projekte')?.textContent ?? '')), `${g.width}: Leiste „Projekte · 0 im Orbit“`);
    pruefe(konsole.length === 0, `${g.width}: Konsole ohne Fehler${konsole.length ? ': ' + konsole.join(' | ') : ''}`);
    await ctx.close();
  }

  // ---------- Projekt verschwindet nach einem Scan ----------
  console.log('\n[bereinigung] Blatt von gamma offen, gamma fällt aus dem Register');
  const b = await starteInstanz(WEB, 'hq-mitte-scan', { extra: { scan_sekunden: 10 } }); instanzen.push(b);
  {
    const { page, ctx, konsole } = await seite(browser, b, GROESSEN[0]);
    await page.click('.stage .orb[data-id="gamma"]');
    pruefe(await warte(page, () => !!document.querySelector('.sheet.is-open')), 'Blatt von gamma offen');
    const voll = b.register().projekte;
    b.schreibeRegister(voll.filter((p) => p.slug !== 'gamma')); await b.scanne();
    // die Seite holt neue Daten im Takt von scan_sekunden (hier 10 s, die Oberfläche fragt höchstens alle 10 s)
    pruefe(await warte(page, () => !document.querySelector('.orb[data-id="gamma"]'), null, 25000), 'nach dem nächsten Abruf ist gamma aus dem Orbit');
    pruefe(await page.evaluate(() => !document.querySelector('.sheet.is-open') && !document.querySelector('.sheet')), 'Blatt zu');
    pruefe(await page.evaluate(() => document.querySelectorAll('.orb[aria-pressed="true"]').length === 0 && document.querySelector('.heute').dataset.fokus === '0'), 'kein Fokus, keine gedrückte Scheibe');
    // Der Zustand ist wirklich aufgehoben (nicht nur verdeckt): kommt gamma zurück, bleibt das Blatt zu
    b.schreibeRegister(voll); await b.scanne();
    pruefe(await warte(page, () => !!document.querySelector('.orb[data-id="gamma"]'), null, 25000), 'gamma wieder im Orbit');
    pruefe(await page.evaluate(() => !document.querySelector('.sheet')), 'Blatt bleibt zu (Zustand aufgehoben)');
    pruefe(konsole.length === 0, `Konsole ohne Fehler${konsole.length ? ': ' + konsole.join(' | ') : ''}`);
    await ctx.close();
  }
}
// ---------- 3D (Belege-Build): Etiketten, Dichte, HQ-Zeile, Fokus-Ebene, Mini-Karte ----------
async function dreiDTeil() {
  const s = await starteInstanz(WEB3D, 'hq-mitte-3d'); instanzen.push(s);
  const PFAD = '/?tier=niedrig&adapt=0';
  const etikett = (page, id) => page.evaluate((i) => { const e = document.querySelector(`.o3tag--projekt[data-id="${i}"]`); return e && { cls: [...e.classList], zeile: e.querySelector('.o3tag__state')?.textContent ?? '', badge: !!e.querySelector('.o3tag__badge'), name: e.querySelector('.o3tag__name')?.textContent ?? '' }; }, id);
  const klick = (page, sel) => page.evaluate((q) => document.querySelector(q).click(), sel); // ohne Zeigerposition (detail 0): trifft das Etikett, nicht einen Punkt davor
  const imFokus = (page) => page.evaluate(() => document.querySelector('.o3tag--projekt.is-on')?.dataset.id ?? null);

  { // ---- Desktop 1440 × 900 ----
    console.log('\n[3d] 1440 × 900');
    const { page, ctx, konsole } = await oeffne(browser, s, { width: 1440, height: 900, dpr: 1, pfad: PFAD });
    await dreiD(page); await fest(page, 1500);
    const kern = await kernVon(page); const slugs = kern.orbit.projekte.map((p) => p.slug);
    pruefe(await page.evaluate(() => /HQ/.test(document.querySelector('.o3core--hq')?.textContent ?? '')), '1440: HQ-Zeile (.o3core--hq) trägt „HQ“');
    const tags = await page.evaluate(() => [...document.querySelectorAll('.o3tag--projekt[data-id]')].map((e) => e.dataset.id));
    pruefe(tags.length === slugs.length && slugs.every((x) => tags.includes(x)), `1440: je Projekt ein Etikett (${tags.join(', ')})`);
    const a = await etikett(page, 'alpha'), b = await etikett(page, 'beta');
    const la = kern.orbit.projekte.find((p) => p.slug === 'alpha'); // alpha hat Offenes (in der Fixture auch Überfälliges): Zeile „N offen“ bzw. „überfällig“
    pruefe(!!a && la.offen > 0 && a.zeile === PJ.zeile(la) && / offen$|^überfällig$/.test(a.zeile) && !a.badge, `1440: alpha (${la.offen} offen) mit Zeile „${a?.zeile}“ und ohne Zahl-Abzeichen (H1)`);
    pruefe(!!b && b.cls.includes('o3tag--ged') && b.zeile === 'pausiert · 1 offen', `1440: beta gedämpft, Zeile „${b?.zeile}“`);
    // HQ-Kapsel unter den Ringen: Oberkante der Kapsel mindestens 2,2 Perlen-Radien unter der Mitte des HQ
    const hq = await page.evaluate(() => { const c = document.querySelector('.o3core--hq'); const r = parseFloat(c.style.getPropertyValue('--r')); const k = c.getBoundingClientRect(); const l = c.querySelector('.o3core__label').getBoundingClientRect(); return { r, mitte: k.top + k.height / 2, oben: l.top }; });
    pruefe(hq.r > 0 && hq.oben - hq.mitte >= 2.2 * hq.r, `1440: Kapsel „HQ warten auf dich“ unter den Ringen (${Math.round(hq.oben - hq.mitte)} px unter der Mitte, Perle ${hq.r.toFixed(1)} px)`);

    console.log('[3d] Fokus');
    const t0 = Date.now(); await klick(page, '.o3tag--projekt[data-id="alpha"]');
    const stand = await warte(page, () => { const f = document.querySelector('.fokus'); return !!f && /Stand/.test(f.textContent); }, null, 2000);
    pruefe(stand, `1440: Fokus-Ebene mit „Stand“ nach ${Date.now() - t0} ms (höchstens 2 s)`);
    pruefe(await page.evaluate(() => !!document.querySelector('.omini')), '1440: Mini-Karte da');
    const nachbarn = await page.evaluate(() => [...document.querySelectorAll('.o3tag--projekt:not(.is-on)')].map((e) => ({ id: e.dataset.id, z: e.classList.contains('o3tag--z') })));
    pruefe(nachbarn.length === slugs.length - 1 && nachbarn.every((n) => n.z), `1440: Nachbarn nur Marke (o3tag--z: ${nachbarn.map((n) => n.id + (n.z ? '' : ' fehlt')).join(', ')})`);
    await klick(page, '.o3tag--projekt[data-id="alpha"]'); await schlaf(400);
    pruefe(await page.evaluate(() => !!document.querySelector('.fokus') && !document.querySelector('.sheet.is-open')), '1440: zweiter Klick auf alpha: Fokus-Ebene bleibt, kein Blatt');
    const reihe = PJ.imUhrzeigersinn(kern.orbit.projekte).map((p) => p.slug);
    const folge = [await imFokus(page)];
    for (let i = 0; i < reihe.length; i++) { await page.keyboard.press('ArrowRight'); await schlaf(150); folge.push(await imFokus(page)); }
    const soll = [...reihe.slice(reihe.indexOf('alpha')), ...reihe.slice(0, reihe.indexOf('alpha')), 'alpha'];
    pruefe(JSON.stringify(folge) === JSON.stringify(soll), `1440: Pfeil rechts im Uhrzeigersinn (${folge.join(' → ')})`);
    await page.keyboard.press('Escape');
    pruefe(await warte(page, () => !document.querySelector('.fokus') && !document.querySelector('.o3.is-focus'), null, 3000), '1440: Esc zurück zur Übersicht');

    console.log('[3d] HQ');
    await klick(page, '.o3core--hq');
    pruefe(await warte(page, () => !!document.querySelector('.heute[data-layer="next"]')), '1440: HQ öffnet die Ebene „Als Nächstes“');
    pruefe(konsole.length === 0, `1440: Konsole ohne Fehler${konsole.length ? ': ' + konsole.join(' | ') : ''}`);
    await ctx.close();
  }

  { // ---- Handy 390 × 844 ----
    console.log('\n[3d] 390 × 844');
    const { page, ctx, konsole } = await oeffne(browser, s, { width: 390, height: 844, dpr: 2, pfad: PFAD });
    await dreiD(page); await fest(page, 1500);
    const MESSE = `(() => { const q = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
      const sichtbar = (e) => { const c = getComputedStyle(e); return c.display !== 'none' && c.visibility !== 'hidden' && e.getClientRects().length > 0; };
      const hind = {}; for (const [name, sel] of [['kopf-titel', '.kopf__titel'], ['kopf-aktion', '.kopf__aktion'], ['griff', '.griff'], ['suche', '.dock__search'], ['navigation', '.nav']]) { const e = document.querySelector(sel); if (e && sichtbar(e)) hind[name] = q(e); }
      const et = {}; for (const e of document.querySelectorAll('.o3tag--projekt')) et[e.dataset.id] = q(e.querySelector('.o3tag__pill'));
      return { hind, et, breite: innerWidth }; })()`;
    const schneidet = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
    const koll = []; let lagen = 0;
    for (let i = 0; i <= 10; i++) {
      const yaw = -1.1 + 2.2 * i / 10;
      const m = await page.evaluate(`(() => { const o = window.__orbit; o.takt(true); o.yaw = ${yaw.toFixed(3)}; o.yawV = 0; o.lastInput = o.t; o.advance(100); o.advance(100); o.advance(100); return ${MESSE}; })()`);
      for (const [id, k] of Object.entries(m.et)) { lagen++; if (k[0] < 0 || k[2] > m.breite) koll.push(`${id} seitlich`); for (const [n, h] of Object.entries(m.hind)) if (schneidet(k, h)) koll.push(`${id}/${n}`); }
    }
    pruefe(lagen > 0 && koll.length === 0, `390: Etiketten im freien Bereich in ${lagen} Lagen${koll.length ? ' – ' + koll.slice(0, 6).join(', ') : ''}`);
    pruefe(await page.evaluate(() => !!document.querySelector('.griff')), '390: Griff „Lage und Inbox“ da (H2)');
    await verdecktPruefen(page, 390, '3d');
    await page.evaluate(() => window.__orbit.takt(false));
    await klick(page, '.o3tag--projekt[data-id="alpha"]');
    pruefe(await warte(page, () => !!document.querySelector('.fokus') || document.querySelector('.o3tag--projekt[data-id="alpha"]')?.classList.contains('is-on'), null, 4000), '390: erstes Tippen fliegt zu alpha');
    pruefe(await page.evaluate(() => !document.querySelector('.sheet.is-open')), '390: nach dem ersten Tippen noch kein Blatt');
    await klick(page, '.o3tag--projekt[data-id="alpha"]');
    pruefe(await warte(page, () => !!document.querySelector('.sheet.is-open'), null, 4000), '390: zweites Tippen auf alpha öffnet das Projekt-Blatt');
    pruefe(konsole.length === 0, `390: Konsole ohne Fehler${konsole.length ? ': ' + konsole.join(' | ') : ''}`);
    await ctx.close();
  }
}

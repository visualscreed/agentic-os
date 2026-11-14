#!/usr/bin/env node
// Prüfung der Hülle D1j („HQ in der Mitte, Projekte im Orbit“) im echten Browser, 2D-Fassung. Nicht Teil von `npm test`.
// Läuft gegen den normalen Build (npm run build → web/dist) mit den Testdaten aus tests/fixture.mjs (Projekte alpha, beta, gamma;
// beta ist pausiert mit einer offenen Freigabe, also gedämpft). Der Orbit bleibt 2D, weil die Seite mit reduzierter Bewegung läuft
// (wie die Einstellung „System“ eines Geräts). Browser und Instanz: tests/pw-hilfen.mjs (Playwright aus PW_DIR, Standard .tmp/pw).
//
// Aufruf:  node tests/hq-mitte-browser.mjs [--web <dist>]
//
// Teile:
//   bild        390 × 844 und 1440 × 900: HQ-Kern mit „HQ“, je Projekt im Orbit genau eine Scheibe, gedämpfte Projekte erkennbar.
//   hq          Antippen des HQ: Desktop öffnet die Ebene „Als Nächstes“ und setzt den Fokus darauf, Handy scrollt zu „Als Nächstes“.
//   blatt       Antippen eines Projekts öffnet das Projekt-Blatt mit dem Projektinhalt (Abschnitt „Stand“) und „Projektseite öffnen“.
//   leiste      Taste P (Desktop): Ebene „Projekte“, Zeilen im Uhrzeigersinn wie im Bild, zuletzt „Alle Projekte“.
//   leer        Register ohne Projekte: HQ allein, keine Scheibe, „0 im Orbit“, keine Fehler in der Konsole.
//   bereinigung Projekt verschwindet nach einem Scan: das offene Blatt schließt, es bleibt kein Fokus zurück.
// Das Skript startet Instanz und Browser selbst und beendet beide am Ende (auch bei einem Fehler).
import path from 'node:path';
import { REPO } from './hilfen.mjs';
import { starteInstanz, starteBrowser, oeffne, schlaf } from './pw-hilfen.mjs';

const PJ = await import('../web/src/data/projekte.ts');
const arg = (name, std) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : std; };
const WEB = path.resolve(arg('web', path.join(REPO, 'web/dist')));
const GROESSEN = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];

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
} catch (e) {
  fehler.push('Abbruch: ' + (e?.stack || e));
  console.log('  ✖ Abbruch: ' + (e?.message || e));
} finally {
  await browser.close();
  for (const s of instanzen) await s.stopp();
}
console.log(`\n${fehler.length} Abweichungen`);
process.exit(fehler.length ? 1 : 0);

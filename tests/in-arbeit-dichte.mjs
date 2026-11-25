#!/usr/bin/env node
// Design-Review 0.5.0, Befund 1: Überdeckt ein Zahl-Abzeichen die HQ-Kapsel mit Segment „in Arbeit“ (Desktop 3D, 8/10/15/20 Projekte)?
// Nicht Teil von `npm test`. Lage: 6 Läufe (erste sechs Projekte des Registers, HQ-Marken) und das HQ arbeitet, mit Offenem aus den Testdaten.
// Misst je Menge die Rechtecke aller sichtbaren `.o3tag__badge` gegen `.o3hq` und legt bei 15 ein Bild ab.
//
// Aufruf:  ORBIT_PRUEF=1 npm --prefix web run build
//          PW_DIR=$PWD/.tmp/pw node tests/in-arbeit-dichte.mjs docs/belege/2026-11-25-in-arbeit [--mengen 8,10,15,20] [--breite 1440]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO } from './hilfen.mjs';
import { starteInstanz, oeffne, dreiD, fest } from './pw-hilfen.mjs';

const arg = (name, std) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : std; };
const ORDNER = path.resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(REPO, 'docs/belege/2026-11-25-in-arbeit'));
const WEB3D = path.join(REPO, '.tmp/dist-pruef');
const MENGEN = arg('mengen', '8,10,15,20').split(',').map(Number);
const BREITE = Number(arg('breite', '1440'));
const BILD_BEI = Number(arg('bild', '15'));
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(path.resolve(process.env.PW_DIR || '.tmp/pw'), 'browsers');
const pw = createRequire(path.join(path.resolve(process.env.PW_DIR || '.tmp/pw'), 'package.json'))('playwright');
const CHROME = process.env.CHROME_PATH || path.join(process.env.HOME, '.hermes/tools/chromium-1208/chrome-linux/chrome');
const browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-compositing', '--force-color-profile=srgb', '--hide-scrollbars'] });
const ergebnis = {};
const iso = (min) => new Date(Date.now() - min * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');

try {
  for (const n of MENGEN) {
    const s = await starteInstanz(WEB3D, `dichte-${n}`, { schreiben: true, projekte: n });
    try {
      const SESS = path.join(s.heim, '.claude/sessions');
      const chats = new Map();
      for (const d of fs.readdirSync(SESS).filter((x) => /^\d+\.json$/.test(x))) { const e = JSON.parse(fs.readFileSync(path.join(SESS, d), 'utf8')); chats.set(/^rc-([^:]+)/.exec(e.tmux)[1], { d: path.join(SESS, d), e }); }
      const hq = chats.get('hq');
      fs.writeFileSync(hq.d, JSON.stringify({ ...hq.e, status: 'busy', statusUpdatedAt: Date.now() - 120000 }));
      const o = path.join(s.heim, 'hq/laeufe'); fs.mkdirSync(o, { recursive: true, mode: 0o700 });
      s.register().projekte.slice(0, 6).forEach((p, i) => fs.writeFileSync(path.join(o, `20261125-0900${String(i).padStart(2, '0')}_${p.slug}_designer_${String(i).padStart(6, 'a')}.json`),
        JSON.stringify({ schema: 1, projekt: p.slug, rolle: 'designer', start: iso(10 + i), ende: null, pid: hq.e.pid, procStart: String(hq.e.procStart) })));
      await s.scanne();
      const q = await oeffne(browser, s, { width: BREITE, height: 900, dpr: 1, pfad: '/?tier=mittel&adapt=0' });
      await q.page.waitForFunction(() => document.querySelector('#root')?.children.length > 0, null, { timeout: 30000 });
      await dreiD(q.page); await fest(q.page, 4000); await new Promise((r) => setTimeout(r, 800));
      const m = await q.page.evaluate(() => {
        const sicht = (x) => x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden';
        const k = document.querySelector('.o3hq'); const kr = k.getBoundingClientRect();
        const ueber = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
        const badges = [...document.querySelectorAll('.o3tag__badge')].filter(sicht).map((b) => ({ id: b.closest('.o3tag')?.dataset.id, r: b.getBoundingClientRect() }));
        return {
          segment: document.querySelector('.o3hq__lauf')?.textContent.trim() ?? null,
          sr: document.querySelector('.o3core--hq .sr-only')?.textContent.trim() ?? null,
          kapsel: { links: Math.round(kr.left), rechts: Math.round(kr.right), oben: Math.round(kr.top), unten: Math.round(kr.bottom) },
          ueberdeckt: badges.filter((b) => ueber(b.r, kr)).map((b) => b.id),
          details: badges.filter((b) => ueber(b.r, kr)).map((b) => { const t = document.querySelector(`.o3tag[data-id="${b.id}"]`); const hr = t.querySelector('.o3tag__hit').getBoundingClientRect(); return { klasse: t.className, abz: [Math.round(b.r.left), Math.round(b.r.right), Math.round(b.r.top)], hit: [Math.round(hr.left), Math.round(hr.right)] }; }),
        };
      });
      ergebnis[n] = m;
      console.log(`${n} Projekte: Segment „${m.segment}“, Kapsel ${m.kapsel.links}–${m.kapsel.rechts}, Abzeichen über der Kapsel: ${m.ueberdeckt.length ? m.ueberdeckt.join(', ') + ' ' + JSON.stringify(m.details) : 'keins'}`);
      if (n === BILD_BEI) await q.page.screenshot({ path: path.join(ORDNER, `${BREITE}_dichte-${n}.png`), timeout: 180000 });
      await q.ctx.close();
    } finally { await s.stopp(); }
  }
} finally {
  fs.writeFileSync(path.join(ORDNER, 'dichte.json'), JSON.stringify(ergebnis, null, 1));
  await browser.close();
}

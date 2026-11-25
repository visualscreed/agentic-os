#!/usr/bin/env node
// Design-Review 0.5.0, Befund 2: Ende eines Laufs (2D). Misst je Bild die Deckkraft des Lauf-Rings ab dem Abruf, der `laeuft: false`
// bringt, bis der Ring aus dem DOM ist. Soll: letzte gemessene Deckkraft ≈ 0 (nicht 0,13 wie vor dem Fix). Nicht Teil von `npm test`.
// Aufruf:  npm run build && PW_DIR=$PWD/.tmp/pw node tests/in-arbeit-uebergang.mjs [<ausgabe.json>]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO } from './hilfen.mjs';
import { starteInstanz, oeffne } from './pw-hilfen.mjs';

const AUS = process.argv[2] ? path.resolve(process.argv[2]) : null;
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(path.resolve(process.env.PW_DIR || '.tmp/pw'), 'browsers');
const pw = createRequire(path.join(path.resolve(process.env.PW_DIR || '.tmp/pw'), 'package.json'))('playwright');
const CHROME = process.env.CHROME_PATH || path.join(process.env.HOME, '.hermes/tools/chromium-1208/chrome-linux/chrome');
const browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const s = await starteInstanz(path.join(REPO, 'web/dist'), 'uebergang', { schreiben: true, projekte: 5, extra: { scan_sekunden: 5 } });
try {
  const SESS = path.join(s.heim, '.claude/sessions');
  const hq = fs.readdirSync(SESS).filter((x) => /^\d+\.json$/.test(x)).map((d) => JSON.parse(fs.readFileSync(path.join(SESS, d), 'utf8'))).find((e) => e.tmux.startsWith('rc-hq'));
  const o = path.join(s.heim, 'hq/laeufe'); fs.mkdirSync(o, { recursive: true, mode: 0o700 });
  const marke = path.join(o, '20261125-090000_gamma_designer_aaaaaa.json');
  fs.writeFileSync(marke, JSON.stringify({ schema: 1, projekt: 'gamma', rolle: 'designer', start: new Date(Date.now() - 60000).toISOString().replace(/\.\d{3}Z$/, 'Z'), ende: null, pid: hq.pid, procStart: String(hq.procStart) }));
  await s.scanne();
  const q = await oeffne(browser, s, { width: 1440, height: 900, dpr: 1 });
  await q.page.waitForSelector('.orb[data-id="gamma"] .lauf-ring', { timeout: 30000 });
  // Messung im Browser: je Bild Deckkraft des Rings (berechnet), bis er weg ist
  await q.page.evaluate(() => {
    window.__mess = [];
    const schritt = () => {
      const r = document.querySelector('.orb[data-id="gamma"] .lauf-ring');
      window.__mess.push(r ? { t: performance.now(), op: Number(getComputedStyle(r).opacity), weg: r.classList.contains('is-weg') } : { t: performance.now(), op: null });
      if (r || window.__mess.filter((m) => m.op === null).length < 3) requestAnimationFrame(schritt);
    };
    requestAnimationFrame(schritt);
  });
  fs.rmSync(marke); await s.scanne();
  await q.page.waitForFunction(() => !document.querySelector('.orb[data-id="gamma"] .lauf-ring'), null, { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 300));
  const mess = await q.page.evaluate(() => window.__mess);
  const ab = mess.findIndex((m) => m.weg);
  const weg = mess.slice(ab).filter((m) => m.op !== null);
  const ergebnis = { bilder: weg.length, dauerMs: Math.round(weg.at(-1).t - weg[0].t), letzteDeckkraft: weg.at(-1).op, verlauf: weg.map((m) => Math.round(m.op * 100) / 100) };
  console.log(`Ende eines Laufs: ${ergebnis.bilder} Bilder, ${ergebnis.dauerMs} ms, letzte Deckkraft vor dem Entfernen ${ergebnis.letzteDeckkraft.toFixed(3)}`);
  if (AUS) fs.writeFileSync(AUS, JSON.stringify(ergebnis, null, 1));
  await q.ctx.close();
} finally { await browser.close(); await s.stopp(); }

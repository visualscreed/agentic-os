#!/usr/bin/env node
// Browser-Belege Release 0.5.0 „in Arbeit“ (D1l, design-v12/SPEC.md §10, §13), nicht Teil von `npm test`.
// Bilder `<ordner>/<breite>_<zustand>[-hell].png`, 390 (dpr 2, als iPhone) und 1440, Dunkel und Hell, dazu `pruefung.json` mit den
// Prüfwerten aus dem DOM (Texte, Klassen, Felder der Antwort).
//
// Alles läuft über echte Server-Wege: schreibende Instanz (Tailscale) und lesende Instanz (wie Cloudflare: ohne Schreiben) auf demselben
// Wegwerf-Home unter .tmp/ (tests/pw-hilfen.mjs). Für hq und jedes Projekt läuft ein Hilfsprozess unter „tmux -L rc-<slug>“ mit Eintrag
// im Test-Register <heim>/.claude/sessions (Q1); Laufmarken liegen in <heim>/hq/laeufe mit pid/procStart dieser Hilfsprozesse (Q2).
// Testnamen aus tests/belege-namen.json. Nie ~/.claude, nie ~/hq.
//
// Aufruf:  npm run build && ORBIT_PRUEF=1 npm --prefix web run build
//          PW_DIR=$PWD/.tmp/pw CHROME_PATH=<chromium> node tests/in-arbeit-belege.mjs docs/belege/2026-11-25-in-arbeit [--nur a,b]
//               [--breiten 390,1440] [--stimmung dunkel|hell] [--weiter]
//   --weiter: vorhandene Bilder überspringen (nach einem Abbruch), Prüfwerte werden ergänzt
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO } from './hilfen.mjs';
import { phase2Eintrag } from './fixture.mjs';
import { starteInstanz, oeffne, dreiD, fest, schlaf } from './pw-hilfen.mjs';

const arg = (name, std) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : std; };
const ORDNER = path.resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(REPO, 'docs/belege/2026-11-25-in-arbeit'));
const WEB = path.join(REPO, 'web/dist');
const WEB3D = path.join(REPO, '.tmp/dist-pruef');
const NUR = (arg('nur', '') || '').split(',').filter(Boolean);
const BREITEN = [[390, 844], [1440, 900]].filter(([w]) => !arg('breiten') || arg('breiten').split(',').includes(String(w)));
const STIMMUNGEN = [false, true].filter((h) => !arg('stimmung') || (arg('stimmung') === 'hell') === h);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const NAMEN = JSON.parse(fs.readFileSync(path.join(REPO, 'tests/belege-namen.json'), 'utf8')).projekte.slice(0, 5).map(({ name, status, farbe, zeichen }) => ({ name, status, farbe, zeichen }));
const AGENTEN = [{ id: 'hq', name: 'HQ', rolle: 'Hauptagent', kuerzel: 'H' }, { id: 'designer', name: 'Designer', rolle: 'Entwurf', kuerzel: 'D' },
  { id: 'researcher', name: 'Researcher', rolle: 'Recherche', kuerzel: 'R' }, { id: 'librarian', name: 'Librarian', rolle: 'Gedächtnis', kuerzel: 'L' }];
for (const w of [WEB, WEB3D]) if (!fs.existsSync(path.join(w, 'index.html'))) { console.error('Build fehlt: ' + w); process.exit(2); }
fs.mkdirSync(ORDNER, { recursive: true });

// ───────────── Instanzen ─────────────
const s = await starteInstanz(WEB3D, 'in-arbeit', { schreiben: true, projekte: 5, namen: NAMEN, extra: { agenten: AGENTEN } });
const s2 = await starteInstanz(WEB, 'in-arbeit-2d', { schreiben: true, heimVon: s, zustandName: 'zwei', extra: { agenten: AGENTEN } });
const L = await starteInstanz(WEB3D, 'in-arbeit-lesend', { heimVon: s, zustandName: 'lesend', extra: { agenten: AGENTEN, tailnet_url: 'https://cockpit.tailnet.example' } });
const instanzen = [s, s2, L];
const heim = s.heim;

// Inbox: Grundstand ohne Offenes (Dateien beiseite), für „offen“ zurück plus eine Frage an Kieselwerk
const INBOX = path.join(heim, 'hq/inbox'); const BEISEITE = path.join(heim, 'inbox-beiseite');
fs.mkdirSync(BEISEITE, { recursive: true });
for (const n of ['20261112-090000_alpha_kaputt.json', '20261112-090001_alpha_geheim.json']) fs.rmSync(path.join(INBOX, n), { force: true });
const offenWeg = () => { for (const n of fs.readdirSync(INBOX).filter((x) => x.endsWith('.json'))) fs.renameSync(path.join(INBOX, n), path.join(BEISEITE, n)); };
const offenDa = () => { for (const n of fs.readdirSync(BEISEITE)) fs.renameSync(path.join(BEISEITE, n), path.join(INBOX, n)); };
phase2Eintrag(heim, 'startseite');
offenWeg();

// Sitzungen (Q1) und Laufmarken (Q2)
const SESS = path.join(heim, '.claude/sessions');
const chats = new Map();
for (const n of fs.readdirSync(SESS).filter((x) => /^\d+\.json$/.test(x))) {
  const e = JSON.parse(fs.readFileSync(path.join(SESS, n), 'utf8'));
  chats.set(/^rc-([^:]+)/.exec(e.tmux)[1], { datei: path.join(SESS, n), e });
}
const LAEUFE = path.join(heim, 'hq/laeufe');
const iso = (min) => new Date(Date.now() - min * 60000).toISOString().replace(/\.\d{3}Z$/, 'Z');
function setze({ busy = {}, marken = [] }) {
  for (const [slug, c] of chats) {
    const b = busy[slug];
    fs.writeFileSync(c.datei, JSON.stringify({ ...c.e, status: b === undefined ? 'idle' : 'busy', statusUpdatedAt: Date.now() - (b ?? 30) * 60000 }));
  }
  fs.rmSync(LAEUFE, { recursive: true, force: true }); fs.mkdirSync(LAEUFE, { recursive: true, mode: 0o700 });
  marken.forEach(([projekt, rolle, von, min], i) => {
    const c = chats.get(von === 'hq' ? 'hq' : projekt).e;
    fs.writeFileSync(path.join(LAEUFE, `20261125-0900${String(i).padStart(2, '0')}_${projekt}_${rolle}_${String(i).padStart(6, 'a')}.json`),
      JSON.stringify({ schema: 1, projekt, rolle, start: iso(min), ende: null, pid: c.pid, procStart: String(c.procStart) }), { mode: 0o600 });
  });
}
// alpha = Nordlicht Studio, beta = Bergpfad Reisen (pausiert), gamma = Kieselwerk, delta = Testkontor, epsilon = Hofladen Sonnberg
const MEHRERE = { busy: { gamma: 3 }, marken: [['gamma', 'designer', 'hq', 14], ['delta', 'coder', 'reiter', 22], ['delta', 'librarian', 'reiter', 2], ['beta', 'researcher', 'hq', 65]] };
const ZUSTAENDE = {
  'nichts-laeuft': { lage: { busy: {}, marken: [] } },
  eins: { lage: { busy: {}, marken: [['gamma', 'designer', 'hq', 14]] } },
  mehrere: { lage: MEHRERE },
  'hq-arbeitet': { lage: { busy: { hq: 2 }, marken: [] } },
  'offen-und-laeuft': { lage: MEHRERE, offen: true },
  detail: { lage: MEHRERE, projekt: 'gamma' },
  'detail-pausiert': { lage: MEHRERE, projekt: 'beta' },
  'als-naechstes': { lage: { ...MEHRERE, busy: { ...MEHRERE.busy, hq: 2 } }, naechstes: true },
  cloudflare: { lage: MEHRERE, inst: L },
  'cloudflare-detail': { lage: MEHRERE, inst: L, projekt: 'gamma' },
  'cloudflare-als-naechstes': { lage: { ...MEHRERE, busy: { ...MEHRERE.busy, hq: 2 } }, inst: L, naechstes: true },
  '2d-mehrere': { lage: MEHRERE, inst: s2, zwei: true },
  '2d-hq-arbeitet': { lage: { busy: { hq: 2 }, marken: [] }, inst: s2, zwei: true },
  '2d-offen-und-laeuft': { lage: MEHRERE, offen: true, inst: s2, zwei: true },
  ruhefassung: { lage: MEHRERE, inst: s2, zwei: true, ruhig: true },
};

// ───────────── Browser ─────────────
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(path.resolve(process.env.PW_DIR || '.tmp/pw'), 'browsers');
const pw = createRequire(path.join(path.resolve(process.env.PW_DIR || '.tmp/pw'), 'package.json'))('playwright');
const CHROME = process.env.CHROME_PATH || path.join(process.env.HOME, '.hermes/tools/chromium-1208/chrome-linux/chrome');
const browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-compositing', '--force-color-profile=srgb', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });

const WEITER = process.argv.includes('--weiter');
const PRUEF_DATEI = path.join(ORDNER, 'pruefung.json');
const pruef = WEITER && fs.existsSync(PRUEF_DATEI) ? JSON.parse(fs.readFileSync(PRUEF_DATEI, 'utf8')) : {};
const kern = async (inst) => (await fetch(inst.origin.replace('localhost', '127.0.0.1') + '/api/kern', { headers: inst.kopf })).json();

async function aufnahme(name, z, v) {
  if (WEITER && fs.existsSync(path.join(ORDNER, `${v.w}_${name}${v.hell ? '-hell' : ''}.png`))) return;
  const inst = z.inst || s;
  const drei = !z.zwei;
  const q = await oeffne(browser, inst, { width: v.w, height: v.h, dpr: v.breit ? 1 : 2, hell: v.hell, ruhig: Boolean(z.ruhig), pfad: drei ? '/?tier=mittel&adapt=0' : '/', ...(v.breit ? {} : { ua: IPHONE }) });
  const { page } = q;
  await page.waitForFunction(() => document.querySelector('#root')?.children.length > 0 && !document.querySelector('.laden, .skeleton'), null, { timeout: 30000 }).catch(() => {});
  if (drei) { await dreiD(page); await fest(page, 4000); } else await schlaf(1200);
  if (z.projekt) {
    if (!drei) { await page.click(`.orb[data-id="${z.projekt}"]`); await page.waitForSelector('.sheet.is-open .sheet__body', { timeout: 8000 }); await schlaf(600); }
    else {
      const da = await page.evaluate((sl) => [...document.querySelectorAll('.o3tag')].map((x) => x.dataset.id + ':' + x.getClientRects().length).join(' ') + ' | ' + sl, z.projekt);
      console.log('    Etiketten: ' + da);
      await page.locator(`.o3tag[data-id="${z.projekt}"]`).first().click({ force: true, timeout: 60000 }); await schlaf(300); await fest(page, 3000);
      if (!v.breit) { await page.click(`.o3tag[data-id="${z.projekt}"]`); await page.waitForSelector('.sheet.is-open .sheet__body', { timeout: 8000 }); }
      await schlaf(800);
    }
    await page.evaluate(() => { const e = [...document.querySelectorAll('.laufl, .lauf-chip')].filter((x) => x.getClientRects().length).pop(); e?.scrollIntoView({ block: 'center' }); });
    await schlaf(300);
  }
  if (z.naechstes) {
    if (v.breit) { await page.keyboard.press('n'); await page.waitForSelector('.heute[data-layer="next"]', { timeout: 5000 }).catch(() => {}); await schlaf(700); }
    else { await page.evaluate(() => document.getElementById('lay-next')?.scrollIntoView({ block: 'start' })); await schlaf(500); }
    await page.evaluate(() => { const e = [...document.querySelectorAll('.inarb, [aria-labelledby*="inarb"], .unterw')].filter((x) => x.getClientRects().length).pop(); e?.scrollIntoView({ block: 'center' }); });
    await schlaf(400);
  }
  const datei = path.join(ORDNER, `${v.w}_${name}${v.hell ? '-hell' : ''}.png`);
  await page.screenshot({ path: datei, timeout: 180000 });
  // Prüfwerte aus dem DOM (nur sichtbare Elemente)
  const dom = await page.evaluate(() => {
    const sicht = (sel) => [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length && getComputedStyle(x).display !== 'none' && getComputedStyle(x).visibility !== 'hidden');
    const txt = (sel) => sicht(sel).map((x) => x.textContent.replace(/\s+/g, ' ').trim());
    return {
      hqZeile: txt('.o3hq__l, .core__lauf').slice(0, 3),
      segment: txt('.o3hq__lauf, .core__lauf'),
      ringe2d: sicht('.lauf-ring').length,
      etikettInArbeit: txt('.o3tag--laeuft .o3tag__state, .orb--laeuft .orb__state, .orb--laeuft .orb__z'),
      chip: txt('.lauf-chip'),
      abschnitt: txt('.laufl__z'),
      liste: txt('.unterw__z').filter((t) => /in Arbeit|vom HQ|vom Reiter|Reiter arbeitet|weiterer/.test(t)),
      srKern: txt('.o3core--hq .sr-only, .core .sr-only').slice(0, 1),
      srEtiketten: [...document.querySelectorAll('.o3tag--laeuft .sr-only, .orb--laeuft .sr-only')].map((x) => x.textContent.trim()).slice(0, 3),
      reduziert: matchMedia('(prefers-reduced-motion: reduce)').matches,
      umlauf: (() => { const k = document.querySelector('.lauf-ring__k'); return k ? getComputedStyle(k).animationName + ' ' + getComputedStyle(k).animationDuration : null; })(),
    };
  });
  pruef[`${v.w}_${name}${v.hell ? '-hell' : ''}`] = { ...dom, konsole: q.konsole };
  await q.ctx.close();
  console.log(`  ${path.relative(REPO, datei)}  segment=${JSON.stringify(dom.segment)} chip=${dom.chip.length} zeilen=${dom.abschnitt.length}`);
}

try {
  for (const [name, z] of Object.entries(ZUSTAENDE)) {
    if (NUR.length && !NUR.includes(name)) continue;
    setze(z.lage);
    if (z.offen) offenDa(); else offenWeg();
    for (const i of instanzen) await i.scanne();
    const k = await kern(z.inst || s);
    pruef[`api_${name}`] = { hq: k.orbit.hq, projekte: k.orbit.projekte.map((p) => ({ slug: p.slug, laeuft: p.laeuft, laeufe: p.laeufe, gedaempft: p.gedaempft })) };
    for (const hell of STIMMUNGEN) for (const [w, h] of BREITEN) await aufnahme(name, z, { w, h, hell, breit: w >= 900 });
  }
} finally {
  fs.writeFileSync(PRUEF_DATEI, JSON.stringify(pruef, null, 1));
  await browser.close();
  for (const i of [...instanzen].reverse()) await i.stopp();
}

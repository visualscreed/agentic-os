// Index im Speicher: alle Quellen werden regelmäßig gelesen (Standard 30 s) und zu einem Stand zusammengesetzt.
// Kein fs.watch. Fällt eine Quelle aus, bleibt der Rest stehen und die Quelle trägt einen Hinweis (Kriterium E9).
import fs from 'node:fs';
import path from 'node:path';
import { ladeRegister, projektOeffentlich } from './quellen/register.mjs';
import * as gitQuelle from './quellen/git.mjs';
import * as dateienQuelle from './quellen/dateien.mjs';
import * as hindsightQuelle from './quellen/hindsight.mjs';
import * as skillsQuelle from './quellen/skills.mjs';
import * as inboxQuelle from './quellen/inbox.mjs';
import { mitZeitlimit } from './quellen/hilfen.mjs';
import { orbitObjekte, agentenLage, ORBIT_TAGE } from './orbit.mjs';
import { projektLage } from './projekte.mjs';
import { urheberName } from './urheber.mjs';
import { baueSuchIndex } from './suche.mjs';
import { ohneFalscheFreigabe } from './schreiben/kern.mjs';
import { pruefSchluessel } from './auth/ticket.mjs';
import { leseSitzungen } from './schreiben/sitzungen.mjs';
import { erlaubteSitzungen, leseLaufmarken, inArbeit } from './laeufe.mjs';

const QUELLEN = [
  { id: 'git', label: 'Git', modul: gitQuelle, ms: 12000, leer: { commits: {}, worktrees: [] } },
  { id: 'dateien', label: 'Dateien', modul: dateienQuelle, ms: 20000, leer: { artefakte: [], dateien: new Map(), proPfad: new Map(), erkanntResearch: [] } },
  { id: 'hindsight', label: 'Hindsight', modul: hindsightQuelle, ms: 6000, leer: null },
  { id: 'skills', label: 'Skills', modul: skillsQuelle, ms: 10000, leer: { skills: [], intern: new Map() } },
  { id: 'inbox', label: 'Inbox', modul: inboxQuelle, ms: 5000, leer: { eintraege: [], fehler: [], pruefwerte: new Map() } },
];

/**
 * „in Arbeit“ (0.5.0): Sitzungsregister (Q1) und Laufmarken in <hq_ordner>/laeufe (Q2), beide mit Herkunft (server/laeufe.mjs).
 * Fehler → nichts läuft (nie ein Ausfall des Scans).
 */
function standardArbeit({ config, pfade, slugs, jetzt }) {
  try {
    const sitzungen = erlaubteSitzungen(leseSitzungen(config.home), { home: config.home, ortGesperrt: (o) => pfade.istGesperrt(o) });
    const marken = leseLaufmarken(path.join(config.schreiben.hq_ordner, 'laeufe'), { sitzungen, slugs, jetzt });
    return inArbeit({ sitzungen, marken, slugs, jetzt });
  } catch { return inArbeit({ sitzungen: [], marken: [], slugs, jetzt }); }
}

export function erstelleIndex({ config, pfade, text, zustand, log, abruf, uhr = () => Date.now(), arbeit: leseArbeit = standardArbeit }) {
  let stand = null;
  let laeuft = null;
  let generation = 0;
  const schluessel = zustand.instanzSchluessel();

  async function scanne() {
    const t0 = uhr();
    const register = ladeRegister({ config, pfade, text });
    const ctx = { config, pfade, text, zustand, log, register, schluessel, jetzt: t0, abruf };
    const ergebnis = {};
    await Promise.all(QUELLEN.map(async (q) => {
      const start = Date.now();
      try {
        ergebnis[q.id] = await mitZeitlimit(q.modul.scan(ctx), q.ms, q.id);
      } catch (err) {
        log.warn('quelle_ausfall', { quelle: q.id, grund: err.code || err.name });
        ergebnis[q.id] = { ok: false, detail: err.code === 'ZEITLIMIT' ? 'Zeitlimit überschritten' : 'nicht lesbar', daten: null };
      }
      ergebnis[q.id].ms = Date.now() - start;
    }));

    const git = ergebnis.git.daten || QUELLEN[0].leer;
    const dat = ergebnis.dateien.daten || QUELLEN[1].leer;
    const hs = ergebnis.hindsight.daten || { stand: Object.fromEntries(register.projekte.map((p) => [p.slug, { status: 'ausfall' }])) };
    const sk = ergebnis.skills.daten || QUELLEN[3].leer;
    const ib = ergebnis.inbox.daten || QUELLEN[4].leer;

    // Inbox-Anhänge auf Dateien des Index abbilden (nur dann anzeigbar). Eine Ticket-Freigabe ohne gültige
    // Passkey-Unterschrift zählt nicht: Der Eintrag bleibt für Liste, Zähler und Agenten-Lage offen (server/schreiben/kern.mjs).
    const passkeySchluessel = pruefSchluessel(config, zustand);
    const inbox = ib.eintraege.map((e) => {
      const { anhaenge_roh, ...rest } = ohneFalscheFreigabe(e, passkeySchluessel);
      const anhaenge = (anhaenge_roh || []).map((p) => {
        const abs = path.resolve(config.expandiere(p));
        const id = dat.proPfad.get(abs) || null;
        const d = id ? dat.dateien.get(id) : null;
        return { name: text.rein(path.basename(p)), datei: id, artefakt: d ? d.artefakt : null, art: d ? d.art : null, bytes: d ? d.bytes : null };
      });
      return { ...rest, anhaenge };
    });

    // Neu erkannt, nicht im Register: nur Name und Datum, nie Inhalte
    const erkannt = [...dat.erkanntResearch];
    if (config.projekte_ordner) {
      const wurzel = pfade.pruefeWurzel(config.projekte_ordner);
      const bekannt = new Set([...register.projekte.map((p) => p.repoAbs).filter(Boolean), ...git.worktrees]);
      let eintraege = [];
      try { if (wurzel) eintraege = await fs.promises.readdir(wurzel, { withFileTypes: true }); } catch { /* fehlt */ }
      for (const d of eintraege) {
        if (!d.isDirectory() || d.name.startsWith('.') || text.hatSperrwort(d.name)) continue;
        const abs = path.join(wurzel, d.name);
        if (bekannt.has(abs) || pfade.istGesperrt(abs)) continue;
        try {
          if (!(await fs.promises.lstat(path.join(abs, '.git'))).isDirectory()) continue; // Worktrees haben eine .git-Datei
          erkannt.push({ name: text.rein(d.name), art: 'projekt', zeit: new Date((await fs.promises.stat(abs)).mtimeMs).toISOString() });
        } catch { /* kein Git: keine Meldung */ }
      }
    }
    const neuGrenze = t0 - 14 * 86400000;
    const erkanntNeu = erkannt.filter((e) => Date.parse(e.zeit) >= neuGrenze).sort((a, b) => b.zeit.localeCompare(a.zeit)).slice(0, 30);

    const quellen = [
      { id: 'register', label: 'Projekt-Register', ok: register.ok, detail: register.detail, ...(register.hinweise.length ? { hinweis: text.rein(register.hinweise.slice(0, 2).join('; ')) } : {}) },
      ...QUELLEN.map((q) => ({ id: q.id, label: q.label, ok: ergebnis[q.id].ok, detail: text.rein(ergebnis[q.id].detail || ''), ...(ergebnis[q.id].hinweis ? { hinweis: ergebnis[q.id].hinweis } : {}), ms: ergebnis[q.id].ms })),
    ];

    const oeffentlich = {
      register: { projekte: register.projekte.map(projektOeffentlich), nutzer: register.nutzer ?? null },
      inbox, fehler: ib.fehler, stand: hs.stand, commits: git.commits, artefakte: dat.artefakte, skills: sk.skills, erkannt: erkanntNeu,
    };
    const agenten = agentenLage({ agenten: config.agenten, inbox, commits: git.commits, artefakte: dat.artefakte, skills: sk.skills });
    const orbit = orbitObjekte({ artefakte: dat.artefakte, commits: git.commits, skills: sk.skills, slugs: new Set(register.projekte.map((p) => p.slug)), jetzt: t0 });
    const namen = {
      projekt: (slug) => (register.projekte.find((p) => p.slug === slug) || {}).name || (slug === 'hq' ? config.anzeige_name : slug),
      agent: (id) => urheberName(id, config),
    };
    // „in Arbeit“ nur für Projekte, deren Repo nicht in einem gesperrten Ordner liegt (Finanz-Sperre wie slugGesperrt im Werkzeug)
    const slugs = new Set(register.projekte.filter((p) => !p.repoGesperrt).map((p) => p.slug));
    const arbeit = leseArbeit({ config, pfade, slugs, jetzt: t0 });
    generation++;
    stand = {
      generation, zeit: t0, dauer_ms: Date.now() - t0, quellen, ...oeffentlich, agenten,
      orbit: { tage: ORBIT_TAGE, projekte: projektLage({ projekte: register.projekte, inbox, objekte: orbit, jetzt: t0, arbeit: arbeit.projekte }), objekte: orbit, hq: arbeit.hq },
      suchIndex: baueSuchIndex(oeffentlich, namen),
      dateien: dat.dateien, skillsIntern: sk.intern, registerIntern: register, inboxPruefwerte: ib.pruefwerte || new Map(),
    };
    log.info('scan', { generation, ms: stand.dauer_ms, quellen_ok: quellen.filter((q) => q.ok).length, quellen: quellen.length, inbox: inbox.length, fehlerhaft: ib.fehler.length, artefakte: dat.artefakte.length, dateien: dat.dateien.size, skills: sk.skills.length, ausgeblendet: text.zaehler.geheimnis + text.zaehler.sperrwort });
    return stand;
  }

  /**
   * Liefert den Stand. Ist er älter als das Scan-Intervall, wird neu gelesen (höchstens ein Scan gleichzeitig).
   * `frisch`: ein Scan, der schon vor dem Aufruf lief, sieht eine eben geschriebene Änderung vielleicht nicht – dann erst
   * auf ihn warten und danach neu lesen (nach dem Schreiben zeigt /api/kern die Änderung sofort).
   */
  async function hole({ frisch = false } = {}) {
    if (frisch && laeuft) await laeuft.catch(() => {});
    const alt = stand ? uhr() - stand.zeit : Infinity;
    if (!stand || frisch || alt > config.scan_sekunden * 1000) {
      if (!laeuft) laeuft = scanne().catch((err) => { log.fehler('scan_fehler', { grund: err.code || err.name }); return stand; }).finally(() => { laeuft = null; });
      if (!stand || frisch) await laeuft;
      else await Promise.race([laeuft, new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
    }
    return stand;
  }

  return { hole, scanne: () => hole({ frisch: true }), aktuell: () => stand };
}

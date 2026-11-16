// Orbit-Daten: Artefakte, Commits und Skills als Objekte um ihr PROJEKT (D1j; bis D1i um den Agenten, der sie erzeugt hat).
// Objekte ohne bekanntes Projekt kreisen im HQ-Ring (Gruppe 'hq'). Der Urheber (agent) bleibt als Marke am Objekt.
// Regeln: design-v3/SPEC.md Abschnitt 4 (7 Tage, Bündeln im 60-Minuten-Fenster), design-v10/SPEC.md Abschnitt 6 (gerechte Verteilung).
// Die Bühne selbst (2D/3D) ist nicht Teil des Servers, siehe docs/orbit-schnittstelle.md.
export const ORBIT_TAGE = 7;
export const BUENDEL_MIN = 60;
/** Obergrenzen je Gruppe: je Projekt bzw. im HQ-Ring. Was darüber liegt, wird zu Sammelobjekten „N ältere …“. */
export const MAX_JE_PROJEKT = 8;
export const MAX_HQ_RING = 6;
/** Jede Gruppe mit Neuem seit dem letzten Besuch bekommt zuerst so viele ihrer neuesten neuen Objekte. */
export const MIN_NEU = 2;
/** Budget der höchsten Gerätestufe; die Bühne kürzt für 48 und 24 nach `rang` (B12). */
export const BUDGET_MAX = 60;
export const ART_REIHE = ['entwurf', 'bild', 'pdf', 'bericht', 'commit', 'skill'];
const PLURAL = { entwurf: ['Entwurf', 'Entwürfe'], pdf: ['PDF', 'PDFs'], bild: ['Screenshots', 'Screenshots'], bericht: ['Bericht', 'Berichte'], commit: ['Commit', 'Commits'], skill: ['Skill', 'Skills'] };
const ART_VON_ARTEFAKT = { entwurf: 'entwurf', video: 'entwurf', bild: 'bild', pdf: 'pdf', bericht: 'bericht', plan: 'bericht', dokument: 'bericht', text: 'bericht' };
const KENNUNG = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function buendle(liste) {
  const sortiert = [...liste].sort((a, b) => Date.parse(b.zeit) - Date.parse(a.zeit));
  const out = [];
  for (const o of sortiert) {
    const k = out.find((x) => x.art === o.art && x.agent === o.agent && x.projekt === o.projekt && Math.abs(Date.parse(x.zeit) - Date.parse(o.zeit)) < BUENDEL_MIN * 60000);
    if (k) { k.n += o.n; k.ids.push(...o.ids); k.titel = `${k.n} Commits`; } else out.push({ ...o, ids: [...o.ids] });
  }
  return out;
}

/**
 * Baut die Orbit-Objekte aus dem Index: alles der letzten 7 Tage, gebündelt, ungekappt (die Auswahl trifft `verteile`).
 * `gruppe` = Projekt-Slug, wenn er im Register steht (`slugs`), sonst 'hq'. `agent` = Urheber, jede gültige Kennung; sonst 'hq'.
 */
export function orbitObjekte({ artefakte, commits, skills, slugs, jetzt }) {
  const ag = (a) => (typeof a === 'string' && KENNUNG.test(a) ? a : 'hq');
  const gr = (p) => (p && slugs.has(p) ? p : 'hq');
  const tage = (iso) => (jetzt - Date.parse(iso)) / 86400000;
  const out = [];
  for (const a of artefakte) {
    const alter = tage(a.zeit);
    if (alter > ORBIT_TAGE || alter < 0) continue;
    out.push({ id: `o-${a.id}`, art: ART_VON_ARTEFAKT[a.art] || 'bericht', agent: ag(a.von), gruppe: gr(a.projekt), zeit: a.zeit, alter, titel: a.titel, n: a.anzahl, projekt: a.projekt, ziel: `/artefakte/${a.id}`, ids: [a.id] });
  }
  const cs = [];
  for (const [slug, c] of Object.entries(commits)) {
    if (!c || c.ausfall) continue;
    for (const x of c.main) {
      const alter = tage(x.zeit);
      if (alter > ORBIT_TAGE || alter < 0) continue;
      cs.push({ id: `o-c-${x.hash}`, art: 'commit', agent: ag(x.agent), gruppe: gr(slug), zeit: x.zeit, alter, titel: x.text, n: 1, projekt: slug, ziel: `/projekte/${slug}`, ids: [`commit:${x.hash}`] });
    }
  }
  out.push(...buendle(cs));
  for (const s of skills) {
    if (s.status === 'gelöscht' || s.status === 'unverändert' || !s.zeit) continue;
    const alter = tage(s.zeit);
    if (alter > ORBIT_TAGE || alter < 0) continue;
    const projekt = s.projekt || null;
    out.push({ id: `o-s-${s.name}`, art: 'skill', agent: ag(s.agent), gruppe: gr(projekt), zeit: s.zeit, alter, titel: `${s.art === 'agent' ? 'Subagent' : 'Skill'} ${s.name}`, n: 1, projekt, ziel: `/skills/${encodeURIComponent(s.name)}`, status: s.status === 'neu' ? 'neu' : 'geändert', ids: [`skill:${s.name}`] });
  }
  return out.map((o) => ({ ...o, alter: Math.round(o.alter * 1000) / 1000 })).sort((a, b) => a.alter - b.alter);
}

/**
 * Gerechte Verteilung der Punkte (rein). `budget` = Zahl der Punkte, `seitMs` = letzter Besuch (NaN: nichts ist neu).
 * 1) Jede Gruppe (Reihenfolge ihres neuesten Objekts) bekommt zuerst ihre neuesten neuen Objekte, höchstens MIN_NEU.
 * 2) Danach wird nach Zeit aufgefüllt (neueste zuerst, über alle Gruppen), bis das Budget erreicht ist.
 * 3) Je Projekt höchstens MAX_JE_PROJEKT, im HQ-Ring höchstens MAX_HQ_RING. Der Rest wird je Gruppe und Art zu „N ältere …“.
 * Jeder Punkt trägt `rang` (Reihenfolge der Aufnahme). Ein kleineres Budget bricht dieselbe Reihenfolge nur früher ab:
 * Punkte von verteile(l, b) = Punkte von verteile(l, BUDGET_MAX) mit rang < b. Sammelobjekte haben keinen Rang.
 */
export function verteile(objekte, budget, seitMs) {
  const kappe = (g) => (g === 'hq' ? MAX_HQ_RING : MAX_JE_PROJEKT);
  const nachZeit = [...objekte].sort((x, y) => Date.parse(y.zeit) - Date.parse(x.zeit) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const rang = new Map(); const je = new Map();
  const nimm = (o) => {
    if (rang.size >= budget || rang.has(o.id) || (je.get(o.gruppe) ?? 0) >= kappe(o.gruppe)) return;
    rang.set(o.id, rang.size); je.set(o.gruppe, (je.get(o.gruppe) ?? 0) + 1);
  };
  const gruppen = [...new Set(nachZeit.map((o) => o.gruppe))];
  for (const g of gruppen) nachZeit.filter((o) => o.gruppe === g && Date.parse(o.zeit) > seitMs).slice(0, MIN_NEU).forEach(nimm);
  for (const o of nachZeit) nimm(o);
  const out = nachZeit.filter((o) => rang.has(o.id)).map((o) => ({ ...o, rang: rang.get(o.id) }));
  for (const g of gruppen) {
    const rest = nachZeit.filter((o) => o.gruppe === g && !rang.has(o.id));
    for (const art of ART_REIHE) {
      const r = rest.filter((o) => o.art === art);
      if (!r.length) continue;
      const n = r.reduce((s, o) => s + o.n, 0);
      out.push({
        id: `sammel-${g}-${art}`, sammel: true, art, agent: r[0].agent, gruppe: g, zeit: r[0].zeit, alter: r[0].alter,
        titel: `${n} ältere ${PLURAL[art][n === 1 ? 0 : 1]}`, n, projekt: g === 'hq' ? null : g,
        ziel: g === 'hq' ? (art === 'skill' ? '/skills' : '/artefakte') : `/projekte/${g}`, ids: r.flatMap((o) => o.ids),
      });
    }
  }
  return out.sort((a, b) => a.alter - b.alter);
}

/** Setzt `neu` je Projekt: Objekte seiner Gruppe mit zeit > seit, gezählt vor der Verteilung. */
export function mitNeu(projekte, objekte, seitMs) {
  return projekte.map((p) => ({ ...p, neu: objekte.filter((o) => o.gruppe === p.slug && Date.parse(o.zeit) > seitMs).length }));
}

/** Zustand je Agent, soweit er sich aus den fünf Quellen ableiten lässt (ohne Live-Status aus Sitzungen, siehe Schnittstellen-Doku). */
export function agentenLage({ agenten, inbox, commits, artefakte, skills }) {
  return agenten.map((a) => {
    const offen = inbox.filter((e) => e.von.agent === a.id && e.status === 'offen' && e.art !== 'info' && e.art !== 'auftrag').length; // D1k: Aufträge warten nie auf dich
    const zeiten = [];
    for (const e of inbox) for (const v of e.verlauf) if (v.von === a.id) zeiten.push(v.zeit);
    for (const c of Object.values(commits)) for (const x of c.main || []) if (x.agent === a.id) zeiten.push(x.zeit);
    for (const x of artefakte) if (x.von === a.id) zeiten.push(x.zeit);
    for (const s of skills) if (s.agent === a.id && s.zeit) zeiten.push(s.zeit);
    const lebenszeichen = zeiten.length ? zeiten.sort().pop() : null;
    const zustand = offen > 0 ? 'wartet' : 'bereit';
    return { agent: a, zustand, offen, detail: offen > 0 ? `wartet auf deine Antwort${offen > 1 ? ` (${offen})` : ''}` : lebenszeichen ? 'bereit' : 'noch nichts erfasst', lebenszeichen };
  });
}

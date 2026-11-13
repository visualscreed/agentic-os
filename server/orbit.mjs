// Orbit-Daten: Artefakte, Commits und Skills als Objekte um den Agenten, der sie erzeugt hat.
// Regeln aus dem Entwurf (design-v3/SPEC.md Abschnitt 4, design-v4/SPEC.md): 7 Tage im Orbit, Bündeln im 60-Minuten-Fenster,
// höchstens 12 je Agent und 48 insgesamt. Die Bühne selbst (2D/3D) ist nicht Teil des Fundaments, siehe docs/orbit-schnittstelle.md.
export const ORBIT_TAGE = 7;
export const MAX_JE_AGENT = 12;
export const MAX_GESAMT = 48;
export const BUENDEL_MIN = 60;
export const ART_REIHE = ['entwurf', 'bild', 'pdf', 'bericht', 'commit', 'skill'];
const PLURAL = { entwurf: ['Entwurf', 'Entwürfe'], pdf: ['PDF', 'PDFs'], bild: ['Screenshots', 'Screenshots'], bericht: ['Bericht', 'Berichte'], commit: ['Commit', 'Commits'], skill: ['Skill', 'Skills'] };
const ART_VON_ARTEFAKT = { entwurf: 'entwurf', video: 'entwurf', bild: 'bild', pdf: 'pdf', bericht: 'bericht', plan: 'bericht', dokument: 'bericht', text: 'bericht' };

function buendle(liste) {
  const sortiert = [...liste].sort((a, b) => Date.parse(b.zeit) - Date.parse(a.zeit));
  const out = [];
  for (const o of sortiert) {
    const k = out.find((x) => x.art === o.art && x.agent === o.agent && x.projekt === o.projekt && Math.abs(Date.parse(x.zeit) - Date.parse(o.zeit)) < BUENDEL_MIN * 60000);
    if (k) { k.n += o.n; k.ids.push(...o.ids); k.titel = `${k.n} Commits`; } else out.push({ ...o, ids: [...o.ids] });
  }
  return out;
}

function kappe(liste) {
  const out = [];
  for (const a of [...new Set(liste.map((o) => o.agent))]) {
    const meine = liste.filter((o) => o.agent === a).sort((x, y) => Date.parse(y.zeit) - Date.parse(x.zeit));
    if (meine.length <= MAX_JE_AGENT) { out.push(...meine); continue; }
    out.push(...meine.slice(0, MAX_JE_AGENT - 3));
    const rest = meine.slice(MAX_JE_AGENT - 3);
    for (const art of ART_REIHE) {
      const r = rest.filter((o) => o.art === art);
      if (!r.length) continue;
      const n = r.reduce((s, o) => s + o.n, 0);
      out.push({ id: `sammel-${a}-${art}`, art, agent: a, zeit: r[0].zeit, alter: r[0].alter, titel: `${n} ältere ${PLURAL[art][n === 1 ? 0 : 1]}`, n, projekt: null, ziel: art === 'skill' ? '/skills' : '/artefakte', ids: r.flatMap((o) => o.ids) });
    }
  }
  return out.sort((a, b) => a.alter - b.alter).slice(0, MAX_GESAMT);
}

/** Baut die Orbit-Objekte aus dem Index. `agenten` = Liste aus der Konfiguration; Unbekanntes hängt am ersten Agenten. */
export function orbitObjekte({ artefakte, commits, skills, agenten, jetzt }) {
  if (!agenten.length) return [];
  const bekannt = new Set(agenten.map((a) => a.id));
  const ag = (a) => (a && bekannt.has(a) ? a : agenten[0].id);
  const tage = (iso) => (jetzt - Date.parse(iso)) / 86400000;
  const out = [];
  for (const a of artefakte) {
    const alter = tage(a.zeit);
    if (alter > ORBIT_TAGE || alter < 0) continue;
    out.push({ id: `o-${a.id}`, art: ART_VON_ARTEFAKT[a.art] || 'bericht', agent: ag(a.von), zeit: a.zeit, alter, titel: a.titel, n: a.anzahl, projekt: a.projekt, ziel: `/artefakte/${a.id}`, ids: [a.id] });
  }
  const cs = [];
  for (const [slug, c] of Object.entries(commits)) {
    if (!c || c.ausfall) continue;
    for (const x of c.main) {
      const alter = tage(x.zeit);
      if (alter > ORBIT_TAGE || alter < 0) continue;
      cs.push({ id: `o-c-${x.hash}`, art: 'commit', agent: ag(x.agent), zeit: x.zeit, alter, titel: x.text, n: 1, projekt: slug, ziel: `/projekte/${slug}`, ids: [`commit:${x.hash}`] });
    }
  }
  out.push(...buendle(cs));
  for (const s of skills) {
    if (s.status === 'gelöscht' || s.status === 'unverändert' || !s.zeit) continue;
    const alter = tage(s.zeit);
    if (alter > ORBIT_TAGE || alter < 0) continue;
    out.push({ id: `o-s-${s.name}`, art: 'skill', agent: ag(s.agent), zeit: s.zeit, alter, titel: `${s.art === 'agent' ? 'Subagent' : 'Skill'} ${s.name}`, n: 1, projekt: s.projekt || null, ziel: `/skills/${encodeURIComponent(s.name)}`, status: s.status === 'neu' ? 'neu' : 'geändert', ids: [`skill:${s.name}`] });
  }
  return kappe(out).map((o) => ({ ...o, alter: Math.round(o.alter * 1000) / 1000 }));
}

/** Zustand je Agent, soweit er sich aus den fünf Quellen ableiten lässt (ohne Live-Status aus Sitzungen, siehe Schnittstellen-Doku). */
export function agentenLage({ agenten, inbox, commits, artefakte, skills }) {
  return agenten.map((a) => {
    const offen = inbox.filter((e) => e.von.agent === a.id && e.status === 'offen' && e.art !== 'info').length;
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

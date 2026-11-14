// Globale Suche über Inbox, Projekte, Artefakte, Skills und Commits (design-v3/SPEC.md Abschnitt 6.2).
// Der Index entsteht bei jedem Scan aus den bereits geprüften Quellen: Positivliste und Text-Filter wirken so nur einmal.
// Das Gedächtnis ist NICHT im Index (eigener, enger Aufruf in gedaechtnis.mjs).
export const GRUPPEN = ['inbox', 'projekte', 'artefakte', 'skills', 'commits'];
const ART_LABEL = { bild: 'Bild', pdf: 'PDF', entwurf: 'Entwurf', bericht: 'Bericht', plan: 'Plan', dokument: 'Dokument', video: 'Video', text: 'Text' };
const FUELL = new Set(['von', 'vom', 'der', 'die', 'das', 'den', 'dem', 'und', 'mit', 'fuer', 'für', 'zu', 'zum', 'zur', 'im', 'in', 'bei', 'aus', 'ueber', 'über', 'nach', 'alle', 'alles', 'zeige', 'zeig', 'mir', 'suche', 'ein', 'eine']);

export const norm = (s) => String(s || '').toLowerCase().normalize('NFC').replace(/ß/g, 'ss')
  .replace(/[áàâã]/g, 'a').replace(/[éèêë]/g, 'e').replace(/[íìîï]/g, 'i').replace(/[óòôõ]/g, 'o').replace(/[úùû]/g, 'u').replace(/ç/g, 'c').replace(/ñ/g, 'n')
  .replace(/[^a-z0-9äöü:/._-]+/g, ' ').replace(/\s+/g, ' ').trim();
const woerter = (s) => norm(s).split(' ').filter(Boolean);
export const suchWoerter = (q) => { const t = woerter(q); const k = t.filter((x) => !FUELL.has(x)); return k.length ? k : t; };

function einTippfehler(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (i === a.length && i === b.length) return true;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
}
function wortGuete(tok, feld) {
  let best = 0;
  for (const w of feld) {
    if (w === tok) return 1;
    if (w.startsWith(tok)) best = Math.max(best, 0.85);
    else if (tok.length >= 3 && w.includes(tok)) best = Math.max(best, 0.5);
    // ein Tippfehler am Wortanfang: vertauscht/ersetzt (gleiche Länge), ein Buchstabe fehlt oder ist zu viel
    else if (tok.length >= 5 && w.length >= 4 && (einTippfehler(tok, w.slice(0, tok.length)) || einTippfehler(tok, w.slice(0, tok.length + 1)) || einTippfehler(tok, w.slice(0, tok.length - 1)))) best = Math.max(best, 0.35);
  }
  return best;
}

/** Baut den Index. `s` = Stand des Index (öffentliche Daten), `namen` = { projekt(slug), agent(id) }. */
export function baueSuchIndex(s, namen) {
  const docs = [];
  const slugs = new Set(s.register.projekte.map((p) => p.slug));
  const add = (t, felder) => docs.push({ t, felder: felder.filter((f) => f.text).map((f) => ({ w: f.w, ws: woerter(f.text) })) });
  for (const e of s.inbox) {
    const art = e.art === 'freigabe' ? 'Freigabe' : e.art === 'info' ? 'Info' : 'Frage';
    add({ id: 'inbox:' + e.id, gruppe: 'inbox', titel: e.titel, meta: [art, namen.agent(e.von.agent), namen.projekt(e.projekt), e.status].join(' · '), ziel: `/inbox/${e.id}`, orbit_ids: slugs.has(e.projekt) ? ['projekt:' + e.projekt] : [], zeit: e.erstellt, art: e.art },
      [{ text: e.titel, w: 5 }, { text: e.frage, w: 1.5 }, { text: namen.projekt(e.projekt) + ' ' + e.projekt, w: 2 }, { text: namen.agent(e.von.agent), w: 2 }, { text: e.optionen.map((o) => o.label).join(' '), w: 1 }]);
  }
  for (const p of s.register.projekte) {
    const st = s.stand[p.slug];
    add({ id: 'projekt:' + p.slug, gruppe: 'projekte', titel: p.name, meta: `Projekt · ${p.status}`, ziel: `/projekte/${p.slug}`, orbit_ids: ['projekt:' + p.slug], ...(st && st.status === 'ok' ? { zeit: st.updated_at } : {}) },
      [{ text: p.name + ' ' + p.slug, w: 5 }, { text: st && st.status === 'ok' ? `${st.stand} ${st.naechster} ${st.wartet}` : '', w: 1 }]);
  }
  for (const a of s.artefakte) {
    add({ id: 'artefakt:' + a.id, gruppe: 'artefakte', titel: a.titel, meta: [ART_LABEL[a.art] || a.art, a.anzahl > 1 ? `${a.anzahl} Dateien` : null, a.von ? namen.agent(a.von) : null, a.projekt ? namen.projekt(a.projekt) : 'ohne Projekt'].filter(Boolean).join(' · '), ziel: `/artefakte/${a.id}`, orbit_ids: [a.id], zeit: a.zeit, art: a.art },
      [{ text: a.titel, w: 5 }, { text: a.beschreibung || '', w: 1.5 }, { text: a.ordner, w: 1.5 }, { text: a.dateien.slice(0, 200).map((d) => d.name).join(' '), w: 1.5 }, { text: [a.projekt ? namen.projekt(a.projekt) : '', ART_LABEL[a.art] || '', a.von ? namen.agent(a.von) : ''].join(' '), w: 2 }]);
  }
  for (const k of s.skills) {
    add({ id: 'skill:' + k.name, gruppe: 'skills', titel: k.name, meta: [k.art === 'agent' ? 'Subagent' : 'Skill', k.status === 'unverändert' ? null : k.status, k.agent ? namen.agent(k.agent) : null].filter(Boolean).join(' · '), ziel: `/skills/${encodeURIComponent(k.name)}`, orbit_ids: k.status === 'gelöscht' ? [] : ['skill:' + k.name], zeit: k.zeit || undefined },
      [{ text: k.name, w: 5 }, { text: k.beschreibung, w: 2 }, { text: k.dateien.map((d) => d.name).join(' '), w: 1 }, { text: k.art === 'agent' ? 'subagent' : 'skill', w: 1 }]);
  }
  for (const [slug, c] of Object.entries(s.commits)) {
    if (!c || c.ausfall) continue;
    for (const x of c.main) {
      add({ id: 'commit:' + x.hash, gruppe: 'commits', titel: x.text, meta: [x.hash, x.agent ? namen.agent(x.agent) : x.autor, namen.projekt(slug)].join(' · '), ziel: `/projekte/${slug}`, orbit_ids: ['commit:' + x.hash], zeit: x.zeit },
        [{ text: x.text, w: 5 }, { text: x.hash, w: 3 }, { text: (x.agent ? namen.agent(x.agent) : x.autor) + ' ' + namen.projekt(slug), w: 2 }]);
    }
  }
  return docs;
}

/** Alle Suchwörter müssen vorkommen (UND). Wertung: Feldgewicht × Wortgüte, +2 wenn der Titel mit dem ersten Wort beginnt; Gleichstand: neuer zuerst. */
export function suche(index, q, typ = 'alle', limit = 4) {
  const toks = suchWoerter(q);
  if (!toks.length) return [];
  const je = new Map();
  for (const d of index) {
    if (typ !== 'alle' && d.t.gruppe !== typ) continue;
    let summe = 0; let ok = true;
    for (const tok of toks) {
      let best = 0;
      for (const f of d.felder) { const g = wortGuete(tok, f.ws) * f.w; if (g > best) best = g; }
      if (best <= 0) { ok = false; break; }
      summe += best;
    }
    if (!ok) continue;
    if (norm(d.t.titel).startsWith(toks[0])) summe += 2;
    if (!je.has(d.t.gruppe)) je.set(d.t.gruppe, []);
    je.get(d.t.gruppe).push({ ...d.t, score: Math.round(summe * 100) / 100 });
  }
  return GRUPPEN.filter((g) => je.has(g)).map((g) => {
    const alle = je.get(g).sort((a, b) => b.score - a.score || Date.parse(b.zeit || '1970-01-01') - Date.parse(a.zeit || '1970-01-01'));
    return { gruppe: g, gesamt: alle.length, treffer: alle.slice(0, limit) };
  });
}

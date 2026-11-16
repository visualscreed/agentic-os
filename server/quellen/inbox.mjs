// Quelle E – Inbox (PLAN 3.3): eine JSON-Datei je Frage. Jede Datei wird gegen das Schema geprüft;
// ungültige erscheinen als „fehlerhafter Eintrag“ und werden nie stillschweigend weggelassen.
import fs from 'node:fs';
import path from 'node:path';
import { pruefeEintrag, normalisiere, echtHash } from '../gemeinsam.mjs';

const MAX = 256 * 1024;

export async function scan(ctx) {
  const { config, text, register, pfade } = ctx;
  const ordner = pfade.pruefeWurzel(config.inbox, { versteckt: true });
  if (!ordner) return { ok: false, detail: 'Inbox-Ordner fehlt', daten: { eintraege: [], fehler: [], pruefwerte: new Map() } };
  const slugs = register.projekte.map((p) => p.slug);
  const eintraege = []; const fehler = [];
  // Prüfwerte (echtHash) aus dem rohen, ungefilterten Eintrag: Grundlage für „echt“ und „antwort_echt“ im Kern (intern, nie ausgeliefert)
  // und für „frage_pruefwert“ (wird ausgeliefert: nur ein Prüfwert über die Frage, die ohnehin angezeigt wird)
  const pruefwerte = new Map();
  let namen = [];
  try { namen = (await fs.promises.readdir(ordner, { withFileTypes: true })); } catch { return { ok: false, detail: 'Inbox nicht lesbar', daten: { eintraege: [], fehler: [], pruefwerte } }; }
  for (const d of namen.sort((a, b) => a.name.localeCompare(b.name))) {
    const name = d.name;
    if (!name.endsWith('.json') || name === 'SCHEMA.json' || name.startsWith('.')) continue;
    const anzeige = text.rein(name.slice(0, 140));
    if (!d.isFile() || !/^[A-Za-z0-9_.-]+$/.test(name)) { fehler.push({ datei: anzeige, grund: 'Kein regulärer Eintrag (Verknüpfung oder ungültiger Dateiname).' }); continue; }
    let roh;
    try {
      const st = await fs.promises.stat(path.join(ordner, name));
      if (st.size > MAX) { fehler.push({ datei: anzeige, grund: 'Datei ist zu groß.' }); continue; }
      roh = await fs.promises.readFile(path.join(ordner, name), 'utf8');
    } catch { fehler.push({ datei: anzeige, grund: 'Datei nicht lesbar.' }); continue; }
    let e;
    try { e = JSON.parse(roh); } catch { fehler.push({ datei: anzeige, grund: `Datei ist kein gültiges JSON (bricht in Zeile ${roh.split('\n').length} ab).` }); continue; }
    const f = pruefeEintrag(e, { slugs, dateiname: name, sperrworte: config.sperrworte });
    if (f.length) { fehler.push({ datei: anzeige, grund: text.rein(f.slice(0, 3).join('. ') + '.') }); continue; }
    pruefwerte.set(e.id, { auftrag: e.art === 'auftrag' ? echtHash(e, 'auftrag') : null, antwort: echtHash(e, 'antwort'), frage: echtHash(e, 'frage') });
    const n = normalisiere(e);
    eintraege.push({
      ...n,
      titel: text.rein(n.titel), frage: text.rein(n.frage),
      optionen: n.optionen.map((o) => ({ id: o.id, label: text.rein(o.label), ...(o.beschreibung ? { beschreibung: text.rein(o.beschreibung) } : {}) })),
      empfehlung: n.empfehlung ? { option: n.empfehlung.option || null, grund: text.rein(n.empfehlung.grund) } : null,
      antwort: n.antwort ? { ...n.antwort, text: text.rein(n.antwort.text) } : null,
      verlauf: n.verlauf.map((v) => ({ zeit: v.zeit, status: v.status, von: text.rein(v.von), ...(v.notiz ? { notiz: text.rein(v.notiz) } : {}) })),
      von: { agent: n.von.agent, sitzung_name: n.von.sitzung_name ? text.rein(n.von.sitzung_name) : null, session_id: n.von.session_id || null, rc_session: /^[A-Za-z0-9_-]{1,120}$/.test(n.von.rc_session || '') ? n.von.rc_session : null },
      anhaenge_roh: n.anhaenge,
    });
  }
  const offen = eintraege.filter((e) => e.status === 'offen').length;
  return { ok: true, detail: `${eintraege.length} Einträge, ${offen} offen`, hinweis: fehler.length ? `${fehler.length} fehlerhaft` : undefined, daten: { eintraege, fehler, pruefwerte } };
}

// Zustellung einer Antwort oder eines Auftrags an den Reiter des Ziels (SPEC 9): gespeichert → angekommen | nicht_erreicht.
// Eine Datei im Zustandsordner („zustellung“): { eintraege: { <id>: { status, sitzung, slug, anlass, zeit } } }.
// Einträge älter als 7 Tage fallen weg. Nach einem Neustart kann kein Bote mehr bestätigen: beimStart() macht aus jedem
// „gespeichert“ ein „nicht_erreicht“.
const STATUS = ['gespeichert', 'angekommen', 'nicht_erreicht'];
const HALTEN_MS = 7 * 86400000;
const NAME = 'zustellung';

export function erstelleZustellung({ zustand, uhr = () => Date.now() }) {
  const frisch = (x) => x && typeof x === 'object' && uhr() - Date.parse(x.zeit) <= HALTEN_MS;
  function lies() {
    const roh = zustand.lies(NAME, { eintraege: {} });
    const eintraege = roh && roh.eintraege && typeof roh.eintraege === 'object' && !Array.isArray(roh.eintraege) ? roh.eintraege : {};
    return Object.fromEntries(Object.entries(eintraege).filter(([, x]) => frisch(x)));
  }
  const schreibe = (eintraege) => zustand.schreibe(NAME, { eintraege });

  return {
    /** Setzt den Stand einer Zustellung (Zeit = jetzt). `sitzung` = Anzeigename des Ziels oder null, `anlass` = antwort | auftrag. */
    setze(id, { status, sitzung = null, slug = null, anlass }) {
      if (!STATUS.includes(status)) throw new Error('zustellung: status unbekannt');
      const eintraege = lies();
      eintraege[id] = { status, sitzung, slug, anlass, zeit: new Date(uhr()).toISOString() };
      schreibe(eintraege);
      return eintraege[id];
    },
    hole(id) { return lies()[id] || null; },
    alle() { return lies(); },
    beimStart() {
      const eintraege = lies();
      let geaendert = false;
      for (const x of Object.values(eintraege)) if (x.status === 'gespeichert') { x.status = 'nicht_erreicht'; geaendert = true; }
      if (geaendert) schreibe(eintraege);
    },
  };
}

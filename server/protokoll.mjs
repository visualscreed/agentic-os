// Protokoll als JSON-Zeilen auf stdout (systemd schreibt es in die Log-Datei). Nie Inhalte, nie Suchwörter, nie Tokens:
// nur Ereignisnamen, Zähler, Dauern und Kennungen.
export function erstelleProtokoll(mandant, ziel = process.stdout, still = false) {
  const schreibe = (stufe, ereignis, felder = {}) => {
    if (still) return;
    ziel.write(JSON.stringify({ zeit: new Date().toISOString(), mandant, stufe, ereignis, ...felder }) + '\n');
  };
  return { info: (e, f) => schreibe('info', e, f), warn: (e, f) => schreibe('warn', e, f), fehler: (e, f) => schreibe('fehler', e, f) };
}

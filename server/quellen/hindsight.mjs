// Quelle C – Projektstand aus Hindsight (PLAN 3.2). Ausschließlich:
//   GET <url>/v1/default/banks/<bank aus der Konfiguration>/documents/stand:<slug>
// Kein MCP, kein anderer Endpunkt, keine andere Bank. Jeder Abruf steht mit Bank und Dokument im Protokoll (Kriterium E6).

// Obergrenze für den gelesenen Stand-Text. Die Felder werden aus diesem Text gelesen, deshalb liegt sie weit über echten Ständen
// (größter bekannter Stand 25.11.2026: 8578 Zeichen; früher wurde schon bei 8000 gekürzt und „Live/Vorschau“ ging verloren).
// 64 000 Zeichen sind das gut Siebenfache. Sie schützen davor, dass ein versehentlich riesiges Dokument bei jedem Scan
// (alle 30 s, je Projekt) ganz durch Geheimnis-Filter, Wortsperre und Feld-Suche läuft. Geschnitten wird an der letzten
// Zeilengrenze, damit kein Feld und kein Geheimnis halb angeschnitten in den Filter geht.
export const STAND_MAX_ZEICHEN = 64000;
// Anzeigetext je Feld (ein Feld ist eine Zeile). 2000 Zeichen sind rund 300 Wörter; länger wird es in der Karte nicht lesbar.
export const STAND_FELD_MAX = 2000;

// Längste Zeile, die in Geheimnis-Filter und Wortsperre geht. Längere Zeilen werden vor dem Filter verworfen (Felder bekommen einen
// Hinweis), nicht gekürzt: Ein Schnitt mitten in der Zeile kann ein Geheimnis halbieren, sodass das Muster den Rest nicht mehr
// erkennt und ein Teil sichtbar bliebe. Verwerfen zeigt nie etwas Halbes. Echte Stand-Zeilen sind weit kürzer (Feld-Anzeige: 2000).
export const STAND_ZEILE_MAX = 4000;
const FELDER = ['Stand', 'Nächster Schritt', 'Wartet auf', 'Zuletzt entschieden', 'Live/Vorschau'];
export const ZU_LANG = '[Zeile zu lang, nicht angezeigt]';
/** Vor dem Text-Filter: Zeilen über STAND_ZEILE_MAX verwerfen; ist es ein Feld, bleibt nur der Feldname mit Hinweis stehen. */
export function entschaerfe(t) {
  return t.split('\n').flatMap((z) => {
    if (z.length <= STAND_ZEILE_MAX) return [z];
    const name = FELDER.find((n) => z.startsWith(n + ':'));
    return name ? [`${name}: ${ZU_LANG}`] : [];
  }).join('\n');
}

// Projekt und Datum im Kopf (Befund C8): Überschrift-Länge, nicht Feld-Länge.
export const STAND_KOPF_MAX = 200;
const kuerze = (s, max = STAND_FELD_MAX) => { const z = Array.from(s); return z.length > max ? z.slice(0, max - 1).join('').trimEnd() + '…' : s; };
const begrenze = (t) => (t.length <= STAND_MAX_ZEICHEN ? t : t.slice(0, t.lastIndexOf('\n', STAND_MAX_ZEICHEN - 1) + 1));

export function parseStand(text) {
  const feld = (name) => { const m = text.match(new RegExp('^' + name + ':[ \\t]*(.*)$', 'm')); return m ? kuerze(m[1].trim()) : ''; };
  // Kopf nur aus der ersten Zeile und nur über Leerzeichen/Tabs: \s* über Zeilen hinweg ließ den Ausdruck bei langen Leerzeichen-
  // folgen ohne Treffer quadratisch und schlimmer zurückspringen (Befund C2).
  const n = text.indexOf('\n');
  const erste = (n < 0 ? text : text.slice(0, n)).slice(0, STAND_ZEILE_MAX);
  // Erstes „– Stand <datum>“ (auch „-“) nach dem Marker; Suche ohne verschachtelte Wiederholungen, also linear
  const marke = erste.startsWith('[IST-STAND]') ? /[–-][ \t]*Stand[ \t]*(\S+)/.exec(erste.slice(11)) : null;
  const kopf = marke ? [null, erste.slice(11, 11 + marke.index).trim(), marke[1]] : null;
  return {
    projekt: kopf ? kuerze(kopf[1], STAND_KOPF_MAX) : '', datum: kopf ? kuerze(kopf[2], STAND_KOPF_MAX) : '', stand: feld('Stand'), naechster: feld('Nächster Schritt'),
    wartet: feld('Wartet auf'), entschieden: feld('Zuletzt entschieden'), live: feld('Live/Vorschau'),
  };
}

export async function holeStand(config, dokument, log, abruf = fetch) {
  if (!/^stand:[a-z0-9][a-z0-9-]{0,59}$/.test(dokument)) throw new Error('Nur Stand-Dokumente sind erlaubt');
  const url = `${config.hindsight.url}/v1/default/banks/${encodeURIComponent(config.hindsight.bank)}/documents/${encodeURIComponent(dokument)}`;
  const t0 = Date.now();
  let status = 0;
  try {
    const antwort = await abruf(url, { method: 'GET', redirect: 'error', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(config.hindsight.zeitlimit_ms) });
    status = antwort.status;
    if (status === 404) return { status: 'fehlt' };
    if (status !== 200) return { status: 'ausfall' };
    const j = await antwort.json();
    if (typeof j.original_text !== 'string' || !j.updated_at) return { status: 'fehlt' };
    const t = begrenze(j.original_text);
    // Über der Obergrenze ohne einen Zeilenumbruch bliebe nichts übrig: als „fehlt“ melden statt still leer (Befund C9)
    if (!t && j.original_text.length) { (log.warn || log.info)('hindsight_stand_zu_lang', { dokument, zeichen: j.original_text.length }); return { status: 'fehlt', grund: 'zu_lang' }; }
    return { status: 'ok', text: t, updated_at: new Date(j.updated_at).toISOString() };
  } catch {
    return { status: 'ausfall' };
  } finally {
    log.info('hindsight_abruf', { methode: 'GET', bank: config.hindsight.bank, dokument, status, ms: Date.now() - t0 });
  }
}

export async function scan(ctx) {
  const { config, text, register, log } = ctx;
  const stand = {};
  if (!config.hindsight) {
    for (const p of register.projekte) stand[p.slug] = { status: 'fehlt' };
    return { ok: true, detail: 'nicht eingerichtet', daten: { stand } };
  }
  let ausfall = 0; let ok = 0;
  await Promise.all(register.projekte.map(async (p) => {
    if (!p.hindsight_stand) { stand[p.slug] = { status: 'fehlt' }; return; }
    const r = await holeStand(config, p.hindsight_stand, log, ctx.abruf);
    if (r.status !== 'ok') { stand[p.slug] = { status: r.status, ...(r.grund ? { grund: r.grund } : {}) }; if (r.status === 'ausfall') ausfall++; return; }
    const f = parseStand(text.rein(entschaerfe(r.text)));
    const alter = Math.floor((ctx.jetzt - Date.parse(r.updated_at)) / 86400000);
    stand[p.slug] = { status: 'ok', updated_at: r.updated_at, alter, veraltet: alter > 7, ...f };
    ok++;
  }));
  return { ok: ausfall === 0, detail: ausfall ? 'nicht erreichbar' : `Bank ${config.hindsight.bank}, ${ok} Stände`, daten: { stand } };
}

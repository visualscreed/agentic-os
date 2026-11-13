// „Aus dem Gedächtnis“: eigener, enger Aufruf an Hindsight (design-v3/SPEC.md 6.2, Annahme A5). Abweichung vom Plan 3.2 C,
// deshalb nur aktiv, wenn gedaechtnis.aktiv in der Konfiguration gesetzt ist. Schutzregeln:
//   1. nur die Bank aus der Konfiguration, nur lesen (recall), ein Aufruf je Anfrage, Zeitlimit 4 s;
//   2. Treffer mit Tags oder Wörtern der Sperrliste werden verworfen (zusätzlich Tag-Filter am Recall selbst);
//   3. Text-Filter auf Titel und Auszug, Auszug höchstens 240 Zeichen, keine Rohdokumente;
//   4. die Suchanfrage wird nicht protokolliert (nur Zähler und Dauer);
//   5. Antworten werden 60 s zwischengespeichert;
//   6. antwortet Hindsight zweimal in Folge nicht rechtzeitig, pausiert der Aufruf 5 Minuten (Schutz des Gedächtnis-Dienstes:
//      ein abgebrochener Recall läuft dort weiter, viele davon würden ihn ausbremsen).
import crypto from 'node:crypto';

export class GedaechtnisFehler extends Error { constructor(code, status) { super(code); this.code = code; this.status = status; } }

const PAUSE_MS = 5 * 60 * 1000;

export function erstelleGedaechtnis({ config, text, log, abruf = fetch, projekte = () => [], uhr = () => Date.now() }) {
  const cache = new Map();
  let fehlerInFolge = 0; let pauseBis = 0;
  const g = config.gedaechtnis;
  const worte = [...new Set([...g.sperrworte, ...config.sperrworte])];
  const gesperrt = (s) => { const t = String(s || '').toLowerCase(); return worte.some((w) => t.includes(w)); };

  async function suche(q, limit = 6) {
    if (!g.aktiv || !config.hindsight) throw new GedaechtnisFehler('aus', 404);
    const frage = String(q || '').trim().slice(0, 120);
    if (frage.length < 3) throw new GedaechtnisFehler('zu_kurz', 400);
    const n = Math.min(12, Math.max(1, Number(limit) || 6));
    const t0 = Date.now();
    if (gesperrt(frage)) { log.info('gedaechtnis_abruf', { bank: config.hindsight.bank, status: 'gesperrte_anfrage', ms: 0, treffer: 0, verworfen: 0 }); return { quelle: 'hindsight', dauer_ms: 0, treffer: [] }; }
    const k = crypto.createHash('sha256').update(frage.toLowerCase() + '\0' + n).digest('hex');
    const alt = cache.get(k);
    if (alt && alt.bis > uhr()) return { ...alt.wert, dauer_ms: 0 };
    if (pauseBis > uhr()) throw new GedaechtnisFehler('pausiert', 503);
    const koerper = { query: frage, budget: 'low', max_tokens: 1500, trace: false, include: { entities: null } };
    if (g.sperr_tags.length) koerper.tag_groups = [{ not: { tags: g.sperr_tags, match: 'any_strict' } }];
    let status = 0; let roh;
    try {
      const antwort = await abruf(`${config.hindsight.url}/v1/default/banks/${encodeURIComponent(config.hindsight.bank)}/memories/recall`, {
        method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(koerper), signal: AbortSignal.timeout(g.zeitlimit_ms),
      });
      status = antwort.status;
      if (status !== 200) throw new GedaechtnisFehler('ausfall', 502);
      roh = await antwort.json();
    } catch (err) {
      const zeit = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
      if (++fehlerInFolge >= 2) { pauseBis = uhr() + PAUSE_MS; fehlerInFolge = 0; }
      log.warn('gedaechtnis_abruf', { bank: config.hindsight.bank, status: zeit ? 'zeitlimit' : status || 'fehler', ms: Date.now() - t0, pausiert: pauseBis > uhr() });
      throw err instanceof GedaechtnisFehler ? err : new GedaechtnisFehler(zeit ? 'zeitlimit' : 'ausfall', zeit ? 504 : 502);
    }
    fehlerInFolge = 0;
    const slugs = projekte();
    const treffer = []; let verworfen = 0;
    for (const r of Array.isArray(roh.results) ? roh.results : []) {
      const tags = (Array.isArray(r.tags) ? r.tags : []).map((x) => String(x).toLowerCase());
      const inhalt = typeof r.text === 'string' ? r.text : '';
      if (!inhalt || tags.some((x) => g.sperr_tags.includes(x) || gesperrt(x)) || gesperrt(inhalt) || gesperrt(r.context) || gesperrt(r.document_id) || (Array.isArray(r.entities) && r.entities.some(gesperrt))) { verworfen++; continue; }
      const sauber = text.rein(inhalt.replace(/\s+/g, ' ').trim());
      const satz = sauber.match(/^.{12,90}?[.!?](?=\s|$)/);
      const titel = satz ? satz[0] : sauber.length > 80 ? sauber.slice(0, 79) + '…' : sauber;
      const slug = slugs.find((s) => tags.includes(s) || tags.includes('projekt:' + s) || (typeof r.document_id === 'string' && r.document_id === 'stand:' + s));
      const zeit = [r.mentioned_at, r.occurred_start].find((z) => typeof z === 'string' && !Number.isNaN(Date.parse(z)));
      treffer.push({
        id: 'mem:' + crypto.createHash('sha256').update(String(r.id || inhalt)).digest('hex').slice(0, 16), gruppe: 'gedaechtnis', titel,
        snippet: sauber.length > 240 ? sauber.slice(0, 239) + '…' : sauber,
        meta: tags.filter((x) => /^[a-z0-9:_-]{1,30}$/.test(x)).slice(0, 3).map((x) => text.rein(x)).join(' · '),
        ziel: slug ? `/projekte/${slug}` : '/system', orbit_ids: slug ? ['projekt:' + slug] : [], ...(zeit ? { zeit: new Date(zeit).toISOString() } : {}), score: treffer.length ? 1 / (treffer.length + 1) : 1,
      });
      if (treffer.length >= n) break;
    }
    const wert = { quelle: 'hindsight', treffer };
    if (cache.size > 200) cache.clear();
    cache.set(k, { bis: uhr() + 60000, wert });
    const ms = Date.now() - t0;
    log.info('gedaechtnis_abruf', { bank: config.hindsight.bank, status, ms, treffer: treffer.length, verworfen });
    return { ...wert, dauer_ms: ms };
  }
  return { suche, aktiv: g.aktiv && Boolean(config.hindsight) };
}

// Quelle C – Projektstand aus Hindsight (PLAN 3.2). Ausschließlich:
//   GET <url>/v1/default/banks/<bank aus der Konfiguration>/documents/stand:<slug>
// Kein MCP, kein anderer Endpunkt, keine andere Bank. Jeder Abruf steht mit Bank und Dokument im Protokoll (Kriterium E6).
export function parseStand(text) {
  const feld = (name) => { const m = text.match(new RegExp('^' + name + ':[ \\t]*(.*)$', 'm')); return m ? m[1].trim() : ''; };
  const kopf = text.match(/^\[IST-STAND\]\s*(.*?)\s*[–-]\s*Stand\s*(\S+)/m);
  return {
    projekt: kopf ? kopf[1] : '', datum: kopf ? kopf[2] : '', stand: feld('Stand'), naechster: feld('Nächster Schritt'),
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
    return { status: 'ok', text: j.original_text.slice(0, 8000), updated_at: new Date(j.updated_at).toISOString() };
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
    if (r.status !== 'ok') { stand[p.slug] = { status: r.status }; if (r.status === 'ausfall') ausfall++; return; }
    const f = parseStand(text.rein(r.text));
    const alter = Math.floor((ctx.jetzt - Date.parse(r.updated_at)) / 86400000);
    stand[p.slug] = { status: 'ok', updated_at: r.updated_at, alter, veraltet: alter > 7, ...f };
    ok++;
  }));
  return { ok: ausfall === 0, detail: ausfall ? 'nicht erreichbar' : `Bank ${config.hindsight.bank}, ${ok} Stände`, daten: { stand } };
}

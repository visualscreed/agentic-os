#!/usr/bin/env node
'use strict';
/*
 * cockpit-inbox – offene Fragen, Freigaben und Infos als JSON-Datei je Eintrag (Format cockpit.inbox/1).
 *
 * Diese Datei ist zugleich die gemeinsame Regelquelle: Der Cockpit-Server importiert Schema, Prüfung,
 * Geheimnis-Muster und Datei-Regeln von hier, damit Werkzeug und Server nie auseinanderlaufen.
 * Keine Zusatzpakete, CommonJS, läuft mit dem System-Node. Installierte Kopie: <hq>/tools/cockpit-inbox.
 *
 * Orte (nichts ist fest verdrahtet):
 *   HQ-Ordner   = $COCKPIT_HQ oder der Ordner über diesem Skript
 *   Inbox       = $COCKPIT_INBOX oder <hq>/inbox
 *   Register    = $COCKPIT_REGISTER oder <hq>/cockpit/projekte.json
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// ───────────────────────────── Gemeinsame Regeln ─────────────────────────────

const SCHEMA_NAME = 'cockpit.inbox/1';
const ARTEN = ['frage', 'freigabe', 'info'];
const STATUS = ['offen', 'beantwortet', 'erledigt', 'zurueckgezogen'];
const MASKE = '[ausgeblendet]';

/** Erlaubte Dateiarten für Artefakte und Anhänge (PLAN 3.2 B). Endung → Art. */
const ENDUNGEN = {
  '.png': 'bild', '.jpg': 'bild', '.jpeg': 'bild', '.webp': 'bild', '.gif': 'bild', '.svg': 'bild',
  '.pdf': 'pdf', '.html': 'entwurf', '.md': 'text',
  '.docx': 'dokument', '.xlsx': 'dokument', '.pptx': 'dokument',
  '.mp4': 'video', '.webm': 'video',
};
/** Ordnernamen, die nie gelistet werden. */
const SPERR_ORDNERNAMEN = ['node_modules', 'dist', 'vendor', 'private', 'exports', 'fonts'];
/** Dateinamen-Muster, die nie gelistet werden (zusätzlich zu allem, was mit „.“ beginnt). */
const SPERR_DATEIMUSTER = [/\.env$/i, /^\.env/i, /config\.local/i, /\.key$/i, /\.pem$/i, /\.sqlite\d?$/i, /\.db$/i, /\.log$/i, /credentials/i, /\.p12$/i, /\.pfx$/i, /^id_(rsa|ed25519|ecdsa)/i];
const MAX_BYTES = 50 * 1024 * 1024;

/**
 * Prüft einen Pfad relativ zu einem freigegebenen Ordner. Liefert null, wenn er gelistet werden darf,
 * sonst den Grund. `segmente` = Ordner unterhalb der Wurzel, `name` = Dateiname.
 */
function ausschlussGrund(segmente, name) {
  for (const s of segmente) {
    if (s.startsWith('.')) return 'versteckter Ordner';
    if (SPERR_ORDNERNAMEN.includes(s.toLowerCase())) return 'gesperrter Ordner';
  }
  if (name.startsWith('.')) return 'versteckte Datei';
  for (const m of SPERR_DATEIMUSTER) if (m.test(name)) return 'gesperrtes Dateimuster';
  if (!ENDUNGEN[path.extname(name).toLowerCase()]) return 'Dateiart nicht erlaubt';
  return null;
}

// Zuweisungen an Namen, an denen ein Geheimnis hängt (Befund M5): KEY=wert, key: wert, "key": "wert", 'key' => 'wert'.
// Der Wert wird unabhängig von seiner Länge ersetzt, Name und Anführungszeichen bleiben stehen (JSON und Code bleiben gültig).
// Zwei Klassen von Namen:
//   stark     Passwort-, Secret- und Credential-Namen (DB_PASSWORD, client_secret, dbPassword, db_pass, Kennwort)
//   schluessel zusammengesetzte Key-/Token-Namen (API_KEY, access_token, apiKey, X-Api-Key, TOKEN_GITHUB)
// Nackte Namen „key“ und „token“ bleiben beim Muster „schluesselwort-wert“ (erst ab 16 zufälligen Zeichen): In Entwürfen ist
// { key: "home" } gewöhnlicher Code. Ein Muster-Filter bleibt lückenhaft; die eigentliche Schranke sind die Datei-Regeln.
const NAME_STARK = '(?:[A-Za-z0-9]+[_.-])*(?:[A-Za-z0-9]*(?:[Pp][Aa][Ss][Ss](?:[Ww][Oo][Rr][DdTt]|[Ww][Dd]|[Pp][Hh][Rr][Aa][Ss][Ee])|[Kk][Ee][Nn][Nn][Ww][Oo][Rr][Tt]|[Ss][Ee][Cc][Rr][Ee][Tt]|[Cc][Rr][Ee][Dd][Ee][Nn][Tt][Ii][Aa][Ll])[A-Za-z0-9]*|[Pp][Aa][Ss][Ss]|[Pp][Ww][Dd])(?:[_-][A-Za-z0-9]+)*';
const ENV_HARMLOS = '(?:ID|IDS|FILE|PATH|URL|URI|NAME|TTL|SIZE|LEN|LENGTH|TYPE|HEADER|PREFIX|ALGO|ALGORITHM|EXPIRY|EXPIRES|LIFETIME|LIMIT|COUNT)';
const NAME_SCHLUESSEL = '(?:'
  + '(?:[A-Za-z0-9]+[_.-])+(?:[Kk][Ee][Yy]|[Tt][Oo][Kk][Ee][Nn])'                 // api_key, access-token, X-Api-Key
  + '|[Aa][Pp][Ii][_-]?[Kk][Ee][Yy]'                                               // apikey, api-key
  + '|[a-z][A-Za-z0-9]*(?:Key|Token)'                                              // apiKey, accessToken
  + `|(?:[A-Z0-9]+_)*(?:KEY|TOKEN)(?:_(?!${ENV_HARMLOS}(?![A-Z0-9]))[A-Z0-9]+)+`   // API_KEY_PROD, TOKEN_GITHUB
  + '|TOKEN'                                                                        // TOKEN=… in Umgebungsdateien
  + ')';
const TRENNER = '[ \\t]*(?::|=>|=(?![=~]))[ \\t]*'; // nie über Zeilen hinweg
const WERT = '(?:\\\\"((?:(?!\\\\").)*)\\\\"|"((?:[^"\\\\\\n]|\\\\.)*)"|\'((?:[^\'\\\\\\n]|\\\\.)*)\'|([^\\s"\'`,;&<>]+))';
const zuweisungsRe = (name) => new RegExp(`(?<![A-Za-z0-9_.-])(${name})((?:\\\\?["'])?${TRENNER})${WERT}`, 'g');
/** Werte, die kein Geheimnis sind: Typen, Wahrheitswerte, Platzhalter, Verweise auf die Umgebung, bloße Beschriftungen. */
const WERT_HARMLOS = /^(?:null|none|nil|undefined|true|false|yes|no|ja|nein|string|str|number|int|integer|boolean|bool|any|unknown|bytes|text|varchar|object|required|optional|[x*.…•_-]+|\d{1,3})$/i; // auch kurze Zahlen (Längen, Zähler)
const WERT_VERWEIS = /^(?:\$|\{\{|%\(|process\.env\b|os\.environ\b|env\.|ENV\[|getenv\b|secrets\.|vault:)/;
const WERT_WIE_NAME = /^(?:pass(?:wor[dt])?|kennwort|geheim(?:nis)?|secret|token|key|schl(?:ü|ue)ssel|api[- ]?key)$/i;
const WERT_AUSDRUCK = /[([{]|^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/; // Aufruf, Index oder Pfad wie form.feld.value

function zuweisungsErsatz(klasse) {
  return (m, name, trenner, vEsc, vDq, vSq, vRoh, offset, ganz) => {
    const zitiert = vRoh === undefined;
    const wert = vEsc !== undefined ? vEsc : vDq !== undefined ? vDq : vSq !== undefined ? vSq : vRoh;
    if (!wert || wert.includes(MASKE.slice(1, -1))) return m;
    if (WERT_HARMLOS.test(wert) || WERT_WIE_NAME.test(wert) || (!zitiert && WERT_VERWEIS.test(wert))) return m;
    const mitGleich = trenner.includes('=');
    const eng = !/\s/.test(trenner);
    const zufall = /[0-9]/.test(wert) && /[A-Za-z]/.test(wert);
    let ersetzen;
    if (klasse === 'stark') {
      if (zitiert) ersetzen = true;
      else if (mitGleich) ersetzen = eng || !WERT_AUSDRUCK.test(wert);
      else if (WERT_AUSDRUCK.test(wert)) ersetzen = false;
      // „Passwort: bitte selbst setzen“ ist ein Satz, „password: hunter2“ und „Passwort: geheim“ am Zeilenende sind Werte.
      else ersetzen = /[^A-Za-zÄÖÜäöüß]/.test(wert.replace(/[.!?:)\]]+$/, '')) || /^[ \t]*(?:\r?\n|$)/.test(ganz.slice(offset + m.length));
    } else {
      if (wert.startsWith('#')) return m; // Farbwert
      if (!zitiert && mitGleich && eng) ersetzen = true; // Umgebungsdatei, Adress-Parameter
      else ersetzen = wert.length >= 6 && zufall && (zitiert || !WERT_AUSDRUCK.test(wert));
    }
    if (!ersetzen) return m;
    const q = vEsc !== undefined ? '\\"' : vDq !== undefined ? '"' : vSq !== undefined ? "'" : '';
    return name + trenner + q + MASKE + q;
  };
}

/**
 * Geheimnis-Muster (PLAN 3.6). Jedes Muster ersetzt den ganzen Treffer; bei Zuweisungen bleibt das Schlüsselwort stehen.
 * Bewusst auch die nackten Präfixe (z. B. in einem Bericht über Token-Formate), damit die Muster-Suche über
 * alle Antworten immer 0 Treffer liefert (Kriterium E5).
 */
const GEHEIMNIS_MUSTER = [
  { name: 'privater-schluessel', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g },
  { name: 'privater-schluessel-kopf', re: /BEGIN [A-Z ]*PRIVATE KEY/g },
  { name: 'anthropic', re: /sk-ant-[A-Za-z0-9_-]*/g },
  { name: 'github', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]*/g },
  { name: 'github-pat', re: /\bgithub_pat_[A-Za-z0-9_]*/g },
  { name: 'netlify', re: /\bnfp_[A-Za-z0-9]{16,}/g },
  { name: 'openai', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g },
  { name: 'aws', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'slack', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { name: 'tailscale', re: /\btskey-[a-z]+-[A-Za-z0-9-]{8,}/g },
  { name: 'stripe', re: /\b(?:sk|rk|whsec)_(?:live|test)?_?[A-Za-z0-9]{16,}/g },
  { name: 'jwt', re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g },
  // Verbindungs-Adressen mit Zugang: nutzer:passwort@, auch ohne Nutzer (redis://:passwort@) und mit „@“ oder „:“ im Passwort.
  // Der Blick zurück verankert den Anfang am Wortanfang: so bleibt die Suche auch bei langen Zeichenketten linear.
  { name: 'url-zugang', re: /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)[^\s:/@?#]*:[^\s/?#]+@/gi, ersatz: (m, p1) => p1 + MASKE + '@' },
  // Authorization-Kopfzeile und Bearer-Tokens, unabhängig von der Länge.
  {
    name: 'authorization',
    re: /\b((?:Proxy-)?Authorization[ \t]*[:=][ \t]*["']?)(?:(Bearer|Basic|Token|Digest|Negotiate|ApiKey)([ \t]+))?([^\s"',;<>]{4,})/gi,
    ersatz: (m, kopf, art, luecke, wert) => ((art || /[0-9]/.test(wert)) && !wert.includes(MASKE.slice(1, -1)) ? kopf + (art ? art + luecke : '') + MASKE : m),
  },
  { name: 'bearer', re: /\b(Bearer[ \t]+)([A-Za-z0-9._~+/=-]{8,})/gi, ersatz: (m, kopf, wert) => (/[0-9]/.test(wert) && /[A-Za-z]/.test(wert) ? kopf + MASKE : m) },
  // Kommandozeile: --password wert, --token "wert"
  {
    name: 'schalter',
    re: /(?<![A-Za-z0-9-])(--(?:pass(?:wor[dt]|wd)?|pwd|kennwort|secret|token|api[-_]?key|(?:auth|access)[-_]token)(?:[ \t]+|=))("[^"\n]*"|'[^'\n]*'|[^\s"'<>-][^\s"'<>]*)/gi,
    // Mit Leerzeichen nur, wenn es nach einem Wert aussieht („--token steht vor …“ ist ein Satz).
    ersatz: (m, kopf, wert) => (WERT_VERWEIS.test(wert) || wert.includes(MASKE.slice(1, -1)) || (!kopf.endsWith('=') && !/^["']|[^A-Za-zÄÖÜäöüß]/.test(wert)) ? m : kopf + MASKE),
  },
  { name: 'zuweisung-stark', re: zuweisungsRe(NAME_STARK), ersatz: zuweisungsErsatz('stark') },
  { name: 'zuweisung-schluessel', re: zuweisungsRe(NAME_SCHLUESSEL), ersatz: zuweisungsErsatz('schluessel') },
  // Was nach „password=“ aussieht, verschwindet ganz – auch das nackte Präfix und zusammengesetzte Namen wie DB_PASSWORD= (Kriterium E5).
  { name: 'passwort-zuweisung', re: /(?<![A-Za-z0-9_.-])(?:[A-Za-z0-9_.-]*(?:password|passwort|passwd)|(?:[A-Za-z0-9_.-]*[_.-])?(?:pass|pwd))\s*=\s*(?:\\?"[^"\n]*"|'[^'\n]*'|\S*)/gi },
  {
    name: 'schluesselwort-wert',
    re: /\b((?:[a-z0-9]+[_-])*(?:token|secret|passwort|password|passwd|apikey|api[_-]key|key|credential|bearer|authorization)s?)(\s*[:=]\s*|\s+)(["']?)([A-Za-z0-9_\-/+=.]{16,})\3/gi,
    // Nur maskieren, wenn der Wert nach Zufall aussieht (Ziffern und Buchstaben). Ohne „:“ oder „=“ erst ab 24 Zeichen.
    ersatz: (m, wort, trenner, q, wert) => (/[0-9]/.test(wert) && /[A-Za-z]/.test(wert) && (/[:=]/.test(trenner) || wert.length >= 24) ? wort + trenner + MASKE : m),
  },
];

/** Ersetzt Geheimnisse durch „[ausgeblendet]“. Liefert Text und Zahl der Treffer (ohne die Werte). */
function maskiere(text) {
  if (typeof text !== 'string' || !text) return { text: text == null ? '' : String(text), treffer: 0 };
  let treffer = 0;
  let out = text;
  for (const m of GEHEIMNIS_MUSTER) {
    m.re.lastIndex = 0;
    out = out.replace(m.re, (...a) => {
      const neu = m.ersatz ? m.ersatz(...a) : MASKE;
      if (neu !== a[0]) treffer++;
      return neu;
    });
  }
  return { text: out, treffer };
}
const hatGeheimnis = (text) => maskiere(text).treffer > 0;

/** JSON Schema (2020-12) des Inbox-Eintrags. `cockpit-inbox schema` gibt es aus; SCHEMA.json ist eine Kopie davon. */
const ZEIT = { type: 'string', format: 'date-time' };
const SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'cockpit.inbox/1',
  title: 'Cockpit-Inbox: ein Eintrag (Frage, Freigabe oder Info)',
  type: 'object',
  additionalProperties: false,
  required: ['schema', 'id', 'version', 'erstellt', 'aktualisiert', 'projekt', 'art', 'titel', 'frage', 'status', 'von', 'verlauf'],
  properties: {
    schema: { const: SCHEMA_NAME },
    id: { type: 'string', pattern: '^[0-9]{8}-[0-9]{6}_[a-z0-9][a-z0-9-]*_[a-z0-9][a-z0-9-]*$', maxLength: 120 },
    version: { type: 'integer', minimum: 1 },
    erstellt: ZEIT,
    aktualisiert: ZEIT,
    projekt: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$', maxLength: 60 },
    art: { enum: ARTEN },
    titel: { type: 'string', minLength: 1, maxLength: 80 },
    frage: { type: 'string', minLength: 1, maxLength: 2000 },
    optionen: {
      type: 'array', maxItems: 8,
      items: {
        type: 'object', additionalProperties: false, required: ['id', 'label'],
        properties: { id: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{0,11}$' }, label: { type: 'string', minLength: 1, maxLength: 120 }, beschreibung: { type: 'string', maxLength: 400 } },
      },
    },
    empfehlung: {
      type: ['object', 'null'], additionalProperties: false, required: ['grund'],
      properties: { option: { type: ['string', 'null'] }, grund: { type: 'string', maxLength: 400 } },
    },
    dringlichkeit: { enum: ['normal', 'hoch'] },
    frist: { type: ['string', 'null'], format: 'date-time' },
    anhaenge: { type: 'array', maxItems: 10, items: { type: 'string', minLength: 1, maxLength: 300 } },
    quelle: { type: 'string', maxLength: 40 },
    von: {
      type: 'object', additionalProperties: false, required: ['agent'],
      properties: {
        agent: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,39}$' },
        sitzung_name: { type: ['string', 'null'], maxLength: 80 },
        session_id: { type: ['string', 'null'], maxLength: 120 },
        rc_session: { type: ['string', 'null'], maxLength: 120 },
        cwd: { type: ['string', 'null'], maxLength: 300 },
      },
    },
    status: { enum: STATUS },
    antwort: {
      type: ['object', 'null'], additionalProperties: false, required: ['text', 'von', 'kanal', 'zeit'],
      properties: { text: { type: 'string', maxLength: 2000 }, option: { type: ['string', 'null'] }, von: { type: 'string', maxLength: 40 }, kanal: { enum: ['app', 'cockpit'] }, zeit: ZEIT },
    },
    verlauf: {
      type: 'array', minItems: 1, maxItems: 200,
      items: {
        type: 'object', additionalProperties: false, required: ['zeit', 'status', 'von'],
        properties: { zeit: ZEIT, status: { enum: STATUS }, von: { type: 'string', maxLength: 40 }, notiz: { type: 'string', maxLength: 400 } },
      },
    },
  },
};

const FELDNAME = { titel: 'Titel', frage: 'Text' };
const typVon = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);

/** Kleiner Prüfer für den hier benutzten Teil von JSON Schema. Liefert eine Liste verständlicher Fehler. */
function pruefeSchema(wert, schema = SCHEMA, pfad = '') {
  const fehler = [];
  const wo = pfad || 'Eintrag';
  if (schema.const !== undefined) { if (wert !== schema.const) fehler.push(`${wo}: muss „${schema.const}“ sein`); return fehler; }
  if (schema.enum) { if (!schema.enum.includes(wert)) fehler.push(`${wo}: unbekannter Wert „${String(wert).slice(0, 40)}“ (erlaubt: ${schema.enum.join(', ')})`); return fehler; }
  if (schema.type) {
    const erlaubt = Array.isArray(schema.type) ? schema.type : [schema.type];
    const t = typVon(wert);
    if (!erlaubt.includes(t) && !(t === 'integer' && erlaubt.includes('number'))) { fehler.push(`${wo}: falscher Typ (${t} statt ${erlaubt.join(' oder ')})`); return fehler; }
  }
  if (typeof wert === 'string') {
    if (schema.minLength && wert.length < schema.minLength) fehler.push(`${wo}: darf nicht leer sein`);
    if (schema.maxLength && wert.length > schema.maxLength) fehler.push(`${FELDNAME[pfad] || wo} länger als ${schema.maxLength} Zeichen (${wert.length})`);
    if (schema.pattern && !new RegExp(schema.pattern).test(wert)) fehler.push(`${wo}: ungültige Schreibweise`);
    if (schema.format === 'date-time' && !(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(wert) && !Number.isNaN(Date.parse(wert)))) fehler.push(`${wo}: keine gültige ISO-Zeit`);
  }
  if (typeof wert === 'number' && schema.minimum !== undefined && wert < schema.minimum) fehler.push(`${wo}: kleiner als ${schema.minimum}`);
  if (Array.isArray(wert)) {
    if (schema.minItems && wert.length < schema.minItems) fehler.push(`${wo}: braucht mindestens ${schema.minItems} Eintrag`);
    if (schema.maxItems && wert.length > schema.maxItems) fehler.push(`${wo}: höchstens ${schema.maxItems} Einträge`);
    if (schema.items) wert.forEach((x, i) => fehler.push(...pruefeSchema(x, schema.items, `${wo}[${i}]`)));
  }
  if (wert && typeof wert === 'object' && !Array.isArray(wert) && schema.properties) {
    const fehlt = (schema.required || []).filter((k) => wert[k] === undefined || wert[k] === null || wert[k] === '');
    if (fehlt.length) fehler.push(`Pflichtfeld fehlt: ${fehlt.map((k) => (pfad ? pfad + '.' : '') + k).join(', ')}`);
    for (const [k, v] of Object.entries(wert)) {
      const s = schema.properties[k];
      if (!s) { if (schema.additionalProperties === false) fehler.push(`${wo}: unbekanntes Feld „${k}“`); continue; }
      if (fehlt.includes(k)) continue;
      fehler.push(...pruefeSchema(v, s, (pfad ? pfad + '.' : '') + k));
    }
  }
  return fehler;
}

/** Alle Texte eines Eintrags, die ein Mensch zu sehen bekommt (für Geheimnis- und Wortsperre). */
function sichtbareTexte(e) {
  const t = [['titel', e.titel], ['frage', e.frage]];
  for (const o of Array.isArray(e.optionen) ? e.optionen : []) { t.push(['optionen', o && o.label], ['optionen', o && o.beschreibung]); }
  if (e.empfehlung) t.push(['empfehlung.grund', e.empfehlung.grund]);
  if (e.antwort) t.push(['antwort.text', e.antwort.text]);
  for (const v of Array.isArray(e.verlauf) ? e.verlauf : []) t.push(['verlauf.notiz', v && v.notiz]);
  return t.filter(([, v]) => typeof v === 'string' && v);
}

/**
 * Vollständige Prüfung eines Eintrags: Schema, Register-Slug, Bezüge, Geheimnis-Muster, Wortsperre.
 * opts: { slugs: Set|Array, dateiname?: string, sperrworte?: string[] } → Liste der Fehler (leer = gültig).
 */
function pruefeEintrag(e, opts = {}) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return ['Datei enthält kein JSON-Objekt'];
  const fehler = pruefeSchema(e);
  if (fehler.length) return fehler;
  const slugs = new Set(opts.slugs || []);
  if (e.projekt !== 'hq' && !slugs.has(e.projekt)) fehler.push(`Projekt nicht im Register: ${e.projekt}`);
  if (opts.dateiname && opts.dateiname.replace(/\.json$/, '') !== e.id) fehler.push('Dateiname und id stimmen nicht überein');
  const ids = new Set((e.optionen || []).map((o) => o.id));
  if (ids.size !== (e.optionen || []).length) fehler.push('optionen: Kennungen doppelt');
  if (e.empfehlung && e.empfehlung.option && !ids.has(e.empfehlung.option)) fehler.push(`empfehlung.option „${e.empfehlung.option}“ gibt es nicht in optionen`);
  if (e.antwort && e.antwort.option && !ids.has(e.antwort.option)) fehler.push(`antwort.option „${e.antwort.option}“ gibt es nicht in optionen`);
  if (e.status === 'beantwortet' && !e.antwort) fehler.push('Status „beantwortet“ ohne antwort');
  if (e.verlauf[e.verlauf.length - 1].status !== e.status) fehler.push('Letzter Verlaufseintrag passt nicht zum Status');
  for (const [feld, text] of sichtbareTexte(e)) {
    if (hatGeheimnis(text)) fehler.push(`Geheimnis-Muster im Feld ${feld} (Wert wird nicht angezeigt)`);
    const w = findeSperrwort(text, opts.sperrworte);
    if (w) fehler.push(`Gesperrtes Thema im Feld ${feld}`);
  }
  return fehler;
}

function findeSperrwort(text, worte) {
  if (!worte || !worte.length || typeof text !== 'string') return null;
  const t = text.toLowerCase();
  return worte.find((w) => w && t.includes(String(w).toLowerCase())) || null;
}

/** Füllt fehlende freiwillige Felder mit ihren Standardwerten (für Leser wie das Cockpit). */
function normalisiere(e) {
  return {
    ...e,
    optionen: e.optionen || [], empfehlung: e.empfehlung || null, dringlichkeit: e.dringlichkeit || 'normal',
    frist: e.frist || null, anhaenge: e.anhaenge || [], antwort: e.antwort || null,
    von: { sitzung_name: null, session_id: null, rc_session: null, cwd: null, ...e.von },
  };
}

// ───────────────────────────── Pfade und Register ─────────────────────────────

const heim = () => process.env.HOME || os.homedir();
const expandiere = (p) => (p === '~' ? heim() : typeof p === 'string' && p.startsWith('~/') ? path.join(heim(), p.slice(2)) : p);
function kuerze(p) {
  const h = heim();
  return p === h ? '~' : p.startsWith(h + path.sep) ? '~/' + p.slice(h.length + 1) : p;
}
const liegtIn = (kind, eltern) => kind === eltern || kind.startsWith(eltern.endsWith(path.sep) ? eltern : eltern + path.sep);
const echt = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

function orte() {
  const hq = process.env.COCKPIT_HQ ? expandiere(process.env.COCKPIT_HQ) : path.dirname(path.dirname(echt(__filename) || __filename));
  return {
    hq,
    inbox: process.env.COCKPIT_INBOX ? expandiere(process.env.COCKPIT_INBOX) : path.join(hq, 'inbox'),
    register: process.env.COCKPIT_REGISTER ? expandiere(process.env.COCKPIT_REGISTER) : path.join(hq, 'cockpit', 'projekte.json'),
  };
}

function leseRegister(datei) {
  let r;
  try { r = JSON.parse(fs.readFileSync(datei, 'utf8')); } catch (err) { throw new Abbruch(`Projekt-Register nicht lesbar (${kuerze(datei)}): ${err.code || 'kein gültiges JSON'}`, 1); }
  if (!r || !Array.isArray(r.projekte)) throw new Abbruch('Projekt-Register hat kein Feld „projekte“', 1);
  return r;
}

/** Ordner, aus denen Anhänge kommen dürfen: Artefakt-Ordner der Projekte, Research-Ordner, weitere Ordner. */
function erlaubteWurzeln(register) {
  const w = [];
  for (const p of register.projekte) {
    if (!p.repo) continue;
    for (const o of p.artefakt_ordner || []) w.push(path.join(expandiere(p.repo), o));
  }
  if (register.research_ordner) w.push(expandiere(register.research_ordner));
  for (const x of register.weitere_ordner || []) if (x && x.pfad) w.push(expandiere(x.pfad));
  return w.map((x) => path.resolve(x));
}

/** Prüft einen Anhang gegen die Positivliste. Liefert den gekürzten Pfad (~/…) oder wirft einen Abbruch. */
function pruefeAnhang(roh, register) {
  const abs = path.resolve(expandiere(roh));
  const ziel = echt(abs);
  if (!ziel) throw new Abbruch(`Anhang nicht gefunden: ${kuerze(abs)}`, 3);
  if (!fs.statSync(ziel).isFile()) throw new Abbruch(`Anhang ist keine Datei: ${kuerze(abs)}`, 3);
  for (const s of register.sperr_ordner || []) {
    const sp = echt(expandiere(s)) || path.resolve(expandiere(s));
    if (liegtIn(ziel, sp) || liegtIn(abs, path.resolve(expandiere(s)))) throw new Abbruch('Anhang liegt in einem gesperrten Ordner', 3);
  }
  for (const w of erlaubteWurzeln(register)) {
    const we = echt(w);
    if (!we || !liegtIn(ziel, we) || !liegtIn(abs, w)) continue;
    const rel = path.relative(we, ziel).split(path.sep);
    const name = rel.pop();
    const grund = ausschlussGrund(rel, name);
    if (grund) throw new Abbruch(`Anhang nicht erlaubt (${grund}): ${kuerze(abs)}`, 3);
    if (fs.statSync(ziel).size > MAX_BYTES) throw new Abbruch('Anhang größer als 50 MB', 3);
    return kuerze(abs);
  }
  throw new Abbruch(`Anhang liegt außerhalb der freigegebenen Ordner: ${kuerze(abs)}\n  Erlaubt sind die Artefakt-Ordner der Projekte (z. B. design/), der Research-Ordner und die weiteren Ordner aus dem Register.`, 3);
}

// ───────────────────────────── Dateien lesen und schreiben ─────────────────────────────

class Abbruch extends Error { constructor(text, code = 1) { super(text); this.code = code; } }

const jetzt = () => new Date(process.env.COCKPIT_JETZT || Date.now());
const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

function schreibeAtomar(datei, obj) {
  const tmp = path.join(path.dirname(datei), `.${path.basename(datei)}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, datei);
}

function mitSperre(datei, fn) {
  const sperre = datei + '.lock';
  for (let i = 0; ; i++) {
    try { fs.closeSync(fs.openSync(sperre, 'wx', 0o600)); break; } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      try { if (Date.now() - fs.statSync(sperre).mtimeMs > 30000) fs.unlinkSync(sperre); } catch { /* gerade freigegeben */ }
      if (i >= 40) throw new Abbruch('Eintrag wird gerade von jemand anderem geschrieben. Bitte noch einmal versuchen.', 4);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try { return fn(); } finally { try { fs.unlinkSync(sperre); } catch { /* egal */ } }
}

function leseEintrag(inbox, id) {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Abbruch(`Ungültige Kennung: ${id}`, 2);
  const datei = path.join(inbox, id + '.json');
  let text;
  try { text = fs.readFileSync(datei, 'utf8'); } catch { throw new Abbruch(`Eintrag nicht gefunden: ${id}`, 1); }
  try { return { datei, eintrag: JSON.parse(text) }; } catch { throw new Abbruch(`Eintrag ist kein gültiges JSON: ${id}`, 1); }
}

/**
 * Ändert einen Eintrag mit Versionsprüfung: lesen, ändern, unter Sperre erneut lesen; hat sich die Version
 * inzwischen geändert, wird neu gelesen und die Änderung wiederholt (höchstens 5-mal).
 */
function aendere(inbox, id, slugs, sperrworte, fn, erwartet) {
  for (let versuch = 0; versuch < 5; versuch++) {
    const { datei, eintrag } = leseEintrag(inbox, id);
    if (erwartet != null && eintrag.version !== erwartet) throw new Abbruch(`Versionskonflikt: erwartet ${erwartet}, gefunden ${eintrag.version}. Bitte neu lesen.`, 4);
    const v = eintrag.version;
    const neu = fn(JSON.parse(JSON.stringify(eintrag)));
    neu.version = v + 1;
    neu.aktualisiert = iso(jetzt());
    const fehler = pruefeEintrag(neu, { slugs, dateiname: path.basename(datei), sperrworte });
    if (fehler.length) throw new Abbruch('Änderung abgelehnt:\n  - ' + fehler.join('\n  - '), hatGeheimnisFehler(fehler) ? 3 : 1);
    const ok = mitSperre(datei, () => {
      const stand = JSON.parse(fs.readFileSync(datei, 'utf8'));
      if (stand.version !== v) return false;
      schreibeAtomar(datei, neu);
      return true;
    });
    if (ok) return neu;
  }
  throw new Abbruch('Versionskonflikt: Der Eintrag wurde mehrfach gleichzeitig geändert. Bitte neu lesen.', 4);
}
const hatGeheimnisFehler = (f) => f.some((x) => /Geheimnis-Muster|Gesperrtes Thema/.test(x));

function alleDateien(inbox) {
  let namen;
  try { namen = fs.readdirSync(inbox); } catch { return []; }
  return namen.filter((n) => n.endsWith('.json') && n !== 'SCHEMA.json' && !n.startsWith('.')).sort();
}

// ───────────────────────────── Kommandozeile ─────────────────────────────

const MEHRFACH = new Set(['option', 'option-text', 'anhang']);
const SCHALTER = new Set(['dringend', 'json', 'trocken', 'hilfe', 'help']);
function leseArgumente(argv) {
  const opt = {}; const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { rest.push(a); continue; }
    let [k, v] = a.slice(2).split(/=(.*)/s, 2);
    if (SCHALTER.has(k)) { opt[k] = true; continue; }
    if (v === undefined) { v = argv[++i]; if (v === undefined) throw new Abbruch(`Wert fehlt für --${k}`, 2); }
    if (MEHRFACH.has(k)) (opt[k] = opt[k] || []).push(v); else opt[k] = v;
  }
  return { opt, rest };
}

const kurzform = (s) => String(s).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'eintrag';

function zeitstempel(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

function leseFrist(s) {
  if (!s) return null;
  const d = new Date(s); // ohne Zeitzone gilt die Ortszeit des Servers
  if (Number.isNaN(d.getTime())) throw new Abbruch(`--frist ist keine gültige Zeit: ${s} (Beispiel: 2026-11-14T18:00)`, 2);
  return iso(d);
}

/** Lehnt Aufrufe aus gesperrten Ordnern ab (z. B. Finanz-Sitzung): dort legt niemand Einträge im HQ an. */
function pruefeSitzungsort(register) {
  const kandidaten = [process.cwd(), process.env.CLAUDE_PROJECT_DIR, process.env.PWD].filter(Boolean).map((p) => path.resolve(p));
  for (const s of register.sperr_ordner || []) {
    const roh = path.resolve(expandiere(s));
    const sp = echt(roh) || roh;
    for (const k of kandidaten) {
      const ke = echt(k) || k;
      if (liegtIn(ke, sp) || liegtIn(k, roh)) throw new Abbruch('Abgelehnt: Sitzungen aus einem gesperrten Ordner legen keine Inbox-Einträge an und lesen keine.', 3);
    }
  }
}

function anlegen(art, opt, ctx) {
  const { inbox, register, slugs, sperrworte } = ctx;
  const agent = opt.agent || process.env.COCKPIT_AGENT;
  if (!agent) throw new Abbruch('Wer fragt? Bitte --agent <name> angeben (z. B. --agent designer).', 2);
  for (const k of ['projekt', 'titel', 'text']) if (!opt[k]) throw new Abbruch(`--${k} fehlt.`, 2);
  if (opt.projekt !== 'hq' && !slugs.has(opt.projekt)) throw new Abbruch(`Projekt „${opt.projekt}“ steht nicht im Register. Bekannt: ${[...slugs, 'hq'].join(', ')}`, 1);
  const optionen = (opt.option || []).map((o) => {
    const [id, label] = o.split(/=(.*)/s, 2);
    if (!label) throw new Abbruch(`--option braucht die Form kennung="Text", z. B. --option a="Variante A"`, 2);
    const b = (opt['option-text'] || []).map((x) => x.split(/=(.*)/s, 2)).find(([k]) => k === id);
    return b && b[1] ? { id, label, beschreibung: b[1] } : { id, label };
  });
  if (opt.empfehlung && !optionen.some((o) => o.id === opt.empfehlung)) throw new Abbruch(`--empfehlung „${opt.empfehlung}“ gibt es nicht bei den Optionen.`, 2);
  if (opt.empfehlung && !opt.grund) throw new Abbruch('Zur Empfehlung gehört ein Grund: --grund "…"', 2);
  const anhaenge = (opt.anhang || []).map((a) => pruefeAnhang(a, register));
  const d = jetzt();
  const basis = `${zeitstempel(d)}_${opt.projekt}_${kurzform(opt.kurz || opt.titel)}`;
  const zeit = iso(d);
  const eintrag = {
    schema: SCHEMA_NAME, id: basis, version: 1, erstellt: zeit, aktualisiert: zeit,
    projekt: opt.projekt, art, titel: opt.titel, frage: opt.text, optionen,
    empfehlung: opt.empfehlung || opt.grund ? { option: opt.empfehlung || null, grund: opt.grund || '' } : null,
    dringlichkeit: opt.dringend ? 'hoch' : 'normal', frist: leseFrist(opt.frist), anhaenge,
    ...(opt.quelle ? { quelle: opt.quelle } : {}),
    von: {
      agent, sitzung_name: opt.sitzung || process.env.COCKPIT_SITZUNG || null,
      session_id: process.env.CLAUDE_CODE_SESSION_ID || null, rc_session: process.env.CLAUDE_CODE_BRIDGE_SESSION_ID || null,
      cwd: kuerze(process.cwd()),
    },
    status: 'offen', antwort: null, verlauf: [{ zeit, status: 'offen', von: agent }],
  };
  fs.mkdirSync(inbox, { recursive: true, mode: 0o700 });
  for (let n = 1; n < 50; n++) {
    eintrag.id = n === 1 ? basis : `${basis}-${n}`;
    const fehler = pruefeEintrag(eintrag, { slugs, sperrworte });
    if (fehler.length) throw new Abbruch('Eintrag abgelehnt:\n  - ' + fehler.join('\n  - ') + (hatGeheimnisFehler(fehler) ? '\n  Passwörter, Tokens, Keys und gesperrte Themen gehören nie in die Inbox.' : ''), hatGeheimnisFehler(fehler) ? 3 : 1);
    const datei = path.join(inbox, eintrag.id + '.json');
    const tmp = path.join(inbox, `.${eintrag.id}.${process.pid}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(eintrag, null, 2) + '\n', { mode: 0o600 });
    try { fs.linkSync(tmp, datei); fs.unlinkSync(tmp); return eintrag; } catch (err) { fs.unlinkSync(tmp); if (err.code !== 'EEXIST') throw err; }
  }
  throw new Abbruch('Konnte keine freie Kennung finden.', 1);
}

function pruefen(ctx, opt) {
  const { inbox, slugs, sperrworte } = ctx;
  const maxTage = Number(opt['max-alter-tage'] || 7);
  const ergebnis = { ordner: kuerze(inbox), gesamt: 0, gueltig: 0, fehlerhaft: [], lange_offen: [] };
  for (const name of alleDateien(inbox)) {
    ergebnis.gesamt++;
    let e;
    try { e = JSON.parse(fs.readFileSync(path.join(inbox, name), 'utf8')); } catch { ergebnis.fehlerhaft.push({ datei: name, fehler: ['Datei ist kein gültiges JSON'] }); continue; }
    const fehler = pruefeEintrag(e, { slugs, dateiname: name, sperrworte });
    if (fehler.length) { ergebnis.fehlerhaft.push({ datei: name, fehler }); continue; }
    ergebnis.gueltig++;
    const tage = Math.floor((jetzt() - Date.parse(e.erstellt)) / 86400000);
    if (e.status === 'offen' && tage > maxTage) ergebnis.lange_offen.push({ id: e.id, tage, titel: e.titel });
  }
  return ergebnis;
}

function archivieren(ctx, opt) {
  const { inbox, slugs, sperrworte } = ctx;
  const tage = Number(opt.tage || 30);
  const verschoben = [];
  for (const name of alleDateien(inbox)) {
    let e;
    try { e = JSON.parse(fs.readFileSync(path.join(inbox, name), 'utf8')); } catch { continue; }
    if (pruefeEintrag(e, { slugs, dateiname: name, sperrworte }).length) continue; // fehlerhafte bleiben sichtbar liegen
    if (!['erledigt', 'zurueckgezogen'].includes(e.status)) continue;
    if ((jetzt() - Date.parse(e.aktualisiert)) / 86400000 < tage) continue;
    const ziel = path.join(inbox, 'archiv', e.aktualisiert.slice(0, 7));
    if (!opt.trocken) { fs.mkdirSync(ziel, { recursive: true, mode: 0o700 }); fs.renameSync(path.join(inbox, name), path.join(ziel, name)); }
    verschoben.push(`archiv/${e.aktualisiert.slice(0, 7)}/${name}`);
  }
  return verschoben;
}

const HILFE = `cockpit-inbox – offene Fragen und Freigaben für das Cockpit

Anlegen (gibt die Kennung aus):
  cockpit-inbox frage|freigabe|info --agent <name> --projekt <slug> --titel "…" --text "…"
      [--option a="…" --option b="…"] [--option-text a="Beschreibung"] [--empfehlung a --grund "…"]
      [--anhang <pfad>] [--dringend] [--frist 2026-11-14T18:00] [--sitzung <name>] [--kurz <kurzname>]

Ändern:
  cockpit-inbox antwort  <id> --text "…" [--option a] --kanal app|cockpit [--von <name>]
  cockpit-inbox erledigt <id> [--notiz "…"] [--agent <name>]
  cockpit-inbox zurueck  <id> --grund "…" [--agent <name>]

Lesen und pflegen:
  cockpit-inbox offen [--projekt <slug>] [--json]      offene und beantwortete Einträge
  cockpit-inbox pruefen [--json] [--max-alter-tage 7]  alle Dateien gegen das Schema prüfen
  cockpit-inbox archivieren [--tage 30] [--trocken]    Erledigtes nach archiv/JJJJ-MM/ verschieben
  cockpit-inbox schema                                 JSON Schema ausgeben

Regeln: Titel höchstens 80 Zeichen, Text höchstens 2.000. Keine Passwörter, Tokens, Keys, Finanzdaten
oder Personendaten von Endkunden. Anhänge nur als Pfad zu Dateien in den freigegebenen Ordnern.
Rückgabewerte: 0 ok · 1 Prüfung fehlgeschlagen · 2 falscher Aufruf · 3 abgelehnt (Geheimnis, Anhang, gesperrter Ort) · 4 Versionskonflikt`;

function hauptprogramm(argv) {
  const { opt, rest } = leseArgumente(argv);
  const befehl = rest[0];
  if (!befehl || opt.hilfe || opt.help || befehl === 'hilfe' || befehl === 'help') return { text: HILFE, code: befehl || opt.hilfe || opt.help ? 0 : 2 };
  if (befehl === 'schema') return { text: JSON.stringify(SCHEMA, null, 2), code: 0 };
  const o = orte();
  const register = leseRegister(o.register);
  pruefeSitzungsort(register);
  const ctx = { inbox: o.inbox, register, slugs: new Set(register.projekte.map((p) => p.slug)), sperrworte: register.sperr_worte || [] };
  const akteur = opt.agent || process.env.COCKPIT_AGENT || 'agent';

  if (ARTEN.includes(befehl)) return { text: anlegen(befehl, opt, ctx).id, code: 0 };

  if (befehl === 'antwort') {
    const id = rest[1];
    if (!id || !opt.text) throw new Abbruch('Aufruf: cockpit-inbox antwort <id> --text "…" [--option a] --kanal app', 2);
    if (!['app', 'cockpit'].includes(opt.kanal || 'app')) throw new Abbruch('--kanal muss app oder cockpit sein.', 2);
    const zeit = iso(jetzt());
    const von = opt.von || register.nutzer || 'nutzer';
    const e = aendere(ctx.inbox, id, ctx.slugs, ctx.sperrworte, (x) => {
      if (x.status !== 'offen' && x.status !== 'beantwortet') throw new Abbruch(`Eintrag ist schon ${x.status}.`, 1);
      x.antwort = { text: opt.text, option: (Array.isArray(opt.option) ? opt.option[0] : opt.option) || null, von, kanal: opt.kanal || 'app', zeit };
      x.status = 'beantwortet'; x.verlauf.push({ zeit, status: 'beantwortet', von });
      return x;
    }, opt['erwartet-version'] ? Number(opt['erwartet-version']) : null);
    return { text: `${e.id} beantwortet (Version ${e.version})`, code: 0 };
  }
  if (befehl === 'erledigt' || befehl === 'zurueck') {
    const id = rest[1];
    if (!id) throw new Abbruch(`Aufruf: cockpit-inbox ${befehl} <id>`, 2);
    if (befehl === 'zurueck' && !opt.grund) throw new Abbruch('Bitte --grund "…" angeben.', 2);
    const ziel = befehl === 'erledigt' ? 'erledigt' : 'zurueckgezogen';
    const zeit = iso(jetzt());
    const notiz = befehl === 'erledigt' ? opt.notiz : opt.grund;
    const e = aendere(ctx.inbox, id, ctx.slugs, ctx.sperrworte, (x) => {
      if (x.status === ziel) throw new Abbruch(`Eintrag ist schon ${ziel}.`, 1);
      x.status = ziel; x.verlauf.push({ zeit, status: ziel, von: akteur, ...(notiz ? { notiz } : {}) });
      return x;
    });
    return { text: `${e.id} ${ziel} (Version ${e.version})`, code: 0 };
  }
  if (befehl === 'offen') {
    const liste = [];
    for (const name of alleDateien(ctx.inbox)) {
      let e;
      try { e = JSON.parse(fs.readFileSync(path.join(ctx.inbox, name), 'utf8')); } catch { continue; }
      if (pruefeEintrag(e, { slugs: ctx.slugs, dateiname: name, sperrworte: ctx.sperrworte }).length) continue;
      if (!['offen', 'beantwortet'].includes(e.status)) continue;
      if (opt.projekt && e.projekt !== opt.projekt) continue;
      liste.push(normalisiere(e));
    }
    liste.sort((a, b) => (a.status === b.status ? a.erstellt.localeCompare(b.erstellt) : a.status === 'beantwortet' ? -1 : 1));
    if (opt.json) return { text: JSON.stringify(liste, null, 2), code: 0 };
    if (!liste.length) return { text: 'Nichts offen.', code: 0 };
    const zeilen = liste.map((e) => {
      const kopf = `${e.status === 'beantwortet' ? 'BEANTWORTET' : 'offen      '}  ${e.id}\n             ${e.art} · ${e.projekt} · ${e.titel}`;
      return e.antwort ? `${kopf}\n             Antwort${e.antwort.option ? ` (Option ${e.antwort.option})` : ''}: ${e.antwort.text}\n             → umsetzen, danach: cockpit-inbox erledigt ${e.id}` : kopf;
    });
    return { text: zeilen.join('\n'), code: 0 };
  }
  if (befehl === 'pruefen') {
    const r = pruefen(ctx, opt);
    const code = r.fehlerhaft.length ? 1 : 0;
    if (opt.json) return { text: JSON.stringify(r, null, 2), code };
    const z = [`Inbox ${r.ordner}: ${r.gesamt} Dateien, ${r.gueltig} gültig, ${r.fehlerhaft.length} fehlerhaft`];
    for (const f of r.fehlerhaft) z.push(`  FEHLER ${f.datei}: ${f.fehler.join('; ')}`);
    for (const l of r.lange_offen) z.push(`  HINWEIS seit ${l.tage} Tagen offen: ${l.id} (${l.titel})`);
    return { text: z.join('\n'), code };
  }
  if (befehl === 'archivieren') {
    const v = archivieren(ctx, opt);
    return { text: v.length ? `${opt.trocken ? 'Würde verschieben' : 'Verschoben'}:\n  ${v.join('\n  ')}` : 'Nichts zu archivieren.', code: 0 };
  }
  throw new Abbruch(`Unbekannter Befehl: ${befehl}\n\n${HILFE}`, 2);
}

module.exports = {
  SCHEMA, SCHEMA_NAME, ARTEN, STATUS, MASKE, ENDUNGEN, SPERR_ORDNERNAMEN, SPERR_DATEIMUSTER, MAX_BYTES, GEHEIMNIS_MUSTER,
  ausschlussGrund, maskiere, hatGeheimnis, findeSperrwort, pruefeSchema, pruefeEintrag, normalisiere, hauptprogramm, anlegen, aendere, Abbruch,
};

if (require.main === module) {
  try {
    const r = hauptprogramm(process.argv.slice(2));
    if (r.text) process.stdout.write(r.text + '\n'); // Berichte (auch „pruefen“ mit Fehlern) gehen nach stdout, Abbrüche nach stderr
    process.exitCode = r.code;
  } catch (err) {
    if (err instanceof Abbruch) { process.stderr.write(`cockpit-inbox: ${err.message}\n`); process.exitCode = err.code; }
    else { process.stderr.write(`cockpit-inbox: unerwarteter Fehler (${err && err.code ? err.code : err && err.name})\n`); process.exitCode = 1; }
  }
}

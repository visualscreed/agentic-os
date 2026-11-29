#!/usr/bin/env node
'use strict';
/*
 * cockpit-inbox – offene Fragen, Freigaben, Infos und Aufträge als JSON-Datei je Eintrag (Format cockpit.inbox/1).
 *
 * Diese Datei ist zugleich die gemeinsame Regelquelle: Der Cockpit-Server importiert Schema, Prüfung,
 * Geheimnis-Muster und Datei-Regeln von hier, damit Werkzeug und Server nie auseinanderlaufen.
 * Keine Zusatzpakete, CommonJS, läuft mit dem System-Node. Installierte Kopie: <hq>/tools/cockpit-inbox,
 * daneben immer <hq>/tools/ticket.cjs (Ticket-Regeln für Freigaben mit Einmal-Ticket).
 *
 * Orte (nichts ist fest verdrahtet):
 *   HQ-Ordner   = $COCKPIT_HQ oder der Ordner über diesem Skript
 *   Inbox       = $COCKPIT_INBOX oder <hq>/inbox
 *   Register    = $COCKPIT_REGISTER oder <hq>/cockpit/projekte.json
 * `orte(hq)` mit HQ-Ordner liest keine Umgebungsvariable (für Wache und Hooks, F2/F15).
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const ticketRegeln = require('./ticket.cjs');

// ───────────────────────────── Gemeinsame Regeln ─────────────────────────────

const SCHEMA_NAME = 'cockpit.inbox/1';
const ARTEN = ['frage', 'freigabe', 'info', 'auftrag'];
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
const ID_MUSTER = '^[0-9]{8}-[0-9]{6}_[a-z0-9][a-z0-9-]*_[a-z0-9][a-z0-9-]*$';
const BASE64URL = (max) => ({ type: 'string', minLength: 1, maxLength: max, pattern: '^[A-Za-z0-9_-]+$' });
/** Einmal-Ticket an einer Freigabe (Push, Merge, Deploy). Regeln und Zeiten: werkzeuge/ticket.cjs. */
const TICKET = {
  type: ['object', 'null'], additionalProperties: false, required: ['aktion', 'befehl'],
  properties: {
    aktion: { enum: [...ticketRegeln.AKTIONEN] },
    befehl: { type: 'string', minLength: 1, maxLength: 300 }, // wie MAX_BEFEHL in ticket.cjs
    angaben: {
      type: 'array', maxItems: 6,
      items: {
        type: 'object', additionalProperties: false, required: ['k', 'v'],
        properties: { k: { type: 'string', minLength: 1, maxLength: 20 }, v: { type: 'string', minLength: 1, maxLength: 120 }, mono: { type: 'boolean' } },
      },
    },
    // sha256 der Skript-Datei, wenn der Befehl eine lokale Datei ausführt (ticket.skriptDatei); Teil des unterschriebenen Inhalts.
    skript_sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    freigabe: {
      type: 'object', additionalProperties: false, required: ['ausgestellt', 'zeit', 'gueltig_bis', 'unterschrift'],
      properties: {
        ausgestellt: ZEIT, zeit: ZEIT, gueltig_bis: ZEIT,
        unterschrift: {
          type: 'object', additionalProperties: false, required: ['id', 'authenticator_data', 'client_data_json', 'signatur'],
          properties: { id: BASE64URL(1400), authenticator_data: BASE64URL(2048), client_data_json: BASE64URL(4096), signatur: BASE64URL(512) },
        },
      },
    },
    abgelehnt: { type: 'object', additionalProperties: false, required: ['zeit'], properties: { zeit: ZEIT, grund: { type: 'string', maxLength: 600 } } },
    zurueckgezogen: ZEIT,
    verbraucht: ZEIT,
  },
};
const SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'cockpit.inbox/1',
  title: 'Cockpit-Inbox: ein Eintrag (Frage, Freigabe, Info oder Auftrag)',
  type: 'object',
  additionalProperties: false,
  required: ['schema', 'id', 'version', 'erstellt', 'aktualisiert', 'projekt', 'art', 'titel', 'frage', 'status', 'von', 'verlauf'],
  properties: {
    schema: { const: SCHEMA_NAME },
    id: { type: 'string', pattern: ID_MUSTER, maxLength: 120 },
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
    // freier Text; Aufträge: „agent“ (von einem Agenten) oder „cockpit“ (vom Nutzer im Cockpit)
    quelle: { type: 'string', maxLength: 40 },
    // Kennung des Auftrags, zu dem dieser Eintrag das Ergebnis ist
    bezug: { type: ['string', 'null'], pattern: ID_MUSTER, maxLength: 120 },
    ticket: TICKET,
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
  if (e.ticket && typeof e.ticket === 'object') {
    t.push(['ticket.befehl', e.ticket.befehl]);
    for (const a of Array.isArray(e.ticket.angaben) ? e.ticket.angaben : []) t.push(['ticket.angaben', a && a.k], ['ticket.angaben', a && a.v]);
    if (e.ticket.abgelehnt) t.push(['ticket.abgelehnt.grund', e.ticket.abgelehnt.grund]);
  }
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
  if (e.ticket) {
    if (e.art !== 'freigabe') fehler.push('ticket: nur bei Art „freigabe“');
    // Ohne passenden Hash ließe sich der Ticket-Inhalt nicht bilden (ticket.ticketInhalt): Eintrag gilt dann als fehlerhaft.
    const skript = ticketRegeln.skriptDatei(e.ticket.befehl) !== null;
    if (skript && !e.ticket.skript_sha256) fehler.push('ticket.skript_sha256 fehlt (Befehl führt eine Datei aus)');
    if (!skript && e.ticket.skript_sha256) fehler.push('ticket.skript_sha256 ohne Skript im Befehl');
  }
  for (const [feld, text] of sichtbareTexte(e)) {
    if (hatGeheimnis(text)) fehler.push(`Geheimnis-Muster im Feld ${feld} (Wert wird nicht angezeigt)`);
    const w = findeSperrwort(text, opts.sperrworte);
    if (w) fehler.push(`Gesperrtes Thema im Feld ${feld}. ${SPERR_HINWEIS_TEXT}`);
  }
  return fehler;
}

/**
 * Feste Wendungen, die nur auf die Sperre selbst hinweisen (P3, 0.5.2). Sie werden vor der Wortsperre entfernt, und nur als ganze
 * Wendung: davor und danach kein Buchstabe, keine Ziffer und keines von _ - . / ~ (wie die Maskierung im Server; ein Punkt danach nur als Satzende) („gesperrte Finanzen-Daten“ bleibt gesperrt). Jedes andere
 * Vorkommen eines Sperrworts im selben Text sperrt weiter. Die Liste ist bewusst eng und fest im Code; sie lässt sich nicht konfigurieren.
 */
const SPERR_HINWEISE = Object.freeze([
  'finanz-sperre', 'finanzsperre', 'finanz-reiter', 'finanz-sitzung',
  'gesperrte finanzen', 'gesperrten finanzen', 'finanzen gesperrt', 'finanzen bleiben gesperrt', 'finanzen erscheinen in keinem fall',
]);
const SPERR_HINWEIS_RE = new RegExp(`(?<![\\p{L}\\p{N}_\\-./~])(?:${SPERR_HINWEISE.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{N}_\\-/~]|\\.[\\p{L}\\p{N}_])`, 'gu');
const SPERR_HINWEIS_TEXT = 'Bitte umformulieren, ohne das Thema zu nennen. Hinweise auf die Sperre selbst gehen nur mit den festen Wendungen aus cockpit-inbox --hilfe.';

function findeSperrwort(text, worte) {
  if (!worte || !worte.length || typeof text !== 'string') return null;
  const t = text.toLowerCase().replace(SPERR_HINWEIS_RE, ' ');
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
/** `~` und `~/…` mit dem Heimatordner auflösen; `h` = Heimatordner des Aufrufers (Wache), sonst der des Prozesses. */
const expandiere = (p, h = heim()) => (p === '~' ? h : typeof p === 'string' && p.startsWith('~/') ? path.join(h, p.slice(2)) : p);
function kuerze(p) {
  const h = heim();
  return p === h ? '~' : p.startsWith(h + path.sep) ? '~/' + p.slice(h.length + 1) : p;
}
const liegtIn = (kind, eltern) => kind === eltern || kind.startsWith(eltern.endsWith(path.sep) ? eltern : eltern + path.sep);
const echt = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

/**
 * Orte von HQ, Inbox und Register. Mit `hq` gilt nur dieser Ordner, ohne jede Umgebungsvariable (F2, F15:
 * Wache und Hooks rufen so auf). Ohne `hq` wie bisher: Umgebungsvariablen, sonst der Ordner über diesem Skript.
 */
function orte(hq) {
  if (typeof hq === 'string' && hq) return { hq, inbox: path.join(hq, 'inbox'), register: path.join(hq, 'cockpit', 'projekte.json') };
  return orteAusUmgebung();
}
function orteAusUmgebung() {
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

/** Gesperrte Ordner aus dem Register, je als aufgelöster und (falls anders) als echter Pfad. `h` wie bei `expandiere`. */
function sperrOrte(register, h) {
  const liste = [];
  for (const s of (register && Array.isArray(register.sperr_ordner) ? register.sperr_ordner : [])) {
    if (typeof s !== 'string' || !s) continue;
    const roh = path.resolve(expandiere(s, h));
    const e = echt(roh);
    liste.push(roh);
    if (e && e !== roh) liste.push(e);
  }
  return liste;
}
const imSperrOrt = (pfade, sperre) => pfade.some((p) => p && sperre.some((s) => liegtIn(p, s)));

/** Wurzel des git-Repos über `ort`: Ordner mit `.git`; bei einem Worktree (`.git` als Datei) das Haupt-Repo. Sonst null. */
function repoWurzel(ort) {
  for (let d = ort; ; d = path.dirname(d)) {
    const g = path.join(d, '.git');
    let st = null;
    try { st = fs.statSync(g); } catch { st = null; }
    if (st && st.isDirectory()) return d;
    if (st && st.isFile()) {
      let text = '';
      try { text = fs.readFileSync(g, 'utf8').slice(0, 4096); } catch { return null; }
      const m = /^gitdir: *(.+?)\s*$/m.exec(text);
      const w = m ? /^(.+)\/\.git\/worktrees\/[^/]+\/?$/.exec(path.resolve(d, m[1])) : null;
      return w ? w[1] : null;
    }
    if (path.dirname(d) === d) return null;
  }
}

/**
 * Projekt eines Arbeitsordners: 'hq', ein Slug aus dem Register oder null.
 * null immer, wenn der Ort (auch über Links, realpath) oder das gefundene Repo in einem gesperrten Ordner liegt,
 * der Ort nicht existiert oder kein Projekt passt. Projekte: von realpath(cwd) nach oben bis zu einem `.git`;
 * ist `.git` eine Datei mit `gitdir: <repo>/.git/worktrees/<name>`, gilt das Projekt mit diesem `repo`.
 * `heimOrdner` (optional, absolut): Heimatordner für `~/` im Register; die Wache übergibt ihn (F15), sonst gilt HOME.
 */
function projektVonOrt(cwd, register, hqOrdner, heimOrdner) {
  try {
    if (typeof cwd !== 'string' || !cwd || !register || !Array.isArray(register.projekte)) return null;
    if (heimOrdner !== undefined && (typeof heimOrdner !== 'string' || !path.isAbsolute(heimOrdner))) return null;
    const h = heimOrdner === undefined ? heim() : heimOrdner;
    const roh = path.resolve(expandiere(cwd, h));
    const ort = echt(roh);
    if (!ort) return null;
    const sperre = sperrOrte(register, h);
    if (imSperrOrt([roh, ort], sperre)) return null;
    const hq = typeof hqOrdner === 'string' && hqOrdner ? echt(path.resolve(expandiere(hqOrdner, h))) : null;
    if (hq && !imSperrOrt([hq], sperre) && liegtIn(ort, hq)) return 'hq';
    const wurzel = repoWurzel(ort);
    const wurzelEcht = wurzel && echt(wurzel);
    if (!wurzelEcht || imSperrOrt([wurzel, wurzelEcht], sperre)) return null;
    for (const p of register.projekte) {
      if (!p || typeof p.slug !== 'string' || typeof p.repo !== 'string' || !p.repo) continue;
      const repoRoh = path.resolve(expandiere(p.repo, h));
      const repo = echt(repoRoh);
      if (repo === wurzelEcht && !imSperrOrt([repoRoh, repo], sperre)) return p.slug;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Feste Untergrenze der Sperre (wie die Mindest-Sperrliste M2): gilt immer, zusätzlich zu `sperr_ordner` des Registers.
 * Slug, Sitzungsnamen und tmux-Name der Finanz-Sitzung – nie Ziel des Boten, nie angezeigt, nie freigegeben.
 */
const SPERRE_FEST = Object.freeze({
  slugs: Object.freeze(['finanzen']),
  namen: Object.freeze([/^trading-/i, /finanzen/i]),
  tmux: Object.freeze(['rc-finanzen']),
});

/**
 * Trifft ein Slug, Sitzungsname oder tmux-Name die feste Sperre? Slugs und tmux-Namen ohne Groß-/Kleinschreibung,
 * dazu die Namensmuster (gelten auch für Slugs, z. B. „finanzen-x“, „trading-abend“). Gemeinsame Hilfe für Ziel-Regel und Bote.
 */
function festGesperrt(name) {
  const s = String(name);
  const klein = s.toLowerCase();
  return SPERRE_FEST.slugs.includes(klein) || SPERRE_FEST.tmux.includes(klein) || SPERRE_FEST.namen.some((re) => re.test(s));
}

/**
 * Ist dieser Slug gesperrt? Feste Sperre (festGesperrt) oder Repo des Projekts (auch über Links) in einem gesperrten Ordner.
 */
function slugGesperrt(slug, register, h) {
  if (festGesperrt(slug)) return true;
  const p = register.projekte.find((x) => x && x.slug === slug);
  if (!p || typeof p.repo !== 'string' || !p.repo) return false;
  const roh = path.resolve(expandiere(p.repo, h));
  return imSperrOrt([roh, echt(roh)], sperrOrte(register, h));
}

/**
 * Liegt ein (absoluter) Ort in einem gesperrten Ordner? Geprüft werden der Pfad selbst, der echte Pfad des nächsten
 * vorhandenen Ordners darüber (fängt Links in den gesperrten Ordner ab, auch wenn der Rest fehlt) und die Wurzel des
 * git-Repos dort (fängt Worktrees eines gesperrten Repos ab, die selbst außerhalb liegen).
 */
function ortGesperrt(abs, register, h) {
  const sperre = sperrOrte(register, h);
  let d = abs;
  while (!echt(d) && path.dirname(d) !== d) d = path.dirname(d);
  const vorhanden = echt(d);
  if (imSperrOrt([abs, vorhanden], sperre)) return true;
  const wurzel = vorhanden ? repoWurzel(vorhanden) : null;
  return Boolean(wurzel) && imSperrOrt([wurzel, echt(wurzel)], sperre);
}

/**
 * Gemeinsame Ziel-Regel (F6) für Antwort, Auftrag, Bote, Hook und Wache: Wessen Reiter wird geweckt? 'hq', ein Slug oder null.
 * Geweckt wird ein Reiter, nicht eine einzelne Unter-Sitzung. Seit 0.5.2 (P4) gewinnt das Feld `projekt` vor dem Ort, außer der Ort
 * ist das HQ: Das HQ fragt auch zu Projekten (`--projekt <slug>` aus dem HQ) und braucht die Antwort selbst. Der Ort war nie eine
 * Sicherheitsgrenze (der Agent wählt ihn wie das Feld); die Sperren hängen nicht an der Reihenfolge und bleiben wie bisher:
 *   - ein unklarer Ort (relativ, `~nutzer/…`) → null, ohne Ersatz;
 *   - liegt der Ort in einem gesperrten Ordner (auch wenn er nicht existiert, über Links oder als Worktree eines gesperrten
 *     Repos) → null, ohne Ersatz;
 *   - Ort HQ (`projektVonOrt` = 'hq') → 'hq';
 *   - sonst das Projekt des Eintrags, falls 'hq' oder im Register;
 *   - sonst `projektVonOrt` des Ortes, falls ein Register-Slug (Rückfall);
 *   - null, wenn das Ergebnis gesperrt ist (SPERRE_FEST: Slug ohne Groß-/Kleinschreibung, Namensmuster; Repo in `sperr_ordner`).
 * `heimOrdner` (optional, absolut) wie bei `projektVonOrt`: der Server übergibt seinen Heimatordner, sonst gilt HOME.
 */
function zielSlug(eintrag, register, hqOrdner, heimOrdner) {
  try {
    if (!eintrag || typeof eintrag !== 'object' || !register || !Array.isArray(register.projekte)) return null;
    if (heimOrdner !== undefined && (typeof heimOrdner !== 'string' || !path.isAbsolute(heimOrdner))) return null;
    const h = heimOrdner === undefined ? heim() : heimOrdner;
    const von = eintrag.von && typeof eintrag.von === 'object' ? eintrag.von : {};
    const bekannt = (s) => s === 'hq' || register.projekte.some((x) => x && x.slug === s);
    let ortSlug = null;
    if (typeof von.cwd === 'string' && von.cwd) {
      const ort = expandiere(von.cwd, h);
      if (!path.isAbsolute(ort) || ortGesperrt(path.resolve(ort), register, h)) return null;
      const p = projektVonOrt(von.cwd, register, hqOrdner, h);
      if (p && bekannt(p)) ortSlug = p;
    }
    const feldSlug = typeof eintrag.projekt === 'string' && bekannt(eintrag.projekt) ? eintrag.projekt : null;
    const ziel = ortSlug === 'hq' ? 'hq' : feldSlug || ortSlug;
    if (!ziel) return null;
    return ziel !== 'hq' && slugGesperrt(ziel, register, h) ? null : ziel;
  } catch {
    return null;
  }
}

/** JSON mit sortierten Schlüsseln (kanonisch): gleiche Inhalte ergeben gleiche Zeichen, unabhängig von der Reihenfolge. */
function kanonisch(v) {
  if (Array.isArray(v)) return `[${v.map(kanonisch).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${kanonisch(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}
const feld = (v) => (v === undefined ? null : v);

/**
 * Prüfwert für „echt aus dem Cockpit“ (F8, Fix-Runde 1): sha256 (64 Hex-Kleinbuchstaben) über ein kanonisches JSON-Array
 * fester Inhaltsfelder; fehlende Felder zählen als null. Status, Version, Verlauf und `aktualisiert` zählen nicht.
 *   'auftrag': [id, art, projekt, quelle, titel, frage, erstellt, dringlichkeit, anhaenge, frist]
 *   'antwort': die Frage [id, art, projekt, titel, frage, optionen, anhaenge, von.cwd]
 *              plus [antwort.option, antwort.text, antwort.zeit, antwort.kanal]
 *              (eine nachträglich umformulierte Frage nimmt eine echte Antwort nicht mit; der Ort der Frage zählt mit,
 *              weil die Ziel-Regel ihn vor dem Projekt nimmt – sonst ließe sich eine echte Antwort umlenken)
 *   'frage':   nur die Frage (dieselben Felder wie der Frage-Teil von 'antwort'). Der Kern liefert ihn als `frage_pruefwert`
 *              mit jedem beantwortbaren Eintrag; die Oberfläche schickt ihn mit der Antwort zurück, damit eine Antwort nie
 *              auf eine Frage geht, die inzwischen anders lautet als die angezeigte (Server: 409 frage_geaendert).
 * Server (nach dem Schreiben), Kern und Hook bilden ihn mit dieser einen Funktion. Ohne Kennung, Antwort oder Modus: null.
 */
function echtHash(eintrag, modus) {
  if (!eintrag || typeof eintrag !== 'object' || typeof eintrag.id !== 'string' || !eintrag.id) return null;
  const e = eintrag;
  const frage = () => [e.id, e.art, e.projekt, e.titel, e.frage, e.optionen, e.anhaenge, e.von && typeof e.von === 'object' ? e.von.cwd : null];
  let felder;
  if (modus === 'auftrag') felder = [e.id, e.art, e.projekt, e.quelle, e.titel, e.frage, e.erstellt, e.dringlichkeit, e.anhaenge, e.frist];
  else if (modus === 'frage') felder = frage();
  else if (modus === 'antwort') {
    const a = e.antwort;
    if (!a || typeof a !== 'object') return null;
    felder = [...frage(), a.option, a.text, a.zeit, a.kanal];
  } else return null;
  return crypto.createHash('sha256').update(kanonisch(felder.map(feld))).digest('hex');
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
 * `aktualisiert`: Zeit des Aufrufers (ISO); ohne sie gilt jetzt().
 * `imStand`: optionale Prüfung des Stands, den die Datei unter der Sperre unmittelbar vor dem Schreiben hat (wirft einen Abbruch).
 */
function aendere(inbox, id, slugs, sperrworte, fn, erwartet, aktualisiert, imStand = null) {
  for (let versuch = 0; versuch < 5; versuch++) {
    const { datei, eintrag } = leseEintrag(inbox, id);
    if (erwartet != null && eintrag.version !== erwartet) throw new Abbruch(`Versionskonflikt: erwartet ${erwartet}, gefunden ${eintrag.version}. Bitte neu lesen.`, 4);
    const v = eintrag.version;
    const neu = fn(JSON.parse(JSON.stringify(eintrag)));
    neu.version = v + 1;
    neu.aktualisiert = aktualisiert || iso(jetzt());
    const fehler = pruefeEintrag(neu, { slugs, dateiname: path.basename(datei), sperrworte });
    if (fehler.length) throw new Abbruch('Änderung abgelehnt:\n  - ' + fehler.join('\n  - '), hatGeheimnisFehler(fehler) ? 3 : 1);
    const ok = mitSperre(datei, () => {
      const stand = JSON.parse(fs.readFileSync(datei, 'utf8'));
      if (imStand) imStand(stand);
      if (stand.version !== v) return false;
      schreibeAtomar(datei, neu);
      return true;
    });
    if (ok) return neu;
  }
  throw new Abbruch('Versionskonflikt: Der Eintrag wurde mehrfach gleichzeitig geändert. Bitte neu lesen.', 4);
}
/** Prüfung für aendere(…, imStand) und vor der Änderung: Die Frage hat noch den erwarteten Prüfwert (echtHash „frage“).
 *  Sonst Code 4 (Konflikt; der Server meldet 409 frage_geaendert). */
const frageGleich = (hash) => (x) => {
  if (echtHash(x, 'frage') !== hash) throw new Abbruch('Frage wurde geändert (Prüfwert weicht ab). Bitte neu lesen.', 4);
};
const hatGeheimnisFehler = (f) => f.some((x) => /Geheimnis-Muster|Gesperrtes Thema/.test(x));

function alleDateien(inbox) {
  let namen;
  try { namen = fs.readdirSync(inbox); } catch { return []; }
  return namen.filter((n) => n.endsWith('.json') && n !== 'SCHEMA.json' && !n.startsWith('.')).sort();
}

/** Ticket eines Eintrags oder Abbruch (Code 2), wenn es keine Freigabe mit Ticket ist. */
function ticketVon(e) {
  if (e.art !== 'freigabe' || !e.ticket || typeof e.ticket !== 'object') throw new Abbruch('Eintrag hat kein Ticket.', 2);
  return e.ticket;
}
const ticketGesperrt = (t) => Boolean(t.abgelehnt || t.zurueckgezogen || t.verbraucht);
const istIsoZeit = (s) => typeof s === 'string' && pruefeSchema(s, ZEIT).length === 0;

/**
 * Markiert ein freigegebenes Ticket als benutzt (Wache nach allow): `ticket.verbraucht = zeit`, Verlauf-Notiz „Ticket benutzt“.
 * Die Zeit kommt immer vom Aufrufer (nie aus COCKPIT_JETZT). ctx: { slugs, sperrworte }. Liefert den neuen Eintrag.
 */
function ticketVerbrauchen(inbox, id, ctx, zeit) {
  if (!istIsoZeit(zeit)) throw new Abbruch('ticketVerbrauchen: Zeit fehlt oder ist keine ISO-Zeit.', 2);
  const c = ctx || {};
  return aendere(inbox, id, c.slugs || [], c.sperrworte || [], (x) => {
    const t = ticketVon(x);
    if (!t.freigabe) throw new Abbruch('Ticket ist nicht freigegeben.', 1);
    // Zwischen Lesen und Verbrauchen zurückgezogen oder abgelehnt (unter der Sperre geprüft): die Wache fragt dann nach.
    if (t.abgelehnt || t.zurueckgezogen) throw new Abbruch('Ticket ist abgelehnt oder zurückgezogen.', 1);
    if (t.verbraucht) throw new Abbruch('Ticket wurde schon benutzt.', 1);
    t.verbraucht = zeit;
    x.verlauf.push({ zeit, status: x.status, von: 'wache', notiz: 'Ticket benutzt' });
    return x;
  }, null, zeit);
}

/**
 * Ordner der Verbrauchs-Marken der Deploy-Wache (`<heim>/.local/state/agentic-os/tickets/<id>`). Einzige Herleitung:
 * Wache und Cockpit-Server nutzen diese Funktion. Eine Marke heißt: Die Wache hat das Ticket einmal durchgelassen
 * (bzw. verbrannt), auch wenn `verbraucht` nicht mehr in die Datei kam.
 */
function markenOrdner(heimOrdner) {
  return path.join(heimOrdner, '.local', 'state', 'agentic-os', 'tickets');
}
/** Zeit der Marke eines Tickets als ISO-Zeit (Änderungszeit), sonst null. Kennung wird vorher geprüft. */
function markeZeit(heimOrdner, id) {
  if (typeof heimOrdner !== 'string' || !path.isAbsolute(heimOrdner) || typeof id !== 'string' || !new RegExp(ID_MUSTER).test(id)) return null;
  try { return iso(fs.lstatSync(path.join(markenOrdner(heimOrdner), id)).mtime); } catch { return null; }
}

// ───────────────────────────── Kommandozeile ─────────────────────────────

const MEHRFACH = new Set(['option', 'option-text', 'anhang', 'angabe']);
const SCHALTER = new Set(['dringend', 'json', 'trocken', 'ersetzen', 'hilfe', 'help']);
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

/** sha256 der Skript-Datei eines Ticket-Befehls; Pfad über ticket.skriptPfad (dieselbe Auflösung wie in der Wache). */
function skriptHash(skript, register) {
  const datei = ticketRegeln.skriptPfad(skript, { heim: heim(), cwd: process.cwd() });
  if (datei === null) throw new Abbruch('Skript-Pfad für das Ticket nicht auflösbar.', 1);
  const ziel = echt(datei);
  if (!ziel || !fs.statSync(ziel).isFile()) throw new Abbruch(`Skript für das Ticket nicht gefunden: ${kuerze(datei)}`, 1);
  if (imSperrOrt([datei, ziel], sperrOrte(register))) throw new Abbruch('Skript liegt in einem gesperrten Ordner.', 3);
  if (fs.statSync(ziel).size > MAX_BYTES) throw new Abbruch('Skript größer als 50 MB', 1);
  return ticketRegeln.skriptSha256(fs.readFileSync(ziel));
}

/** Ticket aus --ticket, --befehl, --angabe (nur bei „freigabe“). Ohne diese Schalter: null. */
function ticketAusOptionen(art, opt, register) {
  if (opt.ticket === undefined && opt.befehl === undefined && opt.angabe === undefined) return null;
  if (art !== 'freigabe') throw new Abbruch('--ticket, --befehl und --angabe gibt es nur bei „freigabe“.', 2);
  if (!opt.ticket || !opt.befehl) throw new Abbruch('Ein Ticket braucht --ticket <push|merge|deploy> und --befehl "<befehl>".', 2);
  if (!ticketRegeln.AKTIONEN.includes(opt.ticket)) throw new Abbruch(`--ticket muss ${ticketRegeln.AKTIONEN.join(', ')} sein.`, 2);
  const angaben = (opt.angabe || []).map((a) => {
    const [k, v] = a.split(/=(.*)/s, 2);
    if (!k || !v) throw new Abbruch('--angabe braucht die Form Schlüssel=Wert, z. B. --angabe "Commit=abc123"', 2);
    return k === 'Commit' ? { k, v, mono: true } : { k, v };
  });
  const befehl = opt.befehl;
  const treffer = ticketRegeln.einfacherBefehl(befehl) ? ticketRegeln.bewacht(befehl) : null;
  if (!treffer || treffer.aktion !== opt.ticket) {
    throw new Abbruch(`Ticket-Befehl nicht erlaubt: nur ein einfacher Befehl (ohne Verkettung, Umleitung, Variablen), der zur Aktion „${opt.ticket}“ passt.`, 3);
  }
  const ticket = { aktion: opt.ticket, befehl: ticketRegeln.normiere(befehl), ...(angaben.length ? { angaben } : {}) };
  const skript = ticketRegeln.skriptDatei(befehl);
  if (skript !== null) ticket.skript_sha256 = skriptHash(skript, register);
  return ticket;
}

/** --bezug: muss ein gültiger, nicht zurückgezogener Auftrag desselben Projekts sein (sonst Code 1). */
function pruefeBezug(id, projekt, ctx) {
  const { datei, eintrag } = leseEintrag(ctx.inbox, id);
  if (pruefeEintrag(eintrag, { slugs: ctx.slugs, dateiname: path.basename(datei), sperrworte: ctx.sperrworte }).length) throw new Abbruch(`--bezug: Eintrag ist fehlerhaft: ${id}`, 1);
  if (eintrag.art !== 'auftrag') throw new Abbruch(`--bezug muss ein Auftrag sein: ${id}`, 1);
  if (eintrag.projekt !== projekt) throw new Abbruch(`--bezug: Auftrag gehört zu einem anderen Projekt (${eintrag.projekt}).`, 1);
  if (eintrag.status === 'zurueckgezogen') throw new Abbruch(`--bezug: Auftrag ist zurückgezogen: ${id}`, 1);
  return id;
}

/** Nach einem Ergebnis: Auftrag auf „erledigt“ mit Notiz „Ergebnis: <id>“ (auch, wenn er es schon ist: weiteres Ergebnis). */
function auftragErledigt(ctx, auftrag, ergebnis, von) {
  const zeit = iso(jetzt());
  return aendere(ctx.inbox, auftrag, ctx.slugs, ctx.sperrworte, (x) => {
    if (x.status === 'zurueckgezogen') throw new Abbruch('Auftrag wurde inzwischen zurückgezogen.', 1);
    x.status = 'erledigt';
    x.verlauf.push({ zeit, status: 'erledigt', von, notiz: `Ergebnis: ${ergebnis}` });
    return x;
  });
}

/** Titel aus dem Text: höchstens 80 Zeichen, an der Wortgrenze gekürzt, mit „…“. */
function kurzTitel(text, max = 80) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const grenze = t.slice(0, max).lastIndexOf(' ');
  return (grenze > 0 ? t.slice(0, grenze) : t.slice(0, max - 1)).trimEnd() + '…';
}

/** Absender-Kennung für Aufträge aus dem Cockpit: `register.nutzer` in der Schreibweise einer Agenten-Kennung, sonst „nutzer“. */
function nutzerKennung(register) {
  const n = kurzform(register.nutzer || '').slice(0, 40);
  return n !== 'eintrag' && /^[a-z0-9][a-z0-9_-]{0,39}$/.test(n) ? n : 'nutzer';
}

/**
 * Auftrag anlegen (F8): Standard `quelle: agent` mit Pflicht `--agent`; nur `--quelle cockpit` (ruft der Server) setzt den Nutzer
 * als Absender. Titel = Text gekürzt, frage = Text, Status offen. Aufträge aus dem Cockpit haben keinen Ort (`von.cwd: null`).
 */
function auftragAnlegen(opt, ctx) {
  const quelle = opt.quelle || 'agent';
  if (!['agent', 'cockpit'].includes(quelle)) throw new Abbruch('--quelle muss agent oder cockpit sein.', 2);
  if (quelle === 'agent' && !opt.agent) throw new Abbruch('Wer gibt den Auftrag? Bitte --agent <name> angeben.', 2);
  const fremd = ['titel', 'option', 'option-text', 'empfehlung', 'grund', 'anhang', 'ticket', 'befehl', 'angabe', 'bezug', 'frist'].filter((k) => opt[k] !== undefined);
  if (fremd.length) throw new Abbruch(`Bei „auftrag“ nicht möglich: ${fremd.map((k) => '--' + k).join(', ')}`, 2);
  const text = typeof opt.text === 'string' ? opt.text.trim() : '';
  if (!text) throw new Abbruch('--text fehlt.', 2);
  const agent = quelle === 'cockpit' ? nutzerKennung(ctx.register) : opt.agent;
  return anlegen('auftrag', { projekt: opt.projekt, text, titel: kurzTitel(text), agent, quelle, dringend: opt.dringend, sitzung: opt.sitzung }, ctx, { ohneOrt: quelle === 'cockpit' });
}

function anlegen(art, opt, ctx, { ohneOrt = false } = {}) {
  const { inbox, register, slugs, sperrworte } = ctx;
  const agent = opt.agent || process.env.COCKPIT_AGENT;
  if (!agent) throw new Abbruch('Wer fragt? Bitte --agent <name> angeben (z. B. --agent designer).', 2);
  for (const k of ['projekt', 'titel', 'text']) if (!opt[k]) throw new Abbruch(`--${k} fehlt.`, 2);
  if (opt.projekt !== 'hq' && !slugs.has(opt.projekt)) throw new Abbruch(`Projekt „${opt.projekt}“ steht nicht im Register. Bekannt: ${[...slugs, 'hq'].join(', ')}`, 1);
  const ticket = ticketAusOptionen(art, opt, register);
  const bezug = opt.bezug !== undefined ? pruefeBezug(opt.bezug, opt.projekt, ctx) : null;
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
    ...(bezug ? { bezug } : {}),
    ...(ticket ? { ticket } : {}),
    von: ohneOrt ? { agent, sitzung_name: null, session_id: null, rc_session: null, cwd: null } : {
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
    pruefeNichtArchiviert(inbox, eintrag.id);
    const datei = path.join(inbox, eintrag.id + '.json');
    const tmp = path.join(inbox, `.${eintrag.id}.${process.pid}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(eintrag, null, 2) + '\n', { mode: 0o600 });
    try { fs.linkSync(tmp, datei); fs.unlinkSync(tmp); } catch (err) { fs.unlinkSync(tmp); if (err.code !== 'EEXIST') throw err; continue; }
    // Wurde die alte Datei gerade erst archiviert (zwischen Prüfung und Anlegen), gilt die Kennung ebenfalls als vergeben.
    try { pruefeNichtArchiviert(inbox, eintrag.id); } catch (err) { fs.unlinkSync(datei); throw err; }
    if (!ohneOrt) hinweisZiel(eintrag, register, ctx.hq);
    return eintrag;
  }
  throw new Abbruch('Konnte keine freie Kennung finden.', 1);
}

/** P4 (0.5.2): Fallen --projekt und Ort auseinander, sagt ein Hinweis (stderr, Ausgang bleibt 0), welcher Reiter die Antwort bekommt. */
function hinweisZiel(eintrag, register, hqOrdner) {
  const ort = projektVonOrt(process.cwd(), register, hqOrdner);
  const ziel = zielSlug(eintrag, register, hqOrdner);
  if (ort && ziel && ziel !== ort) {
    process.stderr.write(`Hinweis: Die Antwort weckt den Reiter „${ziel}“ (--projekt ${eintrag.projekt}), nicht den Reiter dieses Ortes (${ort}). `
      + 'Dieser Chat sieht sie nicht im Hinweis vor jeder Nachricht.\n');
  }
}

/**
 * Eine Kennung wird nie ein zweites Mal vergeben (Fix-Runde 1): Sie ist Teil des unterschriebenen Ticket-Inhalts und der Liste
 * echter Aufträge. Mit gleicher Zeit (COCKPIT_JETZT) und gleichem Titelanfang entstünde nach dem Archivieren sonst dieselbe
 * Kennung mit neuem Inhalt. In der Inbox weicht `anlegen` auf eine Kennung mit Zähler aus (die gibt es noch nicht);
 * steht die Kennung im Archiv (archiv/JJJJ-MM/<id>.json), wird abgelehnt (Code 3), ohne etwas zu schreiben.
 */
function pruefeNichtArchiviert(inbox, id) {
  const archiv = path.join(inbox, 'archiv');
  let monate;
  try { monate = fs.readdirSync(archiv); } catch (err) { if (err.code === 'ENOENT') return; throw new Abbruch('Archiv nicht lesbar.', 1); }
  for (const monat of monate) {
    if (fs.existsSync(path.join(archiv, monat, id + '.json'))) throw new Abbruch(`Abgelehnt: Kennung ${id} gibt es schon im Archiv. Eine Kennung wird nie neu vergeben.`, 3);
  }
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
      [--bezug <auftrag-id>]             Ergebnis zu einem Auftrag; der Auftrag wird danach „erledigt“
  cockpit-inbox freigabe … --ticket push|merge|deploy --befehl "<befehl>" [--angabe "Commit=abc123"]…
                                         Einmal-Ticket: genau dieser einfache Befehl, Freigabe im Cockpit mit Passkey
  cockpit-inbox auftrag --projekt <slug|hq> --text "…" --agent <name>   Auftrag (Titel = Text gekürzt)

Ändern:
  cockpit-inbox antwort  <id> [--text "…"] [--option a] --kanal app|cockpit [--von <name>] [--erwartet-version N] [--erwartet-frage <prüfwert>]
  cockpit-inbox erledigt <id> [--notiz "…"] [--agent <name>]
  cockpit-inbox zurueck  <id> --grund "…" [--agent <name>]

Nur für den Cockpit-Server:
  cockpit-inbox auftrag … --quelle cockpit
  cockpit-inbox ticket-freigabe  <id> --ausgestellt <iso> --freigegeben <iso> [--erwartet-version N] [--ersetzen]  (Unterschrift als JSON auf stdin;
                                         --ersetzen: eine vorhandene, nicht benutzte Freigabe ersetzen, nur mit neuer --ausgestellt-Zeit)
  cockpit-inbox ticket-ablehnung <id> [--grund "…"]
  cockpit-inbox ticket-zurueck   <id>

Lesen und pflegen:
  cockpit-inbox offen [--projekt <slug>] [--json]      offene und beantwortete Einträge
  cockpit-inbox pruefen [--json] [--max-alter-tage 7]  alle Dateien gegen das Schema prüfen
  cockpit-inbox archivieren [--tage 30] [--trocken]    Erledigtes nach archiv/JJJJ-MM/ verschieben
  cockpit-inbox schema                                 JSON Schema ausgeben

Regeln: Titel höchstens 80 Zeichen, Text höchstens 2.000. Keine Passwörter, Tokens, Keys, Finanzdaten
oder Personendaten von Endkunden. Anhänge nur als Pfad zu Dateien in den freigegebenen Ordnern.
Hinweise auf die Sperre selbst (gehen trotz Wortsperre durch, nur genau so): ${SPERR_HINWEISE.join(', ')}.
Rückgabewerte: 0 ok · 1 Prüfung fehlgeschlagen · 2 falscher Aufruf · 3 abgelehnt (Geheimnis, gesperrtes Thema, Anhang,
gesperrter Ort, Ticket-Befehl, Kennung schon im Archiv) · 4 Versionskonflikt oder schon beantwortet`;

const MAX_UNTERSCHRIFT = 8 * 1024;
const UNTERSCHRIFT_FELDER = ['id', 'authenticator_data', 'client_data_json', 'signatur'];

/** Liest stdin (höchstens `max` + 1 Bytes). Ohne Eingabe oder an einem Terminal: null. */
function leseStdin(max) {
  if (require('node:tty').isatty(0)) return null;
  const teile = [];
  let laenge = 0;
  const puffer = Buffer.alloc(4096);
  for (let warten = 0; laenge <= max;) {
    let n;
    try { n = fs.readSync(0, puffer, 0, puffer.length, null); } catch (err) {
      if (err.code === 'EAGAIN' && warten++ < 200) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); continue; }
      if (err.code === 'EOF') break;
      throw new Abbruch('Eingabe (stdin) nicht lesbar.', 2);
    }
    if (n === 0) break;
    teile.push(Buffer.from(puffer.subarray(0, n)));
    laenge += n;
  }
  return laenge ? Buffer.concat(teile) : null;
}

/** Unterschrift aus stdin: JSON mit genau { id, authenticator_data, client_data_json, signatur }, höchstens 8 KB. */
function leseUnterschrift(roh) {
  if (!roh) throw new Abbruch('Unterschrift fehlt (JSON auf stdin).', 2);
  if (roh.length > MAX_UNTERSCHRIFT) throw new Abbruch('Unterschrift größer als 8 KB.', 2);
  let u;
  try { u = JSON.parse(roh.toString('utf8')); } catch { throw new Abbruch('Unterschrift ist kein gültiges JSON.', 2); }
  if (!u || typeof u !== 'object' || Array.isArray(u) || Object.keys(u).some((k) => !UNTERSCHRIFT_FELDER.includes(k))
    || UNTERSCHRIFT_FELDER.some((k) => typeof u[k] !== 'string' || !u[k])) {
    throw new Abbruch(`Unterschrift braucht genau die Felder ${UNTERSCHRIFT_FELDER.join(', ')}.`, 2);
  }
  return Object.fromEntries(UNTERSCHRIFT_FELDER.map((k) => [k, u[k]]));
}

/**
 * Freigabe-Zeiten (F4): gueltig_bis = freigegeben + GUELTIG_MIN, in derselben Schreibweise (mit oder ohne Millisekunden).
 * Fenster und Format prüft ticket.pruefeZeit (einzige Quelle für CHALLENGE_MIN); außerhalb → Code 1.
 */
function freigabeZeiten(ausgestellt, freigegeben) {
  for (const [k, v] of [['ausgestellt', ausgestellt], ['freigegeben', freigegeben]]) if (!istIsoZeit(v)) throw new Abbruch(`--${k} ist keine ISO-Zeit.`, 2);
  const bisMs = Date.parse(freigegeben) + ticketRegeln.GUELTIG_MIN * 60 * 1000;
  const gueltig_bis = /\.\d+(Z|[+-]\d{2}:\d{2})$/.test(freigegeben) ? new Date(bisMs).toISOString() : iso(new Date(bisMs));
  const z = { ausgestellt, zeit: freigegeben, gueltig_bis };
  if (!ticketRegeln.pruefeZeit(z, Date.parse(freigegeben)).ok) {
    throw new Abbruch(`Freigabe-Zeit ungültig oder nicht im Fenster von ${ticketRegeln.CHALLENGE_MIN} Minuten ab der Ausstellung.`, 1);
  }
  return z;
}

function hauptprogramm(argv, { eingabe = leseStdin } = {}) {
  const { opt, rest } = leseArgumente(argv);
  const befehl = rest[0];
  if (!befehl || opt.hilfe || opt.help || befehl === 'hilfe' || befehl === 'help') return { text: HILFE, code: befehl || opt.hilfe || opt.help ? 0 : 2 };
  if (befehl === 'schema') return { text: JSON.stringify(SCHEMA, null, 2), code: 0 };
  const o = orte();
  const register = leseRegister(o.register);
  pruefeSitzungsort(register);
  const ctx = { inbox: o.inbox, hq: o.hq, register, slugs: new Set(register.projekte.map((p) => p.slug)), sperrworte: register.sperr_worte || [] };
  const akteur = opt.agent || process.env.COCKPIT_AGENT || 'agent';

  const erwartet = opt['erwartet-version'] ? Number(opt['erwartet-version']) : null;
  const nutzer = register.nutzer || 'nutzer';

  if (ARTEN.includes(befehl)) {
    const e = befehl === 'auftrag' ? auftragAnlegen(opt, ctx) : anlegen(befehl, opt, ctx);
    if (!e.bezug) return { text: e.id, code: 0 };
    // Der Eintrag steht; scheitert nur das Erledigen des Auftrags, bleibt es bei Code 0 mit Hinweis (kein doppeltes Anlegen).
    try { auftragErledigt(ctx, e.bezug, e.id, e.von.agent); } catch (err) {
      return { text: e.id, code: 0, warnung: `Auftrag ${e.bezug} nicht auf erledigt gesetzt: ${err instanceof Abbruch ? err.message : 'unerwarteter Fehler'}` };
    }
    return { text: e.id, code: 0 };
  }

  if (befehl === 'antwort') {
    const id = rest[1];
    const option = (Array.isArray(opt.option) ? opt.option[0] : opt.option) || null;
    const text = typeof opt.text === 'string' && opt.text.trim() ? opt.text : null; // leerer Text = kein Text
    if (!id || (!text && !option)) throw new Abbruch('Aufruf: cockpit-inbox antwort <id> [--text "…"] [--option a] --kanal app|cockpit', 2);
    const kanal = opt.kanal || 'app';
    if (!['app', 'cockpit'].includes(kanal)) throw new Abbruch('--kanal muss app oder cockpit sein.', 2);
    // --erwartet-frage: Prüfwert der Frage, die der Antwortende gesehen hat (Cockpit). Geprüft vor der Änderung und unter der Sperre.
    const frage = opt['erwartet-frage'] === undefined ? null : String(opt['erwartet-frage']);
    if (frage !== null && !/^[0-9a-f]{64}$/.test(frage)) throw new Abbruch('--erwartet-frage muss ein Prüfwert aus 64 Hex-Zeichen sein.', 2);
    const frageOk = frage === null ? null : frageGleich(frage);
    const zeit = iso(jetzt());
    const von = opt.von || nutzer;
    const e = aendere(ctx.inbox, id, ctx.slugs, ctx.sperrworte, (x) => {
      if (x.ticket) throw new Abbruch('Freigaben mit Ticket werden nur im Cockpit mit Passkey beantwortet.', 2);
      if (x.art === 'auftrag') throw new Abbruch('Ein Auftrag bekommt keine Antwort, sondern ein Ergebnis (--bezug).', 2);
      // Eine Antwort gibt es nur aus „offen“ – über jeden Kanal. Sonst könnte ein Agent die Antwort des Inhabers mit
      // --kanal app überschreiben (Task 8, Fix-Runde 5). Code 4 = Konflikt (der Server meldet 409).
      if (x.status !== 'offen') throw new Abbruch(`Eintrag ist schon ${x.status}.`, 4);
      if (frageOk) frageOk(x);
      const gewaehlt = (x.optionen || []).find((o) => o.id === option);
      if (!text && !gewaehlt) throw new Abbruch(`Option „${option}“ gibt es nicht.`, 1);
      x.antwort = { text: text || gewaehlt.label, option, von, kanal, zeit };
      x.status = 'beantwortet'; x.verlauf.push({ zeit, status: 'beantwortet', von });
      return x;
    }, erwartet, null, frageOk);
    return { text: `${e.id} beantwortet (Version ${e.version})`, code: 0 };
  }

  if (befehl === 'ticket-freigabe') {
    const id = rest[1];
    if (!id || !opt.ausgestellt || !opt.freigegeben) throw new Abbruch('Aufruf: cockpit-inbox ticket-freigabe <id> --ausgestellt <iso> --freigegeben <iso> (Unterschrift als JSON auf stdin)', 2);
    const zeiten = freigabeZeiten(opt.ausgestellt, opt.freigegeben);
    const unterschrift = leseUnterschrift(eingabe(MAX_UNTERSCHRIFT));
    const e = aendere(ctx.inbox, id, ctx.slugs, ctx.sperrworte, (x) => {
      const t = ticketVon(x);
      if (ticketGesperrt(t)) throw new Abbruch('Ticket ist abgelehnt, zurückgezogen oder schon benutzt.', 1);
      // Eine vorhandene Freigabe ersetzt nur --ersetzen (der Server nutzt es nur, wenn er die vorhandene als ungültig verwirft).
      const ersetzt = Boolean(t.freigabe);
      if ((ersetzt && !opt.ersetzen) || (!ersetzt && x.status !== 'offen')) throw new Abbruch(`Eintrag ist schon ${x.status}.`, 4);
      // Ersetzen nur mit einer neuen Challenge (Fix-Welle 4): dieselbe Ausstellungszeit hieße, eine alte Unterschrift neu einzutragen.
      if (ersetzt && Date.parse(t.freigabe.ausgestellt) === Date.parse(zeiten.ausgestellt)) {
        throw new Abbruch('Ersetzen braucht eine neue Challenge (andere Ausstellungszeit als die vorhandene Freigabe).', 1);
      }
      t.freigabe = { ...zeiten, unterschrift };
      x.status = 'beantwortet';
      x.antwort = { text: 'Freigegeben (Passkey)', option: null, von: nutzer, kanal: 'cockpit', zeit: zeiten.zeit };
      x.verlauf.push({ zeit: zeiten.zeit, status: 'beantwortet', von: nutzer, ...(ersetzt ? { notiz: 'Freigabe ersetzt' } : {}) });
      return x;
    }, erwartet);
    return { text: `${e.id} freigegeben bis ${e.ticket.freigabe.gueltig_bis} (Version ${e.version})`, code: 0 };
  }
  if (befehl === 'ticket-ablehnung') {
    const id = rest[1];
    if (!id) throw new Abbruch('Aufruf: cockpit-inbox ticket-ablehnung <id> [--grund "…"]', 2);
    const grund = typeof opt.grund === 'string' && opt.grund.trim() ? opt.grund.trim() : null;
    const zeit = iso(jetzt());
    const e = aendere(ctx.inbox, id, ctx.slugs, ctx.sperrworte, (x) => {
      const t = ticketVon(x);
      if (ticketGesperrt(t)) throw new Abbruch('Ticket ist schon abgelehnt, zurückgezogen oder benutzt.', 1);
      // Mit einer nicht benutzten Freigabe (echt oder gefälscht) wirkt Ablehnen wie Zurückziehen: die Wache fragt danach.
      if (!t.freigabe && x.status !== 'offen') throw new Abbruch(`Eintrag ist schon ${x.status}.`, 4);
      t.abgelehnt = grund ? { zeit, grund } : { zeit };
      x.status = 'beantwortet';
      x.antwort = { text: grund ? `Abgelehnt: ${grund}` : 'Abgelehnt.', option: null, von: nutzer, kanal: 'cockpit', zeit };
      x.verlauf.push({ zeit, status: 'beantwortet', von: nutzer });
      return x;
    }, erwartet);
    return { text: `${e.id} abgelehnt (Version ${e.version})`, code: 0 };
  }
  if (befehl === 'ticket-zurueck') {
    const id = rest[1];
    if (!id) throw new Abbruch('Aufruf: cockpit-inbox ticket-zurueck <id>', 2);
    const zeit = iso(jetzt());
    const e = aendere(ctx.inbox, id, ctx.slugs, ctx.sperrworte, (x) => {
      const t = ticketVon(x);
      if (!t.freigabe || ticketGesperrt(t)) throw new Abbruch('Nur ein freigegebenes, noch nicht benutztes Ticket lässt sich zurückziehen.', 1);
      t.zurueckgezogen = zeit;
      x.verlauf.push({ zeit, status: x.status, von: nutzer, notiz: 'Ticket zurückgezogen' });
      return x;
    }, erwartet);
    return { text: `${e.id} Ticket zurückgezogen (Version ${e.version})`, code: 0 };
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
      // --projekt hq zeigt auch Einträge, deren Ziel nach der Ziel-Regel das HQ ist (Frage aus dem HQ-Ordner), wie der Hook (Task 8, Fix-Runde 5)
      if (opt.projekt && e.projekt !== opt.projekt && !(opt.projekt === 'hq' && zielSlug(e, register, o.hq) === 'hq')) continue;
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
  orte, projektVonOrt, ticketVerbrauchen, markenOrdner, markeZeit, leseRegister, alleDateien, sperrOrte, imSperrOrt,
  ID_MUSTER, SPERRE_FEST, festGesperrt, zielSlug, echtHash, frageGleich, kurzTitel, ortGesperrt,
};

if (require.main === module) {
  try {
    const r = hauptprogramm(process.argv.slice(2));
    if (r.warnung) process.stderr.write(`cockpit-inbox: Hinweis: ${r.warnung}\n`);
    if (r.text) process.stdout.write(r.text + '\n'); // Berichte (auch „pruefen“ mit Fehlern) gehen nach stdout, Abbrüche nach stderr
    process.exitCode = r.code;
  } catch (err) {
    if (err instanceof Abbruch) { process.stderr.write(`cockpit-inbox: ${err.message}\n`); process.exitCode = err.code; }
    else { process.stderr.write(`cockpit-inbox: unerwarteter Fehler (${err && err.code ? err.code : err && err.name})\n`); process.exitCode = 1; }
  }
}

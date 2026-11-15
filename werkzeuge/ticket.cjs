'use strict';
/*
 * Ticket-Regeln für das Einmal-Ticket (Push, Merge, Deploy).
 *
 * Einzige Quelle für: bewachte Befehle, Ausnahme für den Aufruf von cockpit-inbox, „einfacher Befehl“,
 * Ticket-Inhalt und Challenge, Prüfung der Passkey-Unterschrift, Zeitregeln, Gültigkeit und Zustand eines Tickets.
 * Deploy-Wache, cockpit-inbox und Server nutzen dieses Modul; die Werte GUELTIG_MIN und CHALLENGE_MIN gibt es nur hier.
 *
 * Harte Regeln:
 *   - Keine Zusatzpakete, CommonJS, läuft mit dem System-Node. Nur node:crypto.
 *   - Liest weder Umgebungsvariablen noch die Uhr: Die Zeit kommt immer als Parameter (`jetzt`).
 *   - Im Zweifel nie gültig: Jede Prüfung schlägt bei fehlenden, leeren oder kaputten Angaben fehl.
 *     `ticketGueltig`, `pruefeUnterschrift`, `pruefeZeit` und `ticketZustand` werfen nie.
 *
 * Bekannte Restrisiken (bewusst so):
 *   - Die Muster erkennen Befehle am Text. Umwege über Variablen, eval, Aliase oder kodierte Skripte erkennen sie nicht;
 *     dann entscheidet die Auto-Prüfung von Claude Code wie bisher. Ein Ticket gibt es für solche Befehle nie, weil
 *     ein Ticket einen einfachen Befehl verlangt, der wörtlich dem freigegebenen entspricht.
 *   - Die Freigabe-Zeit `zeit` ist nicht unterschrieben. Wer die Datei ändert, kann sie höchstens innerhalb des
 *     Challenge-Fensters (CHALLENGE_MIN ab der unterschriebenen Ausstellzeit) verschieben.
 */
const crypto = require('node:crypto');

const AKTIONEN = Object.freeze(['push', 'merge', 'deploy']);
/** Ein Ticket gilt so viele Minuten ab der erfolgreichen Freigabe. */
const GUELTIG_MIN = 30;
/** So viele Minuten nach der Ausstellung der Challenge darf die Freigabe erfolgen. */
const CHALLENGE_MIN = 2;

const FORMAT = 'cockpit.ticket/1';
const MAX_BEFEHL = 300;
const MINUTE = 60 * 1000;
/** Die Freigabe-Zeit darf höchstens so weit nach `jetzt` liegen (Uhren-Spielraum). */
const VORLAUF_MS = 60 * 1000;

/** Bewachte Muster, Reihenfolge = Priorität. [Muster, Aktion, Stichwort]. Das Stichwort ist ein fester Name, nie Befehlstext. */
const MUSTER = [
  [/\bgit\b[^|;&\n]*\spush\b/i, 'push', 'git push'],
  [/\bgit\b[^|;&\n]*\smerge\b/i, 'merge', 'git merge'],
  [/\b(lftp|ncftp|ncftpput|sftp|ftps?)\b/i, 'deploy', 'FTP'],
  [/\bftps?:\/\//i, 'deploy', 'FTP-Adresse'],
  [/\bftplib\b/i, 'deploy', 'ftplib (Python-FTP)'],
  [/\bcurl\b[^\n]*ftp/i, 'deploy', 'curl mit FTP'],
  [/\bnetlify\b/i, 'deploy', 'Netlify'],
  [/deploy/i, 'deploy', 'deploy'],
];

/** Verkettung, Umleitung, Befehls-Ersetzung, Zeilenumbruch. */
const VERKETTUNG = /[;&|`<>\n]|\$\(/;
/** Steuerzeichen (C0, DEL, C1): können in der Anzeige etwas anderes zeigen, als ausgeführt wird. */
const STEUERZEICHEN = /[\u0000-\u001f\u007f-\u009f]/;
/** Unsichtbares oder Täuschendes: Formatzeichen (Bidi, Nullbreite), Zeilen-/Absatztrenner, jeder Leerraum außer dem Leerzeichen. */
const UNSICHTBAR = /[\p{Cf}\p{Zl}\p{Zp}]|[^\S ]/u;
/** Zeichen, die im Ticket-Inhalt Zeilen verschieben oder verbergen könnten. */
const ZEILENZEICHEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** git-Schalter, die Ablageort, Einstellungen oder ausgeführte Programme ändern (auch Kurzformen von --receive-pack/--exec). */
const GIT_SCHALTER = /^(-C|-c|--(git-dir|work-tree|exec-path|config-env)(=.*)?|--rece[a-z-]*(=.*)?|--(e|ex|exe|exec)(=.*)?)$/;
const ZUWEISUNG = /^[A-Za-z_][A-Za-z0-9_]*=/;
const GIT_UMGEBUNG = /^GIT_[A-Za-z0-9_]*=/i;
const ISO_ZEIT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;
const BASE64URL = /^[A-Za-z0-9_-]*={0,2}$/;

const istObjekt = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nichtLeer = (v) => typeof v === 'string' && v !== '';
/** Ein Feld gilt als gesetzt, sobald es irgendeinen Wert außer undefined, null oder false hat (im Zweifel gesetzt). */
const gesetzt = (v) => v !== undefined && v !== null && v !== false;
const nein = (grund) => ({ ok: false, grund });
const sha256 = (daten) => crypto.createHash('sha256').update(daten).digest();

/** Trimmen, Leerraum-Folgen zu einem Leerzeichen. Keine Zeichenkette → ''. */
function normiere(befehl) {
  return typeof befehl === 'string' ? befehl.trim().replace(/\s+/g, ' ') : '';
}

/**
 * Lesarten eines Befehls für die Mustersuche: der Text selbst und eine Fassung ohne Quoting
 * (Zeilenfortsetzung, $IFS, $'…', Anführungszeichen und Backslashes entfernt). So fallen `git pu""sh` und Ähnliches auf.
 */
function lesarten(befehl) {
  const ohneQuoting = befehl
    .replace(/\\\r?\n/g, '')
    .replace(/\$\{IFS\}|\$IFS(?![A-Za-z0-9_])/g, ' ')
    .replace(/\$(?=['"])/g, '')
    .replace(/["'\\]/g, '');
  return ohneQuoting === befehl ? [befehl] : [befehl, ohneQuoting];
}

/**
 * F3: wahr nur für einen einfachen Aufruf des installierten Werkzeugs. Das erste Wort muss nach Auflösung von
 * `~/` bzw. `$HOME/` (mit `ausnahme.heim`) genau einer der Pfade aus `ausnahme.werkzeug` sein, ohne Quoting,
 * ohne `..`-Umweg (kein Normalisieren), und der ganze Befehl darf nichts verketten, umleiten oder verbergen.
 */
function werkzeugAufruf(befehl, ausnahme) {
  if (typeof befehl !== 'string' || !istObjekt(ausnahme)) return false;
  const werkzeug = Array.isArray(ausnahme.werkzeug) ? ausnahme.werkzeug.filter((w) => nichtLeer(w) && w.startsWith('/')) : [];
  if (werkzeug.length === 0) return false;
  if (VERKETTUNG.test(befehl) || STEUERZEICHEN.test(befehl) || UNSICHTBAR.test(befehl)) return false;
  const erstes = befehl.replace(/^ +/, '').split(' ')[0];
  const heim = nichtLeer(ausnahme.heim) && ausnahme.heim.startsWith('/') ? ausnahme.heim.replace(/\/+$/, '') : null;
  let pfad = erstes;
  if (erstes.startsWith('~/')) pfad = heim === null ? null : heim + erstes.slice(1);
  else if (erstes.startsWith('$HOME/')) pfad = heim === null ? null : heim + erstes.slice(5);
  return pfad !== null && werkzeug.includes(pfad);
}

/**
 * Bewachter Befehl? Liefert `{ stichwort, aktion }` des ersten passenden Musters (Priorität über alle Lesarten) oder null.
 * Mit `ausnahme` ist ein einfacher Aufruf des installierten cockpit-inbox ausgenommen (F3).
 */
function bewacht(befehl, ausnahme) {
  if (typeof befehl !== 'string' || befehl.trim() === '') return null;
  if (ausnahme !== undefined && werkzeugAufruf(befehl, ausnahme)) return null;
  const texte = lesarten(befehl);
  for (const [muster, aktion, stichwort] of MUSTER) if (texte.some((x) => muster.test(x))) return { stichwort, aktion };
  return null;
}

/**
 * Einfacher Befehl: höchstens 300 Zeichen, keine Verkettung/Umleitung/Ersetzung, keine Steuer- oder unsichtbaren Zeichen,
 * kein `$` (eine Ersetzung zeigt in der Freigabe nicht, was ausgeführt wird), keine Umgebungs-Zuweisung vorn,
 * bei git keine Schalter, die Ablage, Einstellungen oder ausgeführte Programme ändern; und der Befehl ist bewacht.
 */
function einfacherBefehl(befehl) {
  if (typeof befehl !== 'string' || befehl.length > MAX_BEFEHL) return false;
  if (VERKETTUNG.test(befehl) || STEUERZEICHEN.test(befehl) || UNSICHTBAR.test(befehl) || befehl.includes('$')) return false;
  if (!bewacht(befehl)) return false;
  const texte = lesarten(befehl);
  if (texte.some((x) => ZUWEISUNG.test(normiere(x)))) return false;
  if (texte.some((x) => /\bgit\b/i.test(x))) {
    for (const x of texte) for (const wort of normiere(x).split(' ')) if (GIT_SCHALTER.test(wort) || GIT_UMGEBUNG.test(wort)) return false;
  }
  return true;
}

/**
 * Unterschriebener Inhalt eines Tickets. Alle Felder müssen nicht leere Zeichenketten sein und dürfen keine
 * Zeilen- oder Steuerzeichen enthalten (sonst wäre der Inhalt mehrdeutig); sonst TypeError.
 */
function ticketInhalt(t) {
  if (!istObjekt(t)) throw new TypeError('Ticket fehlt');
  const felder = [['id', t.id], ['projekt', t.projekt], ['aktion', t.aktion], ['befehl', normiere(t.befehl)], ['ausgestellt', t.ausgestellt]];
  for (const [name, wert] of felder) {
    if (!nichtLeer(wert) || ZEILENZEICHEN.test(wert)) throw new TypeError('Ticket-Feld ungültig: ' + name);
  }
  return [FORMAT, ...felder.map(([, wert]) => wert)].join('\n');
}

/** SHA-256 des Ticket-Inhalts, 32 Bytes roh (für @simplewebauthn/server, F5). */
function challengeBytes(t) {
  return sha256(Buffer.from(ticketInhalt(t), 'utf8'));
}

/** Dieselbe Challenge als base64url-Text (so steht sie in clientDataJSON). */
function ticketChallenge(t) {
  return challengeBytes(t).toString('base64url');
}

/** base64url streng lesen; kaputt oder kein Text → null. */
function ausBase64url(wert) {
  if (typeof wert !== 'string' || !BASE64URL.test(wert)) return null;
  return Buffer.from(wert, 'base64url');
}

/** Öffentlicher Schlüssel nur für ES256 (EC P-256); alles andere → null. */
function es256Schluessel(jwk) {
  if (!istObjekt(jwk) || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || (jwk.alg !== undefined && jwk.alg !== 'ES256')) return null;
  try {
    const schluessel = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    if (schluessel.asymmetricKeyType !== 'ec' || schluessel.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
    return schluessel;
  } catch {
    return null;
  }
}

/**
 * Prüft die Passkey-Unterschrift über die Challenge des Tickets `t`. Reihenfolge fest, der erste Fehler gewinnt:
 * schluessel_unbekannt · client_data · challenge · herkunft · rp · nutzerpruefung · signatur.
 */
function pruefeUnterschrift(t, unterschrift, schluessel) {
  try {
    const u = istObjekt(unterschrift) ? unterschrift : {};
    const datei = istObjekt(schluessel) ? schluessel : {};
    const liste = Array.isArray(datei.schluessel) ? datei.schluessel : [];
    const eintrag = nichtLeer(u.id) ? liste.find((k) => istObjekt(k) && k.id === u.id) : undefined;
    const oeffentlich = eintrag ? es256Schluessel(eintrag.jwk) : null;
    if (!oeffentlich) return nein('schluessel_unbekannt');

    const clientRoh = ausBase64url(u.client_data_json);
    let client = null;
    try { client = clientRoh && clientRoh.length ? JSON.parse(clientRoh.toString('utf8')) : null; } catch { client = null; }
    if (!istObjekt(client) || client.type !== 'webauthn.get') return nein('client_data');

    let erwartet = null;
    try { erwartet = ticketChallenge(t); } catch { erwartet = null; }
    if (erwartet === null || client.challenge !== erwartet) return nein('challenge');

    if (!nichtLeer(datei.origin) || client.origin !== datei.origin) return nein('herkunft');
    if (client.crossOrigin !== undefined && client.crossOrigin !== false) return nein('herkunft');

    const auth = ausBase64url(u.authenticator_data);
    if (!nichtLeer(datei.rp_id) || !auth || auth.length < 37 || !auth.subarray(0, 32).equals(sha256(datei.rp_id))) return nein('rp');
    if ((auth[32] & 0x05) !== 0x05) return nein('nutzerpruefung');

    const signatur = ausBase64url(u.signatur);
    let echt = false;
    if (signatur && signatur.length) {
      try { echt = crypto.verify('sha256', Buffer.concat([auth, sha256(clientRoh)]), oeffentlich, signatur); } catch { echt = false; }
    }
    if (!echt) return nein('signatur');
    return { ok: true };
  } catch {
    return nein('fehler');
  }
}

/** Zeitpunkt aus einer ISO-Zeit mit Zone; alles andere → NaN. */
function zeitpunkt(wert) {
  return typeof wert === 'string' && ISO_ZEIT.test(wert) ? Date.parse(wert) : NaN;
}

/**
 * Zeitregeln (F4): ausgestellt ≤ zeit ≤ ausgestellt + CHALLENGE_MIN, gueltig_bis = zeit + GUELTIG_MIN,
 * zeit ≤ jetzt + 60 s, sonst `zeitfenster`; jetzt > gueltig_bis → `abgelaufen`.
 */
function pruefeZeit(freigabe, jetzt) {
  try {
    const f = istObjekt(freigabe) ? freigabe : {};
    const aus = zeitpunkt(f.ausgestellt), zeit = zeitpunkt(f.zeit), bis = zeitpunkt(f.gueltig_bis);
    if (![aus, zeit, bis].every(Number.isFinite) || typeof jetzt !== 'number' || !Number.isFinite(jetzt)) return nein('zeitfenster');
    const imFenster = aus <= zeit && zeit <= aus + CHALLENGE_MIN * MINUTE;
    if (!imFenster || bis !== zeit + GUELTIG_MIN * MINUTE || zeit > jetzt + VORLAUF_MS) return nein('zeitfenster');
    if (jetzt > bis) return nein('abgelaufen');
    return { ok: true };
  } catch {
    return nein('zeitfenster');
  }
}

/**
 * Gilt das Ticket im Eintrag für genau diesen Befehl in genau diesem Projekt jetzt? Reihenfolge fest:
 * kein_ticket · nicht_freigegeben · abgelehnt · zurueckgezogen · verbraucht · kein_einfacher_befehl · andere_aktion ·
 * anderer_befehl · anderes_projekt · Zeit (zeitfenster/abgelaufen) · Unterschrift.
 * `verbraucht(id)` muss genau `false` liefern; fehlt die Hilfe oder wirft sie, gilt das Ticket als verbraucht.
 */
function ticketGueltig(eintrag, optionen) {
  try {
    const o = istObjekt(optionen) ? optionen : {};
    if (!istObjekt(eintrag) || eintrag.art !== 'freigabe' || !istObjekt(eintrag.ticket)) return nein('kein_ticket');
    const ticket = eintrag.ticket;
    if (!istObjekt(ticket.freigabe)) return nein('nicht_freigegeben');
    if (gesetzt(ticket.abgelehnt)) return nein('abgelehnt');
    if (gesetzt(ticket.zurueckgezogen)) return nein('zurueckgezogen');
    let schonBenutzt = true;
    try { schonBenutzt = typeof o.verbraucht !== 'function' || o.verbraucht(eintrag.id) !== false; } catch { schonBenutzt = true; }
    if (gesetzt(ticket.verbraucht) || schonBenutzt) return nein('verbraucht');
    if (!einfacherBefehl(o.befehl)) return nein('kein_einfacher_befehl');
    if (bewacht(o.befehl)?.aktion !== ticket.aktion) return nein('andere_aktion');
    if (typeof ticket.befehl !== 'string' || normiere(o.befehl) !== normiere(ticket.befehl)) return nein('anderer_befehl');
    if (!nichtLeer(o.projekt) || o.projekt !== eintrag.projekt) return nein('anderes_projekt');
    const zeit = pruefeZeit(ticket.freigabe, o.jetzt);
    if (!zeit.ok) return zeit;
    const t = { id: eintrag.id, projekt: eintrag.projekt, aktion: ticket.aktion, befehl: ticket.befehl, ausgestellt: ticket.freigabe.ausgestellt };
    return pruefeUnterschrift(t, ticket.freigabe.unterschrift, o.schluessel);
  } catch {
    return nein('fehler');
  }
}

/**
 * Zustand eines Tickets für Server und Oberfläche (F16, einziger Ort):
 * abgelehnt/zurückgezogen → 'abgelehnt'; verbraucht → 'ausgefuehrt'; Freigabe da und jetzt > gueltig_bis → 'abgelaufen';
 * Freigabe da, Zeitregeln erfüllt und `unterschriftOk === true` → 'freigegeben'; sonst 'offen' (auch bei gefälschter Freigabe).
 */
function ticketZustand(ticket, optionen) {
  try {
    const o = istObjekt(optionen) ? optionen : {};
    if (!istObjekt(ticket)) return 'offen';
    if (gesetzt(ticket.abgelehnt) || gesetzt(ticket.zurueckgezogen)) return 'abgelehnt';
    if (gesetzt(ticket.verbraucht) || o.verbraucht === true) return 'ausgefuehrt';
    if (!istObjekt(ticket.freigabe)) return 'offen';
    const bis = zeitpunkt(ticket.freigabe.gueltig_bis);
    if (Number.isFinite(bis) && typeof o.jetzt === 'number' && o.jetzt > bis) return 'abgelaufen';
    if (o.unterschriftOk === true && pruefeZeit(ticket.freigabe, o.jetzt).ok) return 'freigegeben';
    return 'offen';
  } catch {
    return 'offen';
  }
}

module.exports = {
  AKTIONEN, GUELTIG_MIN, CHALLENGE_MIN,
  bewacht, werkzeugAufruf, normiere, einfacherBefehl,
  ticketInhalt, ticketChallenge, challengeBytes,
  pruefeUnterschrift, pruefeZeit, ticketGueltig, ticketZustand,
};

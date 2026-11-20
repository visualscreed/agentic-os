'use strict';
/*
 * Ticket-Regeln für das Einmal-Ticket (Push, Merge, Deploy).
 *
 * Einzige Quelle für: bewachte Befehle (`bewacht`; die Erkennung selbst steht seit Aufgabe 13b in befehl-erkennung.cjs daneben),
 * Ausnahme für den Aufruf von cockpit-inbox, „einfacher Befehl“, Ticket-Inhalt und Challenge, Prüfung der Passkey-Unterschrift,
 * Zeitregeln, Gültigkeit und Zustand eines Tickets.
 * Deploy-Wache, cockpit-inbox und Server nutzen dieses Modul; die Werte GUELTIG_MIN und CHALLENGE_MIN gibt es nur hier.
 *
 * Harte Regeln:
 *   - Keine Zusatzpakete, CommonJS, läuft mit dem System-Node. Nur node:crypto, node:path (ohne Dateizugriff) und ./befehl-erkennung.cjs.
 *   - Liest weder Umgebungsvariablen noch die Uhr: Die Zeit kommt immer als Parameter (`jetzt`).
 *   - Im Zweifel nie gültig: Jede Prüfung schlägt bei fehlenden, leeren oder kaputten Angaben fehl.
 *     `ticketGueltig`, `pruefeUnterschrift`, `pruefeZeit` und `ticketZustand` werfen nie.
 *
 * Skript-Bindung (für Wache, cockpit-inbox und Server):
 *   Führt ein bewachter Befehl eine lokale Datei aus, nennt `skriptDatei(befehl)` deren Pfad so, wie er im Befehl steht
 *   (erstes Wort mit `/`, z. B. `./scripts/deploy.sh`, `~/bin/x`, `/opt/x`; oder bei einem Interpreter wie `node`/`python3`
 *   das erste Argument). `skriptPfad(skript, { heim, cwd })` löst `~/` mit dem Heimatordner und relative Pfade gegen das
 *   Arbeitsverzeichnis des Befehls auf (einzige Stelle, Wache und cockpit-inbox nutzen sie). Der Aufrufer liest die Datei
 *   und bildet `skriptSha256(inhalt)` (sha256, 64 Kleinbuchstaben hex). Dieses Modul greift selbst nie auf Dateien zu.
 *   - Beim Anlegen des Tickets (cockpit-inbox) steht der Hash in `ticket.skript_sha256`; er ist Teil des unterschriebenen
 *     Inhalts (7. Zeile `skript-sha256 <hex>`). Ohne Skript darf das Feld nicht gesetzt sein.
 *   - Beim Ausführen übergibt die Wache den aktuellen Hash als `ticketGueltig(…, { skriptSha256 })`. Fehlt die Datei oder
 *     weicht der Hash ab → `anderes_skript`.
 *
 * Restrisiko (grundsätzlich):
 *   Statische Erkennung von Shell-Verschleierung ist nie vollständig. Dieses Modul schützt gegen normale und versehentliche
 *   Wege zu Push, Merge und Deploy, nicht gegen einen Agenten, der die Wache absichtlich umgeht: er läuft unter demselben
 *   Linux-Konto. Die zweite Schicht ist die Auto-Prüfung von Claude Code. Ein Ticket (allow) gibt es nur für einfache,
 *   unverschleierte Befehle, die wörtlich dem freigegebenen entsprechen.
 *
 * Bekannte Restrisiken im Einzelnen (bewusst so):
 *   - Die Erkennung arbeitet am Text. Verschleierung (Klammer-Expansion, $'…', Glob oder $ im Befehlswort, ungewöhnliches
 *     Wort nach git, git-push/send-pack, Aliase, Pipe in eine Shell, eval mit Ersetzung) gilt im Zweifel als bewacht und ist
 *     nie ein einfacher Befehl. Umwege über einen anderen Befehlsnamen (xargs, Funktion, Alias, `hash -p`, `source`, Kopie
 *     oder Link von git, `push`/`merge` als Argument eines anderen Programms) gelten ebenfalls als bewacht (Fix-Runde 4).
 *     Nicht erkennbar bleiben: Code in Interpretern (`python3 -c` mit kodiertem Inhalt), Aliase, Funktionen und Skripte, die
 *     vorher in einem anderen Aufruf angelegt wurden, Programme, die über PATH gefunden werden und ihr Argument kodiert
 *     bekommen (`gg $(printf '\160ush')`), Umgebungsvariablen aus dem Profil als Befehlswort (`$X origin main`). Dann
 *     entscheidet die Auto-Prüfung von Claude Code wie bisher. Ein Ticket gibt es für solche Befehle nie.
 *   - `git stash` ist nur in der strengen Ganzbefehl-Form ausgenommen (STASH_GANZ); jede andere Form geht durch die normale
 *     Prüfung (Fix-Runde 4).
 *   - Die Skript-Bindung umfasst nur die eine aufgerufene Datei, nicht was sie selbst lädt (`npm run`, `make`, `npx`,
 *     Unterskripte, node_modules).
 *   - Die Freigabe-Zeit `zeit` ist nicht unterschrieben. Wer die Datei ändert, kann sie höchstens innerhalb des
 *     Challenge-Fensters (CHALLENGE_MIN ab der unterschriebenen Ausstellzeit) verschieben.
 *   - Absichtlich gebaute Formen, die offen bleiben (Schlussprüfung Phase 2, Fix-Welle 14): Befehlstext in GIT_SEQUENCE_EDITOR,
 *     GIT_EXTERNAL_DIFF, GIT_SSH_COMMAND oder GIT_PAGER vor `git` (ohne das Wort push), `git rebase "-xgit push"` (Schalter und
 *     Wert in einem Wort), Host einer Deploy-Schnittstelle aus einer Variablen, Shell in einer Gruppe mit Here-String
 *     (`{ …; bash; } <<< "…"`). Gelockert (Fix-Welle 7): Glob oder Klammer im Wert einer Shell-Zuweisung vor einem Befehl
 *     ohne git- oder Deploy-Bezug (`X=*.ts npm test`) ist frei – die Shell erweitert solche Werte nicht.
 */
const crypto = require('node:crypto');
const path = require('node:path');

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

/** Erkennung (Zerlegung in einfache Befehle, strenge Prüfung als Rückfall) steht in befehl-erkennung.cjs (Aufgabe 13b). */
const E = require('./befehl-erkennung.cjs');
const { STICHWORT_VERSCHLEIERT, NUR_ASCII, ZUWEISUNG, VORSATZ, INTERPRETER, basis } = E;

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
const GIT_UMGEBUNG = /^GIT_[A-Za-z0-9_]*=/i;
const HEX64 = /^[0-9a-f]{64}$/;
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
 * Verschleierte Befehle gelten im Zweifel als bewacht (Stichwort „verschleierter Befehl“, Aktion vermutet).
 * Mit `ausnahme` ist ein einfacher Aufruf des installierten cockpit-inbox ausgenommen (F3).
 * `ausnahme.frei` (0.4.3, nur die Deploy-Wache): Stichwörter wie 'git push', deren eindeutige Funde nicht zählen (E.erkenne);
 * `ausnahme.ziele` (Array) bekommt deren Ziele ({ art, pfade }) für die Ortsprüfung der Wache; `ausnahme.ruhig` (0.4.4) siehe E.erkenne.
 * Ohne `frei` (Tickets, cockpit-inbox, inbox-kontext, Server) bleibt die Erkennung wie vor 0.4.3.
 */
function bewacht(befehl, ausnahme) {
  if (typeof befehl !== 'string' || befehl.trim() === '') return null;
  if (ausnahme !== undefined && werkzeugAufruf(befehl, ausnahme)) return null;
  return E.erkenne(befehl, istObjekt(ausnahme) && Array.isArray(ausnahme.frei)
    ? { frei: ausnahme.frei, ziele: Array.isArray(ausnahme.ziele) ? ausnahme.ziele : undefined, ruhig: ausnahme.ruhig === true } : undefined);
}

/**
 * Datei, die der Befehl ausführt (für die Skript-Bindung), so wie sie im Befehl steht; sonst null.
 * Interpreter (`node`, `python3` …): das erste Argument. Sonst: das erste Wort, wenn es einen `/` enthält.
 */
function skriptDatei(befehl) {
  const woerter = normiere(befehl).split(' ').filter(Boolean);
  if (woerter.length === 0) return null;
  if (INTERPRETER.test(basis(woerter[0]))) return woerter.length > 1 && !woerter[1].startsWith('-') ? woerter[1] : null;
  return woerter[0].includes('/') ? woerter[0] : null;
}

/**
 * Absoluter Pfad der Skript-Datei aus `skriptDatei(befehl)`: `~/…` gegen `heim`, relativ gegen `cwd`, absolut bleibt absolut
 * (jeweils normalisiert). Ohne absoluten `heim` bzw. `cwd`, bei `~name/…` oder leerem Pfad → null. Liest keine Datei.
 */
function skriptPfad(skript, orte) {
  if (!nichtLeer(skript) || STEUERZEICHEN.test(skript)) return null;
  const o = istObjekt(orte) ? orte : {};
  const absolut = (p) => nichtLeer(p) && path.isAbsolute(p);
  if (skript.startsWith('~/')) return absolut(o.heim) ? path.join(o.heim, skript.slice(2)) : null;
  if (skript.startsWith('~')) return null;
  if (path.isAbsolute(skript)) return path.resolve(skript);
  return absolut(o.cwd) ? path.resolve(o.cwd, skript) : null;
}

/** sha256 eines Skript-Inhalts (Buffer oder Text) als 64 Kleinbuchstaben hex. Alle Aufrufer bilden den Hash hiermit. */
function skriptSha256(inhalt) {
  if (!Buffer.isBuffer(inhalt) && typeof inhalt !== 'string') throw new TypeError('Skript-Inhalt fehlt');
  return crypto.createHash('sha256').update(inhalt).digest('hex');
}

/**
 * Einfacher Befehl: höchstens 300 Zeichen, nur druckbares ASCII, keine Verkettung/Umleitung/Ersetzung, kein `$`,
 * bewacht mit festem Stichwort (Zerlegung, Aufgabe 13b) und auch für die strenge Prüfung nicht verschleiert, genau ein
 * einfacher Befehl ohne Glob oder Klammer-Expansion, Befehlswort ohne Quoting, kein Vorsatz (`env`, `sudo`, `sh` …) und keine
 * Umgebungs-Zuweisung vorn, bei git keine Schalter, die Ablage, Einstellungen oder ausgeführte Programme ändern; ein Skript-Pfad
 * ohne Quoting, ein Interpreter nur mit Skript-Datei (kein Schalter davor).
 */
function einfacherBefehl(befehl) {
  if (typeof befehl !== 'string' || befehl.length > MAX_BEFEHL || !NUR_ASCII.test(befehl)) return false;
  if (VERKETTUNG.test(befehl) || befehl.includes('$')) return false;
  const treffer = E.erkenne(befehl);
  if (!treffer || treffer.stichwort === STICHWORT_VERSCHLEIERT || !E.einfacheZerlegung(befehl)) return false;
  const { verschleiert, ohne } = E.analyseStreng(befehl);
  if (verschleiert) return false;
  if (/["'\\]/.test(normiere(befehl).split(' ')[0])) return false;
  const texte = befehl === ohne ? [befehl] : [befehl, ohne];
  for (const x of texte) {
    const erstes = normiere(x).split(' ')[0];
    if (ZUWEISUNG.test(erstes) || VORSATZ.has(basis(erstes))) return false;
  }
  if (texte.some((x) => /\bgit\b/i.test(x))) {
    for (const x of texte) for (const wort of normiere(x).split(' ')) if (GIT_SCHALTER.test(wort) || GIT_UMGEBUNG.test(wort)) return false;
  }
  const woerter = normiere(befehl).split(' ');
  if (INTERPRETER.test(basis(woerter[0])) && (woerter.length < 2 || woerter[1].startsWith('-'))) return false;
  const skript = skriptDatei(befehl);
  if (skript !== null && /["'\\]/.test(skript)) return false;
  return true;
}

/**
 * Unterschriebener Inhalt eines Tickets. Alle Felder müssen nicht leere Zeichenketten sein und dürfen keine
 * Zeilen- oder Steuerzeichen enthalten (sonst wäre der Inhalt mehrdeutig); sonst TypeError.
 * Führt der Befehl ein Skript aus (`skriptDatei`), ist `t.skript_sha256` Pflicht und steht als 7. Zeile im Inhalt;
 * sonst darf es nicht gesetzt sein.
 */
function ticketInhalt(t) {
  if (!istObjekt(t)) throw new TypeError('Ticket fehlt');
  const felder = [['id', t.id], ['projekt', t.projekt], ['aktion', t.aktion], ['befehl', normiere(t.befehl)], ['ausgestellt', t.ausgestellt]];
  for (const [name, wert] of felder) {
    if (!nichtLeer(wert) || ZEILENZEICHEN.test(wert)) throw new TypeError('Ticket-Feld ungültig: ' + name);
  }
  const zeilen = [FORMAT, ...felder.map(([, wert]) => wert)];
  if (skriptDatei(t.befehl) !== null) {
    if (typeof t.skript_sha256 !== 'string' || !HEX64.test(t.skript_sha256)) throw new TypeError('Ticket-Feld ungültig: skript_sha256');
    zeilen.push('skript-sha256 ' + t.skript_sha256);
  } else if (t.skript_sha256 !== undefined && t.skript_sha256 !== null) {
    throw new TypeError('Ticket-Feld ungültig: skript_sha256 ohne Skript');
  }
  return zeilen.join('\n');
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
 * anderer_befehl · anderes_projekt · anderes_skript · Zeit (zeitfenster/abgelaufen) · Unterschrift.
 * `verbraucht(id)` muss genau `false` liefern; fehlt die Hilfe oder wirft sie, gilt das Ticket als verbraucht.
 * `skriptSha256`: aktueller Hash der Datei aus `skriptDatei(befehl)` (vom Aufrufer gelesen); nur bei Skript-Befehlen nötig.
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
    if (skriptDatei(o.befehl) !== null) {
      if (typeof o.skriptSha256 !== 'string' || !HEX64.test(o.skriptSha256) || o.skriptSha256 !== ticket.skript_sha256) return nein('anderes_skript');
    }
    const zeit = pruefeZeit(ticket.freigabe, o.jetzt);
    if (!zeit.ok) return zeit;
    const t = { id: eintrag.id, projekt: eintrag.projekt, aktion: ticket.aktion, befehl: ticket.befehl, ausgestellt: ticket.freigabe.ausgestellt,
      skript_sha256: ticket.skript_sha256 };
    return pruefeUnterschrift(t, ticket.freigabe.unterschrift, o.schluessel);
  } catch {
    return nein('fehler');
  }
}

/**
 * Zustand eines Tickets für Server und Oberfläche (F16, einziger Ort):
 * abgelehnt/zurückgezogen → 'abgelehnt'; verbraucht → 'ausgefuehrt'; Freigabe da und jetzt > gueltig_bis → 'abgelaufen';
 * Freigabe da und `unterschriftOk === null` (Schlüssel nicht verfügbar, z. B. lesende Instanz ohne Schlüsseldatei) → 'unbekannt';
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
    if (o.unterschriftOk === null) return 'unbekannt';
    if (o.unterschriftOk === true && pruefeZeit(ticket.freigabe, o.jetzt).ok) return 'freigegeben';
    return 'offen';
  } catch {
    return 'offen';
  }
}

module.exports = {
  AKTIONEN, GUELTIG_MIN, CHALLENGE_MIN,
  bewacht, werkzeugAufruf, normiere, einfacherBefehl, skriptDatei, skriptPfad, skriptSha256,
  ticketInhalt, ticketChallenge, challengeBytes,
  pruefeUnterschrift, pruefeZeit, ticketGueltig, ticketZustand,
};

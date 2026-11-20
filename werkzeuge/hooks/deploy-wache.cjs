#!/usr/bin/env node
'use strict';
/*
 * Deploy-Wache: Hook für Claude Code, PreToolUse mit Matcher „Bash“.
 *
 * Einziger Hook, der über Push, Merge und Deploy entscheidet; Hook-`ask` schlägt Hook-`allow` (Probe 15.11.2026).
 * Liest keine Zeit und keine Orte aus der Umgebung: Zeit im Hauptpfad immer die Uhr des Prozesses, Orte nur aus der
 * Lage dieser Datei (<hq>/tools/hooks/) und dem Heimatordner (HOME).
 *
 * Ablauf (`entscheide`):
 *   - nicht bewacht (auch ein einfacher Aufruf des installierten cockpit-inbox) → keine Ausgabe;
 *   - seit 0.4.3 (Entscheidung vom 17.11.2026, alle Repos privat) ebenso normales `git push`, `git merge` und `gh pr merge`
 *     (Liste FREI, an `bewacht` als `frei` übergeben), aber nur an einem Projekt-Ort (Projekt aus dem Register samt Worktree,
 *     `~/hq` als hq; dieselbe Ortsprüfung wie für Tickets). An gesperrten Orten (Finanz-Sitzung, gesperrter Slug) und an Orten
 *     ohne Projekt → `ask` mit `kein_projekt`, ohne die Inbox zu lesen. Fix-Runde 1: Pfade von -C, --git-dir und --work-tree
 *     werden ebenso geprüft; bei einem Push liest die Wache die .git/config des Ziel-Repos (Mirror, Push-Refspec mit + oder :,
 *     pushurl, sshCommand, hooksPath, !-Helfer, include → `ask` mit `git_einstellung`). 0.4.4: `cd`/`pushd` mit festem Ziel zählt
 *     wie -C. Ein Befehl, dessen einziger Fund „verschleierter Befehl“ ist (unklar, nicht lesbar), bekommt wie ein freier Push nur
 *     eine Ortsprüfung: nur an einem gesperrten Ort (cwd oder festes cd/pushd/-C-Ziel) `kein_projekt`, sonst keine Ausgabe
 *     (Entscheidung vom 20.11.2026, Nachbesserung: unbekannte Orte wie /tmp oder das Scratchpad sind frei). Force-Push, Löschen auf GitHub, nicht eindeutige Formen
 *     und jeder Deploy oder Upload im selben Befehl bleiben bewacht (Regel in befehl-erkennung.cjs, `erkenne`);
 *   - bewacht und gültiges Einmal-Ticket des Projekts → Marke anlegen, Ticket als verbraucht eintragen, dann `allow`;
 *     scheitert das Eintragen (z. B. inzwischen zurückgezogen oder abgelehnt), `ask` – die Marke bleibt, das Ticket ist verbrannt;
 *   - sonst, bei jedem Fehler und bei nicht lesbarer Eingabe (auch Bash ohne Text in `tool_input.command` oder ohne `tool_name`)
 *     → aktiv `ask` (nie Schweigen, nie `allow` im Fehlerfall).
 *   Bewacht mit einer Aktion ohne Ticket (`schutz`: Kind-Claude ohne Schutz, Passkeys und Einladungen des Cockpits; Abschluss 1 und 2)
 *   → `ask` mit eigenem Text, ohne Register und Inbox zu lesen (grund nie_ticket).
 *   Ort ohne Projekt (gesperrter Ordner wie die Finanz-Sitzung, unbekannt, gesperrter Slug nach zielSlug) → `ask`,
 *   ohne die Inbox zu lesen (F14). Fehlen SPERRE_FEST oder zielSlug im Werkzeug → `ask` (sperre_fehlt).
 *
 * Die Regeln für bewachte Befehle und Tickets stehen nur in ../ticket.cjs, Register und Inbox in ../cockpit-inbox.cjs.
 * Beide werden erst bei Bedarf geladen: Fehlen sie, antwortet die Wache trotzdem mit `ask`.
 * Protokoll: <heim>/.local/state/agentic-os/hooks.log, nur Entscheidung, Stichwort, Ticket-Kennung und Grund, nie der Befehl.
 * Endet immer mit 0.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

/** Datei neben diesem Hook, die der Installer schreibt: { "zustand": "<Zustandsordner des Cockpit-Dienstes>" }. */
const DIENST_DATEI = 'cockpit-dienst.json';
const SCHLUESSEL_DATEI = 'ticket-schluessel.json';

/** 0.4.4: Stichwort der Erkennung für verschleierte oder unklare Befehle (ohne klaren Fund). */
const VERSCHLEIERT = 'verschleierter Befehl';
/** 0.4.3: Stichwörter, deren eindeutige Funde die Wache nicht bewacht (normales git push, git merge, gh pr merge). */
const FREI = Object.freeze(['git push', 'git merge', 'gh pr merge']);

const istObjekt = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const lade = (name) => require(path.join(__dirname, '..', name));
const zustandsOrdner = (heim) => path.join(heim, '.local', 'state', 'agentic-os');

const askText = (stichwort, ohneTicket) => (ohneTicket
  ? `Deploy-Wache: Der Befehl enthält „${stichwort}“. Das schaltet Schutz des Cockpits ab oder ändert ihn (Wache, Regeln, Passkeys). `
    + 'Das geht nur nach Rückfrage hier, nie über ein Einmal-Ticket.'
  : `Deploy-Wache: Der Befehl enthält „${stichwort}“. Deploy, Upload, Force-Push und nicht eindeutige Push- oder Merge-Befehle laufen `
    + 'nur mit ausdrücklicher Freigabe (Einmal-Ticket im Cockpit oder Rückfrage hier).');

function protokoll(heim, text) {
  try {
    const ordner = zustandsOrdner(heim);
    fs.mkdirSync(ordner, { recursive: true, mode: 0o700 });
    fs.appendFileSync(path.join(ordner, 'hooks.log'), `${new Date().toISOString()} deploy-wache ${text}\n`, { mode: 0o600 });
  } catch { /* Protokoll darf nie stören */ }
}

/** Stichwort des Befehls (fester Name aus den Ticket-Regeln) oder ''. */
function pruefe(befehl) {
  try { return lade('ticket.cjs').bewacht(String(befehl || ''))?.stichwort || ''; } catch { return ''; }
}

/**
 * Orte der Wache. `hookOrdner` = Ordner dieser Datei (installiert <hq>/tools/hooks), `heim` = Heimatordner.
 * Fehlt die Dienst-Datei oder ist sie kaputt, ist `schluesselDatei` null (dann gilt kein Ticket).
 */
function orteAus(hookOrdner, heim) {
  const hq = path.dirname(path.dirname(hookOrdner));
  const I = lade('cockpit-inbox.cjs');
  const { inbox, register } = I.orte(hq);
  let schluesselDatei = null;
  try {
    const dienst = JSON.parse(fs.readFileSync(path.join(hookOrdner, DIENST_DATEI), 'utf8'));
    if (istObjekt(dienst) && typeof dienst.zustand === 'string' && path.isAbsolute(dienst.zustand)) schluesselDatei = path.join(dienst.zustand, SCHLUESSEL_DATEI);
  } catch { schluesselDatei = null; }
  return { heim, hq, inbox, register, markenOrdner: I.markenOrdner(heim), schluesselDatei };
}

/** Öffentliche Passkey-Schlüssel des Cockpits; fehlt oder kaputt → null. */
function leseSchluessel(datei) {
  if (!datei) return null;
  try {
    const s = JSON.parse(fs.readFileSync(datei, 'utf8'));
    return istObjekt(s) && Array.isArray(s.schluessel) ? s : null;
  } catch { return null; }
}

/** Alle Inbox-Einträge (Datei = Kennung), kaputte Dateien übersprungen. */
function leseEintraege(inbox, I) {
  const liste = [];
  for (const name of I.alleDateien(inbox)) {
    try {
      const e = JSON.parse(fs.readFileSync(path.join(inbox, name), 'utf8'));
      if (istObjekt(e) && `${e.id}.json` === name) liste.push(e);
    } catch { /* kaputte Datei: zählt nicht */ }
  }
  return liste;
}

/**
 * Aktueller sha256 der Skript-Datei des Befehls (Pfad über ticket.skriptPfad, wie in cockpit-inbox).
 * Datei fehlt, ist keine Datei, liegt (auch über Links) in einem gesperrten Ordner oder ist zu groß → undefined.
 */
function skriptHash(befehl, cwd, orte, register, T, I) {
  try {
    const datei = T.skriptPfad(T.skriptDatei(befehl), { heim: orte.heim, cwd });
    if (datei === null) return undefined;
    const ziel = fs.realpathSync(datei);
    if (I.imSperrOrt([datei, ziel], I.sperrOrte(register, orte.heim))) return undefined;
    const st = fs.statSync(ziel);
    if (!st.isFile() || st.size > I.MAX_BYTES) return undefined;
    return T.skriptSha256(fs.readFileSync(ziel));
  } catch { return undefined; }
}

/** Marke `<markenOrdner>/<id>` exklusiv anlegen. true = neu angelegt, false = gab es schon. */
function setzeMarke(ordner, id) {
  fs.mkdirSync(ordner, { recursive: true, mode: 0o700 });
  fs.chmodSync(ordner, 0o700);
  try {
    fs.closeSync(fs.openSync(path.join(ordner, id), 'wx', 0o600));
    return true;
  } catch (err) {
    if (err && err.code === 'EEXIST') return false;
    throw err;
  }
}

/* ──────── 0.4.3 Fix-Runde 1: Ziel eines freien push/merge (-C, --git-dir, --work-tree) und .git/config des Ziel-Repos ──────── */

/** Höchstgröße einer gelesenen git-Konfiguration; größer → nachfragen. */
const MAX_CONFIG = 256 * 1024;

/** Ist der Ort ein Projekt (Register samt Worktree, ~/hq als hq), mit derselben Sperre wie für Tickets? */
function projektOrt(ort, register, orte, I) {
  const projekt = I.projektVonOrt(ort, register, orte.hq, orte.heim);
  return projekt !== null && I.zielSlug({ projekt, von: { cwd: null } }, register, orte.hq, orte.heim) === projekt;
}

/** Wert einer Zeile der git-Konfiguration: Anführungszeichen und Escapes aufgelöst, Kommentar (# ;) außerhalb von "…" entfernt. */
function configWert(roh) {
  if (roh === undefined) return 'true';
  let aus = '', zitat = false;
  for (let i = 0; i < roh.length; i++) {
    const c = roh[i];
    if (c === '\\') { const n = roh[++i]; aus += n === 'n' ? '\n' : n === 't' ? '\t' : (n ?? ''); continue; }
    if (c === '"') { zitat = !zitat; continue; }
    if (!zitat && (c === '#' || c === ';')) break;
    aus += c;
  }
  return aus.trim();
}

/**
 * Text einer git-Konfiguration ohne Einstellung, die einen Push überschreiben, umleiten oder ein Programm starten lässt?
 * Unsicher: remote.*.mirror (wahr), remote.*.push mit führendem `+` oder `:`, remote.*.pushurl, remote.*.receivepack,
 * url.*.pushInsteadOf, core.sshCommand, core.hooksPath, credential(.*).helper mit `!`, [include]/[includeIf], kaputte Zeilen.
 */
function configSicher(text) {
  let abschnitt = '';
  for (const zeile of text.replace(/\\\r?\n/g, '').split(/\r?\n/)) {
    let z = zeile.trim();
    if (!z || z[0] === '#' || z[0] === ';') continue;
    if (z[0] === '[') {
      const m = /^\[\s*([A-Za-z0-9.-]+)(\s+"(?:[^"\\]|\\.)*")?\s*\](.*)$/.exec(z);
      if (!m) return false;
      abschnitt = m[1].toLowerCase().split('.')[0];
      z = m[3].trim();
      if (!z || z[0] === '#' || z[0] === ';') continue;
    }
    if (abschnitt === 'include' || abschnitt === 'includeif') return false;
    const m = /^([A-Za-z][A-Za-z0-9-]*)\s*(?:=(.*))?$/.exec(z);
    if (!m) return false;
    const schluessel = m[1].toLowerCase(), wert = configWert(m[2]);
    if (abschnitt === 'remote') {
      if (schluessel === 'mirror' && /^(true|yes|on|1)$/i.test(wert)) return false;
      if (schluessel === 'push' && /^[+:]/.test(wert)) return false;
      if (schluessel === 'pushurl' || schluessel === 'receivepack') return false;
    }
    if (abschnitt === 'url' && schluessel === 'pushinsteadof') return false;
    if (abschnitt === 'core' && (schluessel === 'sshcommand' || schluessel === 'hookspath')) return false;
    if (abschnitt === 'credential' && schluessel === 'helper' && wert.startsWith('!')) return false;
  }
  return true;
}

/**
 * Konfiguration des Repos, in das ein freier Push geht: `.git` (Ordner oder Datei mit `gitdir:`) über `ort` bzw. `gitDir`,
 * gemeinsame config (über `commondir`), dazu `config.worktree`. Liest nur, startet kein git. Fehlt etwas oder ist es unsicher → false.
 */
function gitConfigSicher(ort, gitDir) {
  try {
    let g = gitDir;
    for (let d = ort; !g; d = path.dirname(d)) {
      const kandidat = path.join(d, '.git');
      let st = null;
      try { st = fs.statSync(kandidat); } catch { st = null; }
      if (st && st.isDirectory()) g = kandidat;
      else if (st && st.isFile()) {
        const m = /^gitdir: *(.+?)\s*$/m.exec(fs.readFileSync(kandidat, 'utf8').slice(0, 4096));
        if (!m) return false;
        g = path.resolve(d, m[1]);
      } else if (path.dirname(d) === d) return false;
    }
    let gemeinsam = g;
    if (fs.existsSync(path.join(g, 'commondir'))) gemeinsam = path.resolve(g, fs.readFileSync(path.join(g, 'commondir'), 'utf8').trim());
    const dateien = [path.join(gemeinsam, 'config')];
    if (fs.existsSync(path.join(g, 'config.worktree'))) dateien.push(path.join(g, 'config.worktree'));
    for (const datei of dateien) {
      const st = fs.statSync(datei);
      if (!st.isFile() || st.size > MAX_CONFIG || !configSicher(fs.readFileSync(datei, 'utf8'))) return false;
    }
    return true;
  } catch { return false; }
}

/**
 * Ziele der freien Funde prüfen: jeder Pfad von -C, --git-dir, --work-tree (gegen cwd bzw. HOME aufgelöst) muss ein Projekt-Ort sein;
 * bei einem Push dazu die .git/config des Ziel-Repos. Liefert null (frei) oder den Grund für die Rückfrage.
 */
function pruefeZiele(ziele, cwd, orte, register, I) {
  if (!Array.isArray(ziele) || ziele.length === 0) return 'fehler';
  for (const z of ziele) {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return 'kein_projekt';
    if (z.unklar) return 'kein_projekt'; // 0.4.4: Ortswechsel mit unklarem Ziel (cd $X, cd ohne Ziel, popd)
    let basis = cwd, gitDir = null;
    for (const p of z.pfade || []) {
      let w = p.wert;
      if (p.tilde) {
        if (w !== '~' && !w.startsWith('~/')) return 'kein_projekt';
        w = path.join(orte.heim, w.slice(1));
      }
      const ort = path.resolve(basis, w);
      if (!projektOrt(ort, register, orte, I)) return 'kein_projekt';
      if (p.schalter === '-C') basis = ort; else if (p.schalter === '--git-dir') gitDir = ort;
    }
    if (z.art === 'push' && !gitConfigSicher(basis, gitDir)) return 'git_einstellung';
  }
  return null;
}

/**
 * Nachbesserung 0.4.4: Liegt ein (absoluter) Ort an einem gesperrten Ort? Gesperrt: `ortGesperrt` (sperr_ordner des Registers, auch über
 * Links und Worktrees), ein Projekt mit gesperrtem Slug (zielSlug/SPERRE_FEST), ein versteckter Ordner im Heimatordner (`~/.ssh`,
 * `~/.config` …) oder ein Ordner, dessen Name einen gesperrten Ort kodiert wie das Scratchpad von Claude Code
 * (`/tmp/claude-1001/-home-ubuntu-finanzen…`: Ordnername beginnt mit `-` und enthält einen gesperrten Ort oder ein festes Sperrwort).
 */
function gesperrterOrt(ort, register, orte, I) {
  if (I.ortGesperrt(ort, register, orte.heim)) return true;
  const projekt = I.projektVonOrt(ort, register, orte.hq, orte.heim);
  if (projekt !== null && I.zielSlug({ projekt, von: { cwd: null } }, register, orte.hq, orte.heim) !== projekt) return true;
  const rel = path.relative(orte.heim, ort);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel) && rel.split(path.sep).some((s) => s.startsWith('.'))) return true;
  const kodiert = I.sperrOrte(register, orte.heim).map((s) => s.replace(/[^A-Za-z0-9]/g, '-'));
  return ort.split(path.sep).some((seg) => seg.startsWith('-')
    && (kodiert.some((k) => seg === k || seg.startsWith(k + '-')) || I.SPERRE_FEST.namen.some((re) => re.test(seg))));
}

/**
 * Nachbesserung 0.4.4: Orte eines nur verschleierten Befehls: cwd und die festen Ziele von cd/pushd/-C (der Reihe nach aufgelöst).
 * Relative Ziele ohne cwd und unklare Ziele lassen sich nicht auflösen und zählen nicht. Liefert 'kein_projekt', wenn einer davon
 * gesperrt ist, sonst null.
 */
function pruefeGesperrt(ziele, cwd, register, orte, I) {
  const start = typeof cwd === 'string' && path.isAbsolute(cwd) ? cwd : null;
  if (start && gesperrterOrt(start, register, orte, I)) return 'kein_projekt';
  for (const z of ziele) {
    let basis = start;
    for (const p of z.pfade || []) {
      let w = p.wert;
      if (p.tilde) { if (w !== '~' && !w.startsWith('~/')) { basis = null; continue; } w = path.join(orte.heim, w.slice(1)); }
      if (!path.isAbsolute(w) && basis === null) continue;
      const ort = path.resolve(basis || '/', w);
      if (gesperrterOrt(ort, register, orte, I)) return 'kein_projekt';
      if (p.schalter === '-C') basis = ort;
    }
  }
  return null;
}

const gleicherBefehl = (T, a, b) => { try { return typeof a === 'string' && T.normiere(a) === T.normiere(b); } catch { return false; } };

/**
 * Entscheidung für eine Hook-Eingabe. `jetzt` (ms) kommt immer vom Aufrufer.
 * Liefert { entscheidung: 'allow'|'ask'|null, grund, stichwort?, ticket? }; wirft nie.
 */
function entscheide(eingabe, orte, jetzt, hilfen) {
  let stichwort = 'unbekannt';
  const frage = (grund) => ({ entscheidung: 'ask', grund, stichwort });
  try {
    if (!istObjekt(eingabe) || typeof eingabe.tool_name !== 'string') return frage('eingabe');
    if (eingabe.tool_name !== 'Bash') return { entscheidung: null, grund: '' };
    // Bash ohne lesbaren Befehlstext: nicht schweigen, sondern nachfragen (Fix-Welle 1)
    const befehl = istObjekt(eingabe.tool_input) ? eingabe.tool_input.command : undefined;
    if (typeof befehl !== 'string') return frage('eingabe');
    const T = lade('ticket.cjs');
    const I = lade('cockpit-inbox.cjs');
    const werkzeug = [path.join(orte.hq, 'tools', 'cockpit-inbox'), path.join(orte.hq, 'tools', 'cockpit-inbox.cjs')];
    // 0.4.3: Ist der Befehl nur dank FREI nicht bewacht, gilt das erst nach der Ortsprüfung unten (nur an einem Projekt-Ort).
    const ziele = [];
    let treffer = T.bewacht(befehl, { heim: orte.heim, werkzeug, frei: [...FREI], ziele, ruhig: true });
    const frei = treffer === null;
    // 0.4.4 (Entscheidung 20.11.2026, Unklar-Prüfung weg): nur „verschleierter Befehl“ ohne klaren Fund → wie ein freier Befehl nur
    // noch die Ortsprüfung (cwd, cd-Ziele, Ziele freier Funde). Klare Funde gewinnen in `waehle` immer gegen verschleierte.
    const ruhig = !frei && treffer.stichwort === VERSCHLEIERT;
    if (frei) treffer = T.bewacht(befehl, { heim: orte.heim, werkzeug });
    if (!treffer) return { entscheidung: null, grund: '' };
    stichwort = treffer.stichwort;
    // Aktion ohne Ticket (Abschluss 1 und 2): immer nachfragen, Register und Inbox bleiben ungelesen.
    if (!T.AKTIONEN.includes(treffer.aktion)) return frage('nie_ticket');

    // Ohne die feste Sperre (SPERRE_FEST) oder die Ziel-Regel (zielSlug) aus cockpit-inbox.cjs gibt es kein Ticket: nachfragen.
    if (!I.SPERRE_FEST || !Array.isArray(I.SPERRE_FEST.slugs) || typeof I.zielSlug !== 'function') return frage('sperre_fehlt');
    const register = I.leseRegister(orte.register);
    if (ruhig) {
      // Nachbesserung 0.4.4 (20.11.2026): Nur verschleiert → ask nur an einem gesperrten Ort (cwd oder festes cd/pushd/-C-Ziel).
      // Unbekannte Orte (/tmp, Scratchpad), unklare Ziele und ein fehlendes cwd sind kein Grund. Freie push/merge/gh-Funde im selben
      // Befehl behalten die Projekt-Regel (unten über pruefeZiele).
      if (typeof I.ortGesperrt !== 'function') return frage('sperre_fehlt');
      const gesperrt = pruefeGesperrt(ziele, eingabe.cwd, register, orte, I);
      if (gesperrt) return frage(gesperrt);
      const gitZiele = ziele.filter((z) => z.art !== 'ort');
      if (gitZiele.length === 0) return { entscheidung: null, grund: '' };
    }
    const projekt = I.projektVonOrt(eingabe.cwd, register, orte.hq, orte.heim);
    // Dieselbe Sperre wie für Zustellung und Aufträge: ein gesperrter Slug (feste Liste ohne Groß-/Kleinschreibung,
    // Namensmuster, Repo in sperr_ordner) gilt nie als Projekt.
    if (projekt === null || I.zielSlug({ projekt, von: { cwd: null } }, register, orte.hq, orte.heim) !== projekt) return frage('kein_projekt');
    // 0.4.3: freies push/merge an einem Projekt-Ort → keine Ausgabe (Schlüssel und Inbox werden nicht gebraucht).
    // Fix-Runde 1: Ziele (-C, --git-dir, --work-tree) ebenso nur an Projekt-Orten, bei Push die .git/config des Ziel-Repos ohne
    // Mirror, Force-Refspec, pushurl, sshCommand, hooksPath, !-Helfer und include.
    if (frei || ruhig) {
      const grund = pruefeZiele(ruhig ? ziele.filter((z) => z.art !== 'ort') : ziele, eingabe.cwd, orte, register, I);
      return grund ? frage(grund) : { entscheidung: null, grund: '' };
    }
    const schluessel = leseSchluessel(orte.schluesselDatei);
    if (!schluessel) return frage('schluessel_fehlt');

    const ctx = { slugs: new Set(register.projekte.map((p) => p && p.slug)), sperrworte: register.sperr_worte || [] };
    const lies = hilfen && typeof hilfen.liesEintraege === 'function' ? hilfen.liesEintraege : (inbox) => leseEintraege(inbox, I);
    const kandidaten = (lies(orte.inbox) || [])
      .filter((e) => istObjekt(e) && e.art === 'freigabe' && istObjekt(e.ticket) && istObjekt(e.ticket.freigabe) && e.projekt === projekt)
      .filter((e) => I.pruefeEintrag(e, ctx).length === 0)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (kandidaten.length === 0) return frage('kein_ticket');

    const optionen = {
      befehl, projekt, jetzt, schluessel,
      skriptSha256: T.skriptDatei(befehl) === null ? undefined : skriptHash(befehl, eingabe.cwd, orte, register, T, I),
      verbraucht: (id) => fs.existsSync(path.join(orte.markenOrdner, id)),
    };
    // Grund für die Rückfrage: der des jüngsten Tickets für genau diesen Befehl, sonst „kein_ticket“.
    let grund = 'kein_ticket';
    for (const e of kandidaten) {
      const r = T.ticketGueltig(e, optionen);
      if (!r.ok) {
        if (gleicherBefehl(T, e.ticket.befehl, befehl)) grund = r.grund;
        continue;
      }
      if (!setzeMarke(orte.markenOrdner, e.id)) { grund = 'verbraucht'; continue; }
      try {
        I.ticketVerbrauchen(orte.inbox, e.id, ctx, new Date(jetzt).toISOString());
      } catch (err) {
        // Unter der Sperre der Inbox geprüft: zurückgezogen, abgelehnt oder nicht schreibbar → nachfragen (Ticket verbrannt).
        protokoll(orte.heim, `fehler ticket=${e.id} verbrauchen=${(err && err.code) || 'unbekannt'}`);
        return frage('verbrauchen');
      }
      return { entscheidung: 'allow', grund: 'ticket_gueltig', stichwort, ticket: e.id };
    }
    return frage(grund);
  } catch {
    return frage('fehler');
  }
}

function ausgabe(entscheidung, grundText) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: entscheidung, permissionDecisionReason: grundText } }));
}

function haupt() {
  const heim = process.env.HOME || os.homedir();
  let eingabe;
  try { eingabe = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { eingabe = undefined; }
  const r = eingabe === undefined
    ? { entscheidung: 'ask', grund: 'eingabe_unlesbar', stichwort: 'unlesbare Eingabe' }
    : entscheide(eingabe, orteAus(__dirname, heim), Date.now());
  if (r.entscheidung === null) return;
  const stichwort = r.stichwort || 'unbekannt';
  protokoll(heim, `${r.entscheidung} stichwort=${stichwort.replace(/\s+/g, '_')} ticket=${r.ticket || '-'} grund=${r.grund}`);
  ausgabe(r.entscheidung, r.entscheidung === 'allow' ? `Einmal-Ticket ${r.ticket}` : askText(stichwort, r.grund === 'nie_ticket'));
}

// skriptHash nutzt auch der Hook inbox-kontext (dieselbe Auflösung des Skript-Pfads wie hier).
module.exports = { pruefe, orteAus, entscheide, skriptHash, FREI, configSicher, gitConfigSicher };
if (require.main === module) {
  try { haupt(); } catch {
    // z. B. Werkzeug fehlt neben dem Hook: lieber nachfragen als schweigen
    try { ausgabe('ask', askText('Fehler der Wache')); } catch { /* nichts mehr zu tun */ }
  }
  process.exitCode = 0;
}

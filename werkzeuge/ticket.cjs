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
 * Skript-Bindung (für Wache, cockpit-inbox und Server):
 *   Führt ein bewachter Befehl eine lokale Datei aus, nennt `skriptDatei(befehl)` deren Pfad so, wie er im Befehl steht
 *   (erstes Wort mit `/`, z. B. `./scripts/deploy.sh`, `~/bin/x`, `/opt/x`; oder bei einem Interpreter wie `node`/`python3`
 *   das erste Argument). Der Aufrufer löst `~/` mit dem Heimatordner und relative Pfade gegen das Arbeitsverzeichnis des
 *   Befehls auf, liest die Datei und bildet `skriptSha256(inhalt)` (sha256, 64 Kleinbuchstaben hex). Dieses Modul greift
 *   selbst nie auf Dateien zu.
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
 *     nie ein einfacher Befehl. Nicht erkennbar bleiben: Code in Interpretern (`python3 -c` mit kodiertem Inhalt), Aliase und
 *     Skripte, die vorher in einem anderen Aufruf angelegt wurden, Programme, die über PATH gefunden werden. Dann entscheidet
 *     die Auto-Prüfung von Claude Code wie bisher. Ein Ticket gibt es für solche Befehle nie.
 *   - Die Skript-Bindung umfasst nur die eine aufgerufene Datei, nicht was sie selbst lädt (`npm run`, `make`, `npx`,
 *     Unterskripte, node_modules).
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

/**
 * Bewachte Muster, Reihenfolge = Priorität. [Muster, Aktion, Stichwort]. Das Stichwort ist ein fester Name, nie Befehlstext.
 * Die ersten acht stehen so im Plan; dazu (Fix-Runde 1): `gh pr merge` und die Merge-Schnittstelle der GitHub-API als merge,
 * `rsync` und `scp` als deploy (Upload; die Aktionsarten bleiben push/merge/deploy, weil Ticket-Anfragen sie so nennen).
 */
const MUSTER = [
  [/\bgit\b[^|;&\n]*\spush\b/i, 'push', 'git push'],
  [/\bgit\b[^|;&\n]*\smerge\b/i, 'merge', 'git merge'],
  [/\bgh\b[^|;&\n]*[\s/]merge\b/i, 'merge', 'gh pr merge'],
  [/\b(lftp|ncftp|ncftpput|sftp|ftps?)\b/i, 'deploy', 'FTP'],
  [/\bftps?:\/\//i, 'deploy', 'FTP-Adresse'],
  [/\bftplib\b/i, 'deploy', 'ftplib (Python-FTP)'],
  [/\bcurl\b[^\n]*ftp/i, 'deploy', 'curl mit FTP'],
  [/\brsync\b/i, 'deploy', 'rsync'],
  [/\bscp\b/i, 'deploy', 'scp'],
  [/\bnetlify\b/i, 'deploy', 'Netlify'],
  [/deploy/i, 'deploy', 'deploy'],
];
const STICHWORT_VERSCHLEIERT = 'verschleierter Befehl';

/** Verkettung, Umleitung, Befehls-Ersetzung, Zeilenumbruch. */
const VERKETTUNG = /[;&|`<>\n]|\$\(/;
/** Steuerzeichen (C0, DEL, C1): können in der Anzeige etwas anderes zeigen, als ausgeführt wird. */
const STEUERZEICHEN = /[\u0000-\u001f\u007f-\u009f]/;
/** Unsichtbares oder Täuschendes: Formatzeichen (Bidi, Nullbreite), Zeilen-/Absatztrenner, jeder Leerraum außer dem Leerzeichen. */
const UNSICHTBAR = /[\p{Cf}\p{Zl}\p{Zp}]|[^\S ]/u;
/** Ein einfacher Befehl besteht nur aus druckbarem ASCII (0x20–0x7E). */
const NUR_ASCII = /^[\x20-\x7e]*$/;
/** Zeichen, die im Ticket-Inhalt Zeilen verschieben oder verbergen könnten. */
const ZEILENZEICHEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** git-Schalter, die Ablageort, Einstellungen oder ausgeführte Programme ändern (auch Kurzformen von --receive-pack/--exec). */
const GIT_SCHALTER = /^(-C|-c|--(git-dir|work-tree|exec-path|config-env)(=.*)?|--rece[a-z-]*(=.*)?|--(e|ex|exe|exec)(=.*)?)$/;
/** git-Schalter vor dem Unterbefehl, die das nächste Wort als Wert nehmen. */
const GIT_MIT_WERT = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source']);
/** git-Schalter ohne Wert, die vor `stash` stehen dürfen, ohne dass `git stash` seine Ausnahme verliert. */
const STASH_SCHALTER = new Set(['-p', '-P', '--paginate', '--no-pager']);
/** Begriffe für den git- bzw. Deploy-Bezug (Fix-Runde 2) und die Aktion, die sie nahelegen. */
const BEZUG_BEGRIFFE = ['push', 'merge', 'deploy', 'send-pack', 'http-push', 'upload', 'rsync', 'scp', 'ftp', 'netlify'];
const BEZUG_AKTION = { push: 'push', 'send-pack': 'push', 'http-push': 'push', merge: 'merge' };
/** Befehle, die Variablen setzen oder Text ausführen: mit ihnen gibt es keine Lockerung (Fix-Runde 3). */
const SETZER = new Set(['read', 'declare', 'typeset', 'export', 'local', 'let', 'mapfile', 'readarray', 'getopts', 'eval', 'source', '.']);
const ZUWEISUNG = /^[A-Za-z_][A-Za-z0-9_]*=/;
const GIT_UMGEBUNG = /^GIT_[A-Za-z0-9_]*=/i;
/** Vorsätze, die einen anderen Befehl ausführen. Alle folgenden Wörter gelten als mögliche Befehlswörter; nie einfach. */
const VORSATZ = new Set(['env', 'sudo', 'doas', 'su', 'runuser', 'command', 'builtin', 'exec', 'eval', 'source', '.', 'nohup', 'setsid',
  'time', 'nice', 'ionice', 'timeout', 'stdbuf', 'xargs', 'parallel', 'watch', 'flock', 'chronic', 'unbuffer', 'script', 'chroot',
  'strace', 'ltrace', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'busybox']);
/** Backtick-Ersetzung in Befehlsstellung (Fix-Runde 3). */
const BACKTICK_BEFEHL = new RegExp('(^|[;&|(\\n])[ \\t]*(?:[A-Za-z_][A-Za-z0-9_]*=[^ \\t]*[ \\t]+)*["\']?`'
  + '|(^|[\\s;&|(])(' + [...VORSATZ].map((w) => w.replace('.', '\\.')).join('|') + ')[ \\t][^;&|\\n]*?["\']?`');
/** Shells und eval: bekommen sie Text aus einer Pipe oder eine Ersetzung, ist der Inhalt nicht lesbar. */
const SHELL = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'busybox', 'eval', 'source', '.']);
/** Interpreter, deren erstes Argument die ausgeführte Skript-Datei ist. */
const INTERPRETER = /^(node|nodejs|python[0-9.]*|perl|ruby|php|deno|bun|tsx|ts-node)$/;
/** find-Schalter, nach denen ein Befehl folgt. */
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
/** Element einer Klammer-Expansion, aus dem ein Befehlswort entstehen kann. */
const WORTARTIG = /^[A-Za-z0-9_./~+@%-]*$/;
const HEX64 = /^[0-9a-f]{64}$/;
const ISO_ZEIT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;
const BASE64URL = /^[A-Za-z0-9_-]*={0,2}$/;

const istObjekt = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nichtLeer = (v) => typeof v === 'string' && v !== '';
/** Ein Feld gilt als gesetzt, sobald es irgendeinen Wert außer undefined, null oder false hat (im Zweifel gesetzt). */
const gesetzt = (v) => v !== undefined && v !== null && v !== false;
const nein = (grund) => ({ ok: false, grund });
const sha256 = (daten) => crypto.createHash('sha256').update(daten).digest();
const basis = (wort) => wort.slice(wort.lastIndexOf('/') + 1).toLowerCase();

/** Trimmen, Leerraum-Folgen zu einem Leerzeichen. Keine Zeichenkette → ''. */
function normiere(befehl) {
  return typeof befehl === 'string' ? befehl.trim().replace(/\s+/g, ' ') : '';
}

/** Inhalt von $'…' wie bash (ANSI-C) auflösen: \xHH, \NNN, \uHHHH, \UHHHHHHHH, \n usw. */
function ansiC(inhalt) {
  const kurz = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v' };
  return inhalt.replace(/\\(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|[0-7]{1,3}|[\s\S])/g, (_, e) => {
    if (/^x[0-9A-Fa-f]/.test(e)) return String.fromCharCode(parseInt(e.slice(1), 16));
    if (/^[uU][0-9A-Fa-f]/.test(e)) { const n = parseInt(e.slice(1), 16); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8) & 0xff);
    return kurz[e] ?? e;
  });
}

/**
 * Lesart ohne Quoting: Zeilenfortsetzung, $'…' (aufgelöst), $IFS/${IFS…}, Anführungszeichen und Backslashes entfernt.
 * So fallen `git pu""sh`, `git $'\x70ush'` und `git${IFS:0:1}push` auf.
 */
function ohneQuoting(befehl) {
  return befehl
    .replace(/\\\r?\n/g, '')
    .replace(/\$'((?:[^'\\]|\\[\s\S])*)'/g, (_, inhalt) => ansiC(inhalt))
    .replace(/\$\{IFS[^}]*\}|\$IFS(?![A-Za-z0-9_])/g, ' ')
    .replace(/\$(?=['"])/g, '')
    .replace(/["'\\]/g, '');
}

/**
 * Entschärfte Lesart (nur um zu erkennen, was gemeint ist): Klammer-Expansion zusammengezogen (`{push,}` → `push`,
 * `{p..p}` → `p`), Vorgabewerte von Variablen eingesetzt (`${u:-push}` → `push`), sonstige Variablen und Glob-Zeichen entfernt.
 */
function entschaerft(text) {
  let x = text;
  for (let i = 0; i < 5; i++) {
    const vorher = x;
    x = x.replace(/\{([^{}\s]*?)\.\.[^{}\s]*\}/g, '$1').replace(/\{([^{}\s]*,[^{}\s]*)\}/g, (_, inhalt) => inhalt.split(',').join(''));
    if (x === vorher) break;
  }
  return x
    .replace(/\$\{[A-Za-z_][A-Za-z0-9_]*:?[-=+?]([^}]*)\}/g, '$1')
    .replace(/\$\{[^}]*\}|\$[A-Za-z0-9_@*#?$!-]/g, '')
    .replace(/[?*[\]]/g, '');
}

/** Sätze eines Textes (getrennt an ; & | ( ) ` Zeilenumbruch) als Wortlisten; `nachPipe` = der Satz bekommt Text aus einer Pipe. */
function saetze(text) {
  const teile = text.split(/([;&|()`\n])/);
  const out = [];
  for (let i = 0; i < teile.length; i += 2) {
    const woerter = teile[i].trim().split(/\s+/).filter(Boolean);
    if (woerter.length) out.push({ woerter, nachPipe: i > 0 && teile[i - 1] === '|' && teile[i - 2] !== '' });
  }
  return out;
}

/** Indizes der Wörter in Befehlsstellung: erstes Wort nach Zuweisungen; nach einem Vorsatz oder find -exec alle weiteren (großzügig). */
function befehlsStellen(woerter) {
  const stellen = new Set();
  let i = 0;
  while (i < woerter.length && ZUWEISUNG.test(woerter[i])) i++;
  if (i < woerter.length) {
    stellen.add(i);
    if (VORSATZ.has(basis(woerter[i]))) for (let j = i + 1; j < woerter.length; j++) stellen.add(j);
  }
  for (let j = 0; j < woerter.length - 1; j++) if (FIND_EXEC.has(woerter[j])) for (let k = j + 1; k < woerter.length; k++) stellen.add(k);
  return [...stellen].sort((a, b) => a - b);
}

/** Klammer-Expansion, aus der ein Wort entstehen kann (`{push,}`, `de{p,}loy`, `{p..p}`)? JSON wie `{a:1,b:2}` zählt nicht. */
function klammerExpansion(text) {
  for (const m of text.matchAll(/\{([^{}\s]*)\}/g)) {
    const inhalt = m[1];
    if (inhalt.includes('..')) return true;
    if (inhalt.includes(',') && inhalt.split(',').some((teil) => WORTARTIG.test(teil))) return true;
  }
  return false;
}

/**
 * Ist dieser Satz ein Aufruf von `git stash …`? Nur wenn der Satz mit dem Wort `git` beginnt (keine Zuweisung, kein Vorsatz),
 * davor höchstens Schalter mit sicher bekannter Wirkung stehen (`-C <ordner>`, `-c <wert>`, `-p`, `-P`, `--paginate`,
 * `--no-pager`) und dieser Kopf bis einschließlich `stash` sauber ist: nur druckbares ASCII, Wörter nur durch Leerzeichen/Tab
 * getrennt, kein `\`, `"`, `'`, `$`, Glob- oder Klammerzeichen. Dann trennt die Shell die Wörter genau wie hier, und alles
 * nach `stash` sind Argumente von `git stash` (Sätze sind schon an ; & | ( ) ` und Zeilenumbruch getrennt).
 * Fix-Runde 3: `git -c x.y=b\ stash push` ist ein Push und hat keine Ausnahme.
 */
function istGitStash(satz) {
  const m = /^[ \t]*git((?:[ \t]+(?:-[Cc][ \t]+[^ \t]+|-p|-P|--paginate|--no-pager))*)[ \t]+stash(?=[ \t]|$)/.exec(satz);
  if (!m) return false;
  return NUR_ASCII.test(m[0].replace(/\t/g, ' ')) && !/[\\"'$?*[\]{}]/.test(m[0]);
}

/** Befehl ohne die Sätze, die `git stash …` sind (Fix-Runde 2). Wird nur auf den Befehl selbst angewandt, nie auf eine Lesart. */
function ohneStash(text) {
  const teile = text.split(/([;&|()`\n])/);
  for (let i = 0; i < teile.length; i += 2) if (istGitStash(teile[i])) teile[i] = ' ';
  return teile.join('');
}

/**
 * Darf die Lockerung für `$`, Glob und Klammer-Expansion ohne Bezug gelten (Fix-Runde 3)? Nur bei einem einzigen schlichten Befehl:
 * keine Verkettung (; & | Zeilenumbruch), kein ( ) ` \, keine Zuweisung, kein Befehl, der Variablen setzt oder Text ausführt
 * (printf -v, read, declare, typeset, export, local, let, mapfile, readarray, getopts, eval, source, .), nur schlichte
 * Variablen (`$NAME`, `${NAME}`, nicht IFS) und höchstens ein Wort mit `$`, Glob- oder Klammerzeichen.
 */
function lockerungErlaubt(befehl) {
  if (/[;&|\n()`\\]/.test(befehl)) return false;
  const woerter = befehl.trim().split(/\s+/).filter(Boolean);
  if (woerter.some((w) => ZUWEISUNG.test(w.replace(/^["']+/, '')))) return false;
  if (/\bprintf\b[^\n]*\s-v/.test(befehl) || woerter.some((w) => SETZER.has(w.replace(/["']/g, '')))) return false;
  for (const m of befehl.matchAll(/\$(\{[^}]*\}|[^{]?[A-Za-z0-9_]*)/g)) {
    const name = m[1].startsWith('{') ? m[1].slice(1, -1) : m[1];
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || name === 'IFS') return false;
  }
  return woerter.filter((w) => /[$?*[\]{}]/.test(w)).length <= 1;
}

/** Kann das Wort (mit Glob-Zeichen) den Begriff enthalten? `?` und `[…]` stehen für ein Zeichen; `*` nur im Befehlswort für alles. */
function koennteEnthalten(wort, begriff, sternIstAlles) {
  const w = wort.toLowerCase();
  if (!/[?*[]/.test(w)) return w.includes(begriff);
  if (w.includes('*') && sternIstAlles) return true;
  const stellen = [];
  for (let i = 0; i < w.length; i++) {
    const z = w[i];
    if (z === '?') stellen.push(null);
    else if (z === '[' && w.indexOf(']', i + 2) > 0) { stellen.push(null); i = w.indexOf(']', i + 2); } else if (z !== '*') stellen.push(z);
  }
  for (let o = 0; o + begriff.length <= stellen.length; o++) {
    let passt = true;
    for (let k = 0; k < begriff.length && passt; k++) passt = stellen[o + k] === null || stellen[o + k] === begriff[k];
    if (passt) return true;
  }
  return false;
}

/**
 * git- oder Deploy-Bezug? Liefert { ja, aktion }: ja, wenn ein Wort `git` ist (auch `X=git`, `/usr/bin/git`) oder einen
 * bewachten Begriff enthalten kann; aktion aus dem ersten sicheren Begriff (nicht nur über `*`), sonst null.
 */
function bezug(texte) {
  let ja = false, aktion = null;
  for (const text of texte) {
    for (const { woerter } of saetze(text)) {
      const stellen = new Set(befehlsStellen(woerter));
      woerter.forEach((wort, k) => {
        if (/(^|[=/])git$/i.test(wort)) { ja = true; aktion = aktion || 'push'; return; }
        for (const begriff of BEZUG_BEGRIFFE) {
          if (koennteEnthalten(wort, begriff, false)) { ja = true; aktion = aktion || BEZUG_AKTION[begriff] || 'deploy'; return; }
          if (koennteEnthalten(wort, begriff, stellen.has(k))) ja = true;
        }
      });
    }
  }
  return { ja, aktion };
}

/**
 * Verschleierung? Liefert die vermutete Aktion ('push' | 'merge' | 'deploy' | '' für „unklar“) oder null (nichts gefunden).
 * Prüft den Befehl selbst und die Lesart ohne Quoting (beide ohne `git stash`-Sätze).
 * Immer: git-push/git-merge/send-pack/http-push, Aliase, $'…', Pipe in eine Shell, eval/Shell mit Ersetzung, ungewöhnliches
 * Wort nach git. Klammer-Expansion, Glob oder $ im Befehlswort: bei git- oder Deploy-Bezug immer; ohne Bezug nur, wenn die
 * Lockerung nicht erlaubt ist (`streng`, Fix-Runde 2 und 3).
 */
function verschleierung(roh, ohne, streng) {
  const texte = roh === ohne ? [roh] : [roh, ohne];
  if (texte.some((x) => /(^|[\s/=])git-merge\b/i.test(x))) return 'merge';
  if (texte.some((x) => /(^|[\s/=])git-(push|send-pack|http-push|receive-pack)\b|\b(send-pack|http-push)\b/i.test(x))) return 'push';
  if (texte.some((x) => /\bgit\b/i.test(x)) && texte.some((x) => /\balias\./i.test(x))) return 'push';
  if (roh.includes("$'")) return '';
  // Befehls-Ersetzung mit Backticks als Befehlswort: am Satzanfang (nach Zuweisungen) oder nach einem Vorsatz.
  if (BACKTICK_BEFEHL.test(roh)) return '';
  if (streng && texte.some(klammerExpansion)) return '';
  for (const text of texte) {
    for (const { woerter, nachPipe } of saetze(text)) {
      for (const k of befehlsStellen(woerter)) {
        const wort = woerter[k];
        if (streng && /[?*[\]$]/.test(wort)) return '';
        if (SHELL.has(basis(wort)) && (nachPipe || woerter.slice(k + 1).some((w) => /[$`]/.test(w)))) return '';
        if (basis(wort) === 'git') {
          let j = k + 1;
          while (j < woerter.length && woerter[j].startsWith('-')) j += GIT_MIT_WERT.has(woerter[j]) ? 2 : 1;
          if (j < woerter.length && !/^[a-z-]+$/.test(woerter[j])) return 'push';
        }
      }
    }
  }
  return null;
}

/** Erkennung: regulärer Treffer (Priorität über alle Lesarten) und ob der Befehl verschleiert ist. `git stash`-Sätze zählen nicht. */
function analyse(befehl) {
  const ohne = ohneQuoting(befehl);
  // git stash nur am Befehl selbst erkennen; die Lesarten entstehen danach (sonst ergäbe `b\ stash` ohne Backslash ein stash).
  const rohS = ohneStash(befehl), ohneS = ohneQuoting(rohS);
  const texte = [...new Set([rohS, ohneS, entschaerft(ohneS)])];
  let treffer = null;
  for (const [muster, aktion, stichwort] of MUSTER) {
    if (texte.some((x) => muster.test(x))) { treffer = { stichwort, aktion }; break; }
  }
  const b = bezug(texte);
  const hinweis = verschleierung(rohS, ohneS, b.ja || !lockerungErlaubt(befehl));
  if (!treffer && hinweis !== null) {
    const gitDa = [befehl, ohne].some((x) => /\bgit\b/i.test(x));
    treffer = { stichwort: STICHWORT_VERSCHLEIERT, aktion: hinweis || (gitDa ? 'push' : b.aktion || 'deploy') };
  }
  return { treffer, verschleiert: hinweis !== null, ohne };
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
 */
function bewacht(befehl, ausnahme) {
  if (typeof befehl !== 'string' || befehl.trim() === '') return null;
  if (ausnahme !== undefined && werkzeugAufruf(befehl, ausnahme)) return null;
  return analyse(befehl).treffer;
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

/** sha256 eines Skript-Inhalts (Buffer oder Text) als 64 Kleinbuchstaben hex. Alle Aufrufer bilden den Hash hiermit. */
function skriptSha256(inhalt) {
  if (!Buffer.isBuffer(inhalt) && typeof inhalt !== 'string') throw new TypeError('Skript-Inhalt fehlt');
  return crypto.createHash('sha256').update(inhalt).digest('hex');
}

/**
 * Einfacher Befehl: höchstens 300 Zeichen, nur druckbares ASCII, keine Verkettung/Umleitung/Ersetzung, kein `$`,
 * bewacht und nicht verschleiert, kein Vorsatz (`env`, `sudo`, `sh` …) und keine Umgebungs-Zuweisung vorn,
 * bei git keine Schalter, die Ablage, Einstellungen oder ausgeführte Programme ändern; ein Skript-Pfad ohne Quoting,
 * ein Interpreter nur mit Skript-Datei (kein Schalter davor).
 */
function einfacherBefehl(befehl) {
  if (typeof befehl !== 'string' || befehl.length > MAX_BEFEHL || !NUR_ASCII.test(befehl)) return false;
  if (VERKETTUNG.test(befehl) || befehl.includes('$')) return false;
  const { treffer, verschleiert, ohne } = analyse(befehl);
  if (!treffer || verschleiert) return false;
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
  bewacht, werkzeugAufruf, normiere, einfacherBefehl, skriptDatei, skriptSha256,
  ticketInhalt, ticketChallenge, challengeBytes,
  pruefeUnterschrift, pruefeZeit, ticketGueltig, ticketZustand,
};

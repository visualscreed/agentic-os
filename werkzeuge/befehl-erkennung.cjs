'use strict';
/*
 * Befehlserkennung der Deploy-Wache: Ist ein Bash-Befehl ein Push, Merge oder Deploy (Upload)?
 *
 * Genutzt über `bewacht()` in ticket.cjs (Wache, cockpit-inbox, Server, Installer, Tests). Liefert `{ stichwort, aktion }` oder null.
 * Das Stichwort ist immer ein fester Name, nie Text aus dem Befehl (das Protokoll der Wache nennt den Befehl nie).
 *
 * Ansatz (Aufgabe 13b, übernommen von der HQ-Wache vom 16.11.2026): Der Shell-Text wird in einfache Befehle zerlegt
 * (Anführungszeichen, Heredocs, Here-Strings, `$(…)`, Backticks, Prozess-Ersetzung, Pipes, Gruppen). Geprüft werden nur
 * Befehlswort und Argumente. Text in Dateien, Commit-Nachrichten, Suchmustern oder Heredoc-Daten zählt nicht.
 * Umwege bleiben bewacht: `sh -c`, `eval`, `$(…)`, Heredoc/Here-String an eine Shell oder einen Interpreter, `python -c`/`node -e`
 * mit Prozessstart, Pipe in eine Shell, ssh/su/tmux/watch, `find -exec`, xargs, verschleiertes Befehlswort oder git-/gh-Unterbefehl,
 * `push`/`merge`/`deploy` als Wort hinter einem fremden Programm, Funktionen, Aliase, Kopien von git.
 * Ist ein Teil unklar (Variable oder Glob als Befehlswort, kaputter Text, zu tief verschachtelt), entscheidet die strenge Prüfung
 * (Teil 1, die bisherige Erkennung über alle Lesarten des Textes): im Zweifel bewacht.
 *
 * Harte Regeln: keine Pakete, kein `require`, kein Dateizugriff, keine Umgebung, keine Uhr. Wirft nie (Fehler → strenge Prüfung).
 * Restrisiko: wie in ticket.cjs beschrieben (statische Erkennung, gleiches Linux-Konto, zweite Schicht ist die Auto-Prüfung).
 *
 * 0.4.3 (Entscheidung vom 17.11.2026, alle Repos privat): `erkenne(befehl, { frei: [...] })` übergeht Funde von normalem
 * `git push`, `git merge` und `gh pr merge`, deren Stichwort in `frei` steht. Übergangen wird nur ein Fund, den die Zerlegung als
 * eindeutig markiert hat (`freigebbar`: Befehlswort genau `git`/`gh`, Unterbefehl ohne Quoting, nur bekannte Schalter ohne
 * Force/Löschen, keine Variable in Schalter oder Refspec, keine Zuweisung, kein sudo/doas/env/xargs davor, bei git keine
 * Einstellungen mit `-c` und kein `--exec-path`). Alle anderen Funde im selben Befehl (Deploy, Upload, verschleiert, unklar,
 * Force-Push mit eigenem Stichwort STICHWORT_FORCE) bleiben. Ohne `frei` bleibt jede Entscheidung wie vor 0.4.3; neu ist nur das
 * Stichwort STICHWORT_FORCE (Aktion push) für einen erkannten Force-Push oder ein Löschen.
 */

/* ════════════════════════ Teil 1: strenge Prüfung (Erkennung bis Aufgabe 13, Rückfall bei unklarem Text) ════════════════════════ */

/**
 * Bewachte Muster, Reihenfolge = Priorität. [Muster, Aktion, Stichwort]. Das Stichwort ist ein fester Name, nie Befehlstext.
 * Seit dem Abschluss stehen die Schutz-Muster vorn (Aktion „schutz“, nie Ticket); danach die acht aus dem Plan;
 * dazu (Fix-Runde 1): `gh pr merge` und die Merge-Schnittstelle der GitHub-API als merge
 * (Fix-Runde 5: `merge` bei gh ohne Wortgrenze, damit auch `…/merges` und GraphQL `mergePullRequest` zählen),
 * `rsync` und `scp` als deploy (Upload; die Aktionsarten bleiben push/merge/deploy, weil Ticket-Anfragen sie so nennen).
 */
const MUSTER = [
  // Abschluss 2 (H2): Kind-Claude ohne Schutz. Nur für unklaren Text (strenge Prüfung) und Code mit Prozessstart; die genaue Regel
  // steht in `pruefeClaude`. Aktion „schutz“: dafür gibt es nie ein Ticket (nicht in ticket.cjs AKTIONEN).
  [/--(allow-)?dangerously-skip-permissions\b|--permission-mode[=\s'",]+(bypassPermissions|acceptEdits)\b|\bclaude(-code)?\b[^|;&\n]*\s--setting(s|-sources)\b/i,
    'schutz', 'Kind-Claude'],
  // Abschluss 1 (H1): Kommando des Cockpits, das Einladungen erzeugt oder Passkeys entfernt (genaue Regel: `pruefeCockpitCli`).
  [/\b(cli\.mjs|agentic-os)\b[^|;&\n]*\s(einladung|passkeys\b[^|;&\n]*--entf)/i, 'schutz', 'Cockpit-Passkey'],
  [/\bgit\b[^|;&\n]*\spush\b/i, 'push', 'git push'],
  [/\bgit\b[^|;&\n]*\smerge\b/i, 'merge', 'git merge'],
  [/\bgh\b[^|;&\n]*merge/i, 'merge', 'gh pr merge'],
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
/** 0.4.3: Stichwort für einen Push, der auf GitHub etwas überschreibt oder löscht (nie frei, Aktion push wie bisher). */
const STICHWORT_FORCE = 'git push --force/--delete';
/** 0.4.4: Stichwörter nur mit Option `ruhig` (Deploy-Wache): Befehl über MAX_ZEICHEN bzw. Fehler in der Erkennung. */
const STICHWORT_ZU_LANG = 'Befehl zu lang';
const STICHWORT_FEHLER = 'Fehler der Erkennung';

/** Ein einfacher Befehl besteht nur aus druckbarem ASCII (0x20–0x7E). */
const NUR_ASCII = /^[\x20-\x7e]*$/;
/**
 * git-Einstellungen, die ein Programm starten oder eine Datei nachladen (Fix-Runde 5); `core.pager` nur mit Pfad oder Argumenten.
 * Als `-c`/`--config-env` vor dem Unterbefehl gilt der Befehl als verschleiert (`git -c core.fsmonitor=./g stash`).
 */
const GIT_PROGRAMM_EINSTELLUNG = new RegExp('^[^=]*(fsmonitor|sshcommand|editor|askpass|hookspath|gitproxy|command|external|helper|program'
  + '|textconv|process|clean|smudge|include|uploadpack|receivepack|driver)[^=]*(=|$)|^[^=]*pager=.*[/\\s]', 'i');
/** git-Schalter vor dem Unterbefehl, die das nächste Wort als Wert nehmen. */
const GIT_MIT_WERT = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source']);
/**
 * Ausnahme `git stash` (Fix-Runde 4): nur der ganze Befehl in genau dieser Form, sonst normale Prüfung.
 * `git stash [push|save|list|show|pop|apply|drop]`, danach nur Schalter `-x` bzw. `--wort` ohne `=`-Wert und höchstens EINE
 * Nachricht `-m`/`--message` in doppelten Anführungszeichen, die nichts enthält, was die Shell dort noch deutet
 * (`"` `` ` `` `$` `\` `!`) oder was trennt (`;` `&` `|` `(` `)` `<` `>`). Nur druckbares ASCII, Wörter nur durch Leerzeichen
 * getrennt; kein `-c`, `-C`, `--git-dir`, `--work-tree`, keine Zuweisung, kein `env` (kein Platz dafür im Muster).
 */
const STASH_SCHALTER = '(?: +(?!-c(?: |$)|--git-dir(?: |$)|--work-tree(?: |$))(?:-[a-z]|--[a-z][a-z-]*))*';
const STASH_GANZ = new RegExp('^ *git +stash(?: +(?:push|save|list|show|pop|apply|drop))?' + STASH_SCHALTER
  + '(?: +(?:-m|--message) +"[^"`$\\\\!;&|()<>]*"' + STASH_SCHALTER + ')? *$');
/** Begriffe für den git- bzw. Deploy-Bezug (Fix-Runde 2) und die Aktion, die sie nahelegen. */
const BEZUG_BEGRIFFE = ['push', 'merge', 'deploy', 'send-pack', 'http-push', 'upload', 'rsync', 'scp', 'ftp', 'netlify'];
const BEZUG_AKTION = { push: 'push', 'send-pack': 'push', 'http-push': 'push', merge: 'merge' };
/** Befehle, die Variablen setzen oder Text ausführen: mit ihnen gibt es keine Lockerung (Fix-Runde 3). */
const SETZER = new Set(['read', 'declare', 'typeset', 'export', 'local', 'let', 'mapfile', 'readarray', 'getopts', 'eval', 'source', '.']);
const ZUWEISUNG = /^[A-Za-z_][A-Za-z0-9_]*=/;
/** Vorsätze, die einen anderen Befehl ausführen. Alle folgenden Wörter gelten als mögliche Befehlswörter; nie einfach. */
const VORSATZ = new Set(['env', 'sudo', 'doas', 'su', 'runuser', 'command', 'builtin', 'exec', 'eval', 'source', '.', 'nohup', 'setsid',
  'time', 'nice', 'ionice', 'timeout', 'stdbuf', 'xargs', 'parallel', 'watch', 'flock', 'chronic', 'unbuffer', 'script', 'chroot',
  'strace', 'ltrace', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'busybox']);
/** Wörter der Shell-Grammatik, nach denen ein Befehl folgt (Fix-Runde 4): `{ $X push; }`, `then $X push`. */
const VOR_BEFEHL = new Set(['{', '!', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', 'coproc']);
/** Vorsätze, die Argumente aus Text zusammensetzen (Fix-Runde 4): mit git- oder Deploy-Bezug immer bewacht. */
const ARGUMENT_BAUER = new Set(['xargs', 'parallel']);
/** Programme, die ein Wort `push`/`merge` nur lesen oder ausgeben (Fix-Runde 4, Wort als Argument). */
const NUR_LESEN = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'cat', 'head', 'tail', 'type', 'which', 'ls', 'wc', 'jq',
  'true', 'false', ':', 'test', '[']);
/** Programme, die eine Datei kopieren oder verlinken: zusammen mit einem Pfad zu git entsteht ein git unter anderem Namen. */
const KOPIERER = new Set(['ln', 'cp', 'install', 'mv', 'link', 'dd', 'cat', 'tee']);
/** Programme, die den Pfad eines Befehls nennen (`which git`, `command -v git`). */
const PFAD_SUCHE = new Set(['which', 'command', 'type', 'whereis']);
/** Befehle, deren `push`/`merge` die Muster selbst erkennen (dort entscheidet das Muster, ob es ein Ticket geben kann). */
const EIGENE_MUSTER = new Set(['git', 'gh']);
/** Befehle, die Funktionen oder Aliase anlegen oder aus einer Datei laden (dazu `hash -p`). */
const DEFINIERER = new Set(['function', 'alias', 'source', '.']);
/** Funktionsdefinition `name(){…}`, `name ( ) {`, `name() (…)`, `name() if …` (Fix-Runde 4). */
const FUNKTION = /(^|[\s;&|(){}])[^\s;&|()<>"'`]+[ \t]*\([ \t]*\)\s*(?:[{(]|\[\[|(?:if|for|while|until|case|select)\b)/;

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

const basis = (wort) => wort.slice(wort.lastIndexOf('/') + 1).toLowerCase();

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

/** Heredoc-Anfang mit dem ganzen Begrenzer-Wort, wie die Shell es liest (`<<'E'"F"` ist ein Wort). Nur mit `^` bzw. global nutzen. */
const HEREDOC_WORT = '<<(-?)[ \\t]*((?:\'[^\'\\n]*\'|"(?:[^"\\\\\\n]|\\\\.)*"|\\\\.|[^\\s;&|()<>\'"\\\\])+)';
const HEREDOC = new RegExp('^' + HEREDOC_WORT);

/**
 * Begrenzer eines Heredocs nach der Quote-Entfernung der Shell (`'E'"F"` → `EF`). `zitiert`: Die Shell ersetzt im Heredoc nichts.
 * `einfach`: genau eine schlichte Form (`E`, `'E'`, `"E"`, `\E` mit nur Buchstaben, Ziffern, `_`). Fix-Runde 5.
 */
function heredocBegrenzer(wort) {
  const ende = wort.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"|\\([\s\S])/g,
    (_, a, b, c) => (a !== undefined ? a : b !== undefined ? b.replace(/\\([$`"\\])/g, '$1') : c));
  return { ende, zitiert: /['"\\]/.test(wort), einfach: /^(?:'\w+'|"\w+"|\\\w+|\w+)$/.test(wort) };
}

/**
 * Lesart mit unschädlichen Trennzeichen in Anführungszeichen (Fix-Runde 4): `;` `&` `|` `(` `)` `<` `>`, Backtick und Zeilenumbruch
 * innerhalb von '…' und "…" werden zu `_`. So schneidet ein Wert wie `-c "x.y=;"` das git-Muster nicht mehr ab, und kein Teil eines
 * Werts wird zu einem eigenen Satz. Ersetzungen (`$(…)`, Backticks) in "…" sind Befehle und bleiben, ebenso Heredoc-Zeilen.
 * Nur eine zusätzliche Lesart: Sie kann Treffer hinzufügen, nie wegnehmen.
 */
function trennerInZitaten(befehl) {
  const stapel = ['befehl'];
  const heredocs = [];
  let out = '';
  for (let i = 0; i < befehl.length; i++) {
    const z = befehl[i], oben = stapel[stapel.length - 1];
    if (oben === "'") {
      if (z === "'") stapel.pop();
      out += /[;&|()<>`\n]/.test(z) ? '_' : z;
      continue;
    }
    if (z === '\\') {
      const n = befehl[i + 1] ?? '';
      // Maskiertes Trennzeichen ist ein gewöhnliches Zeichen (`-c x.y=\;`), in "…" und in Befehlsstellung (Fix-Runde 5).
      // Zeilenfortsetzung (`\` + Zeilenumbruch) bleibt außerhalb von "…" stehen; sie löst die Lesart ohne Quoting auf.
      out += z + ((oben === '"' ? /[;&|()<>`\n]/ : /[;&|()<>`]/).test(n) ? '_' : n);
      i++;
      continue;
    }
    if (z === '$' && befehl[i + 1] === '(') { stapel.push('('); out += '$('; i++; continue; }
    if (z === '`') { if (oben === '`') stapel.pop(); else stapel.push('`'); out += z; continue; }
    if (oben === '"') {
      if (z === '"') stapel.pop();
      out += /[;&|()<>\n]/.test(z) ? '_' : z;
      continue;
    }
    // Befehlsstellung (oben, in $(…) oder in Backticks)
    if (z === "'" || z === '"') stapel.push(z);
    else if (z === '(') stapel.push('(');
    else if (z === ')' && oben === '(') stapel.pop();
    else if (z === '<' && befehl[i + 1] === '<' && befehl[i + 2] !== '<') {
      const m = HEREDOC.exec(befehl.slice(i));
      if (m) { heredocs.push({ ende: heredocBegrenzer(m[2]).ende, tabs: m[1] === '-' }); out += m[0]; i += m[0].length - 1; continue; }
    } else if (z === '\n' && heredocs.length) {
      // Heredoc-Zeilen unverändert übernehmen bis zum Begrenzer.
      let rest = befehl.slice(i + 1);
      out += '\n';
      for (const { ende, tabs } of heredocs.splice(0)) {
        const zeilen = rest.split('\n');
        let k = 0;
        while (k < zeilen.length && (tabs ? zeilen[k].replace(/^\t+/, '') : zeilen[k]) !== ende) k++;
        const teil = zeilen.slice(0, Math.min(k + 1, zeilen.length)).join('\n');
        out += teil + (k < zeilen.length - 1 ? '\n' : '');
        rest = zeilen.slice(k + 1).join('\n');
      }
      i = befehl.length - rest.length - 1;
      continue;
    }
    out += z;
  }
  return out;
}

/**
 * Text ohne die Zeilen von Heredocs, die nur Daten sind (Fix-Runde 4, nur für die Umweg-Regeln): Begrenzer in genau einer schlichten
 * zitierten Form (`<<'EOF'`, `<<"EOF"`, `<<\EOF`, dann ersetzt die Shell darin nichts) und der Befehl davor ist keine Shell und kein Vorsatz,
 * z. B. die Commit-Nachricht in `git commit -m "$(cat <<'EOF' … EOF)"`. Heredocs an eine Shell (`bash <<'E'`) bleiben.
 * Die Heredocs werden in der Lesart `trennerInZitaten` gesucht (gleiche Länge): `<<` in Anführungszeichen beginnt keinen.
 * Die Datenzeilen werden zu Leerzeichen, die Zeilen bleiben erhalten.
 */
function ohneDatenHeredoc(befehl) {
  const neutral = trennerInZitaten(befehl);
  if (neutral.length !== befehl.length) return befehl;
  const z = befehl.split('');
  let belegtBis = -1, letzteZeile = -1, weiterAb = -1;
  for (const m of neutral.matchAll(new RegExp(HEREDOC_WORT, 'g'))) {
    const zeilenEnde = neutral.indexOf('\n', m.index);
    if (zeilenEnde < 0) break;
    if (m.index <= belegtBis && zeilenEnde !== letzteZeile) continue; // steht selbst in einem Heredoc
    const davor = neutral.slice(neutral.lastIndexOf('\n', m.index) + 1, m.index).split(/[;&|(`]/).pop().trim().split(/\s+/).filter(Boolean);
    let k = 0;
    while (k < davor.length && (ZUWEISUNG.test(davor[k]) || VOR_BEFEHL.has(davor[k]))) k++;
    const name = k < davor.length ? basis(davor[k].replace(/["']/g, '')) : '';
    const begrenzer = heredocBegrenzer(m[2]);
    // Ungewöhnlicher Begrenzer (gemischtes Quoting, Sonderzeichen): ab hier nichts mehr als Daten behandeln (Fix-Runde 5).
    if (!begrenzer.einfach) break;
    const daten = begrenzer.zitiert && name !== '' && !SHELL.has(name) && !VORSATZ.has(name);
    const ende = begrenzer.ende, tabs = m[1] === '-';
    let anfang = zeilenEnde === letzteZeile ? weiterAb : zeilenEnde + 1;
    while (anfang <= befehl.length) {
      let eol = befehl.indexOf('\n', anfang);
      if (eol < 0) eol = befehl.length;
      const zeile = befehl.slice(anfang, eol);
      if ((tabs ? zeile.replace(/^\t+/, '') : zeile) === ende || eol === befehl.length) { belegtBis = eol; weiterAb = eol + 1; break; }
      if (daten) for (let x = anfang; x < eol; x++) z[x] = ' ';
      anfang = eol + 1;
    }
    letzteZeile = zeilenEnde;
  }
  return z.join('');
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

/**
 * Sätze eines Textes (getrennt an ; & | ( ) ` Zeilenumbruch) als Wortlisten; `nachPipe` = der Satz bekommt Text aus einer Pipe
 * oder ist eine Prozess-Ersetzung als Ausgabe (`… > >(bash)`, `tee >(sh)`, Fix-Runde 5).
 */
function saetze(text) {
  const teile = text.split(/([;&|()`\n])/);
  const out = [];
  for (let i = 0; i < teile.length; i += 2) {
    const woerter = teile[i].trim().split(/\s+/).filter(Boolean);
    const pipe = i > 0 && teile[i - 1] === '|' && teile[i - 2] !== '';
    const ausgabe = i > 0 && teile[i - 1] === '(' && />$/.test(teile[i - 2]);
    if (woerter.length) out.push({ woerter, nachPipe: pipe || ausgabe });
  }
  return out;
}

/**
 * Indizes der Wörter in Befehlsstellung: erstes Wort nach Zuweisungen und Wörtern wie `{`, `then`, `do`; nach einem Vorsatz
 * oder find -exec alle weiteren (großzügig).
 */
function befehlsStellen(woerter) {
  const stellen = new Set();
  let i = 0;
  while (i < woerter.length && (ZUWEISUNG.test(woerter[i]) || VOR_BEFEHL.has(woerter[i]))) i++;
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

/** Ist der ganze Befehl eine harmlose `git stash`-Form (STASH_GANZ)? Dann ist er nicht bewacht und nie ein einfacher Befehl. */
function istStashBefehl(befehl) {
  return NUR_ASCII.test(befehl) && STASH_GANZ.test(befehl);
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
 * Prüft den Befehl selbst und die Lesarten ohne Quoting bzw. mit unschädlichen Trennzeichen in Anführungszeichen.
 * Immer: git-push/git-merge/send-pack/http-push, Aliase, $'…', Pipe in eine Shell, eval/Shell mit Ersetzung, ungewöhnliches
 * Wort nach git. Klammer-Expansion, Glob oder $ im Befehlswort: bei git- oder Deploy-Bezug immer; ohne Bezug nur, wenn die
 * Lockerung nicht erlaubt ist (`streng`, Fix-Runde 2 und 3).
 */
function verschleierung(roh, texte, streng) {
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
        // Shell mit Text aus einer Pipe, einer Ersetzung oder einer Eingabe-Umleitung (`<(…)`, `< datei`; nicht Heredoc `<<`).
        if (SHELL.has(basis(wort)) && (nachPipe || woerter.slice(k + 1).some((w) => /[$`]|^\d*<(?!<)/.test(w)))) return '';
        if (basis(wort) === 'git') {
          let j = k + 1;
          while (j < woerter.length && woerter[j].startsWith('-')) {
            // -c/--config-env mit einer Einstellung, die ein Programm startet (`core.fsmonitor=./g`), Fix-Runde 5.
            const wert = woerter[j] === '-c' || woerter[j] === '--config-env' ? woerter[j + 1] : woerter[j].replace(/^--config-env=/, '');
            if (/^(-c|--config-env)/.test(woerter[j]) && typeof wert === 'string' && GIT_PROGRAMM_EINSTELLUNG.test(wert)) return 'push';
            j += GIT_MIT_WERT.has(woerter[j]) ? 2 : 1;
          }
          if (j < woerter.length && !/^[a-z-]+$/.test(woerter[j])) return 'push';
        }
        if (basis(wort) === 'gh') {
          // gh (Fix-Runde 5): Glob, der „merge“ ergeben kann (`gh pr m?rge`), %-Kodierung im Pfad, oder – wenn irgendwo „merge“
          // steht – ein Unterbefehl mit Quoting oder Sonderzeichen (`gh pr "merge"`, `gh pr mer\ge`; bei `api` der Pfad).
          const rest = woerter.slice(k + 1);
          if (rest.some((w) => (/[?*[]/.test(w) && koennteEnthalten(w, 'merge', false)) || /%[0-9a-f]{2}/i.test(w))) return 'merge';
          const unter = [];
          for (let j = 0; j < rest.length && unter.length < 2; j++) {
            if (/^(-R|--repo)$/.test(rest[j])) j++;
            else if (!rest[j].startsWith('-')) unter.push(rest[j]);
          }
          const sauber = unter.every((w, n) => (n === 1 && unter[0] === 'api' ? /^[A-Za-z0-9_./:-]+$/ : /^[a-z][a-z-]*$/).test(w));
          if (!sauber && texte.some((x) => /merge/i.test(x))) return 'merge';
        }
      }
      // Shell als coproc liest ihre Befehle später aus einem Kanal (`coproc bash`, `coproc X { bash; }`, Fix-Runde 5).
      const co = woerter.indexOf('coproc');
      if (co >= 0 && woerter.slice(co + 1).some((w) => SHELL.has(basis(w)))) return '';
    }
  }
  return null;
}

/** Kann ein Wort mit Glob-Zeichen genau den Begriff ergeben (`p*sh`, `[p]ush`, `pu?h`)? Nur `*`/`?` allein zählt nicht. */
function globPasst(wort, begriff) {
  if (!/[?*[]/.test(wort) || !/[^*?]/.test(wort)) return false;
  try {
    const muster = wort.toLowerCase().replace(/[.+^${}()|\\/]/g, '\\$&').replace(/\[!/g, '[^').replace(/\?/g, '.').replace(/\*/g, '.*');
    return new RegExp('^' + muster + '$').test(begriff);
  } catch {
    return true;
  }
}

/**
 * Umwege über einen anderen Befehlsnamen (Fix-Runde 4). Liefert die vermutete Aktion ('' für „unklar“) oder null.
 *   - `xargs`/`parallel` setzen den Befehl aus Text zusammen: mit git- oder Deploy-Bezug immer bewacht; mit einer Shell immer.
 *   - Funktion (`g(){…}`, `function g`), `alias`, `hash -p` oder `source`/`.` (lädt Funktionen und Aliase aus einer Datei) im
 *     selben Befehl: mit git- oder Deploy-Bezug immer bewacht.
 *   - `push` oder `merge` als eigenes Wort (auch über Glob wie `p*sh`) hinter einem Befehl, der nicht nur liest und nicht
 *     git/gh ist (`./g push`, `/tmp/g merge x`, `g push`, `docker push`): ein umbenanntes git, ein Link, ein Wrapper oder eine
 *     Funktion aus einem früheren Aufruf fällt so trotzdem auf.
 *   - Streng geprüft (`streng`): eine lokale Datei oder ein Interpreter als Befehl mit `$` oder Backtick in den Argumenten,
 *     wenn der Wert im selben Befehl entstehen kann (`./g $(echo push)`, `X=pu; ./g ${X}sh`, `read p; ./g $p`).
 *   - Ein Pfad zu git (`/usr/bin/git`, `$(which git)`) zusammen mit `ln`, `cp`, `cat` … : git unter anderem Namen.
 */
function umweg(texte, b, streng) {
  let definiert = false, bauer = false, bauerShell = false, argument = null, gitPfad = false, kopie = false, ersetzt = false;
  for (const text of texte) {
    if (FUNKTION.test(text)) definiert = true;
    for (const { woerter } of saetze(text)) {
      const stellen = befehlsStellen(woerter);
      let bauerDa = false;
      for (const k of stellen) {
        const w = basis(woerter[k]);
        if (DEFINIERER.has(w) || (w === 'hash' && woerter.slice(k + 1).some((x) => /^-[a-z]*p/.test(x)))) definiert = true;
        if (ARGUMENT_BAUER.has(w)) bauerDa = bauer = true;
        else if (bauerDa && SHELL.has(w)) bauerShell = true;
        if (KOPIERER.has(w)) kopie = true;
      }
      if (!stellen.length) continue;
      const erstes = basis(woerter[stellen[0]]);
      woerter.forEach((wort, k) => {
        if (k > stellen[0] && basis(wort) === 'git' && (wort.includes('/') || PFAD_SUCHE.has(erstes))) gitPfad = true;
      });
      if (!NUR_LESEN.has(erstes) && !EIGENE_MUSTER.has(erstes)) {
        for (const w of woerter.slice(stellen[0] + 1)) {
          const z = w.toLowerCase();
          const treffer = ['push', 'merge'].find((v) => z === v || globPasst(z, v));
          if (treffer) { argument = argument || treffer; break; }
        }
      }
    }
    // Lokale Datei oder Interpreter als Befehl, Argument mit $ oder Backtick (nur grob an ; & | Zeilenumbruch getrennt), wenn der
    // Wert im selben Befehl entstehen kann (Bezug, Zuweisung, Setzer, Ersetzung). `cd web && ./x build --out $OUT` bleibt frei.
    const setzt = (w) => ZUWEISUNG.test(w.replace(/^["']+/, '')) || SETZER.has(w.replace(/["']/g, '')) || w === 'printf';
    const wertQuelle = b.ja || /\$\(|`|<\(/.test(text) || saetze(text).some(({ woerter }) => woerter.some(setzt));
    if (streng && wertQuelle) {
      for (const teil of trennerInZitaten(text).split(/[;&|\n]/)) {
        const woerter = teil.trim().split(/\s+/).filter(Boolean);
        let i = 0;
        while (i < woerter.length && (ZUWEISUNG.test(woerter[i]) || VOR_BEFEHL.has(woerter[i]))) i++;
        if (i >= woerter.length) continue;
        const befehl = woerter[i].replace(/["']/g, '');
        if ((befehl.includes('/') || INTERPRETER.test(basis(befehl))) && woerter.slice(i + 1).some((w) => /[$`]/.test(w))) ersetzt = true;
      }
    }
  }
  if (argument) return argument;
  if (bauerShell) return '';
  if (gitPfad && kopie) return 'push';
  if ((bauer || definiert) && b.ja) return b.aktion || '';
  if (ersetzt) return b.aktion || '';
  return null;
}

/**
 * Alle Lesarten eines Befehls: `lesarten` (Befehl selbst, ohne Quoting, mit unschädlichen Trennzeichen in Anführungszeichen,
 * beides zusammen) und `texte` (dazu die entschärften Fassungen und die Fassung ohne Ersetzungen, nur zum Erkennen).
 */
function lesartenVon(befehl) {
  const ohne = ohneQuoting(befehl), neutral = trennerInZitaten(befehl), neutralOhne = ohneQuoting(neutral);
  const lesarten = [...new Set([befehl, ohne, neutral, neutralOhne])];
  const leer = ohneErsetzung(neutralOhne);
  return { lesarten, texte: [...new Set([...lesarten, entschaerft(ohne), entschaerft(neutralOhne), leer, entschaerft(leer)])] };
}

/**
 * Lesart ohne Ersetzungen (Fix-Runde 5, nur zum Erkennen): `$(…)`, Backticks und Variablen fallen weg, so wie eine leere Ausgabe.
 * So wird `gh pr mer$(echo)ge 1` als `gh pr merge 1` erkannt.
 */
function ohneErsetzung(text) {
  let x = text;
  for (let i = 0; i < 5; i++) {
    const vorher = x;
    x = x.replace(/\$\([^()]*\)/g, '').replace(/`[^`]*`/g, '');
    if (x === vorher) break;
  }
  return x.replace(/\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/g, '');
}

/**
 * Erkennung: regulärer Treffer (Priorität über alle Lesarten) und ob der Befehl verschleiert ist.
 * Die harmlose `git stash`-Form (nur als ganzer Befehl, `istStashBefehl`) ist weder Treffer noch verschleiert.
 */
function analyse(befehl) {
  const ohne = ohneQuoting(befehl);
  if (istStashBefehl(befehl)) return { treffer: null, verschleiert: false, ohne };
  const { lesarten, texte } = lesartenVon(befehl);
  let treffer = null;
  for (const [muster, aktion, stichwort] of MUSTER) {
    if (texte.some((x) => muster.test(x))) { treffer = { stichwort, aktion }; break; }
  }
  const b = bezug(texte);
  const streng = b.ja || !lockerungErlaubt(befehl);
  const verdeckt = verschleierung(befehl, lesarten, streng);
  const hinweis = verdeckt !== null ? verdeckt : umweg(lesartenVon(ohneDatenHeredoc(befehl)).texte, b, streng);
  if (!treffer && hinweis !== null) {
    const gitDa = [befehl, ohne].some((x) => /\bgit\b/i.test(x));
    treffer = { stichwort: STICHWORT_VERSCHLEIERT, aktion: hinweis || (gitDa ? 'push' : b.aktion || 'deploy') };
  }
  return { treffer, verschleiert: hinweis !== null, ohne };
}

/* ════════════════════════ Teil 2: Zerlegung in einfache Befehle (nach der HQ-Wache vom 16.11.2026) ════════════════════════ */

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'ash', 'fish']);
const CODE = /^(python[\d.]*|pypy3?|node|nodejs|perl|ruby|php|deno|bun|tsx|ts-node)$/;
const FTP_BEFEHLE = new Set(['lftp', 'ncftp', 'ncftpput', 'sftp', 'ftp', 'ftps']);
/** Werkzeuge mit Unterbefehl `deploy` in den ersten drei Argumenten (`npm run deploy`, `npx wrangler deploy`, `make deploy` …). */
const DEPLOY_WERKZEUGE = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'pnpx', 'bunx', 'make', 'gmake', 'wrangler', 'vercel', 'firebase', 'flyctl',
  'fly', 'cf']);
const PAKET_AUSFUEHRER = new Set(['npx', 'pnpx', 'bunx', 'pnpm', 'yarn', 'bun', 'npm']);
/** Befehle, deren Argumente selbst als Shell-Befehl laufen (lokal oder entfernt). */
const TRAEGER = new Set(['ssh', 'su', 'runuser', 'tmux', 'screen', 'watch', 'script', 'flock', 'chroot', 'strace', 'ltrace']);
/** Träger, die ohne eigenen Befehl Befehle aus ihrer Eingabe lesen (`echo … | ssh host`). */
const TRAEGER_EINGABE = new Set(['ssh', 'su', 'runuser', 'script']);
const SCHLUESSELWOERTER = new Set(['{', '}', '!', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', 'coproc']);
/** Vorsätze vor dem eigentlichen Befehl; Wert = Schalter, die ein eigenes Argument haben. */
const VORSAETZE = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-U', '-T', '--user', '--group', '--host', '--prompt', '--chdir'],
  doas: ['-u', '-C'],
  env: ['-u', '--unset', '-C', '--chdir'],
  nohup: [], command: [], builtin: [], exec: ['-a'], time: ['-f', '-o'], nice: ['-n'], busybox: [],
  ionice: ['-c', '-n', '-p'], stdbuf: ['-i', '-o', '-e'], setsid: [], chronic: [], unbuffer: [],
  timeout: ['-s', '-k', '--signal', '--kill-after'],
  xargs: ['-I', '-n', '-P', '-L', '-s', '-d', '-E', '-a', '--max-args', '--max-procs', '--delimiter', '--arg-file'],
  parallel: ['-j', '--jobs', '-S', '--sshlogin', '-a', '--arg-file', '-n', '-N', '-L', '-I', '-d', '--delimiter', '--colsep', '--delay'],
};
/**
 * Programme, die ihre Argumente nur lesen, ausgeben oder als Datei- bzw. Ordnernamen nehmen und nichts davon ausführen.
 * Bei ihnen zählen `push`/`merge`/`deploy` und FTP-Adressen in Argumenten nicht (`grep -r deploy docs/`, `mkdir -p deploy`).
 */
const DATEN_WERKZEUGE = new Set([...NUR_LESEN, 'ack', 'cd', 'pushd', 'popd', 'mkdir', 'rmdir', 'touch', 'rm', 'stat', 'file', 'tree', 'du', 'df',
  'sort', 'uniq', 'cut', 'tr', 'diff', 'cmp', 'comm', 'nl', 'tac', 'rev', 'column', 'basename', 'dirname', 'realpath', 'readlink', 'sha256sum',
  'sha1sum', 'md5sum', 'less', 'more', 'chmod', 'chown', 'chgrp', 'ln', 'cp', 'mv', 'install', 'link', 'dd', 'tee']);

/** Prozessstart je Sprache (nur Code, der wirklich andere Programme startet). */
const PROZESS = {
  python: /\b(subprocess|os\.(system|popen|exec\w*|spawn\w*|posix_spawn\w*)|pty\.spawn|commands\.getoutput)\b|__import__\(\s*['"](os|subprocess|pty)['"]|\.(system|popen)\s*\(|\bfrom[ \t]+os[ \t]+import\b[^\n]*\b(system|popen|exec\w*|spawn\w*)\b/,
  js: /child_process|(^|[^.\w$])(execSync|execFileSync|spawnSync|spawn|execFile|exec)\s*\(|\bBun\.(spawn|\$)|\bDeno\.(Command|run)\b|\$`/,
  perl: /\b(system|exec)\b|`|\bqx\s*[({[/]|\bopen\b[^;\n]*\|/,
  ruby: /\b(system|exec|spawn)\b|`|%x[({[]|\bIO\.popen\b|\bOpen3\b/,
  php: /\b(exec|system|shell_exec|passthru|proc_open|popen|pcntl_exec)\s*\(|`/,
  awk: /\bsystem\s*\(|\|\s*getline|\|\s*"|\|&/,
};
const sprache = (name) => (/^(python|pypy)/.test(name) ? 'python' : /^(perl|ruby|php|awk)$/.test(name) ? name : 'js');
/** ftplib nur als echter Import, nicht als Wort in einem String. */
const FTPLIB_IMPORT = /(^|[;:\n])[ \t]*(import[ \t]+[\w \t.,]*\bftplib\b|from[ \t]+ftplib\b)|(__import__|import_module)\s*\(\s*['"]ftplib/;
/** Muster für Code mit Prozessstart: die bisherigen Muster, dazu Vercel vor dem allgemeinen „deploy“. */
const TEXT_MUSTER = [...MUSTER.slice(0, -1), [/\bvercel\b/i, 'deploy', 'Vercel'], MUSTER[MUSTER.length - 1]];
/**
 * Rangfolge der festen Stichwörter (wie die Reihenfolge der Muster); verschleierte Befehle zählen erst danach.
 * 0.4.3: STICHWORT_FORCE steht direkt vor 'git push'. Es kommt nur aus der Zerlegung (pruefeGit), nicht aus MUSTER: Ein eigenes
 * Muster für die strenge Prüfung wäre bei langen Texten deutlich langsamer und änderte dort nur das Stichwort (bewacht ist es so oder so).
 */
const STICHWORT_REIHE = TEXT_MUSTER.slice(0, -1).map(([, , stichwort]) => stichwort).flatMap((x) => (x === 'git push' ? [STICHWORT_FORCE, x] : [x]))
  .concat(['GitHub-Workflow', 'Deploy-API', 'deploy']);
const AKTION_VON = { ...Object.fromEntries(TEXT_MUSTER.map(([, aktion, stichwort]) => [stichwort, aktion])), [STICHWORT_FORCE]: 'push',
  'GitHub-Workflow': 'deploy', 'Deploy-API': 'deploy' };
/** Bekannte Deploy-Schnittstellen (Fix-Runde 1): Aufruf über curl/wget/httpie zählt wie die Kommandozeile. */
const DEPLOY_API = /\bapi\.netlify\.com\b|\bapi\.vercel\.com\b|\bapi\.cloudflare\.com\/\S*\/(pages\/|deployments)|\bapi\.github\.com\/\S*\/(dispatches|deployments)\b/i;
const MERGE_API = /\bapi\.github\.com\/\S*\/(merges\b|pulls\/\d+\/merge\b)/i;
const HTTP_WERKZEUGE = new Set(['curl', 'wget', 'wget2', 'http', 'https', 'xh', 'xhs', 'httpie']);
const AWK = new Set(['awk', 'gawk', 'mawk', 'nawk', 'busybox-awk']);
/** git-Unterbefehle, die einen Befehl als Argument ausführen, und der Schalter dafür (null = alles nach dem Wort). */
const GIT_FUEHRT_AUS = {
  rebase: /^(-x|--exec)$/, difftool: /^(-x|--extcmd)$/, mergetool: /^(-x|--extcmd)$/,
  'filter-branch': /^--(tree|index|msg|env|commit|parent|tag-name)-filter$/,
};
/** Über so viele Zeichen wird nicht zerlegt, sondern sofort bewacht (Zeitlimit des Hooks, Fix-Runde 1). */
const MAX_ZEICHEN = 32 * 1024;
const GIT_PUSH_UNTERBEFEHLE = new Set(['push', 'send-pack', 'http-push', 'receive-pack']);
/** gh api: Schalter mit eigenem Wert. */
const GH_API_MIT_WERT = new Set(['-X', '--method', '-H', '--header', '-f', '--raw-field', '-F', '--field', '--input', '-q', '--jq', '-t', '--template',
  '-p', '--preview', '--cache', '--hostname']);
/**
 * Abschluss 2 (H2): Ein Kind-`claude` mit diesen Schaltern lädt die Wache, die Regeln oder die Rückfragen nicht (gleiche Zugangsdaten).
 * `--setting-sources` ohne `user` lässt die Benutzer-Einstellungen (Hooks, ask-Regeln) weg; `--settings` bringt eigene mit.
 */
const KIND_CLAUDE = 'Kind-Claude';
const CLAUDE_NAMEN = new Set(['claude', 'claude-code']);
const CLAUDE_OHNE_SCHUTZ = /^--(allow-)?dangerously-skip-permissions(=|$)/i;
const CLAUDE_MODUS_OHNE_SCHUTZ = /^(bypasspermissions|acceptedits)$/i;
/**
 * Abschluss 1 (H1): Kommando des Cockpit-Dienstes (`agentic-os`, `…/server/cli.mjs`). `einladung` gibt jedem Prozess dieses Kontos einen
 * Link, mit dem sich ein eigener Passkey registrieren lässt (und damit Tickets freigeben); `passkeys --entfernen` nimmt einen weg.
 */
const COCKPIT_PASSKEY = 'Cockpit-Passkey';
const cockpitKommando = (wort) => ['agentic-os', 'cli.mjs'].includes(basis(wort));
/** Höchste Verschachtelung und höchste Zahl zerlegter Texte; darüber gilt die strenge Prüfung für den ganzen Befehl. */
const MAX_TIEFE = 8;
const MAX_TEXTE = 2000;

/** Ende von $( … ) ab Index j (nach der Klammer); -1 wenn offen. Kennt Anführungszeichen, Backticks und Heredocs. */
function klammerEnde(s, j) {
  let tiefe = 1;
  const heredocs = [];
  while (j < s.length) {
    const c = s[j];
    if (c === '\\') { j += 2; continue; }
    if (c === "'") { const e = s.indexOf("'", j + 1); if (e < 0) return -1; j = e + 1; continue; }
    if (c === '"') {
      let k = j + 1;
      while (k < s.length && s[k] !== '"') {
        if (s[k] === '\\') k += 2;
        else if (s.startsWith('$(', k)) { const e = klammerEnde(s, k + 2); if (e < 0) return -1; k = e + 1; } else k++;
      }
      if (k >= s.length) return -1;
      j = k + 1; continue;
    }
    if (c === '`') { const e = backtickEnde(s, j + 1); if (e < 0) return -1; j = e + 1; continue; }
    if (c === '#' && (j === 0 || /[\s;&|()]/.test(s[j - 1]))) { while (j < s.length && s[j] !== '\n') j++; continue; }
    if (c === '<' && s.startsWith('<<', j) && s[j + 2] !== '<') {
      const m = HEREDOC.exec(s.slice(j));
      if (m) { heredocs.push({ ende: heredocBegrenzer(m[2]).ende, tabs: m[1] === '-' }); j += m[0].length; continue; }
    }
    if (c === '\n' && heredocs.length) {
      // Heredoc-Zeilen überspringen bis zum Begrenzer (sie sind Daten bzw. werden später beim Zerlegen gelesen).
      let pos = j + 1;
      for (const h of heredocs.splice(0)) {
        for (;;) {
          const e = s.indexOf('\n', pos);
          const zeile = e < 0 ? s.slice(pos) : s.slice(pos, e);
          if ((h.tabs ? zeile.replace(/^\t+/, '') : zeile) === h.ende) { pos = e < 0 ? s.length : e + 1; break; }
          if (e < 0) return -1;
          pos = e + 1;
        }
      }
      j = pos; continue;
    }
    if (c === '(') tiefe++;
    if (c === ')' && --tiefe === 0) return j;
    j++;
  }
  return -1;
}

function geschweiftEnde(s, j) {
  let tiefe = 1;
  while (j < s.length) {
    const c = s[j];
    if (c === '\\') { j += 2; continue; }
    if (c === "'") { const e = s.indexOf("'", j + 1); if (e < 0) return -1; j = e + 1; continue; }
    if (c === '{') tiefe++;
    if (c === '}' && --tiefe === 0) return j;
    j++;
  }
  return -1;
}

function backtickEnde(s, j) {
  while (j < s.length) {
    if (s[j] === '\\') { j += 2; continue; }
    if (s[j] === '`') return j;
    j++;
  }
  return -1;
}

const ohneBacktickEscape = (t) => t.replace(/\\([`\\$])/g, '$1');

/** Befehlsersetzungen in einem Text, den die Shell nur expandiert (ungequoteter Heredoc, Feld-Inhalt); null wenn kaputt. */
function ersetzungen(text) {
  const liste = [];
  for (let j = 0; j < text.length; j++) {
    if (text[j] === '\\') { j++; continue; }
    if (text.startsWith('$(', j)) {
      const e = klammerEnde(text, j + 2); if (e < 0) return null;
      liste.push(text.slice(j + 2, e)); j = e;
    } else if (text[j] === '`') {
      const e = backtickEnde(text, j + 1); if (e < 0) return null;
      liste.push(ohneBacktickEscape(text.slice(j + 1, e))); j = e;
    }
  }
  return liste;
}

/**
 * Zerlegt Shell-Text. Ergebnis: { befehle, verschachtelt, unklar, hatPipe, funktion } oder null, wenn der Text kaputt ist.
 * befehl = { woerter: [wort], stdin: [{ text, hatVar }], pipeIn, pipeVon, eingabe, roh }
 * wort = { wert (wie die Shell es sieht), roh, hatVar ($…, Ersetzung), ansi ($'…'), offen (ungequotete Zeichen) }
 * verschachtelt = [{ text, art: '$(' | '`' | '<(' | '>(' | 'heredoc', befehl }] – Texte, die die Shell selbst ausführt.
 */
function zerlege(s) {
  const n = s.length;
  const befehle = [];
  const verschachtelt = [];
  const unklar = [];
  const offeneHeredocs = [];
  let hatPipe = false, funktion = false;
  const neu = (pipeVon) => ({ woerter: [], stdin: [], pipeIn: !!pipeVon, pipeVon: pipeVon || null, eingabe: false, start: -1, roh: '' });
  let cmd = neu(null);
  let wort = null;
  let ziel = null; // 'umleitung' | 'herestring' | { heredoc }
  let kaputt = false;

  function wortStart(pos) {
    if (wort) return;
    wort = { wert: '', start: pos, gequotet: false, hatVar: false, ansi: false, offen: '' };
    if (cmd.start < 0) cmd.start = pos;
  }
  function wortEnde(pos) {
    if (!wort) return;
    const w = wort; wort = null;
    w.roh = s.slice(w.start, pos);
    if (ziel === 'umleitung') { ziel = null; return; }
    if (ziel === 'herestring') { ziel = null; cmd.stdin.push({ text: w.wert, hatVar: w.hatVar }); return; }
    if (ziel && ziel.heredoc) {
      offeneHeredocs.push({ befehl: cmd, strip: ziel.heredoc.strip, delim: w.wert, gequotet: w.gequotet || w.hatVar });
      ziel = null; return;
    }
    cmd.woerter.push(w);
  }
  function befehlEnde(pos, pipe) {
    wortEnde(pos);
    if (ziel) { kaputt = true; return; }
    if (cmd.start >= 0) cmd.roh = s.slice(cmd.start, pos);
    const fertig = cmd;
    if (cmd.woerter.length || cmd.stdin.length) befehle.push(cmd);
    cmd = neu(pipe ? fertig : null);
  }
  function leseHeredocs(pos) {
    for (const h of offeneHeredocs) {
      const zeilen = [];
      for (;;) {
        const e = s.indexOf('\n', pos);
        const zeile = e < 0 ? s.slice(pos) : s.slice(pos, e);
        const z = h.strip ? zeile.replace(/^\t+/, '') : zeile;
        if (z === h.delim) { pos = e < 0 ? n : e + 1; break; }
        if (e < 0) return -1;
        zeilen.push(z); pos = e + 1;
      }
      const inhalt = zeilen.join('\n');
      h.befehl.stdin.push({ text: inhalt, hatVar: false });
      if (!h.gequotet) {
        const ers = ersetzungen(inhalt);
        if (ers) for (const t of ers) verschachtelt.push({ text: t, art: 'heredoc', befehl: h.befehl }); else unklar.push(inhalt);
      }
    }
    offeneHeredocs.length = 0;
    return pos;
  }
  // $… ab Index i (in Wort oder "…"); liefert neuen Index oder -1.
  function dollar(i, inDoppel) {
    const d = s[i + 1];
    if (d === '(') {
      const e = klammerEnde(s, i + 2); if (e < 0) return -1;
      verschachtelt.push({ text: s.slice(i + 2, e), art: '$(', befehl: cmd });
      wort.wert += s.slice(i, e + 1); wort.hatVar = true; return e + 1;
    }
    if (d === '{') {
      const e = geschweiftEnde(s, i + 2); if (e < 0) return -1;
      const inhalt = s.slice(i + 2, e);
      const ers = ersetzungen(inhalt); // ${x:-$(befehl)}
      if (ers) for (const t of ers) verschachtelt.push({ text: t, art: '$(', befehl: cmd }); else unklar.push(inhalt);
      wort.wert += s.slice(i, e + 1); wort.hatVar = true; return e + 1;
    }
    if (d === "'" && !inDoppel) {
      let j = i + 2;
      while (j < n && s[j] !== "'") j += s[j] === '\\' ? 2 : 1;
      if (j >= n) return -1;
      wort.wert += ansiC(s.slice(i + 2, j)); wort.gequotet = true; wort.ansi = true; return j + 1;
    }
    if (d === '"' && !inDoppel) return i + 1;
    if (d && /[A-Za-z0-9_@*#?$!-]/.test(d)) {
      let j = i + 2;
      if (/[A-Za-z_]/.test(d)) while (j < n && /[A-Za-z0-9_]/.test(s[j])) j++;
      wort.wert += s.slice(i, j); wort.hatVar = true; return j;
    }
    wort.wert += '$'; return i + 1;
  }
  function doppelt(j) {
    while (j < n) {
      const c = s[j];
      if (c === '"') return j;
      if (c === '\\') {
        const d = s[j + 1];
        if (d === undefined) return -1;
        if ('$`"\\\n'.includes(d)) { if (d !== '\n') wort.wert += d; j += 2; } else { wort.wert += c; j++; }
        continue;
      }
      if (c === '`') {
        const e = backtickEnde(s, j + 1); if (e < 0) return -1;
        verschachtelt.push({ text: ohneBacktickEscape(s.slice(j + 1, e)), art: '`', befehl: cmd });
        wort.wert += s.slice(j, e + 1); wort.hatVar = true; j = e + 1; continue;
      }
      if (c === '$') { const r = dollar(j, true); if (r < 0) return -1; j = r; continue; }
      wort.wert += c; j++;
    }
    return -1;
  }

  let i = 0;
  while (i < n) {
    const c = s[i];
    if (c === '\\') {
      if (s[i + 1] === '\n') { i += 2; continue; }
      wortStart(i); wort.wert += s[i + 1] === undefined ? '\\' : s[i + 1]; wort.gequotet = true; i += 2; continue;
    }
    if (c === "'") {
      wortStart(i);
      const e = s.indexOf("'", i + 1); if (e < 0) return null;
      wort.wert += s.slice(i + 1, e); wort.gequotet = true; i = e + 1; continue;
    }
    if (c === '"') {
      wortStart(i); wort.gequotet = true;
      const e = doppelt(i + 1); if (e < 0) return null;
      i = e + 1; continue;
    }
    if (c === '`') {
      wortStart(i);
      const e = backtickEnde(s, i + 1); if (e < 0) return null;
      verschachtelt.push({ text: ohneBacktickEscape(s.slice(i + 1, e)), art: '`', befehl: cmd });
      wort.wert += s.slice(i, e + 1); wort.hatVar = true; i = e + 1; continue;
    }
    if (c === '$') { wortStart(i); i = dollar(i, false); if (i < 0) return null; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { wortEnde(i); i++; continue; }
    if (c === '#' && !wort) { while (i < n && s[i] !== '\n') i++; continue; }
    if (c === '\n') {
      befehlEnde(i, false); i++;
      if (offeneHeredocs.length) { i = leseHeredocs(i); if (i < 0) return null; }
      if (kaputt) return null;
      continue;
    }
    if (c === ';') { befehlEnde(i, false); i += (s[i + 1] === ';' || s[i + 1] === '&') ? 2 : 1; if (kaputt) return null; continue; }
    if (c === '&') {
      if (s[i + 1] === '&') { befehlEnde(i, false); i += 2; if (kaputt) return null; continue; }
      if (s[i + 1] === '>') { wortEnde(i); if (ziel) return null; i += s[i + 2] === '>' ? 3 : 2; ziel = 'umleitung'; continue; }
      befehlEnde(i, false); i++; if (kaputt) return null; continue;
    }
    if (c === '|') {
      if (s[i + 1] === '|') { befehlEnde(i, false); i += 2; } else { hatPipe = true; befehlEnde(i, true); i += s[i + 1] === '&' ? 2 : 1; }
      if (kaputt) return null;
      continue;
    }
    if (c === '(' && wort && /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=$/.test(wort.wert) && !wort.gequotet) {
      // Feld-Zuweisung a=( … ): nur die Ersetzungen darin laufen
      const e = klammerEnde(s, i + 1); if (e < 0) return null;
      const ers = ersetzungen(s.slice(i + 1, e));
      if (ers) for (const t of ers) verschachtelt.push({ text: t, art: '$(', befehl: cmd }); else unklar.push(s.slice(i + 1, e));
      wort.wert += s.slice(i, e + 1); wort.hatVar = true; i = e + 1; continue;
    }
    if (c === '(' && s[i + 1] === '(') {
      // ((…)) ist eine Rechnung: `<<` darin ist ein Bit-Shift, kein Heredoc. Die Zerlegung liest das nicht → strenge Prüfung.
      const e = s.indexOf('))', i + 2);
      if (e < 0 || s.slice(i + 2, e).includes('<<')) return null;
    }
    if (c === '(' || c === ')') {
      if (c === '(' && (wort || cmd.woerter.length) && /^[ \t]*\)/.test(s.slice(i + 1, i + 40))) funktion = true; // name() …
      befehlEnde(i, false); i++; if (kaputt) return null; continue;
    }
    if (c === '<' || c === '>') {
      if (s[i + 1] === '(') { // Prozess-Ersetzung <( … ) / >( … )
        wortStart(i);
        const e = klammerEnde(s, i + 2); if (e < 0) return null;
        verschachtelt.push({ text: s.slice(i + 2, e), art: c + '(', befehl: cmd });
        wort.wert += s.slice(i, e + 1); wort.hatVar = true; i = e + 1; continue;
      }
      if (wort) { // 2>&1: Ziffern davor sind die Dateinummer
        if (/^\d+$/.test(wort.wert) && s.slice(wort.start, i) === wort.wert) wort = null; else wortEnde(i);
      }
      if (ziel) return null;
      if (s.startsWith('<<<', i)) { ziel = 'herestring'; i += 3; continue; }
      if (s.startsWith('<<', i)) {
        const strip = s[i + 2] === '-';
        ziel = { heredoc: { strip } }; i += strip ? 3 : 2; continue;
      }
      if (c === '<') cmd.eingabe = true;
      i++;
      if (s[i] === '>' || s[i] === '&' || (c === '>' && s[i] === '|')) i++;
      ziel = 'umleitung'; continue;
    }
    wortStart(i); wort.wert += c; wort.offen += c; i++;
  }
  befehlEnde(n, false);
  if (kaputt || ziel || offeneHeredocs.length) return null;
  return { befehle, verschachtelt, unklar, hatPipe, funktion };
}

/* ════════════════════════ Teil 3: Prüfung je einfachem Befehl ════════════════════════ */

const nichtSchalter = (args) => args.filter((a) => !a.startsWith('-'));
/** Testdateien (deploy.test.js, test_deploy.py) sind kein Deploy. */
const deployName = (wort) => /deploy/i.test(basis(wort)) && !/[._-](test|spec)\.|^test_/i.test(basis(wort));
const ftpAdresse = (a) => /(^|=)s?ftps?:\/\/[^\s/]/i.test(a);
const zuweisungsWort = (w) => /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/.test(w);
/** Ungequotetes Glob-Zeichen oder Klammer-Expansion im Wort: was ausgeführt wird, steht erst nach der Expansion fest. */
const expandiert = (w) => /[*?[]/.test(w.offen || '') || klammerExpansion(w.offen || '');
/** Unsauberes Wort an einer Stelle, die einen Befehl oder Unterbefehl bestimmt. */
const unsauber = (w) => w.hatVar || w.ansi || expandiert(w) || /[\\`]/.test(w.roh || '');

/** Aktion, für die ein Argument-Wort steht (`push`, `merge`, `deploy`, auch `{push,}`, `p*sh`, `[p]ush`), sonst null. */
function wortAktion(token) {
  const t = token.toLowerCase();
  const lesarten = [t, entschaerft(t)];
  for (const v of ['push', 'merge', 'deploy']) if (lesarten.includes(v) || globPasst(t, v)) return v;
  return null;
}

/** „merge“ als eigenes Wort (auch in camelCase und %-kodiert): `…/merges`, `mergePullRequest`, `AutoMerge`; nicht `emergency`, `merged`. */
function mergeWort(text) {
  let x = text;
  try { x = decodeURIComponent(text); } catch { x = text.replace(/%[0-9a-f]{2}/gi, (h) => String.fromCharCode(parseInt(h.slice(1), 16))); }
  return x.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^A-Za-z]+/).some((w) => /^merges?$/i.test(w));
}

/** Eigentliches Befehlswort nach Zuweisungen, Schlüsselwörtern und Vorsätzen (sudo, env, timeout, xargs …). */
function befehlsIndex(w) {
  const r = { i: 0, bauer: false, nurSuche: false, unklar: false, shellOhneBefehl: false, expandiert: false, zuweisungExpandiert: false };
  let i = 0;
  // Zuweisungen der Shell selbst (vor dem ersten Vorsatz): ihr Wert wird weder als Glob noch als Klammer erweitert (Fix-Welle 7)
  const shellZuweisung = new Set();
  let vorsatzGesehen = false;
  while (i < w.length) {
    const wert = w[i].wert;
    if (zuweisungsWort(wert) || SCHLUESSELWOERTER.has(wert)) { if (!vorsatzGesehen && zuweisungsWort(wert)) shellZuweisung.add(i); i++; continue; }
    if (wert === 'function') { i += 2; continue; }
    const name = basis(wert);
    const mitArg = Object.prototype.hasOwnProperty.call(VORSAETZE, name) ? VORSAETZE[name] : null;
    if (!mitArg || w[i].hatVar) break;
    vorsatzGesehen = true;
    if (name === 'xargs' || name === 'parallel') r.bauer = true;
    i++;
    const schalter = [];
    while (i < w.length) {
      const a = w[i].wert;
      if (a === '--') { i++; break; }
      if (name === 'env' && zuweisungsWort(a)) { i++; continue; }
      if (!a.startsWith('-') || a === '-') break;
      if (name === 'env' && (/^-[A-Za-z]*S/.test(a) || a.startsWith('--split-string'))) { r.unklar = true; return r; } // env -S: unklar
      schalter.push(a);
      i += mitArg.includes(a) ? 2 : 1;
    }
    if (name === 'command' && schalter.some((a) => /^-[A-Za-z]*[vV]/.test(a))) r.nurSuche = true;
    if ((name === 'sudo' || name === 'doas') && i >= w.length && schalter.some((a) => /^-[A-Za-z]*[si]/.test(a))) r.shellOhneBefehl = true;
    if (name === 'timeout' && i < w.length) i++; // Dauer
    if (name === 'nice' && i < w.length && /^-\d+$/.test(w[i].wert)) i++;
  }
  r.i = i;
  // Klammer-Expansion oder Glob in einem Schalter-Wert vor dem Befehl (`sudo -u {x,git} push`) verschiebt Wörter (Fix-Runde 1).
  const vorne = w.slice(0, Math.min(i, w.length)).map((x, k) => [x, k]).filter(([x]) => !SCHLUESSELWOERTER.has(x.wert) && expandiert(x));
  r.expandiert = vorne.some(([, k]) => !shellZuweisung.has(k));
  r.zuweisungExpandiert = vorne.some(([, k]) => shellZuweisung.has(k));
  return r;
}

/** Dateien eines schlichten `cat datei …` (vorne in einer Pipe), sonst null. Dann ist `cat datei | bash` wie `bash datei`. */
function catDateien(b) {
  if (!b || b.pipeIn || b.eingabe || b.stdin.length || b.woerter.length < 2) return null;
  const [erstes, ...args] = b.woerter;
  if (erstes.wert !== 'cat' || erstes.gequotet || erstes.hatVar) return null;
  if (args.some((a) => a.hatVar || a.ansi || expandiert(a) || a.wert === '' || a.wert.startsWith('-') || /^\/(dev|proc)\//.test(a.wert))) return null;
  return args.map((a) => a.wert);
}

function neuerKontext() {
  const ctx = {
    funde: [], woerter: [], budget: MAX_TEXTE, abbruch: false, definiert: false, kopie: false, gitPfad: false, ersetzt: false,
    /** 0.4.3 Fix-Runde 1: Der Befehl ändert Einstellungen, Umgebung, Ort oder `.git/` – dann ist kein Fund freigebbar. */
    gefaehrdet: false,
    /** 0.4.4: Ortswechsel per cd/pushd mit festem Ziel (wie -C vor den folgenden git/gh), und ob ein Ortswechsel unklar ist. */
    cdPfade: [], cdUnklar: false,
    /**
     * `freigebbar`: eindeutiger Fund von normalem git push, git merge oder gh pr merge (0.4.3, nur dann wirkt `frei`);
     * `ziel`: { art: 'push' | 'merge' | 'gh', pfade: [{ schalter, wert, tilde }] } für die Ortsprüfung der Wache.
     */
    fund(stichwort, aktion, freigebbar, ziel) { ctx.funde.push({ stichwort, aktion, freigebbar: freigebbar === true, ziel: ziel || null }); },
    verschleiert(aktion) { ctx.funde.push({ stichwort: STICHWORT_VERSCHLEIERT, aktion: aktion || '' }); },
    /** Unklarer Text: die strenge Prüfung entscheidet (sie kennt auch harmlose Alltagsformen wie `$CHROME_PATH --headless`). */
    unklar(text) { const r = analyse(text).treffer; if (r) ctx.funde.push(r); },
    /** Nicht lesbar, was ausgeführt wird (Shell liest aus fremder Eingabe, eval mit Variable …): immer bewacht. */
    immer(text) { ctx.unklar(text); ctx.verschleiert(''); },
  };
  return ctx;
}
const fundVon = (ctx, stichwort, freigebbar, ziel) => ctx.fund(stichwort, AKTION_VON[stichwort] || 'deploy', freigebbar, ziel);

function pruefeShell(text, tiefe, ctx, stdinFremd) {
  if (ctx.abbruch) return;
  if (tiefe > MAX_TIEFE || --ctx.budget < 0) { ctx.abbruch = true; return; }
  const z = zerlege(text);
  if (!z) { ctx.unklar(text); return; } // kaputter Text: strenge Prüfung
  if (z.funktion) ctx.definiert = true;
  const fremd = stdinFremd || z.hatPipe;
  for (const v of z.verschachtelt) pruefeShell(v.text, tiefe + 1, ctx, v.art === '>(' || fremd || (v.befehl && v.befehl.pipeIn));
  for (const t of z.unklar) ctx.unklar(t);
  for (const b of z.befehle) pruefeBefehl(b.woerter, b, text, tiefe, ctx, fremd || b.pipeIn);
}

/** Code-Text eines Interpreters: ftplib-Import, oder Prozessstart zusammen mit einem bewachten Muster. */
function pruefeCode(code, name, ctx) {
  const sp = sprache(name);
  if (sp === 'python' && FTPLIB_IMPORT.test(code)) fundVon(ctx, 'ftplib (Python-FTP)');
  if (!PROZESS[sp].test(code)) return;
  if (/\bgit\b[^\n]{0,80}?\bpush\b/i.test(code)) fundVon(ctx, 'git push'); // auch ["git","push"]
  if (/\bgit\b[^\n]{0,80}?\bmerge\b/i.test(code)) fundVon(ctx, 'git merge');
  for (const [muster, , stichwort] of TEXT_MUSTER) if (muster.test(code)) { fundVon(ctx, stichwort); break; }
}

/** `push`, `merge`, `deploy` als Wort in den Argumenten eines fremden Programms (umbenanntes git, Wrapper, `docker push`, `make deploy`). */
function pruefeArgumentWoerter(args, ctx) {
  let gitDa = false;
  // Schalter, die einen Kind-Claude ohne Schutz starten, als Argument eines fremden Programms (`systemd-run … claude --dangerously-…`)
  args.forEach((x, k) => {
    if (CLAUDE_OHNE_SCHUTZ.test(x.wert) || (/^--permission-mode(=|$)/.test(x.wert)
      && CLAUDE_MODUS_OHNE_SCHUTZ.test(x.wert.includes('=') ? x.wert.slice(x.wert.indexOf('=') + 1) : (args[k + 1] || {}).wert || ''))) fundVon(ctx, KIND_CLAUDE);
    if (CLAUDE_NAMEN.has(basis(x.wert)) && !x.wert.startsWith('-')) pruefeClaude(args.slice(k + 1), ctx);
    if (cockpitKommando(x.wert)) pruefeCockpitCli(args.slice(k + 1), ctx);
  });
  for (const x of args) {
    for (const t of x.wert.split(/\s+/)) {
      if (!t) continue;
      if (/(^|[=/])git$/i.test(t)) { gitDa = true; continue; }
      const a = wortAktion(t);
      if (!a) continue;
      if (gitDa && a !== 'deploy') fundVon(ctx, a === 'push' ? 'git push' : 'git merge'); else ctx.verschleiert(a);
    }
  }
}

/** Ein Wort so schreiben, dass die Shell es wieder als genau dieses eine Wort liest (einfache Anführungszeichen, wo nötig). */
const shellWort = (w) => (/^[A-Za-z0-9_.\/+@%=:,-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`);

/**
 * Kann ein Wort mit Variable, Ersetzung, $'…' oder Glob nach der Expansion zu einem Schalter werden (oder in mehrere Wörter zerfallen)?
 * Sicher ist nur ein ganz in "…" stehendes Wort, das mit einem festen Zeichen außer `-` beginnt (`"Prüfe $DATEI"`).
 */
const kannSchalterWerden = (x) => (x.hatVar || x.ansi || expandiert(x)) && !/^"[^"$`\\-][^"]*"$/.test(x.roh || '');

/**
 * Abschluss 2 (H2): Aufruf von claude (auch `claude-code` aus `npx @anthropic-ai/claude-code`). Bewacht mit `--dangerously-skip-permissions`,
 * `--allow-dangerously-skip-permissions`, `--permission-mode bypassPermissions|acceptEdits` (auch mit `=`, ohne Wert oder mit unklarem
 * Wert), `--setting-sources` ohne `user`, `--settings`, oder einem Wort, das erst nach der Expansion feststeht. Sonst frei.
 */
function pruefeClaude(argObjs, ctx) {
  for (let k = 0; k < argObjs.length; k++) {
    const x = argObjs[k];
    if (kannSchalterWerden(x)) return fundVon(ctx, KIND_CLAUDE);
    const w = x.wert;
    const gleich = w.indexOf('=');
    const schalter = gleich > 0 && w.startsWith('--') ? w.slice(0, gleich) : w;
    const naechstes = argObjs[k + 1];
    const wert = gleich > 0 && w.startsWith('--') ? w.slice(gleich + 1) : naechstes && !kannSchalterWerden(naechstes) ? naechstes.wert : null;
    if (CLAUDE_OHNE_SCHUTZ.test(w) || schalter === '--settings') return fundVon(ctx, KIND_CLAUDE);
    if (schalter === '--permission-mode' && (wert === null || CLAUDE_MODUS_OHNE_SCHUTZ.test(wert))) return fundVon(ctx, KIND_CLAUDE);
    if (schalter === '--setting-sources' && (wert === null || !wert.split(',').map((q) => q.trim()).includes('user'))) return fundVon(ctx, KIND_CLAUDE);
  }
}

/**
 * Abschluss 1 (H1): Argumente des Cockpit-Kommandos. Bewacht: `einladung` an beliebiger Stelle, `passkeys` mit `--entfernen`, oder ein
 * Wort aus Variable, Ersetzung, $'…' oder Glob (das Unterkommando stünde erst nach der Expansion fest). Auflisten, prüfen, starten: frei.
 */
function pruefeCockpitCli(argObjs, ctx) {
  if (argObjs.some((x) => x.hatVar || x.ansi || expandiert(x))) return fundVon(ctx, COCKPIT_PASSKEY);
  const w = argObjs.map((x) => x.wert.toLowerCase());
  if (w.includes('einladung') || (w.includes('passkeys') && w.some((x) => x.startsWith('--entf')))) fundVon(ctx, COCKPIT_PASSKEY);
}

/* ──────── 0.4.3: eindeutige Formen von git push, git merge und gh pr merge (nur dann wirkt die Option `frei`) ──────── */

/** Wort ohne Variable, Ersetzung, $'…', Glob oder Klammer-Expansion: steht schon vor der Ausführung fest. */
const festesWort = (x) => !(x.hatVar || x.ansi || expandiert(x));
/** Wert eines Schalters: fest, oder ganz ein einziges "…" (keine Worttrennung, kann keinen weiteren Schalter bilden). */
const festerWert = (x) => !!x && (festesWort(x) || /^"(?:[^"\\]|\\[\s\S])*"$/.test(x.roh || ''));
/** Eingebaute Merge-Strategien; jede andere startet ein Programm `git-merge-<name>` aus dem PATH. */
const MERGE_STRATEGIEN = new Set(['ort', 'recursive', 'resolve', 'octopus', 'ours', 'subtree']);
/**
 * Bekannte, harmlose Schalter. lang: ohne Wert; langWert: Wert mit `=` oder als nächstes Wort; langGleich: Wert nur mit `=`;
 * kurz: Buchstaben ohne Wert (auch zusammengezogen); kurzWert: Buchstaben mit Wert (Rest des Worts oder nächstes Wort);
 * wert: Prüfung des Werts je Schalter. Alles andere (auch Abkürzungen langer Schalter) gilt als nicht eindeutig.
 */
const PUSH_SCHALTER = {
  lang: new Set(['--all', '--branches', '--tags', '--follow-tags', '--no-follow-tags', '--atomic', '--no-atomic', '--dry-run', '--porcelain',
    '--verbose', '--quiet', '--progress', '--no-progress', '--verify', '--no-verify', '--set-upstream', '--thin', '--no-thin', '--ipv4', '--ipv6',
    '--signed', '--no-signed', '--no-recurse-submodules']),
  langWert: new Set(['--push-option', '--recurse-submodules']), langGleich: new Set(['--signed']),
  kurz: 'uvqn46', kurzWert: 'o', wert: {},
};
const MERGE_SCHALTER = {
  lang: new Set(['--no-ff', '--ff', '--ff-only', '--squash', '--no-squash', '--commit', '--no-commit', '--edit', '--no-edit', '--log', '--no-log',
    '--stat', '--no-stat', '--summary', '--no-summary', '--signoff', '--no-signoff', '--verbose', '--quiet', '--progress', '--no-progress', '--abort',
    '--continue', '--quit', '--allow-unrelated-histories', '--autostash', '--no-autostash', '--verify', '--no-verify', '--rerere-autoupdate',
    '--no-rerere-autoupdate', '--gpg-sign', '--no-gpg-sign', '--overwrite-ignore', '--no-overwrite-ignore']),
  langWert: new Set(['--message', '--file', '--strategy', '--strategy-option', '--into-name', '--cleanup']), langGleich: new Set(['--log', '--gpg-sign']),
  kurz: 'neqv', kurzWert: 'mFsX',
  wert: { '--strategy': (v) => MERGE_STRATEGIEN.has(v), s: (v) => MERGE_STRATEGIEN.has(v) },
};
/** gh pr merge: ohne `--delete-branch`/`-d` (löscht den Zweig auf GitHub), ohne `--admin` (umgeht den Schutz). */
const GH_MERGE_SCHALTER = {
  lang: new Set(['--squash', '--merge', '--rebase', '--auto', '--disable-auto']),
  // Fix-Runde 1: ohne --repo/-R (anderes Repo) und ohne --body-file/-F (Text aus einer Datei)
  langWert: new Set(['--body', '--subject', '--match-head-commit', '--author-email']), langGleich: new Set(),
  kurz: 'smr', kurzWert: 'btA', wert: {},
};

/**
 * Sind alle Argumente bekannte Schalter mit festen Werten und alle übrigen Wörter feste Positionswörter?
 * Liefert { schlicht, positionen } (positionen = Wörter, die keine Schalter sind; nach `--` alles).
 */
function schlichteArgumente(args, spec) {
  const positionen = [];
  let schlicht = true, nachEnde = false;
  const wertOk = (name, v) => festerWert(v) && (!spec.wert[name] || spec.wert[name](v.wert));
  for (let k = 0; k < args.length; k++) {
    const x = args[k], w = x.wert;
    if (nachEnde || !w.startsWith('-') || w === '-') {
      if (!festesWort(x) || (nachEnde && w.startsWith('-'))) schlicht = false;
      positionen.push(x);
      continue;
    }
    if (!festesWort(x)) { schlicht = false; continue; }
    if (w === '--') { nachEnde = true; continue; }
    if (w.startsWith('--')) {
      const g = w.indexOf('=');
      const name = g > 0 ? w.slice(0, g) : w;
      if (g > 0) {
        if (!(spec.langWert.has(name) || spec.langGleich.has(name)) || (spec.wert[name] && !spec.wert[name](w.slice(g + 1)))) schlicht = false;
      } else if (spec.langWert.has(name)) {
        if (!wertOk(name, args[k + 1])) schlicht = false;
        k++;
      } else if (!spec.lang.has(name)) schlicht = false;
      continue;
    }
    for (let i = 1; i < w.length; i++) {
      const c = w[i];
      if (spec.kurzWert.includes(c)) {
        if (i < w.length - 1) { if (spec.wert[c] && !spec.wert[c](w.slice(i + 1))) schlicht = false; } else { if (!wertOk(c, args[k + 1])) schlicht = false; k++; }
        break;
      }
      if (!spec.kurz.includes(c)) { schlicht = false; break; }
    }
  }
  return { schlicht, positionen };
}

/** Überschreibt oder löscht der Push etwas (Force, Löschen, Mirror, Prune, auch abgekürzt; Refspec mit `+` oder `:ziel`)? */
function pushUeberschreibt(args) {
  let nachEnde = false;
  for (const x of args) {
    const w = x.wert;
    if (!nachEnde && w === '--') { nachEnde = true; continue; }
    if (!nachEnde && w.startsWith('--')) {
      const name = w.slice(2).split('=')[0].toLowerCase();
      if (name.length >= 3 && ['force', 'force-with-lease', 'force-if-includes', 'delete', 'mirror', 'prune'].some((o) => o.startsWith(name))) return true;
      continue;
    }
    if (!nachEnde && /^-[^-]/.test(w)) {
      for (const c of w.slice(1)) { if (c === 'o') break; if (c === 'f' || c === 'd') return true; }
      continue;
    }
    if (w.startsWith('+') || /^:./.test(w)) return true;
  }
  return false;
}

/** Ziel eines eindeutigen Push: kein Ziel oder ein Remote-Name (`origin`) ohne `.`, `/` und `~`; keine Adresse, kein Pfad (`d.git`). */
const REMOTE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** Erwähnung eines `.git`-Ordners im Befehl (`> .git/hooks/x`, `cp x .git/config`, `--git-dir=r/.git`); `d.git`, `.github` zählen nicht. */
const GIT_ORDNER = /(^|[\s\/'"=<>(;&|`:])\.git(?=[\/\s;&|)'"`<>]|$)/;
/** Zuweisung an eine Variable von git oder gh (`GIT_DIR=…`, `GH_REPO=…`), auch als Argument von env, export, declare. */
const GIT_GH_ZUWEISUNG = /^(GIT|GH)_[A-Za-z0-9_]*(\[[^\]]*\])?\+?=/;
/** Schalter von `git config`, die nur lesen; Schalter, die schreiben. */
const CONFIG_LESEN = new Set(['--get', '--get-all', '--get-regexp', '--get-urlmatch', '--get-color', '--get-colorbool', '--list', '-l']);
const CONFIG_SCHREIBEN = new Set(['--add', '--replace-all', '--unset', '--unset-all', '--rename-section', '--remove-section', '--edit', '-e']);
const CONFIG_MIT_WERT = new Set(['--file', '-f', '--blob', '--type', '--default', '--comment', '--value']);

/** Liest `git config …` nur (Fix-Runde 1)? Im Zweifel nein. */
function configLiest(rest) {
  const w = rest.map((x) => x.wert);
  if (w.some((x) => CONFIG_SCHREIBEN.has(x))) return false;
  if (w.some((x) => CONFIG_LESEN.has(x))) return true;
  const pos = w.filter((x) => !x.startsWith('-'));
  return pos[0] === 'get' || pos[0] === 'list';
}

/** Schlüssel und Wert von `git config [schalter] [set|--add] <schlüssel> <wert>` (Wörter), sonst null. */
function configPaar(rest) {
  const pos = [];
  for (let k = 0; k < rest.length; k++) {
    const w = rest[k].wert;
    if (CONFIG_MIT_WERT.has(w)) { k++; continue; }
    if (w.startsWith('-') && w !== '-') continue;
    pos.push(rest[k]);
  }
  if (pos[0] && ['set', 'get', 'unset', 'list', 'edit', 'rename-section', 'remove-section'].includes(pos[0].wert)) {
    if (pos[0].wert !== 'set') return null;
    pos.shift();
  }
  return pos.length ? { schluessel: pos[0], wert: pos[1] || null } : null;
}

/**
 * 0.4.4: Ziel von `cd`/`pushd` als Pfad wie bei -C ({ schalter: '-C', wert, tilde }) oder null, wenn es nicht fest ist:
 * genau ein Wort nach `-P`/`-L`/`--`, ohne Variable, Ersetzung oder Glob, nicht `-`; `~` nur ungequotet vorn.
 */
function cdZiel(argObjs) {
  let k = 0;
  while (k < argObjs.length && ['-P', '-L', '-e', '--'].includes(argObjs[k].wert)) k += 1;
  const rest = argObjs.slice(k);
  if (rest.length !== 1) return null;
  const x = rest[0];
  if (!festesWort(x) || x.wert === '' || x.wert === '-' || /^[-+]/.test(x.wert)) return null;
  const tilde = (x.roh || '').startsWith('~');
  if (!tilde && x.wert.startsWith('~')) return null;
  return { schalter: '-C', wert: x.wert, tilde };
}

/** Liest `git remote …` nur (`git remote`, `-v`, `show`, `get-url`)? Im Zweifel nein. */
function remoteLiest(rest) {
  const pos = rest.filter((x) => !x.wert.startsWith('-')).map((x) => x.wert);
  return rest.every((x) => !x.wert.startsWith('-') || /^(-v|--verbose)$/.test(x.wert)) && (pos.length === 0 || ['show', 'get-url'].includes(pos[0]));
}

/**
 * git-Schalter vor dem Unterbefehl, die einen eindeutigen Push oder Merge nicht ändern (Ablageort, Pager, Sperren).
 * Liefert die Pfade von -C, --git-dir und --work-tree ({ schalter, wert, tilde }) für die Ortsprüfung der Wache, oder null.
 * Fix-Runde 1: Pfade nur fest (ohne Variable, auch nicht in "…"); `~` nur ungequotet vorn und nur bei der Form mit eigenem Wort.
 */
function gitVorneSchlicht(vorne) {
  const pfade = [];
  for (let k = 0; k < vorne.length; k++) {
    const x = vorne[k], w = x.wert;
    if (!festesWort(x)) return null;
    if (['-C', '--git-dir', '--work-tree'].includes(w)) {
      const v = vorne[k + 1];
      if (!v || !festesWort(v) || v.wert === '') return null;
      const tilde = (v.roh || '').startsWith('~');
      if (!tilde && v.wert.startsWith('~')) return null;
      pfade.push({ schalter: w, wert: v.wert, tilde });
      k++;
      continue;
    }
    const m = /^(--git-dir|--work-tree)=(.+)$/.exec(w);
    if (m) { if (m[2].includes('~')) return null; pfade.push({ schalter: m[1], wert: m[2], tilde: false }); continue; }
    if (['--no-pager', '-P', '--no-optional-locks'].includes(w)) continue;
    return null;
  }
  return pfade;
}

function pruefeGit(args, meta, tiefe, ctx, kontext, umfeld) {
  /**
   * Befehlstext, den git selbst ausführt (submodule foreach, bisect run, rebase --exec …): wie Shell-Text prüfen.
   * Das erste Wort ist selbst Shell-Text (git gibt es bei `submodule foreach` an `sh -c '<wort1> "$@"'`); die übrigen Wörter
   * sind Argumente und behalten ihre Wortgrenzen (Fix-Welle 5: `foreach sh -c 'git push'` ist sh mit dem Text „git push“).
   * Abschluss 3 (B1): `foreach 'vercel --prod' x` führt „vercel --prod“ aus – darum das erste Wort roh, nur der Rest gequotet.
   * Bei `bisect run` quotet git alle Wörter; die rohe Prüfung des ersten Worts ist dort strenger als git und damit sicher.
   */
  const ausfuehren = (woerter) => {
    if (!woerter.length) return;
    if (woerter.some((x) => x.hatVar || x.ansi)) return ctx.immer(kontext);
    const text = woerter[0].wert + woerter.slice(1).map((x) => ' ' + shellWort(x.wert)).join('');
    pruefeShell(text, tiefe + 1, ctx, false);
  };
  const einstellung = (wert, wort) => {
    if (wort && wort.hatVar) { ctx.verschleiert('push'); return; } // git -c "$X": unbekannte Einstellung
    if (typeof wert !== 'string') return;
    if (/^alias\./i.test(wert)) ctx.verschleiert('push');
    if (GIT_PROGRAMM_EINSTELLUNG.test(wert)) {
      ctx.verschleiert('push');
      const p = wert.indexOf('=');
      // `!befehl` (credential.helper, alias): der Rest ist Shell-Text (Fix-Runde 1)
      if (p >= 0) pruefeShell(wert.slice(p + 1).replace(/^\s*!/, ''), tiefe + 1, ctx, false);
    }
  };
  let j = 0;
  while (j < args.length) {
    const a = args[j].wert;
    if (!a.startsWith('-')) break;
    if (a === '-c' || a === '--config-env') einstellung(args[j + 1] && args[j + 1].wert, args[j + 1]);
    else if (a.startsWith('--config-env=')) einstellung(a.slice(13));
    else if (/^-c./.test(a)) einstellung(a.slice(2));
    j += GIT_MIT_WERT.has(a) ? 2 : 1;
  }
  // Klammer-Expansion oder Glob vor dem Unterbefehl (`git -C {.,push}`) verschiebt Wörter (Fix-Runde 1).
  if (args.slice(0, j).some(expandiert)) return ctx.immer(kontext);
  if (args.some((x) => /^alias\./i.test(x.wert))) ctx.verschleiert('push'); // git config alias.x push
  const unter = args[j];
  if (!unter) return;
  const u = unter.wert.toLowerCase();
  // 0.4.3: eindeutig = Befehlswort genau `git` ohne Zuweisung oder fremden Vorsatz (umfeld), harmlose Schalter davor, Unterbefehl
  // wörtlich, nur bekannte Schalter mit festen Werten. Force und Löschen haben ein eigenes Stichwort und sind nie freigebbar.
  // Ein Push geht nur an einen Remote-Namen (erstes Positionswort), nie an eine Adresse oder einen Pfad.
  const pfade = gitVorneSchlicht(args.slice(0, j));
  const eindeutig = (spec, ziel) => {
    if (umfeld !== true || unter.roh !== u || pfade === null) return false;
    const a = schlichteArgumente(args.slice(j + 1), spec);
    return a.schlicht && (!ziel || !a.positionen.length || REMOTE_NAME.test(a.positionen[0].wert));
  };
  if (u === 'push' && pushUeberschreibt(args.slice(j + 1))) return fundVon(ctx, STICHWORT_FORCE);
  const zielPfade = pfade && [...ctx.cdPfade, ...pfade]; // 0.4.4: cd/pushd davor zählt wie -C
  if (GIT_PUSH_UNTERBEFEHLE.has(u)) return fundVon(ctx, 'git push', u === 'push' && eindeutig(PUSH_SCHALTER, true), { art: 'push', pfade: zielPfade });
  if (u === 'merge') return fundVon(ctx, 'git merge', eindeutig(MERGE_SCHALTER, false), { art: 'merge', pfade: zielPfade });
  if (unsauber(unter) || /['"]/.test(unter.roh || '') || !/^[a-z][a-z0-9-]*$/.test(u)) {
    // Unterbefehl aus Variable, Glob, Klammer, $'…' oder Quoting: nicht sicher erkennbar
    const t = entschaerft(u);
    return ctx.verschleiert(!koennteEnthalten(t, 'push', false) && koennteEnthalten(u, 'merge', false) ? 'merge' : 'push');
  }
  const rest = args.slice(j + 1);
  // Fix-Runde 1: Einstellungen, Remotes und neue Repos im selben Befehl → kein Push oder Merge ist freigebbar
  if (u === 'init' || u === 'clone' || (u === 'remote' && !remoteLiest(rest)) || (u === 'config' && !configLiest(rest))) ctx.gefaehrdet = true;
  if (u === 'config') {
    // Wert einer Einstellung, die ein Programm startet, wie bei `git -c` prüfen (schließt die Lücke auch bei fetch und commit)
    const paar = configPaar(rest);
    if (paar && paar.schluessel.hatVar) ctx.verschleiert('push');
    else if (paar) einstellung(`${paar.schluessel.wert}=${paar.wert ? paar.wert.wert : ''}`, paar.wert && GIT_PROGRAMM_EINSTELLUNG.test(paar.schluessel.wert + '=') ? paar.wert : null);
  }
  const woerterOhneSchalter = rest.filter((x) => !x.wert.startsWith('-')).map((x) => x.wert.toLowerCase());
  // Unterbefehle, die selbst pushen oder mergen (Fix-Runde 1)
  if (u === 'subtree' && woerterOhneSchalter.includes('push')) fundVon(ctx, 'git push');
  if (u === 'subtree' && woerterOhneSchalter.includes('merge')) fundVon(ctx, 'git merge');
  if (u === 'lfs' && woerterOhneSchalter[0] === 'push') fundVon(ctx, 'git push');
  // Unterbefehle, die einen Befehl ausführen (Fix-Runde 1)
  if (u === 'submodule') {
    const f = rest.findIndex((x) => x.wert === 'foreach');
    if (f >= 0) { let k = f + 1; while (k < rest.length && rest[k].wert.startsWith('-')) k++; ausfuehren(rest.slice(k)); }
  }
  if (u === 'bisect' && rest[0] && rest[0].wert === 'run') ausfuehren(rest.slice(1));
  if (GIT_FUEHRT_AUS[u]) {
    for (let k = 0; k < rest.length; k++) {
      const x = rest[k].wert;
      const gleich = x.indexOf('=');
      if (GIT_FUEHRT_AUS[u].test(x)) { if (rest[k + 1]) ausfuehren([rest[k + 1]]); k++; } else if (x.startsWith('-') && gleich > 0 && GIT_FUEHRT_AUS[u].test(x.slice(0, gleich))) {
        ausfuehren([{ ...rest[k], wert: x.slice(gleich + 1) }]);
      }
    }
  }
  if (u === 'stash') {
    // `git stash` ist nur in der strengen Ganzbefehl-Form ausgenommen; sonst zählt push/merge in den Argumenten (Fix-Runde 4).
    const aktion = args.slice(j + 1).map((x) => x.wert.split(/\s+/).map(wortAktion).find((a) => a === 'push' || a === 'merge')).find(Boolean);
    if (aktion && !istStashBefehl(meta.roh || '')) fundVon(ctx, aktion === 'merge' ? 'git merge' : 'git push');
  }
}

function pruefeGh(args, ctx, umfeld) {
  const unter = [];
  let k = 0;
  for (; k < args.length && unter.length < 2; k++) {
    if (/^(-R|--repo|--hostname)$/.test(args[k].wert)) { k++; continue; }
    if (args[k].wert.startsWith('-')) continue;
    unter.push(args[k]);
    if (unter.length === 1 && args[k].wert === 'api') break;
  }
  if (unter[0] && unter[0].wert === 'api' && !unsauber(unter[0])) {
    const rest = args.slice(k + 1);
    let pfad = null;
    for (let j = 0; j < rest.length; j++) {
      if (GH_API_MIT_WERT.has(rest[j].wert)) { j++; continue; }
      if (rest[j].wert.startsWith('-')) continue;
      pfad = rest[j]; break;
    }
    // Pfad oder Feld aus Variable, Ersetzung oder Glob: nicht sicher erkennbar (Parkfall c)
    if ((pfad && unsauber(pfad)) || rest.some((x) => x.hatVar || x.ansi)) return ctx.verschleiert('merge');
    if (rest.some((x) => mergeWort(x.wert))) fundVon(ctx, 'gh pr merge');
    // Workflow anstoßen oder Deployment anlegen (Fix-Runde 1): nur schreibend (Methode oder Felder, dann POST wie bei gh)
    // Schalter auch zusammengezogen wie gh sie annimmt (Fix-Welle 5): -XPOST, -fref=main, -Fref=main
    const methode = rest.map((x, n) => (/^(-X|--method)$/.test(x.wert) ? (rest[n + 1] || {}).wert
      : /^--method=/.test(x.wert) ? x.wert.slice(9) : /^-X./.test(x.wert) ? x.wert.slice(2) : null))
      .find((m) => typeof m === 'string');
    const felder = rest.some((x) => /^(-f|-F|--field|--raw-field|--input)$|^--(field|raw-field|input)=|^-[fF]./.test(x.wert));
    const schreibt = methode ? methode.toUpperCase() !== 'GET' : felder;
    if (schreibt && pfad && /\/(dispatches|deployments)(\/|\?|$)/i.test(pfad.wert)) fundVon(ctx, 'GitHub-Workflow');
    return;
  }
  if (unter.some((x) => unsauber(x) || !/^[a-z][a-z-]*$/.test(x.wert.toLowerCase()))) return ctx.verschleiert('merge');
  if (unter[0] && unter[0].wert === 'pr' && unter[1] && unter[1].wert.toLowerCase() === 'merge') {
    // 0.4.3: eindeutig wie bei git (umfeld, Unterbefehl wörtlich, bekannte Schalter, höchstens ein fester PR-Bezug)
    const a = schlichteArgumente(args.filter((x) => !unter.includes(x)), GH_MERGE_SCHALTER);
    return fundVon(ctx, 'gh pr merge', umfeld === true && unter.every((x) => x.roh === x.wert) && unter[1].wert === 'merge' && a.schlicht && a.positionen.length <= 1,
      { art: 'gh', pfade: [...ctx.cdPfade] });
  }
  if (unter[0] && unter[0].wert === 'repo' && unter[1] && unter[1].wert === 'set-default') ctx.gefaehrdet = true; // Fix-Runde 1: anderes Standard-Repo
  if (unter[0] && unter[0].wert === 'workflow' && unter[1] && unter[1].wert === 'run') return fundVon(ctx, 'GitHub-Workflow');
  if (unter[0] && unter[0].wert === 'alias' && args.some((x) => mergeWort(x.wert))) return fundVon(ctx, 'gh pr merge');
}

function pruefeShellAufruf(args, meta, kontext, tiefe, ctx, fremd) {
  let j = 0, code = false, ausStdin = false;
  while (j < args.length) {
    const a = args[j].wert;
    if (a === '-') { ausStdin = true; j++; break; }
    if (a === '--') { j++; break; }
    if (['-o', '+o', '-O', '+O'].includes(a)) { j += 2; continue; }
    if (/^[-+][A-Za-z]+$/.test(a)) {
      if (a[0] === '-' && a.includes('c')) code = true;
      if (a.includes('s')) ausStdin = true;
      j += 1 + (a.match(/[oO]/g) || []).length; // -euo pipefail: o nimmt das nächste Wort als Wert
      continue;
    }
    if (a.startsWith('--')) { j += ['--rcfile', '--init-file'].includes(a) ? 2 : 1; continue; }
    break;
  }
  if (code) {
    const c = args[j];
    if (!c) return;
    if (c.hatVar || c.ansi) return ctx.immer(kontext);
    return pruefeShell(c.wert, tiefe + 1, ctx, fremd);
  }
  if (!ausStdin && j < args.length) {
    const d = args[j];
    if (d.hatVar || /^[<>]\(/.test(d.roh || '') || /^\/(dev|proc)\//.test(d.wert)) return ctx.immer(kontext);
    if (deployName(d.wert)) fundVon(ctx, 'deploy');
    return;
  }
  eingabeAlsShell(meta, kontext, tiefe, ctx, fremd);
}

/** Ein Programm liest Shell-Befehle aus seiner Eingabe (Shell ohne Skript, `sudo -s`, `at`, `batch`). */
function eingabeAlsShell(meta, kontext, tiefe, ctx, fremd) {
  if (meta.stdin.length) {
    for (const t of meta.stdin) { if (t.hatVar) ctx.immer(kontext); else pruefeShell(t.text, tiefe + 1, ctx, false); }
    return;
  }
  if (meta.eingabe) return ctx.immer(kontext);
  if (meta.pipeIn) {
    const dateien = catDateien(meta.pipeVon);
    if (dateien) { if (dateien.some(deployName)) fundVon(ctx, 'deploy'); return; }
    return ctx.immer(kontext);
  }
  if (fremd) ctx.immer(kontext);
}

function pruefeInterpreter(name, args, meta, kontext, ctx) {
  const python = /^(python|pypy)/.test(name);
  const istCode = (a) => {
    if (python) return /^-[A-Za-z]*c$/.test(a);
    if (/^(perl|ruby)$/.test(name)) return /^-[A-Za-z]*[eE]$/.test(a);
    if (name === 'php') return a === '-r' || a === '--run';
    return ['-e', '-p', '-pe', '--eval', '--print'].includes(a);
  };
  const mitArg = python ? ['-W', '-X', '-Q'] : ['-r', '--require', '--import', '--loader', '--experimental-loader', '-I'];
  const codes = [];
  let skript = null;
  let j = 0;
  while (j < args.length) {
    const a = args[j].wert;
    if (a === '-') break;
    if (a === '--') { skript = args[j + 1] || null; break; }
    if (istCode(a)) { codes.push(args[j + 1] || { wert: '', roh: '' }); j += 2; if (python) break; continue; }
    if (/^--(eval|print)=/.test(a)) { codes.push({ ...args[j], wert: a.slice(a.indexOf('=') + 1) }); j++; continue; }
    if (python && a === '-m') { skript = args[j + 1] || null; break; }
    if (a.startsWith('-')) { j += mitArg.includes(a) ? 2 : 1; continue; }
    if ((name === 'deno' || name === 'bun') && ['run', 'x'].includes(a)) { j++; continue; }
    if (name === 'deno' && a === 'eval') { codes.push(args[j + 1] || { wert: '', roh: '' }); j += 2; continue; }
    skript = args[j]; break;
  }
  if (/^(node|nodejs)$/.test(name) && args.some((a) => a.wert === '--check' || a.wert === '-c')) return; // nur Syntaxprüfung
  for (const c of codes) { if (c.hatVar || c.ansi) ctx.unklar(kontext); else pruefeCode(c.wert, name, ctx); }
  if (codes.length) return;
  if (skript) {
    const nachSkript = args.slice(args.indexOf(skript) + 1);
    // Abschluss 2 (H2): claude als Skript eines Interpreters (`node …/@anthropic-ai/claude-code/cli.js …`)
    if (/(^|\/)@anthropic-ai\/claude-code\/|(^|\/)claude(-code)?(\.m?js)?$/i.test(skript.wert)) pruefeClaude(nachSkript, ctx);
    if (cockpitKommando(skript.wert)) pruefeCockpitCli(nachSkript, ctx); // Abschluss 1 (H1): node …/server/cli.mjs einladung
    if (skript.hatVar || /^[<>]\(/.test(skript.roh || '') || /^\/(dev|proc)\//.test(skript.wert)) ctx.unklar(kontext);
    else if (deployName(skript.wert)) fundVon(ctx, 'deploy');
    return;
  }
  for (const t of meta.stdin) { if (t.hatVar) ctx.unklar(kontext); else pruefeCode(t.text, name, ctx); }
  if (meta.stdin.length || !meta.pipeIn) return;
  const dateien = catDateien(meta.pipeVon);
  if (dateien) { if (dateien.some(deployName)) fundVon(ctx, 'deploy'); return; }
  pruefeCode(kontext, name, ctx); // Code aus einer Pipe: der ganze Text zählt
}

/** Prüft einen einfachen Befehl (Wortliste). meta: { stdin, pipeIn, pipeVon, eingabe, roh }. */
function pruefeBefehl(woerter, meta, kontext, tiefe, ctx, fremd) {
  for (const w of woerter) ctx.woerter.push(w.wert);
  if (!woerter.length) return;
  if (woerter.some((w) => GIT_GH_ZUWEISUNG.test(w.wert))) ctx.gefaehrdet = true; // Fix-Runde 1: GIT_*/GH_* gesetzt
  if (woerter[0].wert === 'coproc') { // liest seine Befehle später aus einem Kanal
    fremd = true;
    if (woerter.slice(1).some((w) => SHELLS.has(basis(w.wert)))) return ctx.immer(kontext);
  }
  const idx = befehlsIndex(woerter);
  if (idx.unklar) return ctx.unklar(kontext);
  if (idx.expandiert) return ctx.immer(kontext);
  // `X=*.ts npm test`: Glob oder Klammer nur im Wert einer Zuweisung der Shell → frei, außer der Befehl hat git- oder Deploy-Bezug
  if (idx.zuweisungExpandiert && bezug([meta.roh || woerter.map((x) => x.wert).join(' ')]).ja) return ctx.immer(kontext);
  if (idx.i >= woerter.length) { if (idx.shellOhneBefehl) eingabeAlsShell(meta, kontext, tiefe, ctx, fremd); return; }
  const wo = woerter[idx.i];
  if (wo.wert === '[' || wo.wert === '[[') return;
  // Befehlswort aus Variable, Ersetzung, Glob, Klammer oder $'…', mit Leer- oder Steuerzeichen: unklar
  if (wo.hatVar || wo.ansi || expandiert(wo) || wo.wert === '' || /[\s\u0000-\u001f\u007f]/.test(wo.wert)) return ctx.unklar(kontext);
  const name = basis(wo.wert);
  const argObjs = woerter.slice(idx.i + 1);
  const args = argObjs.map((w) => w.wert);
  // Fix-Runde 1: Ortswechsel und exportierte Variablen im selben Befehl → kein Push oder Merge ist freigebbar
  // 0.4.4: cd/pushd mit genau einem festen Ziel gilt wie -C vor den folgenden git- und gh-Befehlen (die Wache prüft das Ziel).
  if (name === 'cd' || name === 'pushd') {
    const ziel = cdZiel(argObjs);
    if (ziel) ctx.cdPfade.push(ziel); else { ctx.gefaehrdet = true; ctx.cdUnklar = true; }
  }
  if (name === 'popd') { ctx.gefaehrdet = true; ctx.cdUnklar = true; }
  if (name === 'export') ctx.gefaehrdet = true;
  if (['declare', 'typeset', 'local', 'readonly'].includes(name) && args.some((a) => /^-[A-Za-z]*x/.test(a))) ctx.gefaehrdet = true;
  if (name === 'set' && args.some((a) => /^-[A-Za-z]*a/.test(a) || a === 'allexport')) ctx.gefaehrdet = true;
  const ohneMeta = { stdin: [], pipeIn: false, pipeVon: null, eingabe: false, roh: '' };

  // Nur nachgeschlagen, nicht ausgeführt (command -v git, which git)
  if (idx.nurSuche) { if (/^git(-|$)/.test(name)) ctx.gitPfad = true; return; }
  if (PFAD_SUCHE.has(name) && args.some((a) => basis(a) === 'git')) ctx.gitPfad = true;
  if (KOPIERER.has(name)) ctx.kopie = true;
  for (const a of args) {
    const b = basis(a.replace(/^[a-z]+=/, ''));
    if (!a.includes('/') || !/^git(-[a-z-]+)?$/.test(b)) continue;
    ctx.gitPfad = true; // Pfad zu git als Argument: zusammen mit einer Kopie entsteht git unter anderem Namen
    if (/^git-(push|send-pack|http-push|receive-pack)$/.test(b)) ctx.verschleiert('push');
    if (b === 'git-merge') ctx.verschleiert('merge');
  }

  // xargs/parallel setzen den Befehl aus Text zusammen
  if (idx.bauer) {
    // Unterkommando des Cockpits kann aus der Eingabe kommen (`echo einladung | xargs node server/cli.mjs`)
    if (cockpitKommando(name) || (CODE.test(name) && args.some(cockpitKommando))) fundVon(ctx, COCKPIT_PASSKEY);
    if (SHELLS.has(name) || CODE.test(name) || ['eval', 'source', '.'].includes(name)) return ctx.immer(kontext);
    if (/^git(-|$)/.test(name)) ctx.verschleiert('push');
    else if (name === 'gh') ctx.verschleiert('merge');
    else if (CLAUDE_NAMEN.has(name)) fundVon(ctx, KIND_CLAUDE); // Schalter können aus der Eingabe kommen
    else if (bezug([kontext]).ja) ctx.verschleiert('');
  }

  // Funktionen, Aliase, Dateien mit Funktionen
  if (name === 'alias') {
    ctx.definiert = true;
    if (args.some((a) => /(^|[=\s'"/])(git|gh)(\s|$|['"])/i.test(a) || BEZUG_BEGRIFFE.some((x) => a.toLowerCase().includes(x)))) ctx.verschleiert('');
    return;
  }
  if (name === 'hash' && args.some((a) => /^-[a-z]*p/.test(a))) ctx.definiert = true;
  if (name === 'source' || name === '.') {
    ctx.definiert = true;
    const d = argObjs[0];
    if (!d) return;
    if (d.hatVar || /^[<>]\(/.test(d.roh || '')) return ctx.immer(kontext);
    if (deployName(d.wert)) fundVon(ctx, 'deploy');
    return;
  }

  // git und gh
  if (['git-push', 'git-send-pack', 'git-http-push', 'git-receive-pack'].includes(name)) fundVon(ctx, 'git push');
  if (name === 'git-merge') fundVon(ctx, 'git merge');
  // 0.4.3: Befehlswort genau `git`/`gh` (ohne Pfad, ohne Quoting), davor keine Zuweisung und kein sudo/doas/env/xargs/parallel
  const umfeld = (wo.roh === 'git' || wo.roh === 'gh') && !idx.bauer
    && !woerter.slice(0, idx.i).some((x) => zuweisungsWort(x.wert) || ['sudo', 'doas', 'env'].includes(basis(x.wert)));
  if (name === 'git') pruefeGit(argObjs, meta, tiefe, ctx, kontext, umfeld);
  if (name === 'git-lfs' && nichtSchalter(args)[0] === 'push') fundVon(ctx, 'git push');
  if (name === 'gh') pruefeGh(argObjs, ctx, umfeld);
  if (CLAUDE_NAMEN.has(name)) pruefeClaude(argObjs, ctx);
  if (cockpitKommando(name)) pruefeCockpitCli(argObjs, ctx);

  // Upload und Deploy
  if (FTP_BEFEHLE.has(name)) fundVon(ctx, 'FTP');
  if (name === 'curl' && !args.some(ftpAdresse) && args.some((a) => /ftp/i.test(a))) fundVon(ctx, 'curl mit FTP');
  if (name === 'rsync') fundVon(ctx, 'rsync');
  if (name === 'scp') fundVon(ctx, 'scp');
  if (name === 'netlify' || name === 'netlify-cli') fundVon(ctx, 'Netlify');
  if (name === 'vercel' || name === 'vc') fundVon(ctx, 'Vercel');
  if (name === 'wrangler' && nichtSchalter(args).slice(0, 3).includes('publish')) fundVon(ctx, 'deploy');
  if (HTTP_WERKZEUGE.has(name)) {
    if (args.some((a) => DEPLOY_API.test(a))) fundVon(ctx, 'Deploy-API');
    if (args.some((a) => MERGE_API.test(a))) fundVon(ctx, 'gh pr merge');
  }
  if (name === 'at' || name === 'batch') {
    const f = args.findIndex((a) => a === '-f');
    if (f >= 0 && args[f + 1] !== undefined) { if (deployName(args[f + 1])) fundVon(ctx, 'deploy'); } else if (!args.some((a) => /^-[lrdc]$/.test(a))) {
      eingabeAlsShell(meta, kontext, tiefe, ctx, fremd);
    }
  }
  if (AWK.has(name)) for (const a of argObjs) if (!a.wert.startsWith('-')) pruefeCode(a.wert, 'awk', ctx); // Programm oder Datei: jedes Wort
  if (deployName(name)) fundVon(ctx, 'deploy');
  if (DEPLOY_WERKZEUGE.has(name) && nichtSchalter(args).slice(0, 3).some((a) => /deploy/i.test(a))) fundVon(ctx, 'deploy');

  // Paket-Ausführer: npx netlify …, pnpm dlx …, yarn dlx …, npx -c "…"
  if (PAKET_AUSFUEHRER.has(name)) {
    let j = 0;
    while (j < args.length && args[j].startsWith('-')) {
      if ((args[j] === '-c' || args[j] === '--call') && name === 'npx') {
        const c = argObjs[j + 1];
        if (c && (c.hatVar || c.ansi)) ctx.unklar(kontext); else pruefeShell(c ? c.wert : '', tiefe + 1, ctx, fremd);
        break;
      }
      j += ['-p', '--package'].includes(args[j]) ? 2 : 1;
    }
    let rest = null;
    if (['npx', 'pnpx', 'bunx'].includes(name)) rest = argObjs.slice(j);
    else if (['dlx', 'exec', 'x'].includes(args[j])) rest = argObjs.slice(j + 1);
    else if (name !== 'npm') rest = argObjs.slice(j); // yarn netlify …
    if (rest) {
      while (rest.length && rest[0].wert.startsWith('-')) rest = rest.slice(1);
      if (rest.length) {
        const ziel = { ...rest[0], wert: rest[0].wert.replace(/^(@?[^@]+)@.*$/, '$1') };
        pruefeBefehl([ziel, ...rest.slice(1)], ohneMeta, kontext, tiefe + 1, ctx, fremd);
      }
    }
  }

  // Shells, eval, Interpreter, Träger, find -exec
  if (SHELLS.has(name)) return pruefeShellAufruf(argObjs, meta, kontext, tiefe, ctx, fremd);
  if (name === 'eval') {
    if (argObjs.some((a) => a.hatVar || a.ansi)) return ctx.immer(kontext);
    return pruefeShell(args.join(' '), tiefe + 1, ctx, fremd);
  }
  if (CODE.test(name)) pruefeInterpreter(name, argObjs, meta, kontext, ctx);
  if (TRAEGER.has(name)) {
    for (let j = 0; j < args.length && j < 20; j++) {
      if (args[j].startsWith('-')) continue;
      pruefeShell(args.slice(j).join(' '), tiefe + 1, ctx, fremd);
    }
    for (const t of meta.stdin) { if (t.hatVar) ctx.immer(kontext); else pruefeShell(t.text, tiefe + 1, ctx, false); }
    if (TRAEGER_EINGABE.has(name) && meta.pipeIn && !catDateien(meta.pipeVon)) ctx.immer(kontext);
  }
  if (name === 'find') {
    for (let j = 0; j < args.length; j++) {
      if (!FIND_EXEC.has(args[j])) continue;
      let k = j + 1;
      while (k < args.length && args[k] !== ';' && args[k] !== '+') k++;
      pruefeBefehl(argObjs.slice(j + 1, k), ohneMeta, kontext, tiefe + 1, ctx, fremd);
      j = k;
    }
  }

  // Lokale Datei oder Interpreter mit Variable/Ersetzung im Argument: zählt, wenn der Wert im selben Befehl entstehen kann.
  if ((wo.wert.includes('/') || CODE.test(name)) && argObjs.some((a) => a.hatVar)) ctx.ersetzt = true;
  if (DATEN_WERKZEUGE.has(name) || name === 'git' || name === 'gh') return;
  if (args.some(ftpAdresse)) fundVon(ctx, 'FTP-Adresse');
  pruefeArgumentWoerter(argObjs, ctx);
}

/** Kann ein Wert im selben Befehl entstehen (git- oder Deploy-Bezug, Ersetzung, Zuweisung, Befehl, der Variablen setzt)? */
function wertQuelle(text) {
  const setzt = (w) => ZUWEISUNG.test(w.replace(/^["']+/, '')) || SETZER.has(w.replace(/["']/g, '')) || w === 'printf';
  return bezug(lesartenVon(text).texte).ja || /\$\(|`|<\(/.test(text) || saetze(text).some(({ woerter }) => woerter.some(setzt));
}

/**
 * Wahl unter den Funden: feste Stichwörter nach ihrer Rangfolge, danach der erste verschleierte (Aktion wie die strenge Prüfung).
 * 0.4.3: Funde mit einem Stichwort aus `frei` fallen weg, aber nur, wenn sie als eindeutig markiert sind (`freigebbar`).
 * Ihr Ziel kommt dann in `ziele` (für die Ortsprüfung der Wache).
 */
function waehle(funde, text, frei, ziele) {
  let bester = null, rang = Infinity;
  for (const f of funde) {
    if (f.stichwort === STICHWORT_VERSCHLEIERT) continue;
    if (f.freigebbar && frei.includes(f.stichwort)) { if (ziele && f.ziel) ziele.push(f.ziel); continue; }
    const r = STICHWORT_REIHE.indexOf(f.stichwort);
    const x = r < 0 ? STICHWORT_REIHE.length : r;
    if (x < rang) { bester = f; rang = x; }
  }
  if (bester) return { stichwort: bester.stichwort, aktion: bester.aktion };
  const v = funde.find((f) => f.stichwort === STICHWORT_VERSCHLEIERT);
  if (!v) return null;
  if (v.aktion) return { stichwort: STICHWORT_VERSCHLEIERT, aktion: v.aktion };
  const gitDa = [text, ohneQuoting(text)].some((x) => /\bgit\b/i.test(x));
  return { stichwort: STICHWORT_VERSCHLEIERT, aktion: gitDa ? 'push' : bezug(lesartenVon(text).texte).aktion || 'deploy' };
}

/**
 * Bewachter Befehl? `{ stichwort, aktion }` (aktion: push | merge | deploy | schutz) oder null. Ohne Ausnahme für cockpit-inbox
 * (die steht in ticket.cjs `bewacht`). Wirft nie: Jeder Fehler führt zur strengen Prüfung des ganzen Textes (ohne `frei`).
 * `optionen.frei` (0.4.3, nur die Deploy-Wache): Stichwörter, deren eindeutige Funde nicht zählen ('git push', 'git merge', 'gh pr merge').
 * `optionen.ziele` (Array, wird gefüllt): Ziele der übergangenen Funde ({ art, pfade }); die Wache prüft damit den Ort selbst.
 * Ändert der Befehl Einstellungen, Umgebung, Ort oder `.git/` (ctx.gefaehrdet, Fix-Runde 1), wirkt `frei` nicht.
 * `optionen.ruhig` (0.4.4, nur die Deploy-Wache): `ziele` bekommt vorn den Ort des Befehls ({ art: 'ort', pfade, unklar }: cd/pushd mit
 * festem Ziel, unklar bei cd mit Variable, ohne Ziel oder popd). Zu lange Befehle und Fehler der Erkennung liefern dann eigene
 * Stichwörter („Befehl zu lang“, „Fehler der Erkennung“) statt „verschleierter Befehl“, damit die Wache sie nie als nur unklar behandelt.
 */
function erkenne(befehl, optionen) {
  if (typeof befehl !== 'string' || befehl.trim() === '') return null;
  const ruhig = optionen !== null && typeof optionen === 'object' && optionen.ruhig === true;
  if (befehl.length > MAX_ZEICHEN) return ruhig ? { stichwort: STICHWORT_ZU_LANG, aktion: 'deploy' }
    : { stichwort: STICHWORT_VERSCHLEIERT, aktion: /\bgit\b/i.test(befehl) ? 'push' : 'deploy' };
  const frei = optionen !== null && typeof optionen === 'object' && Array.isArray(optionen.frei)
    ? optionen.frei.filter((x) => typeof x === 'string' && x !== STICHWORT_VERSCHLEIERT) : [];
  const ctx = neuerKontext();
  try {
    pruefeShell(befehl, 0, ctx, false);
    if (ctx.abbruch) ctx.unklar(befehl);
    if (ctx.gitPfad && ctx.kopie) ctx.verschleiert('push');
    if (ctx.definiert && bezug([ctx.woerter.join(' ')]).ja) ctx.verschleiert('');
    if (ctx.ersetzt && wertQuelle(befehl)) ctx.verschleiert(bezug(lesartenVon(befehl).texte).aktion || '');
    if (frei.length && lesartenVon(befehl).lesarten.some((x) => GIT_ORDNER.test(x))) ctx.gefaehrdet = true;
    const ziele = optionen !== null && typeof optionen === 'object' && Array.isArray(optionen.ziele) ? optionen.ziele : null;
    if (ruhig && ziele) ziele.push({ art: 'ort', pfade: [...ctx.cdPfade], unklar: ctx.cdUnklar });
    return waehle(ctx.funde, befehl, ctx.gefaehrdet ? [] : frei, ziele);
  } catch {
    if (ruhig) return { stichwort: STICHWORT_FEHLER, aktion: 'deploy' };
    try { return analyse(befehl).treffer; } catch { return { stichwort: STICHWORT_VERSCHLEIERT, aktion: 'deploy' }; }
  }
}

/**
 * Für das Einmal-Ticket: Ergibt die Zerlegung genau einen einfachen Befehl ohne verschachtelte Texte, Eingaben, Heredocs und Pipes?
 */
function einfacheZerlegung(befehl) {
  try {
    const z = zerlege(befehl);
    if (!z || z.befehle.length !== 1 || z.verschachtelt.length || z.unklar.length || z.hatPipe || z.funktion) return false;
    const b = z.befehle[0];
    return !b.stdin.length && !b.eingabe && !b.pipeIn && b.woerter.every((w) => !w.hatVar && !w.ansi && !expandiert(w));
  } catch {
    return false;
  }
}

module.exports = {
  erkenne, einfacheZerlegung, analyseStreng: analyse, STICHWORT_VERSCHLEIERT, STICHWORT_FORCE, STICHWORT_ZU_LANG, STICHWORT_FEHLER,
  NUR_ASCII, ZUWEISUNG, VORSATZ, INTERPRETER, basis,
};

#!/usr/bin/env node
'use strict';
/*
 * Prüfung vor jedem Push (P5, Release 0.5.3). Läuft als git pre-push-Hook und prüft alle Commits, die gepusht würden:
 * hinzugefügte Zeilen, Dateinamen, Commit-Nachrichten und gesperrte Pfade (interne Doku aus .gitignore, Entwürfe design*\/).
 *   node werkzeuge/vor-push.cjs <remote> <url>     (so ruft der Hook auf; stdin: <lokaler ref> <lokale sha> <entfernter ref> <entfernte sha>)
 *   node werkzeuge/vor-push.cjs --installieren      (setzt .git/hooks/pre-push im gemeinsamen git-Ordner, auch für Worktrees)
 * Die verbotenen Begriffe stehen nicht im Repo. Sie kommen zur Laufzeit aus: Projekt-Register (Kennungen und Namen aller Projekte
 * außer dem eigenen), tailscale status --json (Tailnet-Name), Mandanten-Konfigurationen (nur Hostnamen aus auth, vorschau,
 * tailnet_url), dem Heimatverzeichnis und der lokalen Zusatzliste push-sperrliste.txt im Konfigurationsordner. Dazu kommen
 * die Geheimnis-Muster und die Wortsperre aus cockpit-inbox.cjs (dieselbe Quelle wie die Inbox).
 * Ein Fund bricht den Push ab, mit Datei:Zeile und Art des Funds; der Begriff selbst wird nie ausgegeben.
 * Notausgang nur bewusst: VOR_PUSH_UEBERSPRINGEN=1.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { GEHEIMNIS_MUSTER, MASKE, findeSperrwort } = require('./cockpit-inbox.cjs');

const NULL_SHA = /^0+$/;
const MAX_FUNDE = 60;
const MIN_LAENGE = 3;
/** Kurze Projekt-Kennungen (1–2 Zeichen) zählen nur als ganzes Wort; „hq“ ist reserviert und kein verbotener Begriff. */
const FREIE_KENNUNGEN = ['hq'];
/** Binärdateien bis zu dieser Größe werden roh geprüft; größere gelten als nicht prüfbar (Abbruch). */
const MAX_BINAER = 20 * 1024 * 1024;
/** Feste Diff-Schalter: keine Präfix-, Relativ-, Farb- oder Umwandlungs-Einstellungen aus der git-Konfiguration. */
const DIFF = ['--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', '--no-relative'];
/*
 * Geheimnis-Muster der Inbox, für Code geschärft: Die Inbox maskiert absichtlich auch nackte Präfixe und Zuweisungen
 * (zur Anzeige). Im Code träfe das normale Zeilen („credentials: 'same-origin'“, die Muster selbst). Deshalb zählt hier ein
 * Treffer erst ab MIN_GEHEIMNIS Zeichen (private Schlüssel immer), und die zwei reinen Zuweisungs-Muster bleiben außen vor.
 */
const MIN_GEHEIMNIS = 20;
const OHNE_MUSTER = ['zuweisung-stark', 'passwort-zuweisung'];
const KENNUNG_HOOK = '# agentic-os: vor-push';
/** Pfade, die nie in das öffentliche Repo gehören (Mindestliste, zusätzlich zum Abschnitt „Interne Arbeitsunterlagen“ der .gitignore). */
const GESPERRT_FEST = ['docs/belege/', 'docs/briefs/', 'docs/plaene/', 'docs/superpowers/', 'docs/intern/', 'docs/inbetriebnahme.md', 'docs/sicherheitspruefung-*.md', 'docs/probe-*.md', 'design*/'];
/** Gemeinsame Endungen, die allein nichts über einen Mandanten sagen (beim Abschneiden der ersten Stufe eines Hostnamens). */
const GEMEINSAME_ENDUNGEN = ['ts.net', 'github.io', 'netlify.app', 'pages.dev', 'workers.dev', 'cloudflareaccess.com', 'vercel.app', 'co.uk', 'co.at', 'or.at', 'gv.at'];

class Abbruch extends Error { constructor(text, code = 2) { super(text); this.code = code; } }

function gitText(cwd, args, { erlaubtFehler = false, puffer = false } = {}) {
  try {
    return execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: puffer ? 'buffer' : 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
  } catch (err) {
    if (erlaubtFehler) return null;
    throw new Abbruch(`git ${args[0]} fehlgeschlagen (${err.status ?? err.code ?? 'unbekannt'})`);
  }
}
const echt = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const leseJson = (datei) => { try { return JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { return null; } };
const expandiere = (p, heim) => (p === '~' ? heim : p.startsWith('~/') ? path.join(heim, p.slice(2)) : path.resolve(heim, p));

/** Hostname aus einer Adresse oder einem nackten Namen; null für localhost, IP-Adressen und Namen ohne Punkt. */
function hostname(wert) {
  if (typeof wert !== 'string' || !wert.trim()) return null;
  let h = wert.trim();
  try { if (/^[a-z][a-z0-9+.-]*:\/\//i.test(h)) h = new URL(h).hostname; } catch { return null; }
  h = h.toLowerCase().replace(/\.$/, '').replace(/:\d+$/, '');
  if (!/^[a-z0-9.-]+$/.test(h) || !h.includes('.') || h === 'localhost' || h.endsWith('.localhost') || /^[\d.]+$/.test(h)) return null;
  return h;
}
/** Der Hostname und, wenn sie noch etwas Eigenes nennt, seine Endung ohne die erste Stufe (cockpit.firma.at → firma.at). */
function hostBegriffe(h) {
  const out = [h];
  const teile = h.split('.');
  if (teile.length >= 3) {
    const rest = teile.slice(1).join('.');
    if (!GEMEINSAME_ENDUNGEN.includes(rest)) out.push(rest);
  }
  return out;
}

/** Tailnet-Namen aus tailscale status --json (Self.DNSName, MagicDNSSuffix); ohne tailscale oder bei Fehlern: keine. */
function tailnetBegriffe(env) {
  let roh;
  try { roh = execFileSync('tailscale', ['status', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, env }); } catch { return []; }
  let d;
  try { d = JSON.parse(roh); } catch { return []; }
  const out = [];
  const name = hostname(d && d.Self && d.Self.DNSName);
  const endung = hostname(d && d.MagicDNSSuffix) || (name && name.split('.').length > 3 ? name.split('.').slice(1).join('.') : null);
  if (name) out.push(name);
  if (endung && endung !== 'ts.net') {
    out.push(endung);
    const erste = endung.split('.')[0];
    if (endung.endsWith('.ts.net') && erste.length >= 5) out.push(erste);
  }
  if (name) { const maschine = name.split('.')[0]; if (maschine.length >= 8) out.push(maschine); }
  return out;
}

/**
 * Sammelt die verbotenen Begriffe. `heim`: Heimatverzeichnis; `eigenesRepo`: Hauptordner des Repos, das gepusht wird
 * (sein Register-Eintrag ist frei). Liefert { begriffe: [{ wert, art }], sperrworte: [], hinweise: [] }.
 */
function ladeBegriffe({ heim, eigenesRepo, env = process.env }) {
  const begriffe = [];
  const hinweise = [];
  const dazu = (wert, art, min = MIN_LAENGE) => {
    if (typeof wert !== 'string') return;
    const w = wert.trim();
    if (w.length >= min && !FREIE_KENNUNGEN.includes(w.toLowerCase()) && !begriffe.some((b) => b.wert.toLowerCase() === w.toLowerCase())) begriffe.push({ wert: w, art });
  };
  const konfOrdner = path.join(heim, '.config', 'agentic-os');
  let konfDateien = [];
  try { konfDateien = fs.readdirSync(konfOrdner).filter((n) => n.endsWith('.json')).sort().map((n) => path.join(konfOrdner, n)); } catch { /* keine */ }
  const register = new Set();
  const heime = new Set([heim]);
  for (const datei of konfDateien) {
    const k = leseJson(datei);
    if (!k || typeof k !== 'object') continue;
    const kHeim = typeof k.home === 'string' && path.isAbsolute(k.home) && k.home !== '/' ? k.home : heim;
    heime.add(kHeim);
    if (typeof k.register === 'string' && k.register) register.add(expandiere(k.register, kHeim) + '\0' + kHeim);
    // Nur Hostnamen lesen, sonst nichts aus der Konfiguration
    const a = k.auth && typeof k.auth === 'object' ? k.auth : {};
    const v = k.vorschau && typeof k.vorschau === 'object' ? k.vorschau : {};
    for (const wert of [a.rp_id, a.origin, a.team_domain, v.url, k.tailnet_url]) {
      const h = hostname(wert);
      if (h) for (const b of hostBegriffe(h)) dazu(b, 'Domain (Mandanten-Konfiguration)');
    }
  }
  const standard = path.join(heim, 'hq', 'cockpit', 'projekte.json');
  if (fs.existsSync(standard)) register.add(standard + '\0' + heim);
  const sperrworte = [];
  const eigen = eigenesRepo ? echt(eigenesRepo) : null;
  let registerGelesen = 0;
  for (const eintrag of register) {
    const [datei, rHeim] = eintrag.split('\0');
    const r = leseJson(datei);
    if (!r || !Array.isArray(r.projekte)) continue;
    registerGelesen++;
    for (const w of Array.isArray(r.sperr_worte) ? r.sperr_worte : []) if (typeof w === 'string' && w && !sperrworte.includes(w)) sperrworte.push(w);
    for (const p of r.projekte) {
      if (!p || typeof p !== 'object') continue;
      if (eigen && typeof p.repo === 'string' && p.repo && echt(expandiere(p.repo, rHeim)) === eigen) continue;
      dazu(p.slug, 'Projekt-Kennung (Register)', 1); // kurze nur als ganzes Wort (Wortgrenzen im Prüfer)
      dazu(p.name, 'Projektname (Register)');
    }
  }
  if (!registerGelesen) hinweise.push('Kein Projekt-Register gefunden: Projektnamen werden nicht geprüft.');
  for (const t of tailnetBegriffe(env)) dazu(t, 'Tailnet-Name (tailscale)');
  // auch in der Strich-Form, wie sie in Ordnernamen von Werkzeugen vorkommt (/home/x → -home-x)
  for (const h of heime) { dazu(h, 'Heimatverzeichnis'); dazu(h.replace(/[\\/]/g, '-'), 'Heimatverzeichnis'); }
  try {
    for (const zeile of fs.readFileSync(path.join(konfOrdner, 'push-sperrliste.txt'), 'utf8').split(/\r?\n/)) {
      if (zeile.trim() && !zeile.trim().startsWith('#')) dazu(zeile, 'Begriff (lokale Sperrliste)');
    }
  } catch { /* keine Zusatzliste */ }
  return { begriffe, sperrworte, hinweise };
}

/** Trifft ein Geheimnis-Muster (siehe MIN_GEHEIMNIS)? Nutzt die Muster und Ersetzungsregeln aus cockpit-inbox.cjs. */
function hatGeheimnisImCode(text) {
  for (const m of GEHEIMNIS_MUSTER) {
    if (OHNE_MUSTER.includes(m.name)) continue;
    let treffer = false;
    m.re.lastIndex = 0;
    text.replace(m.re, (...a) => {
      const neu = m.ersatz ? m.ersatz(...a) : MASKE;
      if (neu !== a[0] && (a[0].length >= MIN_GEHEIMNIS || m.name.startsWith('privater-schluessel'))) treffer = true;
      return a[0];
    });
    m.re.lastIndex = 0;
    if (treffer) return true;
  }
  return false;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Prüfer für einen Text: liefert die Arten der Funde (je Art einmal), nie die Begriffe.
 * `sperrwort`: Wortsperre des Registers (findeSperrwort der Inbox). Sie gilt für Commit-Nachrichten und Dateinamen, nicht für
 * Zeilen im Code: Das Repo setzt die Sperre selbst um, Code, Tests und Doku nennen die Wörter zwangsläufig.
 */
function erstellePruefer({ begriffe, sperrworte }) {
  // Wortgrenzen nur an Enden, die selbst Buchstabe oder Ziffer sind („-home-x“ trifft auch in „…x-home-x-…“)
  const wort = /[\p{L}\p{N}]/u;
  const muster = begriffe.map((b) => ({
    art: b.art,
    re: new RegExp(`${wort.test(b.wert[0]) ? '(?<![\\p{L}\\p{N}])' : ''}${esc(b.wert).replace(/\s+/g, '\\s+')}${wort.test(b.wert[b.wert.length - 1]) ? '(?![\\p{L}\\p{N}])' : ''}`, 'iu'),
  }));
  return function pruefe(text, { geheimnis = true, sperrwort = false } = {}) {
    const arten = [];
    const add = (a) => { if (!arten.includes(a)) arten.push(a); };
    for (const m of muster) if (m.re.test(text)) add(m.art);
    if (geheimnis && hatGeheimnisImCode(text)) add('Geheimnis-Muster');
    if (sperrwort && findeSperrwort(text, sperrworte)) add('Sperrwort (Register)');
    return arten;
  };
}

/** Gesperrte Pfade: Mindestliste und der Abschnitt „Interne Arbeitsunterlagen“ der .gitignore im Repo. */
function gesperrtePfade(wurzel) {
  const muster = [...GESPERRT_FEST];
  let zeilen = [];
  try { zeilen = fs.readFileSync(path.join(wurzel, '.gitignore'), 'utf8').split(/\r?\n/); } catch { /* keine */ }
  let drin = false;
  for (const z of zeilen) {
    const t = z.trim();
    if (t.startsWith('#')) { drin = /interne arbeitsunterlagen/i.test(t); continue; }
    if (!t) { drin = false; continue; }
    if (drin && !t.startsWith('!') && !muster.includes(t)) muster.push(t);
  }
  return muster.map((m) => {
    const ordner = m.endsWith('/');
    const kern = m.replace(/^\//, '').replace(/\/$/, '');
    const re = kern.split('*').map(esc).join('[^/]*');
    return new RegExp(`^${re}${ordner ? '/' : '(?:/|$)'}`);
  });
}

/** Commits, die ein Push überträgt (je Zeile von stdin). */
function commitsFuerPush(cwd, remote, zeilen) {
  const shas = [];
  for (const zeile of zeilen) {
    const [, lokal, , entfernt] = zeile.trim().split(/\s+/);
    if (!lokal || NULL_SHA.test(lokal)) continue; // Löschen eines Refs: nichts zu prüfen
    let args;
    const bekannt = entfernt && !NULL_SHA.test(entfernt) && gitText(cwd, ['cat-file', '-e', `${entfernt}^{commit}`], { erlaubtFehler: true }) !== null;
    if (bekannt) args = ['rev-list', lokal, '--not', entfernt];
    else {
      const stand = /^[A-Za-z0-9._-]+$/.test(remote || '') ? gitText(cwd, ['for-each-ref', '--format=%(refname)', `refs/remotes/${remote}/`], { erlaubtFehler: true }) : '';
      args = stand && stand.trim() ? ['rev-list', lokal, '--not', `--remotes=${remote}`] : ['rev-list', lokal];
    }
    for (const s of gitText(cwd, args).split('\n').filter(Boolean)) if (!shas.includes(s)) shas.push(s);
  }
  return shas.reverse();
}

/** Pfad aus einer Kopfzeile des Diffs („b/pfad“ oder C-kodiert „"b/p\\tfad"“). */
function kopfPfad(roh) {
  let p = roh;
  if (p.startsWith('"') && p.endsWith('"')) {
    const bytes = [];
    const inner = p.slice(1, -1);
    for (let i = 0; i < inner.length; i++) {
      const c = inner[i];
      if (c !== '\\') { bytes.push(...Buffer.from(c, 'utf8')); continue; }
      const n = inner[++i];
      if (/[0-7]/.test(n)) { bytes.push(parseInt(inner.slice(i, i + 3), 8)); i += 2; } else bytes.push({ n: 10, t: 9, r: 13, '"': 34, '\\': 92, a: 7, b: 8, f: 12, v: 11 }[n] ?? n.charCodeAt(0));
    }
    p = Buffer.from(bytes).toString('utf8');
  }
  return p.startsWith('b/') ? p.slice(2) : null;
}

/** Text mit Zeilennummern prüfen (alle Zeilen). */
function pruefeZeilen(text, pruefe, ort, funde, optionen) {
  text.split('\n').forEach((z, i) => { for (const art of pruefe(z, optionen)) funde.push(`${ort}:${i + 1}  ${art}`); });
}

/** Prüft einen Commit: Nachricht, Autor/Committer, geänderte Pfade (Name und Sperre), hinzugefügte Zeilen, Binärdateien roh. */
function pruefeCommit(cwd, sha, pruefe, sperrPfade, leererBaum, maxBinaer) {
  const funde = [];
  const kurz = sha.slice(0, 8);
  const nachricht = gitText(cwd, ['show', '-s', '--format=%B', sha]);
  const zeilenArten = new Set();
  nachricht.split('\n').forEach((z, i) => { for (const art of pruefe(z, { sperrwort: true })) { zeilenArten.add(art); funde.push(`${kurz} Commit-Nachricht:${i + 1}  ${art}`); } });
  for (const art of pruefe(nachricht, { sperrwort: true })) if (!zeilenArten.has(art)) funde.push(`${kurz} Commit-Nachricht  ${art} über einen Zeilenumbruch`);
  const leute = gitText(cwd, ['show', '-s', '--format=%an%x00%ae%x00%cn%x00%ce', sha]).trim().split('\0').join('\n');
  for (const art of pruefe(leute, { geheimnis: false, sperrwort: true })) funde.push(`${kurz} Autor/Committer  ${art}`);
  const eltern = gitText(cwd, ['rev-list', '--parents', '-n', '1', sha]).trim().split(' ').slice(1);
  const basis = eltern[0] || leererBaum;
  const namen = gitText(cwd, ['diff', ...DIFF, '--name-status', '-z', basis, sha]).split('\0');
  const anzeige = new Map();
  const ort = (datei) => anzeige.get(datei) || '[Dateiname ausgeblendet]';
  for (let i = 0; i + 1 < namen.length; i += 2) {
    const status = namen[i]; const datei = namen[i + 1];
    if (!status || !datei || status.startsWith('D')) continue;
    const arten = pruefe(datei, { geheimnis: false, sperrwort: true });
    anzeige.set(datei, arten.length ? '[Dateiname ausgeblendet]' : datei);
    for (const art of arten) funde.push(`${kurz} [Dateiname ausgeblendet]  ${art} im Dateinamen`);
    if (sperrPfade.some((re) => re.test(datei))) funde.push(`${kurz} ${anzeige.get(datei)}  gesperrter Pfad`);
  }
  // Binärdateien (auch durch .gitattributes -diff/binary): Inhalt roh prüfen; Textinhalt Zeile für Zeile
  const zahlen = gitText(cwd, ['diff', ...DIFF, '--numstat', '-z', basis, sha]).split('\0');
  for (const eintrag of zahlen) {
    const m = /^-\t-\t(.+)$/s.exec(eintrag);
    if (!m || !anzeige.has(m[1])) continue;
    const datei = m[1];
    const groesse = Number(gitText(cwd, ['cat-file', '-s', `${sha}:${datei}`]).trim());
    if (!(groesse <= maxBinaer)) { funde.push(`${kurz} ${ort(datei)}  nicht prüfbar (Binärdatei über ${Math.round(maxBinaer / 1024)} KB)`); continue; }
    const inhalt = gitText(cwd, ['cat-file', 'blob', `${sha}:${datei}`], { puffer: true });
    if (!inhalt.includes(0)) { pruefeZeilen(inhalt.toString('utf8'), pruefe, `${kurz} ${ort(datei)}`, funde); continue; }
    for (const art of pruefe(inhalt.toString('utf8'))) funde.push(`${kurz} ${ort(datei)}  ${art} (Binärdatei)`);
  }
  // Hinzugefügte Zeilen: Kopfzeilen nur außerhalb eines Hunks; im Hunk zählen die Zeilen laut @@-Kopf herunter
  const diff = gitText(cwd, ['diff', ...DIFF, '-U0', basis, sha]);
  let datei = null; let zeile = 0; let altRest = 0; let neuRest = 0;
  for (const z of diff.split('\n')) {
    if (altRest > 0 || neuRest > 0) {
      if (z.startsWith('+')) {
        if (datei) for (const art of pruefe(z.slice(1))) funde.push(`${kurz} ${ort(datei)}:${zeile}  ${art}`);
        zeile++; neuRest--;
      } else if (z.startsWith('-')) altRest--;
      else if (z.startsWith(' ')) { altRest--; neuRest--; zeile++; }
      continue;
    }
    if (z.startsWith('diff --git ')) { datei = null; continue; }
    if (z.startsWith('+++ ')) { datei = z === '+++ /dev/null' ? null : kopfPfad(z.slice(4)); continue; }
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(z);
    if (h) { altRest = h[1] === undefined ? 1 : Number(h[1]); zeile = Number(h[2]); neuRest = h[3] === undefined ? 1 : Number(h[3]); }
  }
  return funde;
}

/** Ref-Namen und Nachrichten annotierter Tags der stdin-Zeilen. */
function pruefeRefs(cwd, zeilen, pruefe) {
  const funde = [];
  for (const zeile of zeilen) {
    const [lokalRef, lokal, entferntRef] = zeile.trim().split(/\s+/);
    if (!lokal || NULL_SHA.test(lokal)) continue;
    for (const ref of [lokalRef, entferntRef]) {
      if (!ref) continue;
      for (const art of pruefe(ref, { geheimnis: false, sperrwort: true })) {
        const f = `[Ref ausgeblendet]  ${art} im Ref-Namen`;
        if (!funde.includes(f)) funde.push(f);
      }
    }
    if ((gitText(cwd, ['cat-file', '-t', lokal], { erlaubtFehler: true }) || '').trim() !== 'tag') continue;
    const roh = gitText(cwd, ['cat-file', 'tag', lokal]);
    const trenn = roh.indexOf('\n\n');
    const kopf = trenn >= 0 ? roh.slice(0, trenn) : roh;
    const text = trenn >= 0 ? roh.slice(trenn + 2) : '';
    const kurz = lokal.slice(0, 8);
    const ersteller = (kopf.split('\n').find((z) => z.startsWith('tagger ')) || '').replace(/\s+\d+\s+[+-]\d{4}$/, '');
    for (const art of pruefe(ersteller, { geheimnis: false, sperrwort: true })) funde.push(`${kurz} Tag-Ersteller  ${art}`);
    pruefeZeilen(text.split('-----BEGIN PGP SIGNATURE-----')[0], pruefe, `${kurz} Tag-Nachricht`, funde, { sperrwort: true });
  }
  return funde;
}

function pruefePush({ cwd, remote, stdin, env = process.env, heim = os.homedir() }) {
  const wurzel = gitText(cwd, ['rev-parse', '--show-toplevel']).trim();
  const gemeinsam = gitText(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
  const hauptordner = path.basename(gemeinsam) === '.git' ? path.dirname(gemeinsam) : wurzel;
  const quellen = ladeBegriffe({ heim, eigenesRepo: hauptordner, env });
  const pruefe = erstellePruefer(quellen);
  const sperrPfade = gesperrtePfade(wurzel);
  const leererBaum = gitText(cwd, ['hash-object', '-t', 'tree', '/dev/null']).trim();
  const zeilen = stdin.split('\n').filter((z) => z.trim());
  const maxBinaer = Number(env.VOR_PUSH_MAX_BINAER) > 0 ? Number(env.VOR_PUSH_MAX_BINAER) : MAX_BINAER;
  const shas = commitsFuerPush(cwd, remote, zeilen);
  const funde = pruefeRefs(cwd, zeilen, pruefe);
  for (const sha of shas) for (const f of pruefeCommit(cwd, sha, pruefe, sperrPfade, leererBaum, maxBinaer)) if (!funde.includes(f)) funde.push(f);
  return { funde, commits: shas.length, hinweise: quellen.hinweise };
}

/** Installiert den pre-push-Hook im gemeinsamen git-Ordner des Repos in `cwd` (auch aus einem Worktree). Kein core.hooksPath. */
function installiere(cwd) {
  if (gitText(cwd, ['config', '--get', 'core.hooksPath'], { erlaubtFehler: true })) {
    throw new Abbruch('core.hooksPath ist gesetzt: dort laufen die Hooks, nicht in .git/hooks. Bitte erst klären (nicht automatisch geändert).', 1);
  }
  const gemeinsam = gitText(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim();
  const ordner = path.join(gemeinsam, 'hooks');
  const ziel = path.join(ordner, 'pre-push');
  if (fs.existsSync(ziel) && !fs.readFileSync(ziel, 'utf8').includes(KENNUNG_HOOK)) {
    throw new Abbruch(`Es gibt schon einen eigener pre-push-Hook (${ziel}); er wird nicht überschrieben.`, 1);
  }
  const rueckfall = path.join(__dirname, 'vor-push.cjs');
  const inhalt = `#!/bin/sh
${KENNUNG_HOOK} (installiert mit: npm run hooks:installieren; Notausgang: VOR_PUSH_UEBERSPRINGEN=1)
# Prüft vor jedem Push, dass keine internen Namen, Pfade oder Geheimnisse ins Repo gehen. Nimmt das Werkzeug aus dem
# Checkout, der pusht; fehlt es dort (älterer Branch), das Werkzeug aus dem Ordner, in dem installiert wurde.
werkzeug="$(git rev-parse --show-toplevel)/werkzeuge/vor-push.cjs"
[ -f "$werkzeug" ] || werkzeug='${rueckfall.replace(/'/g, "'\\''")}'
exec node "$werkzeug" "$@"
`;
  fs.mkdirSync(ordner, { recursive: true });
  fs.writeFileSync(ziel, inhalt, { mode: 0o755 });
  fs.chmodSync(ziel, 0o755);
  return ziel;
}

function leseStdin() { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } }

function hauptprogramm(argv, { cwd = process.cwd(), env = process.env, eingabe = leseStdin } = {}) {
  if (argv[0] === '--installieren') {
    const ziel = installiere(cwd);
    return { code: 0, aus: `vor-push: Hook installiert: ${ziel}\n` };
  }
  if (argv[0] === '--hilfe' || argv[0] === '-h') return { code: 0, aus: 'Aufruf: vor-push.cjs <remote> <url> (vom pre-push-Hook, Refs auf stdin) | --installieren\n' };
  const stdin = eingabe();
  if (env.VOR_PUSH_UEBERSPRINGEN === '1') {
    return { code: 0, fehler: 'vor-push: Prüfung übersprungen (VOR_PUSH_UEBERSPRINGEN=1). Nur bewusst nutzen: nichts wurde geprüft.\n' };
  }
  const r = pruefePush({ cwd, remote: argv[0] || '', stdin, env });
  let text = r.hinweise.map((h) => `vor-push: Hinweis: ${h}\n`).join('');
  if (!r.funde.length) return { code: 0, fehler: text || undefined };
  text += r.funde.slice(0, MAX_FUNDE).map((f) => `vor-push: ${f}\n`).join('');
  if (r.funde.length > MAX_FUNDE) text += `vor-push: … und ${r.funde.length - MAX_FUNDE} weitere Funde\n`;
  text += `vor-push: Push abgebrochen: ${r.funde.length} Fund(e) in ${r.commits} Commit(s). Bitte die Stellen ändern (Commit neu schreiben).\n`
    + 'vor-push: Nur wenn der Fund bewusst ins Repo soll: VOR_PUSH_UEBERSPRINGEN=1 git push …\n';
  return { code: 1, fehler: text };
}

module.exports = { hatGeheimnisImCode, ladeBegriffe, erstellePruefer, gesperrtePfade, commitsFuerPush, pruefePush, installiere, hauptprogramm, hostname };

if (require.main === module) {
  try {
    const r = hauptprogramm(process.argv.slice(2));
    if (r.aus) process.stdout.write(r.aus);
    if (r.fehler) process.stderr.write(r.fehler);
    process.exitCode = r.code;
  } catch (err) {
    process.stderr.write(`vor-push: ${err instanceof Abbruch ? err.message : `unerwarteter Fehler (${err && (err.code || err.name)})`}\nvor-push: Push abgebrochen.\n`);
    process.exitCode = err instanceof Abbruch ? err.code : 2;
  }
}

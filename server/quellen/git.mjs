// Quelle A – Git-Commits (PLAN 3.2). Nur lesend, je Repo höchstens 5 Sekunden.
// Anzeige: Hauptzweig (main/master) mit --first-parent, je anderem Zweig nur der neueste Commit und die Zahl der neuen.
import fs from 'node:fs';
import path from 'node:path';
import { git, agentAusRegeln } from './hilfen.mjs';

const TAGE = 14;
const US = '\x1f'; const RS = '\x1e';

async function scanneRepo(p, ctx) {
  const { text, config } = ctx;
  const ende = Date.now() + 5000;
  const rest = () => Math.max(200, ende - Date.now());
  if (!fs.existsSync(path.join(p.repoAbs, '.git'))) throw Object.assign(new Error('kein Git'), { code: 'KEIN_GIT' });
  let haupt = null;
  for (const z of ['main', 'master']) {
    try { await git(p.repoAbs, ['rev-parse', '--verify', '--quiet', `refs/heads/${z}`], rest()); haupt = z; break; } catch { /* nächster */ }
  }
  if (!haupt) { try { haupt = (await git(p.repoAbs, ['symbolic-ref', '--short', '-q', 'HEAD'], rest())).trim() || null; } catch { haupt = null; } }
  const agentVon = (autor) => agentAusRegeln(autor, config.agent_regeln.autoren, config.agenten);
  const main = [];
  let leer = false;
  if (haupt) {
    let roh = '';
    try { roh = await git(p.repoAbs, ['log', haupt, '--first-parent', `--since=${TAGE}.days`, '--max-count=200', `--format=%H${US}%an${US}%aI${US}%s${RS}`], rest()); }
    catch (err) { if (/does not have any commits|bad revision|unknown revision/i.test(String(err.stderr || err.message))) leer = true; else throw err; }
    for (const z of roh.split(RS)) {
      const [hash, autor, zeit, betreff] = z.replace(/^\n/, '').split(US);
      if (!hash || !zeit) continue;
      main.push({ hash: hash.slice(0, 7), zeit: new Date(zeit).toISOString(), autor: text.rein(autor), agent: agentVon(autor), text: text.rein(betreff || '') });
    }
  } else leer = true;
  const branches = [];
  if (haupt && !leer) {
    const roh = await git(p.repoAbs, ['for-each-ref', 'refs/heads', '--sort=-committerdate', '--count=30', `--format=%(refname:short)${US}%(committerdate:iso-strict)${US}%(authorname)${US}%(subject)`], rest());
    const grenze = Date.now() - TAGE * 86400000;
    for (const z of roh.split('\n')) {
      const [name, zeit, autor, betreff] = z.split(US);
      if (!name || name === haupt || !zeit || Date.parse(zeit) < grenze || branches.length >= 12) continue;
      if (!/^[A-Za-z0-9._\-/]+$/.test(name)) continue;
      let neu = 0;
      try { neu = Number((await git(p.repoAbs, ['rev-list', '--count', `--since=${TAGE}.days`, `${haupt}..${name}`], rest())).trim()) || 0; } catch { continue; }
      if (neu > 0) branches.push({ name: text.rein(name), neu, zeit: new Date(zeit).toISOString(), autor: text.rein(autor), agent: agentVon(autor), text: text.rein(betreff || '') });
    }
  }
  const worktrees = [];
  try {
    const roh = await git(p.repoAbs, ['worktree', 'list', '--porcelain'], rest());
    for (const z of roh.split('\n')) if (z.startsWith('worktree ')) worktrees.push(path.resolve(z.slice(9)));
  } catch { /* ohne Worktrees */ }
  return { commits: { haupt, main, branches, gesamt_main: main.length }, worktrees };
}

export async function scan(ctx) {
  const commits = {}; const worktrees = []; const ausfaelle = [];
  await Promise.all(ctx.register.projekte.map(async (p) => {
    if (!p.repo) return; // Projekt ohne Repository
    if (!p.repoAbs) { commits[p.slug] = { haupt: null, main: [], branches: [], ausfall: true }; if (p.repoFehlt) ausfaelle.push(p.slug); return; }
    try {
      const r = await scanneRepo(p, ctx);
      commits[p.slug] = r.commits; worktrees.push(...r.worktrees);
    } catch (err) {
      commits[p.slug] = { haupt: null, main: [], branches: [], ausfall: true };
      ausfaelle.push(p.slug);
      ctx.log.warn('git_ausfall', { projekt: p.slug, grund: err.code || (err.killed ? 'ZEITLIMIT' : 'FEHLER') });
    }
  }));
  const anzahl = Object.values(commits).reduce((s, c) => s + c.main.length, 0);
  return {
    ok: ausfaelle.length === 0,
    detail: ausfaelle.length ? `${ausfaelle.join(', ')}: nicht lesbar` : `${Object.keys(commits).length} Repos, ${anzahl} Commits in ${TAGE} Tagen`,
    daten: { commits, worktrees },
  };
}

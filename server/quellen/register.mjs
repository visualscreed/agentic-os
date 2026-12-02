// Projekt-Register (PLAN 3.2): nur was hier steht, zeigt das Cockpit mit Inhalt.
import fs from 'node:fs';
import path from 'node:path';
import { farbSatz } from '../config.mjs';
import { pruefeZeichen } from '../projekte.mjs';

const STATUS = ['aktiv', 'pausiert', 'abgeschlossen'];

export function ladeRegister({ config, pfade, text }) {
  let roh;
  try { roh = JSON.parse(fs.readFileSync(config.register, 'utf8')); } catch (err) {
    return { ok: false, detail: err.code === 'ENOENT' ? 'Register fehlt' : 'Register nicht lesbar', projekte: [], research: null, weitere: [], hinweise: [], nutzer: null };
  }
  // Sperrliste des Registers gilt zusätzlich zur Konfiguration und zur Mindestliste im Code (Befund M2).
  pfade.setzeRegisterSperren(roh.sperr_ordner);
  const hinweise = [];
  const projekte = [];
  const gesehen = new Set();
  for (const p of Array.isArray(roh.projekte) ? roh.projekte : []) {
    if (!p || !/^[a-z0-9][a-z0-9-]{0,59}$/.test(p.slug || '') || gesehen.has(p.slug)) { hinweise.push('Eintrag mit ungültigem oder doppeltem Slug übersprungen'); continue; }
    if (p.slug === 'hq') { hinweise.push('Slug „hq“ ist reserviert'); continue; }
    if (text.hatSperrwort(p.slug) || text.hatSperrwort(p.name || '')) { hinweise.push('Eintrag mit gesperrtem Thema übersprungen'); continue; }
    gesehen.add(p.slug);
    let repoAbs = null; let repoFehlt = false; let repoGesperrt = false;
    if (typeof p.repo === 'string' && p.repo) {
      const abs = config.expandiere(p.repo);
      if (pfade.istGesperrt(abs)) { repoGesperrt = true; hinweise.push(`Projekt ${p.slug}: Repo liegt in einem gesperrten Ordner und wird nicht gelesen`); }
      else { repoAbs = pfade.pruefeWurzel(abs); if (!repoAbs) repoFehlt = true; }
    }
    const farbe = farbSatz(p.farbe);
    const zeichen = pruefeZeichen(p.zeichen);
    // Eine angegebene, aber ungültige Farbe oder Zeichen entfällt; der Hinweis steht im Stand (docs/orbit-schnittstelle.md)
    if (p.farbe != null && !farbe) hinweise.push(`Projekt ${p.slug}: Farbe ungültig, Standard-Farbsatz gilt`);
    if (p.zeichen != null && !zeichen) hinweise.push(`Projekt ${p.slug}: Zeichen ungültig, aus dem Namen abgeleitet`);
    projekte.push({
      slug: p.slug,
      name: text.rein(typeof p.name === 'string' && p.name ? p.name.slice(0, 80) : p.slug),
      status: STATUS.includes(p.status) ? p.status : 'aktiv',
      repo: typeof p.repo === 'string' && p.repo ? text.rein(p.repo) : null,
      repoAbs, repoFehlt, repoGesperrt, // repoGesperrt nur intern (0.5.0: kein „in Arbeit“ für Projekte in gesperrten Ordnern)
      worktrees: p.worktrees === true,
      artefakt_ordner: (Array.isArray(p.artefakt_ordner) ? p.artefakt_ordner : []).filter((o) => typeof o === 'string' && /^[A-Za-z0-9][A-Za-z0-9._\-/]*$/.test(o) && !o.split('/').some((t) => t.startsWith('.'))), // nichts Verstecktes, kein „..“
      // Vorschau-Dienst (0.5.3): true = Projekt nie zeigen; Liste = diese Entwurfs-Ordner nie zeigen. Nur intern, nicht öffentlich.
      vorschau_aus: p.vorschau_aus === true ? true : (Array.isArray(p.vorschau_aus) ? p.vorschau_aus.filter((o) => typeof o === 'string' && o) : []),
      research_stichworte: (Array.isArray(p.research_stichworte) ? p.research_stichworte : []).filter((s) => typeof s === 'string' && s).map((s) => s.toLowerCase()),
      hindsight_stand: typeof p.hindsight_stand === 'string' && /^stand:[a-z0-9][a-z0-9-]{0,59}$/.test(p.hindsight_stand) ? p.hindsight_stand : null,
      angelegt: typeof p.angelegt === 'string' && !Number.isNaN(Date.parse(p.angelegt)) ? p.angelegt : null,
      // D1j: eigene Farbe (zwei oder drei #rrggbb, wie agenten[].farbe) und eigenes Zeichen (1–2 Buchstaben oder Ziffern); sonst null
      farbe,
      zeichen,
    });
  }
  const research = typeof roh.research_ordner === 'string' && roh.research_ordner ? pfade.pruefeWurzel(config.expandiere(roh.research_ordner)) : null;
  const weitere = [];
  for (const w of Array.isArray(roh.weitere_ordner) ? roh.weitere_ordner : []) {
    if (!w || typeof w.pfad !== 'string') continue;
    const abs = pfade.pruefeWurzel(config.expandiere(w.pfad));
    if (!abs) { hinweise.push('Ein weiterer Ordner fehlt, ist gesperrt oder versteckt'); continue; }
    weitere.push({ abs, projekt: gesehen.has(w.projekt) ? w.projekt : null, name: path.basename(abs) });
  }
  // Name des Nutzers (Absender von Aufträgen aus dem Cockpit), nur zur Anzeige
  const nutzer = typeof roh.nutzer === 'string' && roh.nutzer.trim() ? text.rein(roh.nutzer.trim().slice(0, 80)) : null;
  return { ok: true, detail: `${projekte.length} Projekte`, projekte, research, weitere, hinweise, nutzer };
}

/** Öffentliche Form eines Projekts (ohne interne Pfade). */
export const projektOeffentlich = (p) => ({
  slug: p.slug, name: p.name, status: p.status, repo: p.repo, worktrees: p.worktrees,
  artefakt_ordner: p.artefakt_ordner, hindsight_stand: p.hindsight_stand, angelegt: p.angelegt,
});

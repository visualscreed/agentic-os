// D1j: Anzeigename eines Urhebers (Agenten-Kennung an Commits, Artefakten, Skills, Inbox und Orbit-Objekten).
// Reihenfolge: Name aus der Mandanten-Konfiguration (config.agenten), sonst `rollen[id].name` aus dem Standard-Satz der Identitäten,
// sonst die Kennung selbst. So behält z. B. `coder` seinen Namen, auch wenn er nicht mehr in der Agentenliste steht (SPEC D1j, Entscheidung 5).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ROLLEN = JSON.parse(fs.readFileSync(path.join(REPO, 'web/src/config/identitaeten.json'), 'utf8')).rollen || {};

/** Name eines Urhebers: Konfiguration → Identität → Kennung. */
export function urheberName(id, config) {
  const a = (config.agenten || []).find((x) => x.id === id);
  if (a && a.name) return a.name;
  const r = Object.hasOwn(ROLLEN, id) ? ROLLEN[id] : null;
  return r && typeof r.name === 'string' ? r.name : id;
}

/** Namen für alle übergebenen Kennungen (leere Werte fallen weg). */
export function urheberNamen(ids, config) {
  const out = {};
  for (const id of ids) if (typeof id === 'string' && id && !Object.hasOwn(out, id)) out[id] = urheberName(id, config);
  return out;
}

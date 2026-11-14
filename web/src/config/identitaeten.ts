// Bindet den Standard-Satz der Identitäten (identitaeten.json) an die Agenten vom Server. Ergebnis je Agentenliste gemerkt.
import cfg from './identitaeten.json';
import type { AgentLage } from '../api/typen';
import { identitaetenAus, notfallIdentitaet, urheberAus, type Identitaet, type IdentKonfig } from '../data/identitaet';

const merker = new WeakMap<readonly AgentLage[], Map<string, Identitaet>>();
export function identitaetenVon(lage: readonly AgentLage[]): Map<string, Identitaet> {
  let m = merker.get(lage);
  if (!m) { m = identitaetenAus(cfg as IdentKonfig, lage.map((l) => l.agent)); merker.set(lage, m); }
  return m;
}
export const identitaetVon = (lage: readonly AgentLage[], id: string): Identitaet => identitaetenVon(lage).get(id) ?? notfallIdentitaet(id);
/** D1j: Identität eines Urhebers, auch wenn er nicht mehr in der Agentenliste steht (Agent → rollen[id] → Notfall). Agenten aus dem Merker. */
export const urheberVon = (lage: readonly AgentLage[], id: string): Identitaet => identitaetenVon(lage).get(id) ?? urheberAus(cfg as IdentKonfig, [], id);

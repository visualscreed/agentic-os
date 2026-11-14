// Umbau D1j (HQ in der Mitte, Projekte im Orbit): reine Module der Oberfläche und Regeln im Code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './hilfen.mjs';
const WEB = path.join(REPO, 'web');
const lies = (p) => fs.readFileSync(p, 'utf8');            // nur absolute Pfade: lies(path.join(WEB, 'src/views/Heute.tsx'))
const jetzt = Date.now();
const iso = (stunden) => new Date(jetzt - stunden * 3600000).toISOString();
const obj = (id, x = {}) => ({ id, art: 'commit', agent: 'coder', gruppe: 'alpha', zeit: iso(2), alter: 2 / 24, titel: 'Titel ' + id, n: 1, projekt: 'alpha', ziel: '/projekte/alpha', ids: ['commit:' + id], ...x });

test('Farbsatz liegt beim Server: 12 Einträge, je drei Farben #rrggbb, keine doppelt', () => {
  const satz = JSON.parse(lies(path.join(REPO, 'server/projekt-farben.json'))).satz;
  assert.equal(satz.length, 12);
  for (const s of satz) assert.ok(s.farbe.length === 3 && s.farbe.every((f) => /^#[0-9a-f]{6}$/i.test(f)), s.name);
  assert.equal(new Set(satz.map((s) => s.farbe.join())).size, 12);
});

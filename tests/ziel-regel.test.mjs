// P4 Ziel-Regel (zielSlug): Das Feld projekt gewinnt vor dem Ort, außer der Ort ist das HQ (das HQ fragt auch zu Projekten
// und braucht die Antwort selbst). Der Ort bleibt Rückfall. Sperren unverändert: gesperrter Ort → null, gesperrter Slug → null.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { neuesHeim, neuesHq, aufraeumen, git, commit, inboxKommando, liesEintrag, WERKZEUG } from './hilfen.mjs';

const I = createRequire(import.meta.url)(WERKZEUG);
let heim; let hq; let reg;
before(() => {
  heim = neuesHeim('ziel');
  hq = neuesHq(heim);
  for (const p of ['projects/alpha', 'projects/beta', 'finanzen/kasse']) {
    fs.mkdirSync(path.join(heim, p), { recursive: true });
    git(path.join(heim, p), ['init', '-q', '-b', 'main']); commit(path.join(heim, p), 'Start');
  }
  reg = JSON.parse(fs.readFileSync(hq.register, 'utf8'));
});
after(() => aufraeumen(heim));
const Z = (e, r = reg) => I.zielSlug(e, r, hq.hq, heim);
const ort = (...t) => path.join(heim, ...t);

test('zielSlug: --projekt hq aus einem Projekt-Ordner weckt das HQ, ein anderes Projekt dieses Projekt', () => {
  assert.equal(Z({ projekt: 'hq', von: { cwd: ort('projects/alpha') } }), 'hq');
  assert.equal(Z({ projekt: 'beta', von: { cwd: ort('projects/alpha') } }), 'beta');
  assert.equal(Z({ projekt: 'alpha', von: { cwd: ort('projects/alpha') } }), 'alpha');
});

test('zielSlug: Ort HQ bleibt HQ (Fragen des HQ zu Projekten), Ort ist Rückfall bei unbekanntem Projekt', () => {
  assert.equal(Z({ projekt: 'alpha', von: { cwd: ort('hq') } }), 'hq');
  assert.equal(Z({ projekt: 'alpha', von: { cwd: ort('hq', 'inbox') } }), 'hq');
  assert.equal(Z({ projekt: 'unbekannt', von: { cwd: ort('projects/alpha') } }), 'alpha');
  assert.equal(Z({ projekt: 'unbekannt', von: { cwd: ort('irgendwo') } }), null);
});

test('zielSlug: Finanz-Sperre unverändert (Ort gesperrt → null, auch mit --projekt hq; gesperrter Slug → null)', () => {
  assert.equal(Z({ projekt: 'hq', von: { cwd: ort('finanzen/kasse') } }), null);
  assert.equal(Z({ projekt: 'alpha', von: { cwd: ort('finanzen/kasse') } }), null);
  assert.equal(Z({ projekt: 'hq', von: { cwd: '~/finanzen/gibt-es-nicht' } }), null);
  const mit = { ...reg, projekte: [...reg.projekte, { slug: 'kasse', repo: '~/finanzen/kasse' }, { slug: 'finanzen', repo: '~/projects/fin' }, { slug: 'trading-x', repo: '~/projects/beta' }] };
  for (const s of ['kasse', 'finanzen', 'trading-x']) assert.equal(Z({ projekt: s, von: { cwd: ort('projects/alpha') } }, mit), null, s);
});

test('cockpit-inbox: Hinweis, wenn --projekt und Ort auseinanderfallen; kein Hinweis, wenn sie passen', () => {
  let r = inboxKommando(heim, ['info', '--agent', 'coder', '--projekt', 'hq', '--titel', 'Bericht an das HQ', '--text', 'ok'], { cwd: ort('projects/alpha') });
  assert.equal(r.code, 0, r.fehler);
  assert.equal(liesEintrag(heim, r.aus).projekt, 'hq');
  assert.match(r.fehler, /Hinweis: .*Reiter „hq“.*nicht den Reiter dieses Ortes \(alpha\)/);
  r = inboxKommando(heim, ['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Stand', '--text', 'ok'], { cwd: ort('projects/alpha') });
  assert.equal(r.code, 0); assert.equal(r.fehler, '');
  r = inboxKommando(heim, ['frage', '--agent', 'hq', '--projekt', 'alpha', '--titel', 'Frage des HQ', '--text', 'ok'], { cwd: ort('hq') });
  assert.equal(r.code, 0); assert.equal(r.fehler, '', 'Ort HQ: Antwort geht ans HQ, kein Hinweis nötig');
});

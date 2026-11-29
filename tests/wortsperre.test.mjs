// P3 Wortsperre der Inbox: Hinweise auf die Sperre selbst (feste Wendungen) gehen durch, echte Finanzthemen bleiben gesperrt.
// Die Fehlermeldung nennt das Feld und einen Hinweis zum Umformulieren, nie das gesperrte Wort.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { neuesHeim, neuesHq, aufraeumen, inboxKommando, WERKZEUG } from './hilfen.mjs';

const { findeSperrwort } = createRequire(import.meta.url)(WERKZEUG);
const WORTE = ['finanzen', 'trading', 'ledger'];
let heim;
before(() => { heim = neuesHeim('wortsperre'); neuesHq(heim); });
after(() => aufraeumen(heim));
const basis = ['--agent', 'coder', '--projekt', 'alpha'];

test('Wortsperre: echte Finanzthemen bleiben gesperrt, auch neben einer erlaubten Wendung', () => {
  for (const t of [
    'Finanzen: Kontostand 5.230 € am 28.11.', 'Depot in den Finanzen +3,2 %', 'Trading heute: 4 Trades, +310 $', 'NQ-Trades im Ledger nachgetragen',
    'FINANZEN Übersicht', 'Finanzen-Kontostand prüfen', 'gesperrte Finanzen-Daten: Depot 12.000', 'Finanz-Sperre steht; Kontostand der Finanzen 800 €',
    'Finanzenübersicht', 'Trading-Journal', 'gesperrte Finanzenliste', 'die gesperrte finanzen2 Datei',
    'gesperrte finanzen.csv', 'gesperrte finanzen_konto', '~/finanzen gesperrt/depot', 'x/gesperrte finanzen',
  ]) assert.ok(findeSperrwort(t, WORTE), t);
});

test('Wortsperre: Hinweise auf die Sperre selbst gehen durch', () => {
  for (const t of [
    'Gesperrter Finanz-Reiter bewusst nicht neu gestartet', 'Finanzen erscheinen in keinem Fall', 'Die Finanz-Sperre gilt weiter.',
    'gesperrte Finanzen bleiben außen vor', 'Die gesperrten Finanzen sind nicht betroffen.', 'Finanzen bleiben gesperrt.', 'Finanzsperre geprüft',
    'Finanz-Sitzung unberührt', '(Finanzen gesperrt)',
  ]) assert.equal(findeSperrwort(t, WORTE), null, t);
  assert.equal(findeSperrwort('ohne Thema', []), null);
});

test('Wortsperre über das Kommando: Meldung nennt das Feld und einen Hinweis, nie das Wort', () => {
  let r = inboxKommando(heim, ['info', ...basis, '--titel', 'Neustart erledigt', '--text', 'Finanzen: Kontostand 5.230 €']);
  assert.equal(r.code, 3);
  assert.match(r.fehler, /Gesperrtes Thema im Feld frage/);
  assert.match(r.fehler, /umformulieren/i);
  assert.ok(!/finanzen|kontostand|5\.230/i.test(r.fehler + r.aus), r.fehler);
  r = inboxKommando(heim, ['info', ...basis, '--titel', 'Trading-Bericht', '--text', 'ok']);
  assert.equal(r.code, 3); assert.match(r.fehler, /Feld titel/); assert.ok(!/trading/i.test(r.fehler), r.fehler);
  r = inboxKommando(heim, ['info', ...basis, '--titel', 'Reiter neu gestartet', '--text', 'Alle Reiter laufen, der gesperrte Finanz-Reiter bewusst nicht. Finanzen erscheinen in keinem Fall.']);
  assert.equal(r.code, 0, r.fehler);
});

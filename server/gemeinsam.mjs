// Brücke zur gemeinsamen Regelquelle (werkzeuge/cockpit-inbox.cjs): Schema, Arten, Prüfung, Geheimnis-Muster, Datei-Regeln, Orte,
// Ziel-Regel (zielSlug, SPERRE_FEST, festGesperrt), Prüfwert echter Aufträge und Antworten (echtHash) und die
// Verbrauchs-Marken der Deploy-Wache (markenOrdner, markeZeit).
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const regeln = require('../werkzeuge/cockpit-inbox.cjs');

export const {
  SCHEMA, ARTEN, MASKE, ENDUNGEN, SPERR_ORDNERNAMEN, SPERR_DATEIMUSTER, MAX_BYTES,
  ausschlussGrund, maskiere, hatGeheimnis, pruefeEintrag, normalisiere, projektVonOrt, orte,
  ID_MUSTER, SPERRE_FEST, festGesperrt, zielSlug, echtHash, kurzTitel, leseRegister, markenOrdner, markeZeit,
} = regeln;

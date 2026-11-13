// Brücke zur gemeinsamen Regelquelle (werkzeuge/cockpit-inbox.cjs): Schema, Prüfung, Geheimnis-Muster, Datei-Regeln.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const regeln = require('../werkzeuge/cockpit-inbox.cjs');

export const {
  SCHEMA, MASKE, ENDUNGEN, SPERR_ORDNERNAMEN, SPERR_DATEIMUSTER, MAX_BYTES,
  ausschlussGrund, maskiere, hatGeheimnis, pruefeEintrag, normalisiere,
} = regeln;

#!/usr/bin/env node
// agentic-os – Kommandos des Cockpit-Dienstes.
//   agentic-os start <mandant>        Dienst starten (hört nur auf 127.0.0.1:<port aus der Konfiguration>)
//   agentic-os einladung <mandant>    Einmal-Link für die Passkey-Einrichtung ausgeben (10 Minuten gültig)
//   agentic-os pruefe <mandant>       Konfiguration prüfen und alle Quellen einmal lesen (nur Zahlen, keine Inhalte)
//   agentic-os passkeys <mandant>     hinterlegte Passkeys auflisten (Name, Datum); --entfernen <kennung>
// Statt <mandant> geht überall --config <datei>. Standardort: ~/.config/agentic-os/<mandant>.json
import { ladeConfig, configPfad, ConfigFehler } from './config.mjs';
import { erstelleZustand } from './zustand.mjs';
import { erzeugeEinladung, GUELTIG_MS } from './auth/einladung.mjs';

const HILFE = `agentic-os start|einladung|pruefe|passkeys <mandant>   (oder --config <datei>)`;

function leseAufruf(argv) {
  const [befehl, ...rest] = argv;
  const i = rest.indexOf('--config');
  const datei = i >= 0 ? rest[i + 1] : rest[0] && !rest[0].startsWith('--') ? configPfad(rest[0]) : null;
  const e = rest.indexOf('--entfernen');
  return { befehl, datei, entfernen: e >= 0 ? rest[e + 1] : null };
}

async function haupt(argv) {
  const { befehl, datei, entfernen } = leseAufruf(argv);
  if (!befehl || !datei || befehl === 'hilfe') { process.stderr.write(HILFE + '\n'); return befehl === 'hilfe' ? 0 : 2; }
  const config = ladeConfig(datei);

  if (befehl === 'start') {
    const { erstelleApp } = await import('./http/server.mjs');
    const app = erstelleApp(config);
    await app.lausche();
    const ende = async () => { await app.schliesse(); process.exit(0); };
    process.on('SIGTERM', ende); process.on('SIGINT', ende);
    app.index.hole().catch(() => {});
    return null; // läuft weiter
  }
  if (befehl === 'einladung') {
    const e = erzeugeEinladung(erstelleZustand(config.zustand));
    process.stdout.write([
      `Einmal-Link für „${config.anzeige_name}“ (gültig ${GUELTIG_MS / 60000} Minuten, nur einmal verwendbar):`,
      '', `  ${config.auth.origin}/einladung#t=${e.token}`, '',
      `${config.auth.quelle === 'cloudflare-access' ? 'Über Cloudflare Access' : 'Im Tailnet'} öffnen und den Passkey anlegen. Direkt danach einen zweiten Passkey als Ersatz anlegen.`,
      'Diesen Link nicht weitergeben und nicht in einen Chat kopieren.', '',
    ].join('\n'));
    return 0;
  }
  if (befehl === 'passkeys') {
    const { erstellePasskeys } = await import('./auth/passkey.mjs');
    const p = erstellePasskeys({ config, zustand: erstelleZustand(config.zustand) });
    if (entfernen) {
      const ziel = p.liste().filter((s) => s.kennung === entfernen);
      if (ziel.length !== 1) { process.stderr.write('Kennung nicht gefunden.\n'); return 1; }
      const voll = erstelleZustand(config.zustand).lies('passkeys', { schluessel: [] }).schluessel.find((s) => s.id.slice(0, 8) === entfernen);
      p.entferne(voll.id);
      process.stdout.write(`Entfernt: ${ziel[0].name}. Sitzungen, die mit diesem Passkey entstanden sind, enden mit der nächsten Anfrage.\n`);
      return 0;
    }
    const l = p.liste();
    process.stdout.write(l.length ? l.map((s) => `${s.kennung}  ${s.name}  angelegt ${s.erstellt.slice(0, 10)}  zuletzt ${s.zuletzt ? s.zuletzt.slice(0, 10) : '–'}`).join('\n') + '\n' : 'Noch kein Passkey hinterlegt.\n');
    return 0;
  }
  if (befehl === 'pruefe') {
    const { erstellePfadWaechter } = await import('./sicherheit/pfade.mjs');
    const { erstelleTextFilter } = await import('./sicherheit/text.mjs');
    const { erstelleIndex } = await import('./index.mjs');
    const { erstelleProtokoll } = await import('./protokoll.mjs');
    const text = erstelleTextFilter(config);
    const index = erstelleIndex({ config, pfade: erstellePfadWaechter(config), text, zustand: erstelleZustand(config.zustand), log: erstelleProtokoll(config.mandant, process.stdout, true) });
    const s = await index.scanne();
    const z = [`Konfiguration ok: Mandant ${config.mandant}, Port ${config.port} (nur 127.0.0.1), Adresse ${config.auth.origin}, Identität ${config.auth.quelle}`, `Scan in ${s.dauer_ms} ms:`];
    for (const q of s.quellen) z.push(`  ${q.ok ? 'ok     ' : 'AUSFALL'} ${q.label.padEnd(18)} ${q.detail}${q.hinweis ? ' · ' + q.hinweis : ''}`);
    z.push(`Projekte ${s.register.projekte.length} · Inbox ${s.inbox.length} (fehlerhaft ${s.fehler.length}) · Artefakte ${s.artefakte.length} · Dateien ${s.dateien.size} · Skills ${s.skills.length} · im Orbit ${s.orbit.objekte.length} · Suchindex ${s.suchIndex.length}`);
    z.push(`Ausgeblendet: ${text.zaehler.geheimnis} Geheimnis-Muster, ${text.zaehler.sperrwort} gesperrte Themen`);
    process.stdout.write(z.join('\n') + '\n');
    return s.quellen.every((q) => q.ok) ? 0 : 1;
  }
  process.stderr.write(HILFE + '\n');
  return 2;
}

haupt(process.argv.slice(2)).then((code) => { if (code !== null) process.exitCode = code; }).catch((err) => {
  process.stderr.write(err instanceof ConfigFehler ? `agentic-os: ${err.message}\n` : `agentic-os: Fehler (${err && (err.code || err.name)})\n`);
  process.exitCode = 1;
});

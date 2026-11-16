# Agentic OS – Cockpit

Weboberfläche über ein Agenten-Setup: was wartet auf eine Antwort, was haben die Agenten erzeugt, wie stehen die Projekte, welche Skills sind neu. Phase 1 zeigt nur an; Phase 2 lässt im Cockpit arbeiten (antworten, Aufgaben anstoßen, Einmal-Tickets freigeben), nur auf der Tailscale-Instanz. Ohne Geheimnisse, ohne Finanzen. Eine Instanz je Mandant.

Grundlage: `~/research/2026-11-12_agentic-os-cockpit/PLAN.md` (Abschnitte 1, 3.2 bis 3.8, 7.2, 7.3) und der Entwurf D1d in `design-v4/`.
Stand: Fundament (13.11.2026) und Orbit (D1g, `design-v7/`) auf dem Zweig `feat/orbit`: 2D sofort, 3D nachgeladen (`docs/orbit-schnittstelle.md` Abschnitt 5, Belege in `docs/belege/orbit/`). Dazu der Feinschliff D1i (`design-v9/`, 14.11.2026): beide Stimmungen freigegeben, Körper in Agentenfarbe, Liquid Glass für alle Menüs (Belege und Abnahmeliste in `docs/belege/orbit-d1i/`). Umbau D1j (`design-v10/`, 15.11.2026, Zweig `feat/hq-mitte`): HQ in der Mitte, Projekte statt Agenten im Orbit (Belege, Messwerte und Abnahmeliste in `docs/belege/hq-mitte/`, Release-Schritt in `docs/inbetriebnahme.md`). Phase 2 „Im Cockpit arbeiten“ (D1k, `design-v11/`, 16.11.2026, Zweig `feat/phase2-antworten`): Antworten, Aufträge mit Bote, Einmal-Ticket mit Passkey und Deploy-Wache (Belege, Sicherheitsgrenzen und Restrisiken in `docs/belege/phase2/`, Release-Schritt nur beschrieben in `docs/inbetriebnahme.md`; die Spracheingabe folgt). Nichts ist veröffentlicht, kein Dienst läuft.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `werkzeuge/` | Paket K: Kommando `cockpit-inbox` (zugleich Regelquelle für Schema, Datei-Regeln und Geheimnis-Muster), Hooks, vorbereitete Claude-Dateien, Installer |
| `server/` | Dienst (Node, ohne Framework): Konfiguration, Quellen (Git, Dateien, Hindsight, Skills, Inbox), Index, Suche, Gedächtnis-Aufruf, Anmeldung, HTTP |
| `web/` | Oberfläche (React, TypeScript, Vite). Gebaut nach `web/dist`, vom Dienst ausgeliefert |
| `config/` | Beispiel-Konfiguration. Die echte liegt unter `~/.config/agentic-os/<mandant>.json` (Rechte 600) |
| `systemd/` | Vorlage `agentic-os@.service` (User-Dienst) |
| `tests/` | `node --test`, mit Test-Home samt Angriffs-Dateien |
| `docs/` | Abnahme, Inbetriebnahme, Orbit-Schnittstelle, Belege (Screenshots) |
| `design*/` | Entwürfe des Designers (nicht versioniert) |

## Befehle

```sh
npm ci --ignore-scripts && npm --prefix web ci --ignore-scripts     # Abhängigkeiten (Server: 2, Oberfläche: 4 plus Bauwerkzeug)
npm run build                     # Oberfläche prüfen (TypeScript) und nach web/dist bauen
npm test                          # alle Tests
node server/cli.mjs pruefe <mandant>      # Konfiguration prüfen, alle Quellen einmal lesen, nur Zahlen ausgeben
node server/cli.mjs einladung <mandant>   # Einmal-Link für den ersten Passkey (10 Minuten)
node server/cli.mjs passkeys <mandant>    # hinterlegte Passkeys (Name, Datum)
node server/cli.mjs start <mandant>       # Dienst im Vordergrund (nur 127.0.0.1)
node tests/abnahme-echt.mjs <mandant>     # Abnahme mit echten Daten, ohne Dienst und ohne Spuren
node tests/vorschau.mjs                   # Oberfläche mit Testdaten ansehen (lokal, endet von selbst)
```

Weiter: `docs/inbetriebnahme.md` (was vor dem ersten Start zu tun ist), `docs/abnahme-fundament.md` (Belege), `docs/orbit-schnittstelle.md`.

## Regeln im Code

- Kein fester Pfad und kein Name im Code. Alles Mandantenabhängige steht in der Konfiguration.
- Der Dienst hört nur auf 127.0.0.1. Selbst schreiben darf er allein in seinen Zustandsordner; die Inbox ändert er nur über das Kommando `cockpit-inbox` (Schema, Geheimnis-Muster, Wortsperre, Versionsprüfung und Sperre gelten wie für Agenten).
- Schreibwege (Antwort, Auftrag, Erneut anstoßen, Ticket, später Sprache) gibt es nur auf der Instanz mit `schreiben.aktiv` und Identitätsquelle Tailscale; mit Cloudflare Access ist Schreiben ein Konfigurationsfehler und wird zur Laufzeit zusätzlich abgewiesen. Jede schreibende Anfrage braucht Passkey-Sitzung, passende Herkunft und JSON und zählt gegen 20 je Minute.
- Jede `/api`-Adresse verlangt eine Passkey-Sitzung. Dateien gibt es nur über Kennungen aus dem Index.
- Was angezeigt wird, läuft durch den Text-Filter (Geheimnis-Muster, gesperrte Themen).
- Fällt eine Quelle aus, bleibt der Rest stehen und die Quelle trägt einen Hinweis.
- Kindprozesse nur über das Tor `server/kind.mjs` (ohne Shell, eigene Umgebung, Zeitlimit): `git` mit lesenden Befehlen, `cockpit-inbox`, der Bote (`claude -p` mit genau ListAgents und SendMessage, Ziel über den Hook `werkzeuge/bote-ziel.cjs`, nie die Finanz-Sitzung) und ab der Spracheingabe ffmpeg und Whisper.
- Freigaben für Push, Merge und Deploy entscheidet allein die Deploy-Wache (`werkzeuge/hooks/deploy-wache.cjs` mit `werkzeuge/ticket.cjs`): Einmal-Ticket mit Passkey-Unterschrift, 30 Minuten ab der Freigabe, genau einmal. Fehler führen nie zu `allow`.

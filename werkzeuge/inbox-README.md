# Inbox: offene Fragen, Freigaben und Infos

Hier liegt je offener Frage eine JSON-Datei. Das Cockpit liest diesen Ordner und zeigt, was auf eine Antwort wartet.
Agenten schreiben die Dateien nie von Hand, sondern über das Kommando `~/hq/tools/cockpit-inbox`.

## Anlegen

```
cockpit-inbox frage    --agent designer --projekt beispielshop --titel "Farbwahl Kalender: A oder B?" \
    --text "Kurzer Text, Markdown ohne HTML." --option a="Variante A (dunkel)" --option b="Variante B (hell)" \
    --empfehlung a --grund "Passt besser zur Marke." --anhang ~/projects/Beispielshop/design/d2/kalender-a-390.png
cockpit-inbox freigabe --agent coder --projekt beispieltouren --titel "Startseite freigeben?" --text "…" --dringend --frist 2026-11-14T18:00
cockpit-inbox info     --agent hq --projekt hq --titel "Live-Check fehlgeschlagen" --text "…"
```

Das Kommando gibt die Kennung aus, z. B. `20261112-160503_beispielshop_farbwahl-kalender-a-oder-b`. So heißt auch die Datei.

- `frage`: inhaltliche Rückfrage. `freigabe`: ein Ergebnis soll abgenommen werden. `info`: nur zur Kenntnis.
- Titel höchstens 80 Zeichen, Text höchstens 2.000. Bis zu 8 Optionen, bis zu 10 Anhänge.
- `--projekt` ist ein Slug aus `~/hq/cockpit/projekte.json` oder `hq`.
- Anhänge nur aus den freigegebenen Ordnern (Artefakt-Ordner der Projekte, Research-Ordner, weitere Ordner im Register).

## Weiterführen

```
cockpit-inbox antwort  <id> --text "Variante A" --option a --kanal app    # was Tristan im Chat geantwortet hat
cockpit-inbox erledigt <id> --notiz "umgesetzt in Commit abc123"          # Sache ist umgesetzt
cockpit-inbox zurueck  <id> --grund "hat sich erledigt"                   # Frage ist hinfällig
cockpit-inbox offen --projekt beispielshop                                   # vor der Arbeit an einem Projekt
cockpit-inbox pruefen                                                     # alle Dateien gegen das Schema
cockpit-inbox archivieren                                                 # Erledigtes älter als 30 Tage → archiv/JJJJ-MM/
```

Status: `offen` → `beantwortet` (Antwort liegt vor, noch nicht umgesetzt) → `erledigt`. Außerdem `zurueckgezogen`.
Es wird nichts gelöscht.

## Aufträge, Ergebnisse und Einmal-Tickets (Phase 2)

| Befehl | Wer ruft auf | Wirkung |
|---|---|---|
| `auftrag --projekt <slug\|hq> --text "…" --agent <name>` | Agent | Neuer Eintrag der Art `auftrag`, `quelle: agent`. Titel = Text, auf 80 Zeichen an der Wortgrenze gekürzt („…“). |
| `auftrag --projekt <slug\|hq> --text "…" --quelle cockpit` | nur der Cockpit-Server | Auftrag des Nutzers: `quelle: cockpit`, Absender = `nutzer` aus dem Register, ohne Ort. |
| `frage\|info\|freigabe … --bezug <auftrag-id>` | Agent | Ergebnis zu einem Auftrag desselben Projekts (sonst Rückgabewert 1). Danach ist der Auftrag `erledigt` mit Notiz `Ergebnis: <id>`. |
| `freigabe … --ticket push\|merge\|deploy --befehl "<befehl>" [--angabe "Commit=abc123"]…` | Agent | Freigabe mit Einmal-Ticket für genau diesen einfachen Befehl. Verkettung, Umleitung, Variablen oder eine unpassende Aktion → Rückgabewert 3 („Ticket-Befehl nicht erlaubt“). Führt der Befehl eine Datei aus (`./scripts/deploy.sh`, `node x.mjs`), steht ihr sha256 im Ticket. Bis zu 6 Angaben; `Commit` wird in fester Breite gezeigt. |
| `antwort <id> [--text "…"] [--option a] --kanal app\|cockpit` | Agent (`app`), Server (`cockpit`) | Nur mit Option: Text = Beschriftung der Option. Nur aus Status `offen` (sonst 4): Eine Antwort lässt sich über keinen Kanal überschreiben. Aufträge und Tickets nehmen keine Antwort an (2). |
| `ticket-freigabe <id> --ausgestellt <iso> --freigegeben <iso>` | nur der Cockpit-Server | Passkey-Unterschrift als JSON auf stdin (höchstens 8 KB). Gilt 30 Minuten ab der Freigabe; die Freigabe muss innerhalb von 2 Minuten nach der Ausstellung liegen (sonst 1). |
| `ticket-ablehnung <id> [--grund "…"]` | nur der Cockpit-Server | Ticket abgelehnt, Antwort „Abgelehnt: <grund>“ bzw. „Abgelehnt.“ |
| `ticket-zurueck <id>` | nur der Cockpit-Server | Freigegebenes, unbenutztes Ticket zurückziehen (sonst 1). |

Ein Ticket gilt genau einmal: Die Deploy-Wache markiert es nach dem Gebrauch als `verbraucht`. Die Ticket-Regeln stehen in
`ticket.cjs` neben dem Werkzeug; beide Dateien gehören zusammen.

## Was nie hineingehört

Passwörter, Tokens, Keys, Finanzdaten, Personendaten von Endkunden. Das Kommando erkennt typische Muster
und bricht mit Rückgabewert 3 ab. Sitzungen aus einem gesperrten Ordner (Feld `sperr_ordner` im Register)
können weder Einträge anlegen noch lesen.

## Technik

- Format: `SCHEMA.json` in diesem Ordner (Version `cockpit.inbox/1`). `cockpit-inbox schema` gibt dasselbe aus.
- Eine Kennung wird nie neu vergeben: Gibt es sie schon in der Inbox, bekommt der neue Eintrag einen Zähler (`…-2`); steht sie im Archiv, lehnt das Kommando mit Rückgabewert 3 ab.
- Geschrieben wird atomar (temporäre Datei, dann umbenennen). `version` zählt bei jeder Änderung um 1 hoch.
  Wer schreibt, prüft vorher die Version. Bei einem Konflikt endet das Kommando mit Rückgabewert 4.
- `von.session_id` und `von.rc_session` kommen aus `CLAUDE_CODE_SESSION_ID` und `CLAUDE_CODE_BRIDGE_SESSION_ID`.
- Ungültige Dateien zeigt das Cockpit als „fehlerhafter Eintrag“. Sie werden nie stillschweigend weggelassen.
- Rückgabewerte: 0 ok · 1 Prüfung fehlgeschlagen · 2 falscher Aufruf · 3 abgelehnt (Geheimnis, gesperrtes Thema, Ticket-Befehl, Kennung im Archiv) · 4 Versionskonflikt oder schon beantwortet.
- Quelle und Tests: `~/projects/agentic-os/werkzeuge/` und `tests/`.

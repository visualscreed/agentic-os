# Vorbereitet für Claude Code – noch NICHT aktiv

Stand: 13.11.2026 · Coder · Quelle der Dateien: ~/projects/agentic-os/werkzeuge/ (dort liegen auch die Tests).
Nichts aus diesem Ordner wirkt, solange es nicht nach ~/.claude bzw. in die Projekt-Einstellungen übernommen ist.
Das Aktivieren gehört zum Umzug (Paket B1), nach Tristans Anmeldung in Claude Code.

## Was hier liegt

| Datei | Ziel beim Aktivieren |
|---|---|
| CLAUDE.md.abschnitt.md | als Abschnitt in ~/.claude/CLAUDE.md |
| settings.fragment.json | in ~/.claude/settings.json einfügen (allow-Regel, Deploy-Wache und drei Hooks; entfernt die sieben festen ask-Regeln für Push, Merge, Deploy, FTP und Netlify) |
| finanz-sitzung.settings.fragment.json | in die settings.json des Finanz-Projekts einfügen (deny für das Kommando) |
| hooks/deploy-wache.cjs | nach ~/hq/tools/hooks/ (PreToolUse „Bash“): einziger Hook, der über Push, Merge und Deploy entscheidet |
| hooks/inbox-frage.cjs | nach ~/hq/tools/hooks/ (PreToolUse und PostToolUse „AskUserQuestion“) |
| hooks/skill-autocommit.cjs | nach ~/hq/tools/hooks/ (PostToolUse „Write|Edit“) |
| librarian-stand-vorlage.md | Text für Subagent librarian und Skill memory-filing |
| settings-einfuegen.cjs | Hilfsskript: fügt ein Fragment in eine settings.json ein (Standard: nur anzeigen) |

## Deploy-Wache und Einmal-Ticket (Phase 2)

Die Wache, ihre Dienst-Datei und das Entfernen der festen ask-Regeln gehören zum Release-Schritt in
`docs/inbetriebnahme.md` des Projekts (Aufgabe 13). Dort steht die Reihenfolge; hier wird nichts davon ausgeführt.
Kurz: `node werkzeuge/installieren.cjs --hq ~/hq --hooks --dienst-zustand <Zustandsordner des Cockpit-Dienstes>`,
danach `settings-einfuegen.cjs` erst ohne, dann mit `--schreiben`. Meldet das Skript einen weiteren Hook für Bash neben
der Wache, bricht es ab (Ausgang 1, nichts geschrieben): Ein „ask“ eines zweiten Hooks schlägt das „allow“ der Wache.

## Schritte (in dieser Reihenfolge)

1. Hooks an ihren Ort kopieren:
   `mkdir -p ~/hq/tools/hooks && cp ~/hq/vorbereitet/claude/hooks/*.cjs ~/hq/tools/hooks/ && chmod 700 ~/hq/tools/hooks/*.cjs`
2. Abschnitt aus CLAUDE.md.abschnitt.md in ~/.claude/CLAUDE.md übernehmen.
3. Einstellungen ansehen, dann einfügen:
   `node ~/hq/vorbereitet/claude/settings-einfuegen.cjs --ziel ~/.claude/settings.json --fragment ~/hq/vorbereitet/claude/settings.fragment.json`
   zeigt nur, was dazukäme. Mit `--schreiben` wird eingefügt; vorher entsteht eine Sicherung `settings.json.bak-<Zeit>`.
   Vorhandene Regeln und Hooks bleiben erhalten, doppelte Einträge entstehen nicht.
4. Finanz-Projekt: dasselbe Skript mit `--ziel <settings.json des Finanz-Projekts> --fragment …/finanz-sitzung.settings.fragment.json`.
   Das macht der Hauptagent oder Tristan. Der Coder fasst den Finanz-Ordner nicht an.
5. Skill- und Subagent-Git: ~/.claude/skills und ~/.claude/agents sind schon leere Git-Repos (ohne Remote).
   Nach dem Einspielen der Skills und Subagents einmal:
   `git -C ~/.claude/skills add -A && git -C ~/.claude/skills commit -m "Stand nach Umzug"` (ebenso für agents).
6. Librarian: Text aus librarian-stand-vorlage.md in den Subagent und den Skill übernehmen.
7. Tages-Check: in ~/hq/tools/daily-check.sh die Zeile `~/hq/tools/daily-check-cockpit.sh` ergänzen.

## Prüfen nach dem Aktivieren (K2 bis K4 aus dem Plan)

- K2: Ein echter Auftrag mit Rückfrage erzeugt eine Datei in ~/hq/inbox mit gefüllter `von.session_id`.
- K3: Der Librarian legt `stand:beispielshop` an; `GET …/banks/hermes/documents/stand:beispielshop` liefert 200.
- K4: Eine Skill-Änderung über Write oder Edit erzeugt einen Commit in ~/.claude/skills (`git -C ~/.claude/skills log -1`).
- Protokoll der Hooks: ~/.local/state/agentic-os/hooks.log. Dort steht auch die Form von `tool_response`
  des Werkzeugs AskUserQuestion (nur Feldnamen und Typen, keine Inhalte). Das ist im Plan als ungeprüft markiert.

## Bekannte Grenzen

- Änderungen per Bash (z. B. `cp`) erfasst der Auto-Commit-Hook nicht. Das Cockpit erkennt sie über Prüfwerte.
- Der Hook für AskUserQuestion gibt keine Entscheidung zurück. Die Frage erscheint wie gewohnt in der App.
- Hook-Fehler brechen nie einen Agenten ab. Sie stehen nur im Protokoll.

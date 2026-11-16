# Vorbereitet für Claude Code – noch NICHT aktiv

Stand: 13.11.2026, abgeglichen mit Phase 2 am 16.11.2026 · Quelle der Dateien: ~/projects/agentic-os/werkzeuge/ (dort liegen auch die Tests).
Nichts aus diesem Ordner wirkt, solange es nicht nach ~/.claude bzw. in die Projekt-Einstellungen übernommen ist.
Das Aktivieren gehört zum Umzug (Paket B1), nach Tristans Anmeldung in Claude Code.

## Was hier liegt

| Datei | Ziel beim Aktivieren |
|---|---|
| CLAUDE.md.abschnitt.md | als Abschnitt in ~/.claude/CLAUDE.md |
| settings.fragment.json | in ~/.claude/settings.json einfügen (allow-Regel, Deploy-Wache, Hooks für inbox-frage, skill-autocommit und inbox-kontext; entfernt die zwölf festen ask-Regeln für Push, Merge, Deploy, FTP und Netlify) – nur über `docs/inbetriebnahme.md`, Release Phase 2, Schritt 5 |
| finanz-sitzung.settings.fragment.json | in die settings.json des Finanz-Projekts einfügen (deny für das Kommando) |
| hooks/deploy-wache.cjs | nach ~/hq/tools/hooks/ (PreToolUse „Bash“): einziger Hook, der über Push, Merge und Deploy entscheidet; braucht `ticket.cjs`, `befehl-erkennung.cjs` und `cockpit-inbox.cjs` in ~/hq/tools/ |
| hooks/inbox-frage.cjs | nach ~/hq/tools/hooks/ (PreToolUse und PostToolUse „AskUserQuestion“) |
| hooks/inbox-kontext.cjs | nach ~/hq/tools/hooks/ (SessionStart und UserPromptSubmit): blendet Antworten, Aufträge und Tickets aus dem Cockpit ein |
| hooks/skill-autocommit.cjs | nach ~/hq/tools/hooks/ (PostToolUse „Write|Edit“) |
| librarian-stand-vorlage.md | Text für Subagent librarian und Skill memory-filing |
| settings-einfuegen.cjs | Hilfsskript: fügt ein Fragment in eine settings.json ein (Standard: nur anzeigen) |

## Hooks, Deploy-Wache, Dienst-Datei und ask-Regeln: nur über `docs/inbetriebnahme.md`

Seit Phase 2 gilt dafür allein der Abschnitt „Release Phase 2 (nur mit Freigabe)“ in `docs/inbetriebnahme.md` des Projekts.
Dort stehen Reihenfolge, Proben und Rückweg; hier wird nichts davon ausgeführt. Kurz:

1. `node werkzeuge/installieren.cjs --hq ~/hq` (Werkzeug, `ticket.cjs`, `befehl-erkennung.cjs`, Schema, Vorlagen),
2. `node werkzeuge/installieren.cjs --hq ~/hq --hooks --dienst-zustand <Zustandsordner des Cockpit-Dienstes>` (alle Hooks samt
   Wache und `cockpit-dienst.json`),
3. Probe „Wache fällt aus“,
4. erst danach `settings-einfuegen.cjs` (erst ohne, dann mit `--schreiben`).

Hooks nie von Hand kopieren: Ohne `ticket.cjs` und `befehl-erkennung.cjs` neben der Wache fragt sie bei jedem Bash-Befehl nach.
Meldet `settings-einfuegen.cjs` einen weiteren Hook für Bash neben der Wache, eine übrige ask-Regel für Push, Merge oder Deploy
oder ein breites Muster (z. B. `Bash(git *)`, `Bash(sh -c *)`, `Bash(npm run *)`), bricht es ab (Ausgang 1, nichts geschrieben).

## Übrige Schritte (in dieser Reihenfolge)

1. *(ersetzt durch `docs/inbetriebnahme.md`, Release Phase 2, Schritt 2: Hooks mit dem Installer, nicht von Hand kopieren)*
2. Abschnitt aus CLAUDE.md.abschnitt.md in ~/.claude/CLAUDE.md übernehmen.
3. *(ersetzt durch `docs/inbetriebnahme.md`, Release Phase 2, Schritt 5: Einstellungen mit `settings-einfuegen.cjs`, erst nach der Probe „Wache fällt aus“)*
4. Finanz-Projekt: dasselbe Skript mit `--ziel <settings.json des Finanz-Projekts> --fragment …/finanz-sitzung.settings.fragment.json`.
   Das macht der Hauptagent oder Tristan. Die Umsetzung fasst den Finanz-Ordner nicht an.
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
- Hook-Fehler brechen nie einen Agenten ab. Sie stehen nur im Protokoll. Ausnahme: Die Deploy-Wache fragt bei jedem eigenen
  Fehler nach (`ask`), statt zu schweigen.

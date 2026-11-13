## Offene Fragen und Freigaben (Cockpit-Inbox)
- Brauchst du von Tristan eine Entscheidung, eine Abnahme oder Infos, die du nicht selbst klären kannst,
  lege IMMER einen Inbox-Eintrag an: ~/hq/tools/cockpit-inbox frage|freigabe|info --agent <dein-name> --projekt <slug> ...
  Stell die Frage zusätzlich wie gewohnt im Chat. Ein Eintrag je Frage, Titel max. 80 Zeichen,
  Optionen + Empfehlung mit Grund, wenn es Varianten gibt. Anhänge nur als Pfad zu Dateien im Projekt.
- Antwortet Tristan im Chat, trag die Antwort sofort ein: cockpit-inbox antwort <id> --kanal app ...
  Ist die Sache umgesetzt: cockpit-inbox erledigt <id>. Ist die Frage hinfällig: cockpit-inbox zurueck <id>.
- Vor jeder Arbeit an einem Projekt: cockpit-inbox offen --projekt <slug> prüfen und Antworten mit Status
  "beantwortet" zuerst umsetzen.
- Nie in einen Inbox-Eintrag: Passwörter, Tokens, Keys, Finanzdaten, Personendaten von Endkunden.
- Neues Projekt begonnen? Eintrag in ~/hq/cockpit/projekte.json ergänzen (slug, name, repo, status).
- Artefakte gehören in design/ (Entwürfe, Screenshots, PDFs) bzw. ~/research/JJJJ-MM-TT_slug/ (Berichte).
  Optional ARTEFAKT.md mit Titel + 1–3 Sätzen in den Ordner legen.

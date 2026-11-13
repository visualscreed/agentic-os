# Stand-Dokument je Projekt (für Subagent „librarian“ und Skill „memory-filing“)

Diesen Abschnitt in den Prompt des Subagents librarian und in den Skill memory-filing übernehmen.

Nach jedem Projektschritt mit neuem Stand: das Dokument `stand:<slug>` in der Bank `hermes` nach dieser
Vorlage schreiben, mit `document_id = stand:<slug>` und `update_mode = replace` (ein Dokument je Projekt,
wird ersetzt, nicht angehängt). Der Slug steht in ~/hq/cockpit/projekte.json (Feld `hindsight_stand`).

```
[IST-STAND] <Projekt> – Stand TT.MM.JJJJ
Stand: <1–3 Sätze>
Nächster Schritt: <1 Satz, wer>
Wartet auf: <Tristan/Kunde/niemand – was>
Zuletzt entschieden: <Datum – Satz>
Live/Vorschau: <URL oder „–“>
```

Regeln:
- Jede Zeile beginnt genau mit dem Feldnamen und einem Doppelpunkt. Das Cockpit liest die Felder zeilenweise.
- Keine Passwörter, Tokens, Keys, Finanzdaten, Personendaten von Endkunden.
- Das Cockpit zeigt den Text und sein Alter. Älter als 7 Tage erscheint als „Stand veraltet“.
- Fehlt das Dokument, zeigt das Cockpit „Kein Stand hinterlegt“.

# Orbit-Bühne: Schnittstelle

Stand: 25.11.2026 (D1j: HQ in der Mitte, Projekte im Orbit, `design-v10/SPEC.md`; Release 0.5.0 „in Arbeit“, D1l, `design-v12/SPEC.md`, Abschnitt 6 unten). Gilt für das Fundament (Server C1 und Oberflächen-Gerüst) und den eingebauten Orbit (D1g, Feinschliff D1i, Umbau D1j; siehe Abschnitt 5 unten).
Zweck: Der 2D- bzw. 3D-Orbit hängt an einer Stelle, ohne dass Server, Datenschicht oder die übrigen Ansichten davon wissen. Dieses Dokument legt fest, welche Daten die Bühne bekommt, was sie melden darf und was sie nicht tun darf.

Maßgeblich im Code:

| Datei | Inhalt |
|---|---|
| `web/src/orbit/schnittstelle.ts` | Typen `OrbitProps`, `OrbitDaten`, `OrbitZustand`, `OrbitAktionen` (verbindlich) |
| `web/src/orbit/buehne.ts` | Einhängepunkt: exportiert `OrbitBuehne`. Eingehängt ist `OrbitStage` (2D sofort, 3D nachgeladen) |
| `web/src/orbit/OrbitSlot.tsx` | Slot auf „Heute“: baut die Props, fängt Fehler der Bühne ab |
| `web/src/orbit/OrbitPlatzhalter.tsx` | Platzhalter: Rückfall im Slot, falls die Bühne beim Rendern einen Fehler wirft (Zahl am HQ, Projekte mit Zustand, ohne Bewegung) |
| `web/src/components/OrbitListe.tsx` | Liste „Im Orbit“: die zugängliche Entsprechung der Bühne, zugleich Legende und Art-Filter |
| `server/orbit.mjs` | Erzeugt die Objekte (Bündeln, Grenzen, Verteilung je Projekt mit `rang`) |
| `server/projekte.mjs` | Teilnehmer, Platz, Farbe, Zeichen und Lage je Projekt (`ProjektLage`) |

## 1. Einhängen

Eine Bühne ist eine React-Komponente mit den Props `OrbitProps`. Eingehängt wird sie an genau einer Stelle:

```ts
// web/src/orbit/buehne.ts
export { OrbitBuehne } from './MeineBuehne';
```

Für eine schwere Bühne (three.js) gilt die Regel aus D1d: nicht ins Haupt-Bündel. `MeineBuehne` zeigt dann sofort die leichte Fassung (2D oder Platzhalter) und lädt die Szene mit `import()` nach, sobald die Seite steht. Der Slot braucht dafür keine Änderung.

Der Slot (`OrbitSlot`) liegt in `<div class="o3wrap">` innerhalb von `<section class="buehne">` auf „Heute“. Die Maße kommen aus `v4.css` (Handy: 100 svh, klebt oben; ab 900 px: ganzer Bildschirm). Über der Bühne liegen Kopf, Leiste, Suche und die Glas-Ebenen. Das freie Rechteck für die Szene steht in `design-v4/SPEC.md`, Abschnitte 5 und 6.

Wirft die Bühne beim Rendern einen Fehler, zeigt der Slot den Platzhalter. Die Seite fällt nie aus.

## 2. Props

```ts
interface OrbitProps { daten: OrbitDaten; zustand: OrbitZustand; aktionen: OrbitAktionen }
```

### 2.1 `daten` (vom Server, nur lesen)

Seit D1j (HQ in der Mitte, Projekte im Orbit) kreisen Projekte statt Agenten; Agenten bleiben nur als Urheber-Marke an den Objekten.

| Feld | Typ | Bedeutung |
|---|---|---|
| `projekte` | `ProjektLage[]` | Projekte im Orbit (nur sichtbare Teilnehmer, siehe unten) in Register-Reihenfolge, mit Platz, Farbe, Zeichen und Zahlen. Ersetzt `agenten` |
| `objekte` | `OrbitObjekt[]` | Objekte der letzten `tage` Tage, gebündelt, je Gruppe verteilt und mit Rang (Budget 60), neueste zuerst |
| `tage` | `number` | Fenster des Orbits (heute 7) |
| `wartet` | `number` | Zahl am HQ: alle offenen Fragen und Freigaben (auch an `projekt: hq` und an Projekten, die nicht kreisen). Infos zählen nicht |
| `ueberfaellig` | `number` | Davon mit abgelaufener Frist |
| `lage` | `'ruhig' \| 'wartet' \| 'dringend'` | Farbe des HQ: nichts offen, etwas offen, etwas überfällig |
| `live` | `boolean` | `false`: Zustände stammen nur aus den fünf Quellen (siehe 4); „in Arbeit“ kommt seit 0.5.0 getrennt über `hq` und `ProjektLage.laeuft` |
| `hq` | `HqLauf` | 0.5.0 (D1l): `{ laeuft, laeufe? }` des HQ selbst (Reiter `rc-hq` beschäftigt oder offene Laufmarke mit `projekt: 'hq'`). `laeufe` nur auf der schreibenden Instanz (Abschnitt 6) |
| `inArbeit` | `number` | 0.5.0 (D1l, L5): Zahl hinter „alles ruhig │ N in Arbeit“ = laufende Projekte im Orbit plus das HQ, wenn es selbst arbeitet (`inArbeitZahl`). Zählt nie in `wartet` |

`ProjektLage` (Server: `server/projekte.mjs`; Typ in `web/src/api/typen.ts`):

| Feld | Typ | Bedeutung |
|---|---|---|
| `slug` | `string` | Kennung aus dem Register; Abgleich von Körpern, Fokus und Blatt läuft nur über sie |
| `name` | `string` | Voller Name aus dem Register. Etiketten zeigen den Kurznamen ohne Klammerzusatz (`kurzName`) |
| `status` | `'aktiv' \| 'pausiert' \| 'abgeschlossen'` | Status aus dem Register |
| `platz` | `{ index, bahn, winkel }` | `index` = Position unter den Teilnehmern (Register-Reihenfolge), `bahn` 0 = innen (ab 11 Teilnehmern 1 = außen), `winkel` in Grad (−90 = oben). Rechnet der Server mit `platz(i, n)` |
| `farbe` | `[dunkel, hell, Körper]` | Drei `#rrggbb`: aus dem Register (geprüft wie `agenten[].farbe`), sonst `server/projekt-farben.json` nach `platz.index`. Eigene Farben vorher mit `werkzeuge/farbsatz.py` prüfen |
| `zeichen` | `string` | Ein oder zwei Zeichen auf Kugel und Marke: aus dem Register (geprüft) oder aus dem Namen abgeleitet. Auf der Kugel ist das Zeichen in Dunkel immer Weiß (mit dunkler Kontur), in Hell Weiß oder Tinte nach dem gezeichneten Kugelton; abweichend von SPEC 3.1 (Akzentton in Dunkel), weil H3 (mindestens 3 : 1 im Bild, auch unter Glanzlichtern im Fokus) vorgeht (`web/src/orbit/orbit3d/stimmung.ts`, `zeichenFarbe`) |
| `gedaempft` | `boolean` | `status` ist nicht `aktiv` (pausiert oder abgeschlossen mit Offenem): Körper und Marke gedämpft, Zeile „pausiert · N offen“ |
| `offen` | `number` | Offene Fragen und Freigaben dieses Projekts (Infos zählen nicht) |
| `ueberfaellig` | `number` | Davon mit abgelaufener Frist |
| `neu` | `number` | Objekte dieses Projekts mit `zeit > system.letzter_besuch` (zählt alle neuen Objekte, auch solche ohne Punkt) |
| `zustand` | `'wartet' \| 'bereit'` | `wartet` bei offenen Fragen, sonst `bereit` |
| `laeuft` | `boolean` | 0.5.0 (D1l): An dem Projekt wird gerade gearbeitet (ein Chat des Reiters `rc-<slug>` ist `busy` oder eine offene, gültige Laufmarke nennt das Projekt). Beide Instanzen. Lauf-Ring, Zeile „in Arbeit“, Kopf-Chip |
| `laeufe` | `Lauf[]` | 0.5.0: Was läuft, höchstens 5, älteste zuerst: `{ quelle: 'reiter' \| 'lauf', rolle: 'designer' \| 'researcher' \| 'coder' \| 'librarian' \| 'sonstiges' \| null, von: 'hq' \| 'reiter' \| null, seit: ISO }`. **Nur die schreibende Instanz**; die lesende (Cloudflare) liefert das Feld nicht |

Teilnehmer sind alle Projekte des Registers außer abgeschlossenen ohne Bewegung (Bewegung = offene Frage, ein Objekt aus den letzten `tage` Tagen oder seit 0.5.0 `laeuft`); sichtbar sind davon die aktiven und die mit Bewegung. Pausierte ohne Bewegung halten ihren Platz frei, abgeschlossene geben ihn frei. Ein Register ohne Projekte ergibt `projekte: []`: Das HQ steht allein in der Mitte.

`OrbitObjekt`:

| Feld | Typ | Bedeutung |
|---|---|---|
| `id` | `string` | Eindeutig und stabil über Scans (`o-<artefakt>`, `o-c-<hash>`, `o-s-<skill>`, `sammel-<gruppe>-<art>`) |
| `art` | `'entwurf' \| 'pdf' \| 'bild' \| 'bericht' \| 'commit' \| 'skill'` | Bestimmt Form und Farbe (`--k-<art>`). Immer Form plus Farbe plus Text, nie nur Farbe |
| `agent` | `string` | Urheber (jede gültige Kennung, auch eine, die nicht mehr in der Konfiguration steht). Nur noch Marke am Objekt; Name aus `urheber` im Kern |
| `gruppe` | `string` | Woran das Objekt kreist: Slug eines Projekts aus dem Register oder `hq` (Skills, Recherchen und Artefakte ohne Projekt; HQ-Ring) |
| `sammel` | `true` (optional) | Sammelobjekt „N ältere …“ je Gruppe und Art: kein Punkt in der Szene, nie neu, steht in der Liste und zählt am Etikett mit `n` |
| `rang` | `number` (optional) | Reihenfolge der Aufnahme beim Server (0, 1, 2 …). Eine Stufe mit Budget `b` zeichnet die Punkte mit `rang < b`. Sammelobjekte haben keinen Rang |
| `zeit` | ISO-Zeit | Zeitpunkt des Objekts |
| `alter` | `number` | Alter in Tagen (Bruchteil) zum Zeitpunkt des Scans. Neuer = näher am Projekt und heller |
| `titel` | `string` | Bereits gefiltert (keine Geheimnisse, keine gesperrten Themen) |
| `n` | `number` | Anzahl gebündelter Dateien oder Commits. 1 = Einzelobjekt |
| `projekt` | `string \| null` | Slug aus dem Register (bei `gruppe: 'hq'` meist `null`) |
| `ziel` | `string` | Adresse der Detailansicht (`/artefakte/<id>`, `/projekte/<slug>`, `/skills/<name>`) |
| `status` | `'neu' \| 'geändert'` (optional) | Nur bei Skills |
| `ids` | `string[]` | Kennungen, unter denen die Suche das Objekt findet (Artefakt-Kennung, `commit:<hash>`, `skill:<name>`) |

Verteilung (`server/orbit.mjs`, `verteile`): 7 Tage, Bündeln wie bisher (Art, Urheber und Projekt im 60-Minuten-Fenster). Jede Gruppe mit Neuem bekommt zuerst ihre neuesten neuen Objekte (höchstens 2), dann wird nach Alter über alle Gruppen aufgefüllt; je Projekt höchstens 8 Punkte, im HQ-Ring höchstens 6, der Rest je Gruppe und Art als Sammelobjekt. Der Server liefert das Höchstbudget **60** mit `rang`; die Bühne kürzt für die Stufen **48** und **24** nur nach `rang` (`punkteFuerStufe` in `web/src/data/orbit-projekte.ts`), ohne eigene Regel, und fügt nichts hinzu. In der Übersicht leuchten je Projekt höchstens vier neue Punkte (ab 11 Projekten zwei), im Fokus stehen höchstens acht im Fächer.

Außerhalb von `OrbitDaten` liefert der Kern (`/api/kern`) dazu `urheber`: Anzeigename je Urheber-Kennung, die in der Antwort vorkommt (`server/urheber.mjs`). Die Oberfläche zeigt Urheber-Namen nur aus dieser Liste (eigene Einträge mit Text; sonst die Kennung).

### 2.2 `zustand` (Oberfläche, von außen gesteuert)

| Feld | Typ | Bedeutung |
|---|---|---|
| `artFilter` | `ReadonlySet<OrbitArt> \| null` | Art-Filter aus der Liste. `null` = alle. Gefilterte Arten ausblenden oder abdunkeln |
| `treffer` | `string[] \| null` | Kennungen, die wegen der Suche aufleuchten: `projekt:<slug>` (auch für Treffer aus der Inbox) oder ein Eintrag aus `OrbitObjekt.ids`. Der HQ-Ring leuchtet nicht |
| `fokusProjekt` | `string \| null` | Projekt im Fokus (Slug; Kamerafahrt, Fächer, Fokus-Ebene). `null` = Überblick. Ersetzt `fokusAgent`. Steht das Projekt nach neuen Daten nicht mehr im Orbit, hebt die Bühne den Fokus auf (`bereinigeFokus`) |
| `auswahl` | `string \| null` | Gewähltes Objekt (`OrbitObjekt.id`) im Fokus |
| `hover` | `string \| null` | Objekt, über dem der Zeiger in der Liste oder in der Fokus-Ebene steht (in der Szene hervorheben) |
| `zeige` | `{ key: string; n: number } \| null` | „Im Orbit zeigen“ aus der Suche. `key` wie bei `treffer`; `n` zählt hoch, damit dieselbe Kennung erneut auslöst. 3D: Fokus auf das Projekt und Auswahl des Punkts; 2D: Blatt des Projekts |
| `stimmung` | `'dunkel' \| 'hell'` | Deep Space oder Tageslicht. Wechselt mit dem Umschalter |

Die Bühne hält diesen Zustand nicht selbst. Sie zeigt ihn an und meldet Wünsche über `aktionen`. So bleiben Liste, Projekt-Leiste, Suche und Bühne immer gleich.

### 2.3 `aktionen` (Bühne → Oberfläche)

| Funktion | Wann |
|---|---|
| `setzeFokusProjekt(slug \| null)` | Tippen auf ein Projekt (3D), Pfeiltasten (im Uhrzeigersinn wie im Bild), Mini-Karte, Esc, Tippen ins Leere. Ersetzt `setzeFokusAgent` |
| `setzeAuswahl(id \| null)` | Erstes Tippen auf einen Punkt im Fächer (Vorschau) |
| `oeffne(objekt)` | Zweites Tippen oder „Öffnen“. Navigiert zu `objekt.ziel` mit Übergang (gemeinsames Element `obj`, siehe 3) |
| `oeffneInbox()` | Tippen auf das HQ. Kein Seitenwechsel mehr: Desktop öffnet die Ebene „Als Nächstes“ (bleibt stehen, Fokus auf `#lay-next`), Handy scrollt zu „Als Nächstes“ (Ruhefassung ohne Animation). Die Hülle zählt dafür `inboxRuf` hoch (`rufeInbox()`) |
| `oeffneProjekt(slug)` | Blatt des Projekts öffnen (`ProjektSheet`, Zustand `projektSheet` der Hülle): 2D beim Antippen, 3D nur am Handy beim zweiten Tippen auf das Projekt im Fokus (am Desktop bleibt die Fokus-Ebene, SPEC 7) |

## 3. Was die Bühne zusätzlich nutzen darf

- **Übergang Karte → Detail:** `oeffne` setzt `data-morph="obj"` am `<html>` und navigiert mit `document.startViewTransition`. Trägt die Vorschau-Karte der Bühne die Klasse `fokus__karte`, verwandelt der Browser sie in den Detailkopf (Regeln in `v4.css`).
- **Stile:** Alle Klassen aus D1d liegen unverändert bereit (`web/src/styles/orbit3d.css`, `v4.css`): `o3wrap`, `o3slot`, `o3tag`, `o3sat`, `o3core`, `o3note`, `fokus`, `pg`. D1j ergänzt in `projekte-orbit.css` (helle Werte in `stimmung-hell.css`): `pmark` (Projektmarke), `o3tag--projekt`, `core--hq`, `stage--projekte`, `hdl--projekte`, `panel-projekte`, `pz` (Zeile der Projekt-Leiste), `fokus--projekt`, `sheet--projekt`. Farben nur über Tokens (`--k-*`, `--s-*`) und je Projekt über `--id-d`, `--id-h`, `--id-k` (`projVariablen`).
- **Bausteine:** `ProjektMark` (Marke mit Zeichen), `ProjektKopf` und `ProjektSheet` (Blatt), `ProjektAbschnitte` aus `views/Projekte.tsx` (nur nachgeladen, mit eigenem `idSuffix` je Ort: Seite, Fokus-Ebene, Blatt).
- **Fokus-Zustand der Hülle:** Im Fokus treten Dock, Tabs und Kapseln zurück (`data-fokus="1"` an `.app` und `.heute`). Gesetzt wird der Wert nur, solange die 3D-Szene steht (`fokusProjekt && orbit3d` in `App.tsx` und `Heute.tsx`); die 2D-Fassung hat keine Kamerafahrt.

## 4. Grenzen und offene Punkte

1. **Kein Live-Status der Agenten (Annahme A1 aus D1c):** `daten.live` ist `false`. Der Server leitet je Projekt `wartet` (offene Frage oder Freigabe an diesem Projekt) oder `bereit` ab; „überfällig“ steht als Zahl daneben. Seit 0.5.0 kommt getrennt davon „in Arbeit“ (`laeuft`) aus Sitzungsregister und Laufmarken dazu (Abschnitt 6); es mischt sich nie in `wartet`.
2. **Aktualisierung:** Neue Daten kommen als neue Props, höchstens alle 30 Sekunden (Scan des Servers) und nur, wenn sich etwas geändert hat (sonst behalten die Props ihre Identität). Neue Objekte erkennt die Bühne an einer neuen `id`.
3. **Kein eigener Netzzugriff:** Die Bühne ruft keine Adressen auf. Texturen und Schriften kommen aus dem Bündel (CSP: `default-src 'none'`, `img-src 'self' data:`, `connect-src 'self'`, keine Inline-Stile im HTML; Stile per CSSOM sind erlaubt).
4. **Ruhefassung:** Bei `prefers-reduced-motion` keine Bewegung. Die eingebaute Bühne lädt 3D dann gar nicht und zeigt die 2D-Fassung ohne Animation (Abschnitt 5.3). Der Platzhalter bewegt sich nie und bleibt der Rückfall bei einem Fehler der Bühne.
5. **Zugänglichkeit:** Projekte, HQ und Objekte sind echte `<button>`. Die Liste „Im Orbit“ und die Leiste „Projekte“ bleiben immer im DOM und zeigen dieselben Objekte bzw. Projekte; der volle Name eines Projekts steht immer in der Leiste, in der Fokus-Ebene und im Text für Screenreader, auch wenn das Etikett nur die Marke zeigt.
6. **Mit D1g entschieden (dunkle Fassung freigegeben):** Standard ist die Automatik (2D sofort, 3D nur, wenn das Gerät es trägt), im Fächer stehen höchstens zwölf Objekte, in der Übersicht höchstens vier neue je Agent. **Mit D1i entschieden (beide Fassungen freigegeben):** die helle Fassung „Tageslicht“, mehr Farbe an den Körpern auch in Dunkel, Liquid Glass für alle Menüs (Abschnitte 5.4 bis 5.6). Nichts davon ändert die Schnittstelle.
   **Mit D1j entschieden (Tristan, 14.11.2026, `design-v10/SPEC.md`):** HQ in der Mitte, Projekte statt Agenten im Orbit (Schnittstelle geändert: `projekte` statt `agenten`, `fokusProjekt`, `oeffneProjekt`; Abschnitt 2). HQ antippen öffnet am Desktop „Als Nächstes“; pausierte Projekte ohne Offenes halten ihren Platz frei; ab 11 Projekten zeigt die äußere Bahn am Desktop nur Marken; „Vorschau öffnen“ ist ein ruhiger Glas-Knopf; Standard-Farbsatz für Projekte. Dazu nach der Sichtprüfung:
   - **Unschärfe am Desktop:** Bis 5 Projekte tragen die Etiketten Unschärfe, ab 6 dichte Füllung ohne `backdrop-filter` (`o3--kapseln-dicht`, Budget 13). Überdeckungen: Am Desktop wechselt ein Etikett die Seite oder rückt seitlich aus (höchstens 120 px am Desktop, 70 px im freien Bereich am Handy, `ordneEtiketten`); Hindernisse sind HQ-Zeile, fremde Abzeichen und die Flächen der Hülle (Navigation, Suche, Kopf, Kapseln, offene Ebenen, Mini-Karte).
   - **H1 Zahl nicht doppelt:** Zeigt das Etikett die Zeile „N offen“ bzw. „überfällig“, entfällt das Zahl-Abzeichen am Körper (`abzeichenSichtbar`).
   - **H2 Griff bleibt:** Am Handy gilt der Griff „Lage und Inbox“ aus D1i; die Kapsel aus dem Prototyp ist nicht übernommen.
   - **H3 Zeichen auf dem Glas ≥ 3 : 1:** In Dunkel ist das Zeichen immer Weiß mit dunkler Kontur (H3a, Abweichung von SPEC 3.1: der Akzentton fiel im Fokus über dem Glanzlicht auf 2,5 : 1), in Hell Weiß oder Tinte nach dem gezeichneten Kugelton (`zeichenFarbe`). **H3b:** H3 gilt im Fokus und in der Nahsicht, Maß ist der Strichkern (Zeichenfarbe gegen den gezeichneten Kugelton, wie WCAG Nennfarben vergleicht): gemessen 3,24 bis 5,94 : 1 in Dunkel, 3,68 bis 5,44 : 1 in Hell. Zweitmaß Median aller Glyphen-Pixel im Fokus 2,0 bis 4,1 : 1 (unter 3 in 4 von 6 Ansichten: 2,0 / 2,45 / 2,53 / 2,93; Platz 4 bei 390: 2,83 und 2,64), weil er Kantenglättung und Kontur einmischt; in der Übersicht ist das Zeichen auf der Kugel wenige Pixel groß und Dekor (Canvas `aria-hidden`, dort je nach Farbe und Größe 1,0 bis 6 : 1), die Identität tragen die Marken im DOM (AA, ≥ 4,5 : 1 gemessen). Messung je Ansicht: `docs/belege/hq-mitte/README.md`.

## 5. Eingebaute Bühne (D1g, Feinschliff D1i, Umbau D1j)

Eingehängt ist `OrbitStage` (`web/src/orbit/OrbitStage.tsx`). Vorlage: `design-v7/` (D1g, SPEC Abschnitt 10), `design-v9/` (D1i: Nachtrag mit Übergabe-Diff gegen D1g) und `design-v10/` (D1j: HQ in der Mitte, Projekte im Orbit; Prototyp-Code sinngemäß portiert, ohne Testdaten, Kapsel und Prototyp-Schalter). Der Slot ist geblieben; die Props tragen seit D1j Projekte statt Agenten (Abschnitt 2).

| Datei | Inhalt |
|---|---|
| `web/src/orbit/OrbitStage.tsx` | Zeigt sofort die 2D-Fassung, entscheidet über 3D und lädt die Szene mit `import()` nach |
| `web/src/orbit/Stage.tsx` | 2D-Fassung (kein Canvas): HQ-Kern, Projekte als Scheiben (Schaltflächen) auf ihren Plätzen, Standbild des Himmels als Grund |
| `web/src/orbit/fallback.ts` | Entscheidung 2D oder 3D und die Stufe, als reine Funktion über die „Umgebung“ |
| `web/src/orbit/orbit3d/` | Nachgeladener Chunk: `Orbit3D.tsx` (Hülle mit echten Schaltflächen über dem Canvas: HQ-Zeile, Etiketten der Projekte, Überdeckungen), `OrbitMini.tsx` (Mini-Karte mit Projekten), `scene.ts`, `sky.ts`, `agenten.ts` (Glaskugel je Projekt mit Zeichen, HQ-Kreisel), `post.ts` (Szene, ohne React), `plaetze.ts` (Ort der Plätze im Raum, Aufwachsen und Gleiten, rein gerechnet), `stimmung.ts` (Werte je Stimmung, `zeichenFarbe`), `qualitaet.ts` (Qualitätsregelung, rein gerechnet), `schutz.ts` (Schutz der Shader gegen Ausreißer) |
| `web/src/orbit/etiketten.ts` | Lage der Etiketten am Handy (im freien Bereich zwischen Kopfzeile und Griff), rein gerechnet; `kapselKasten` gilt auch für die Überdeckungen am Desktop |
| `web/src/data/projekte.ts` | Etiketten der Projekte: Dichte (voll, kompakt, Zeichen), Zeile, Kurzname, Abzeichen (H1), Tippen, Reihenfolge im Uhrzeigersinn, Farben als `--id-*` (`projVariablen`) |
| `web/src/data/orbit-projekte.ts` | Abbildung Index → Orbit nach Projekt: Szene-Objekte je Projekt bzw. HQ-Ring, Punkte je Stufe nach `rang`, Übersicht, Fächer, „Im Orbit zeigen“ |
| `web/src/data/orbit.ts` | Gemeinsame Prüfungen der Objekte (Arten, Ziele, Fenster); „neu seit dem letzten Besuch“ und der Art-Filter stehen in `data/orbit-projekte.ts` |
| `web/src/data/identitaet.ts`, `web/src/config/identitaeten.json` | Identität des HQ und der Urheber (Name, Glyphe) aus der Konfiguration |
| `web/src/components/ProjektMark.tsx` | Marke eines Projekts (Zeichen auf der Projektfarbe, gedämpft gestrichelt) in Etikett, Leiste, Mini-Karte, Fokus und 2D |
| `web/src/components/ProjektSheet.tsx` | Blatt des Projekts (2D, Handy beim zweiten Tippen) und `ProjektKopf` (auch in der Fokus-Ebene) |
| `web/src/components/FokusKarte.tsx`, `AgentGlyph.tsx` | Fokus-Ebene des Projekts (Inhalt von Projekte → Detail, `ProjektAbschnitte`), Urheber-Marke. `AgentSheet.tsx` ist mit D1j entfallen |
| `server/projekte.mjs`, `server/projekt-farben.json` | Teilnehmer, Platz, Zeichen und Farbe je Projekt; Standard-Farbsatz (12 Einträge, Reihenfolge = Platz-Index). Abweichung von SPEC 14.4 (dort in der Oberfläche): Der Server rechnet Platz, Farbe und Zeichen, die Oberfläche braucht den Satz nicht |
| `server/urheber.mjs` | Anzeigename je Urheber-Kennung (`kern.urheber`) |
| `web/src/styles/v5.css` bis `v7.css`, `glas.css`, `projekte-orbit.css`, `stimmung-hell.css`, `orbit-einbau.css` | Stile aus D1e bis D1g, Liquid Glass und 2D-Scheiben aus D1i (nur Tokens), Projekte im Orbit aus D1j, Token-Schicht der hellen Fassung, Ergänzungen beim Einbau |
| `web/src/assets/himmel-dunkel.webp`, `himmel-hell.webp`, `himmel-hell-hoch.webp` | Standbilder des Himmels für die 2D-Fassung (dunkel unverändert aus D1g; hell quer und, nur im Hochformat geladen, hoch) |

### 5.1 Was die Bühne außer den Props liest

- Aus den Kern-Daten (nur lesen): `system.letzter_besuch` für „neu seit dem letzten Besuch“ (E1), `urheber` für die Namen an den Urheber-Marken und das Register für den Inhalt von Fokus-Ebene und Blatt (über `useKern()`, Projekt nach Slug). Zahlen je Projekt (`offen`, `ueberfaellig`, `neu`) kommen fertig aus `ProjektLage`.
- Aus dem Zustand der Oberfläche: Darstellung (`orbitModus`: Automatik, 3D, 2D; gilt bis zum Neuladen, nichts wird im Browser gespeichert), das Blatt des Projekts (`projektSheet`), der Ruf aus der HQ-Zeile (`inboxRuf`), ob die Suche offen ist (dann ruhen die Tasten der Bühne) und ob das Blatt die Bühne am Handy ganz verdeckt (`buehneVerdeckt`, gemeldet von „Heute“). Die Bühne meldet zurück, ob die 3D-Szene steht (`orbit3d`).

### 5.2 Abbildung Index → Orbit

- **Projekte:** Je sichtbarem Teilnehmer aus `daten.projekte` eine Glaskugel in der Körperfarbe mit dem Zeichen, auf dem Platz des Servers (`platz`: bis 5 regelmäßiges Vieleck, ab 6 zehn feste Plätze je Bahn, ab 11 eine äußere Bahn mit +45 % Radius, um 18° versetzt). Neue Projekte wachsen auf, Nachfolger gleiten nur, wenn ein Platz frei wird; die Bühne vergibt keine Plätze selbst. Gedämpft (pausiert bzw. abgeschlossen mit Offenem): Körper 46 % Deckkraft, Marke und Etikett gestrichelt.
- **Satelliten** sind die Objekte aus `daten.objekte` (Artefakte, Commits, Skills). Sie kreisen um ihr Projekt (`gruppe`) oder im HQ-Ring (`gruppe: 'hq'`, höchstens 6, eng um das HQ, immer sichtbar). Die Oberfläche übernimmt genau die beschriebenen Felder, verwirft Unbekanntes (Art, Urheber-Kennung, Adresse außerhalb von `/artefakte`, `/projekte`, `/skills`, Alter außerhalb des Fensters) und fügt nichts hinzu. Welche Objekte Punkte sind, entscheidet der `rang` des Servers: Eine Stufe zeichnet `rang < Budget` (hoch 60, mittel 48, niedrig 24), höchstens 8 je Projekt; „N ältere …“ (`sammel`) steht nur in der Liste. Gefiltert (Geheimnisse, gesperrte Themen) hat der Server.
- Die Inbox erscheint nicht als Satellit: Sie speist die Zahl am HQ (`wartet`, `ueberfaellig`), Zustand und Zahlen je Projekt (`offen`, `ueberfaellig`), die Verbindung zum HQ (nur bei Offenem), die Zeile am Etikett und den Hinweis „Eine Frage wartet“ in der Fokus-Ebene.
- „Neu“ heißt überall „seit dem letzten Besuch“ (`zeit > system.letzter_besuch`, Zahl je Projekt in `neu`). Am Etikett stehen bis zu drei Lichtpunkte in der Projektfarbe plus „+N“; in der Szene bis 10 Projekte höchstens vier neue Punkte je Projekt, ab 11 höchstens zwei; im Fokus höchstens 8 Punkte, die Liste zeigt alle.
- **Etiketten** (`.o3tag--projekt`): Kurzname, Zeile („N offen“, „überfällig“, „ruhig“, „pausiert · N offen“), Lichtpunkte. Dichte nach Menge und Breite (`dichte`): Desktop bis 10 voll, darüber kompakt und die äußere Bahn nur Marke; Handy bis 6 voll, bei 7 kompakt, ab 8 nur Marke (J6a, Abweichung von SPEC J6 „ab 11“, weil „kompakt“ sich bei 390 px ab 8 Projekten überdeckte; die 2D-Scheiben behalten bis 10 „kompakt“, `dichte2D`). Im Fokus zeigen die Nachbarn nur ihre Marke. Zahl-Abzeichen nur ohne Zeile (H1). Überdeckungen löst `Orbit3D.tsx` auf (Etikett wechselt die Seite, am Desktop rückt es notfalls seitlich aus, am Handy bleibt es im freien Bereich).
- Suche: Kennungen aus `treffer` (`projekt:<slug>` oder Objekt-Kennungen) lassen Punkte und Projekte aufleuchten (2D: Ring an der Scheibe). `zeige` führt in 3D zum Projekt und wählt das Objekt, in 2D öffnet es das Blatt des Projekts.

### 5.3 2D oder 3D

Die 2D-Fassung steht sofort. 3D wird nachgeladen, wenn die Seite fertig ist und nichts dagegen spricht. Es bleibt bei 2D bei: reduzierter Bewegung, Datensparen, fehlendem WebGL, Software-Grafik, Akku unter 20 % (nicht am Netz), zu geringer Bildrate (bis zum Neuladen), verlorenem Grafikkontext, nicht ladbarem Chunk. „3D“ von Hand (Hinweis unter der Bühne oder „System“) übergeht alles außer fehlendem WebGL; bei reduzierter Bewegung steht die Szene dann still. Die Szene pausiert, wenn der Tab im Hintergrund liegt, die Bühne nicht im Bild ist oder das Blatt sie am Handy ganz verdeckt (die 2D-Fassung hält dann ihre Animationen an). Zusätzlich wird die Bühne dann ausgeblendet (`visibility: hidden` auf allen Kindern von `.buehne`, 2D und 3D: Szene, Etiketten, Kopfzeile, Griff; Regel in `orbit-einbau.css`). Das ändert weder Anzeige noch Größe: die Leinwand bleibt, es gibt kein `setSize` und keinen Neuaufbau, beim Zurückscrollen steht dieselbe Szene sofort wieder da. Nach einem verlorenen Grafikkontext wird die Szene bis zu zweimal je Seitenaufruf von selbst neu aufgebaut (neue Leinwand, Stufe und Auflösung des Geräts); erst danach bleibt es bei 2D.

Qualität im Betrieb (`qualitaet.ts`, Stand 14.11.2026): Die Geräteklasse (`fallback.ts`: hoch, mittel, niedrig) legt fest, was aufgebaut wird und wo die Obergrenzen liegen. Hält die Szene den Bildtakt nicht, fallen zuerst die Effekte weg (Tiefenunschärfe, dann Bloom), dann sinkt die Pixeldichte, zuletzt die Bildrate. Die Pixeldichte fällt nie unter 1,5 auf Retina (sonst nie unter die des Bildschirms); gezeichnet wird immer über das Render-Ziel mit Kantenglättung. Jede Absenkung erholt sich: nach 10 s gutem Takt eine Stufe hinauf, nach einem gescheiterten Versuch mit doppelter Wartezeit (höchstens 5 Minuten). Gemessen wird der Bildtakt des Browsers nach einem gezeichneten Bild (Median je 2 s), nicht die Zahl der gezeichneten Bilder; Ruhe und Pausen zählen nicht als langsam. Bremst das Gerät selbst (Stromsparmodus, 30 Bilder), bleibt die volle Qualität. Die aktuelle Stufe steht als `data-stufe` an der Bühne (0 = voll). Schutz gegen Ausreißer (`schutz.ts`): Kein einzelner Wert eines Körpers kann das Bild überstrahlen oder schwärzen (Klemme am Material, beim Lesen des Umgebungslichts, vor dem Bloom und im Abschluss).

Handy: Die Etiketten der Projekte bleiben im freien Bereich der Bühne (unter der Kopfzeile, über dem Griff zu „Lage und Inbox“, der Suche und der Navigation); passt ein Etikett auf seiner Seite des Körpers nicht, wechselt es auf die andere (`etiketten.ts`). Überdeckt es ein anderes Etikett oder ein fremdes Zahl-Abzeichen, wechselt es die Seite oder rückt seitlich aus (höchstens 70 px, nur innerhalb des freien Bereichs, `ordneEtiketten`).

Antippen eines **Projekts** (Etikett oder Körper, `projektTippen`): in 3D Kamerafahrt zum Projekt (Ziel zwischen HQ und Projekt) mit Fokus-Ebene (Desktop: Ebene rechts mit dem Inhalt von Projekte → Detail, „Vorschau öffnen“ und Mini-Karte; Handy: Blatt unten). Zweites Tippen auf das Projekt im Fokus öffnet nur am Handy das Projekt-Blatt (`oeffneProjekt`); am Desktop bleibt die Fokus-Ebene. Pfeiltasten wechseln das Projekt im Uhrzeigersinn wie im Bild, Esc führt zurück. In 2D öffnet das Antippen direkt das Blatt des Projekts mit denselben Inhalten.

Antippen des **HQ** (`oeffneInbox`): Desktop öffnet die Ebene „Als Nächstes“ und setzt den Fokus darauf, Handy scrollt zu „Als Nächstes“. Ein Punkt im HQ-Ring öffnet sein Objekt direkt. Taste P öffnet am Desktop die Leiste „Projekte“ (im Uhrzeigersinn wie im Bild, zuletzt „Alle Projekte“); am Handy steht dieselbe Liste im Blatt.

### 5.4 Farben je Projekt

Jedes Projekt trägt drei Farben, `farbe: [dunkel, hell, Körper]` in `ProjektLage`:

| Index | Wofür | Regel |
|---|---|---|
| 0 „dunkel“ | Akzent der dunklen Fassung: Marke, Lichtpunkte, Lichtkante der 2D-Scheibe | heller Ton, mindestens 4,5 : 1 auf dunklem Glas |
| 1 „hell“ | Zeichen und Text auf hellem Glas | dunkler Ton, mindestens 4,5 : 1 auf hellem Glas |
| 2 „Körper“ | Fläche, nie Text: Glaskugel in 3D, 2D-Scheibe, Marke in Hell | satter Glaston; fehlt er, gilt Index 1 |

Woher die Farben kommen:

- **Register** (`~/hq/cockpit/projekte.json`, `cockpit.projekte/1`), je Projekt optional `farbe: ["#rrggbb", "#rrggbb"]` oder mit Körperton `["#rrggbb", "#rrggbb", "#rrggbb"]` und `zeichen` (ein oder zwei Buchstaben oder Ziffern). Der Server prüft nur das Format (sonst entfällt die Angabe, der Hinweis steht im Stand); **eigene Farben vorher mit `python3 -I werkzeuge/farbsatz.py` prüfen.**
- Sonst der **Standard-Farbsatz** `server/projekt-farben.json` (12 Einträge, Smaragd, Indigo, Honig, Orchidee, Koralle …) nach `platz.index`; die Reihenfolge hält Nachbarn auf der Bahn auch bei Rot-Grün- und Blau-Gelb-Schwäche unterscheidbar. Ein neues Projekt im Register bekommt so ohne Designer-Runde Farbe und Zeichen (aus dem Namen: zwei Wörter → zwei Anfangsbuchstaben, ein Wort → einer, Klammerzusatz zählt nicht).
- Ins DOM gelangen die drei Farben als `--id-d`, `--id-h`, `--id-k` am Element (`projVariablen`, CSSOM, keine Inline-Stile); im CSS und in den Shadern steht keine Projektfarbe.
- Zeichen auf der Kugel (H3): Dunkel immer Weiß mit dunkler Kontur, Hell Weiß oder Tinte nach dem gezeichneten Kugelton (`zeichenFarbe` in `stimmung.ts`).

Das HQ und die Urheber-Marken behalten ihre Identität aus `web/src/config/identitaeten.json` bzw. `agenten[].farbe` der Mandanten-Konfiguration (geprüft wie bisher: zwei oder drei Farben als `#rrggbb`).

### 5.5 Beide Fassungen über eine Token-Schicht

Dunkel (D1g mit getöntem Nachtglas aus D1i) und Hell (D1h „Tageslicht“ mit D1i) sind freigegeben. Was sich zwischen den Fassungen unterscheidet, steht an genau zwei Stellen:

- Szene: `web/src/orbit/orbit3d/stimmung.ts` mit den Blöcken `DUNKEL` und `HELL` (gleiche Felder). Szene, Himmel und Körper lesen nur diese Werte und blenden stetig über. Felder ohne Wirkung in einer Fassung stehen dort auf 0 (Dunkel: Verlauf, Lichtbänder, Hochformat, Innenlicht des Kerns; Hell: Innenleuchten und farbige Kante der Körper).
- DOM: `web/src/styles/stimmung-hell.css`. Teil 1 ist ein Block mit Tokens (gespiegelt für „Wie das Gerät“ vor dem ersten Skript), Teil 2 sind wenige Bausteine, deren helle Werte mit der Farbe des einzelnen Projekts bzw. Urhebers rechnen (2D-Scheibe, Projekt- und Rollen-Marke, Kern in 2D) und sich deshalb nicht als Token am `:root` ausdrücken lassen. Alle anderen Stildateien des Orbits kennen keine Hell-Bedingung (Test).

Nicht in der Token-Schicht: Formwerte in den Shadern (Lage des Kontaktschattens, Breite der Punktkontur, Lage der Lichtbänder) und die Standbilder des Himmels. Im Hochformat (Seitenverhältnis unter 4 : 5) zeigt die helle 2D-Fassung ein eigenes Standbild ohne Pfirsich; die 3D-Szene senkt dort den Pfirsichschleier nach dem Seitenverhältnis.

### 5.6 Liquid Glass (D1i)

`web/src/styles/glas.css` macht Leisten, Suchfelder, Kapseln, Ebenen, Blätter, Ablage und Befehlspalette in beiden Fassungen zu leichtem Flüssigglas: Durchsicht mit Unschärfe, zarte Lichtfläche, Lichtsichel am Rand, weiche Tiefe. Die Datei liest nur Tokens (`--lg-…`); dunkle Werte stehen in ihrem `:root`-Block, helle in `stimmung-hell.css`. Das Glas bringt keine Bewegung, keine Bilder und keinen SVG-Filter mit.

- **Lesbarkeit zuerst:** textlastige Ebenen sind dichter (`--lg-fill-hi`), Ebenen über anderem Glas am dichtesten (`--lg-fill-top`, .88); keine Füllung unter .44.
- **Unschärfe-Budget:** Am Handy (unter 900 px oder grober Zeiger) tragen nur große Flächen `backdrop-filter`, höchstens vier gleichzeitig; kleine Kapseln über der 3D-Szene bekommen dort dichtere Füllung ohne Unschärfe. Am Desktop höchstens 13. Neue Flächen mit Unschärfe erst nach Messung (`tests/orbit-belege.mjs --d1i`).
- **Fallbacks:** Ohne `backdrop-filter`, bei `prefers-reduced-transparency`, `prefers-contrast: more` und `prefers-reduced-data` wird jede Glasfläche sattes, getöntes Glas (`--lg-solid`); Kanten, Lichtsichel und Tiefe bleiben. Wer eine Fläche mit Durchsicht ergänzt, trägt sie in beide Fallback-Listen ein (Test).

### 5.7 Prüfen

- Tests: `tests/orbit.test.mjs` (Abbildung, Rückfall, nichts Gesperrtes im Orbit, Identität und Farbkonfiguration, Token-Schicht, Glas-Tokens, Unschärfe-Budget, Glas-Fallbacks, Chunk-Größe), `tests/darstellung.test.mjs` (Qualitätsregelung mit Erholung und Untergrenze der Pixeldichte, Lage der Etiketten, Schutz der Shader gegen die Shader des installierten three-Pakets, Griff am Handy), `tests/projekte.test.mjs` (Plätze, Zeichen, Teilnehmer, Lage, Register, Testdaten mit 5 und 20 Projekten) und `tests/hq-mitte.test.mjs` (Verteilung, Etiketten, Abbildung nach Projekt, Hülle D1j).
- Im Browser: `tests/iphone-darstellung.mjs` (Playwright, gegen den Belege-Build, Projekte der Testdaten): Leinwand nach Größenänderung und im Fokus nie schwarz, Helligkeit der Körper begrenzt (auch bei eingespeistem Ausreißer an jeder Kugel), künstliche Absenkung und Erholung der Auflösung, Neuaufbau nach verlorenem Kontext, Etiketten bei 390 × 844 und 375 × 667, keine Shader-Übersetzung beim ersten Fokus, Griff am Handy und drei Kapseln am Desktop. Befund und Messwerte: `docs/belege/iphone-2026-11-14/README.md`. `tests/hq-mitte-browser.mjs` (Hülle D1j: HQ, Scheiben, Blatt, Leiste, Register leer, Bereinigung; mit `--web3d` Etiketten, H1, Fokus, Pfeiltasten, Handy).
- Belege: `tests/orbit-belege.mjs` (Screenshots, Pausieren und Lighthouse mit Testdaten; nur 127.0.0.1, endet von selbst). Ergebnisse und Einordnung: `docs/belege/orbit/README.md` (D1g), `docs/belege/orbit-d1i/README.md` (D1i: beide Fassungen, Abnahmeliste, Kontrast, Unschärfe, Fallbacks, Lighthouse mit Last je Lauf) und `docs/belege/hq-mitte/README.md` (D1j: `--d1j` mit 5 und 20 Projekten der Testdaten, Kontrast inklusive Zeichen auf der Kugel, Unschärfe, Überdeckungen, Lighthouse).
- Prüfschalter der Szene (feste Stufe, Automatik aus, Zugang für die Aufnahme) gibt es nur im Belege-Build (`ORBIT_PRUEF=1 npm run build` → `.tmp/dist-pruef`) und im Entwicklungsserver, nie im ausgelieferten Paket.

## 6. „in Arbeit“ (Release 0.5.0, D1l)

Plan: `docs/plaene/2026-11-24-arbeitet-gerade.md` (Stufe 1 + 2). Gestaltung: `design-v12/SPEC.md` (freigegeben 25.11.2026). Server: `server/laeufe.mjs`, Einbau in `server/index.mjs` (Scan) und `server/http/server.mjs` (`/api/kern`).

**Quellen, beide nur mit Herkunft:**

| Quelle | Was zählt | Ergebnis |
|---|---|---|
| Q1 Reiter beschäftigt | Einträge aus `leseSitzungen` (`server/schreiben/sitzungen.mjs`: Prozess lebt, Startzeit, Socket, tmux-Name aus `/proc`, keine Doppel) mit `status: 'busy'`. tmux `rc-hq` → HQ, `rc-<slug>` → Projekt, wenn der Slug im Register steht | je Reiter ein Lauf `{ quelle: 'reiter', rolle: null, von: null, seit }` (`seit` = früheste Statusänderung der beschäftigten Chats) |
| Q2 Laufmarke | Datei `<hq>/laeufe/<kennung>.json` (Werkzeug `lauf`, `werkzeuge/lauf.cjs`): echte Datei, höchstens 2 KB, Schema genau `{ schema: 1, projekt, rolle, start, ende, pid, procStart }`, Slug im Register oder `hq`, nicht gesperrt, `ende: null`, höchstens 4 Stunden alt, nicht in der Zukunft; die in der Marke genannte Sitzung lebt mit passender Startzeit und ist selbst eine geprüfte Sitzung unter `rc-hq` (`von: 'hq'`) oder `rc-<projekt der Marke>` (`von: 'reiter'`) | `{ quelle: 'lauf', rolle, von, seit: start }` |

Vor beiden Quellen fallen Sitzungen weg mit gesperrtem tmux-Namen (`festGesperrt`, `rc-finanzen`), gesperrtem Chat-Namen oder gesperrtem Ort (unter `~/finanzen`, auch über Verweise, und alle `sperren` der Instanz). Damit zählen auch Laufmarken nicht, die ein solcher Prozess schreibt. Marken mit gesperrtem Slug zählen nie, ebenso Projekte, deren Repo in einem gesperrten Ordner liegt (auch nicht über Q1). Wer eine Marke geschrieben hat, lässt sich nicht prüfen; eine gefälschte Marke kann höchstens ein falsches „in Arbeit“ zeigen.

**Felder:** `ProjektLage.laeuft` / `laeufe` (Abschnitt 2.1) und `orbit.hq = { laeuft, laeufe }` im Kern. Die Bühne bekommt `hq` und `inArbeit` (2.1).

**Instanzen:** Die schreibende Instanz (Tailscale, `schreibenErlaubt`) liefert `laeufe` mit Rolle, Herkunft und Startzeit. Die lesende Instanz (Cloudflare) bekommt im Server nur `laeuft` (`nurLaeuft`): keine Rolle, keine Herkunft, keine Zeiten, kein Feld `laeufe` – weder an Projekten noch am HQ. Die Oberfläche zeigt dort Ring, Zahl, Chip und die Liste „In Arbeit“ nur mit Name und „in Arbeit“, aber keinen Abschnitt „In Arbeit“ im Projekt.

**Nie ausgeliefert:** Sitzungs-ID, PID, Socket, Chat-Name, Ort, Prompt- oder Auftragstext. Die Laufmarke selbst enthält keinen Auftragstext.

**Aktualisierung:** mit dem Scan (`scan_sekunden`, Standard 30 s), keine eigene Abfrage. Ein neuer Lauf erscheint mit dem nächsten Abruf.

**Grenzen:** Q1 zeigt nur, dass ein Chat arbeitet, nicht woran. Q2 hängt daran, dass das HQ beim Delegieren `lauf start` aufruft; der Hook `SubagentStop` (`werkzeuge/hooks/lauf-ende.cjs`) schließt beim Ende eines Subagents alle offenen Marken dieser Sitzung zur passenden Rolle (`general-purpose` → `coder`, `designer`/`researcher`/`librarian` gleichnamig, andere → `sonstiges`); laufen zwei Subagents derselben Rolle parallel, schließt das Ende des ersten beide. Stirbt die Sitzung, gilt die Marke als beendet; nach 4 Stunden verfällt sie.

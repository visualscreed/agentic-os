# Orbit-Bühne: Schnittstelle

Stand: 13.11.2026. Gilt für das Fundament (Server C1 und Oberflächen-Gerüst).
Zweck: Der 2D- bzw. 3D-Orbit aus dem Entwurf D1d (`design-v4/SPEC.md`) wird später eingehängt, ohne dass Server, Datenschicht oder die übrigen Ansichten geändert werden. Dieses Dokument legt fest, welche Daten die Bühne bekommt, was sie melden darf und was sie nicht tun darf.

Maßgeblich im Code:

| Datei | Inhalt |
|---|---|
| `web/src/orbit/schnittstelle.ts` | Typen `OrbitProps`, `OrbitDaten`, `OrbitZustand`, `OrbitAktionen` (verbindlich) |
| `web/src/orbit/buehne.ts` | Einhängepunkt: exportiert `OrbitBuehne`. Heute der Platzhalter |
| `web/src/orbit/OrbitSlot.tsx` | Slot auf „Heute“: baut die Props, fängt Fehler der Bühne ab |
| `web/src/orbit/OrbitPlatzhalter.tsx` | Platzhalter und Rückfall (Zahl am Kern, Agenten mit Zustand, ohne Bewegung) |
| `web/src/components/OrbitListe.tsx` | Liste „Im Orbit“: die zugängliche Entsprechung der Bühne, zugleich Legende und Art-Filter |
| `server/orbit.mjs` | Erzeugt die Objekte (Bündeln, Grenzen) und die Lage je Agent |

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

| Feld | Typ | Bedeutung |
|---|---|---|
| `agenten` | `AgentLage[]` | Agenten in der Reihenfolge der Konfiguration. Je Agent: `agent` (`id`, `name`, `rolle`, `kuerzel`), `zustand`, `offen` (offene Fragen und Freigaben dieses Agenten), `detail` (kurzer Text), `lebenszeichen` (Zeit des letzten Ereignisses oder `null`) |
| `objekte` | `OrbitObjekt[]` | Objekte der letzten `tage` Tage, bereits gebündelt und begrenzt, neueste zuerst |
| `tage` | `number` | Fenster des Orbits (heute 7) |
| `wartet` | `number` | Zahl am Kern: offene Fragen und Freigaben. Infos zählen nicht |
| `ueberfaellig` | `number` | Davon mit abgelaufener Frist |
| `lage` | `'ruhig' \| 'wartet' \| 'dringend'` | Farbe des Kerns: nichts offen, etwas offen, etwas überfällig |
| `live` | `boolean` | `false`: Zustände stammen nur aus den fünf Quellen (siehe 4) |

`OrbitObjekt`:

| Feld | Typ | Bedeutung |
|---|---|---|
| `id` | `string` | Eindeutig und stabil über Scans (`o-<artefakt>`, `o-c-<hash>`, `o-s-<skill>`, `sammel-<agent>-<art>`) |
| `art` | `'entwurf' \| 'pdf' \| 'bild' \| 'bericht' \| 'commit' \| 'skill'` | Bestimmt Form und Farbe (`--k-<art>`). Immer Form plus Farbe plus Text, nie nur Farbe |
| `agent` | `string` | Kennung des Agenten, an dem das Objekt hängt. Unbekannte Urheber hängen am ersten Agenten |
| `zeit` | ISO-Zeit | Zeitpunkt des Objekts |
| `alter` | `number` | Alter in Tagen (Bruchteil) zum Zeitpunkt des Scans. Neuer = näher am Agenten und heller |
| `titel` | `string` | Bereits gefiltert (keine Geheimnisse, keine gesperrten Themen) |
| `n` | `number` | Anzahl gebündelter Dateien oder Commits. 1 = Einzelobjekt |
| `projekt` | `string \| null` | Slug aus dem Register |
| `ziel` | `string` | Adresse der Detailansicht (`/artefakte/<id>`, `/projekte/<slug>`, `/skills/<name>`) |
| `status` | `'neu' \| 'geändert'` (optional) | Nur bei Skills |
| `ids` | `string[]` | Kennungen, unter denen die Suche das Objekt findet (Artefakt-Kennung, `commit:<hash>`, `skill:<name>`) |

Regeln, die der Server schon anwendet (`server/orbit.mjs`): 7 Tage, Commits desselben Agenten und Projekts innerhalb von 60 Minuten sind ein Objekt, höchstens 12 je Agent (der Rest als Sammelobjekt je Art) und 48 insgesamt. Die Bühne darf weiter kürzen (D1d: 60 / 48 / 24 je Stufe), aber nichts hinzufügen.

### 2.2 `zustand` (Oberfläche, von außen gesteuert)

| Feld | Typ | Bedeutung |
|---|---|---|
| `artFilter` | `ReadonlySet<OrbitArt> \| null` | Art-Filter aus der Liste. `null` = alle. Gefilterte Arten ausblenden oder abdunkeln |
| `treffer` | `string[] \| null` | Kennungen, die wegen der Suche aufleuchten: `agent:<id>`, `projekt:<slug>` oder ein Eintrag aus `OrbitObjekt.ids` |
| `fokusAgent` | `string \| null` | Agent im Fokus (Kamerafahrt, Fächer). `null` = Überblick |
| `auswahl` | `string \| null` | Gewähltes Objekt (`OrbitObjekt.id`) im Fokus |
| `hover` | `string \| null` | Objekt, über dem der Zeiger in der Liste steht (in der Szene hervorheben) |
| `zeige` | `{ key: string; n: number } \| null` | „Im Orbit zeigen“ aus der Suche. `key` wie bei `treffer`; `n` zählt hoch, damit dieselbe Kennung erneut auslöst |
| `stimmung` | `'dunkel' \| 'hell'` | Deep Space oder Premium hell. Wechselt mit dem Umschalter |

Die Bühne hält diesen Zustand nicht selbst. Sie zeigt ihn an und meldet Wünsche über `aktionen`. So bleiben Liste, Team-Ebene, Suche und Bühne immer gleich, und „Zurück“ im Browser landet im selben Fokus.

### 2.3 `aktionen` (Bühne → Oberfläche)

| Funktion | Wann |
|---|---|
| `setzeFokusAgent(id \| null)` | Tippen auf einen Agenten, Pfeiltasten, Esc, Tippen ins Leere |
| `setzeAuswahl(id \| null)` | Erstes Tippen auf ein Objekt im Fächer (Vorschau) |
| `oeffne(objekt)` | Zweites Tippen oder „Öffnen“. Navigiert zu `objekt.ziel` mit Übergang (gemeinsames Element `obj`, siehe 3) |
| `oeffneInbox()` | Tippen auf den Kern |

## 3. Was die Bühne zusätzlich nutzen darf

- **Übergang Karte → Detail:** `oeffne` setzt `data-morph="obj"` am `<html>` und navigiert mit `document.startViewTransition`. Trägt die Vorschau-Karte der Bühne die Klasse `fokus__karte`, verwandelt der Browser sie in den Detailkopf (Regeln in `v4.css`).
- **Stile:** Alle Klassen aus D1d liegen unverändert bereit (`web/src/styles/orbit3d.css`, `v4.css`): `o3wrap`, `o3slot`, `o3tag`, `o3sat`, `o3core`, `o3note`, `fokus`, `pg`. Farben nur über Tokens (`--k-*`, `--s-*`).
- **Fokus-Zustand der Hülle:** D1d blendet im Fokus Dock und Tabs aus (`data-fokus="1"` an `.app` und `.heute`). Das Fundament setzt den Wert fest auf `0`, weil der Platzhalter keinen Fokus mit Kamerafahrt hat. Die Orbit-Bühne schaltet das beim Einbau frei (eine Zeile in `App.tsx` und `Heute.tsx`: `fokusAgent ? '1' : '0'`).

## 4. Grenzen und offene Punkte

1. **Kein Live-Status (Annahme A1 aus D1c):** `daten.live` ist `false`. Der Server leitet je Agent nur `wartet` (offene Frage dieses Agenten) oder `bereit` ab. `arbeitet`, `still` und `fehler` gibt es erst, wenn Sitzungs-Dateien aus Hooks als Quelle dazukommen (Phase 1b). Die Typen und Farben dafür sind schon da; die Bühne muss alle fünf Zustände zeichnen können.
2. **Aktualisierung:** Neue Daten kommen als neue Props, höchstens alle 30 Sekunden (Scan des Servers) und nur, wenn sich etwas geändert hat (sonst behalten die Props ihre Identität). Neue Objekte erkennt die Bühne an einer neuen `id`.
3. **Kein eigener Netzzugriff:** Die Bühne ruft keine Adressen auf. Texturen und Schriften kommen aus dem Bündel (CSP: `default-src 'none'`, `img-src 'self' data:`, `connect-src 'self'`, keine Inline-Stile im HTML; Stile per CSSOM sind erlaubt).
4. **Ruhefassung:** Bei `prefers-reduced-motion` keine Bewegung. D1d lädt 3D dann gar nicht. Der Platzhalter bewegt sich nie und bleibt der Rückfall.
5. **Zugänglichkeit:** Agenten, Kern und Objekte sind echte `<button>`. Die Liste „Im Orbit“ bleibt immer im DOM und zeigt dieselben Objekte.
6. **Nicht entschieden (Design nicht final):** ob 2D oder 3D Standard ist, die Zahl der Objekte im Fächer (A7), Standardstimmung. Nichts davon ändert die Schnittstelle.

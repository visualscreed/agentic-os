// Qualitätsregelung der 3D-Szene: welche Stufe gerade gezeichnet wird und wann sie wechselt. Rein gerechnet, ohne three.js und ohne Browser
// (geprüft in tests/darstellung.test.mjs); scene.ts liefert nur die Messwerte und wendet die Stufe an.
//
// Regeln (iPhone-Befund 14.11.2026: die Szene war nach einiger Zeit dauerhaft grob gerastert, erst Neuladen half):
//  1. Die Auflösung ist das Letzte, was sinkt. Erst fallen die Effekte weg (Tiefenunschärfe, dann Bloom), dann die Pixeldichte, dann die Bildrate.
//  2. Die Pixeldichte fällt nie unter DPR_MIN (auf Retina 1,5); auf Bildschirmen mit weniger nie unter die des Geräts.
//  3. Jede Absenkung kann sich erholen: Hält die Szene eine Weile den Takt, geht es eine Stufe hinauf. Scheitert der Versuch, verdoppelt sich
//     die Wartezeit (Hysterese, kein Pendeln).
//  4. Gemessen wird der Bildtakt des Browsers nach einem gezeichneten Bild (Median über ein Fenster), nicht die Zahl der gezeichneten Bilder:
//     Die Szene zeichnet in Ruhe absichtlich seltener, und nach einer Pause fehlen Bilder. Beides galt vorher als „zu langsam“.
//  5. Bringt die ganze Leiter nichts (der Takt ist unten so niedrig wie oben), bremst nicht die Szene, sondern das Gerät (Stromsparmodus
//     drosselt auf 30 Bilder): dann zurück nach oben, und dieser Takt gilt als erreichbares Ziel, bis er wieder steigt.

export interface Stufe {
  /** Pixeldichte der Zeichenfläche */
  dpr: number;
  bloom: boolean;
  /** Tiefenunschärfe und Randunschärfe (mehrere Abfragen je Pixel) */
  dof: boolean;
  /** Bildrate, solange sich etwas bewegt */
  fps: number;
}
export interface Geraet {
  /** window.devicePixelRatio */
  geraetDpr: number;
  /** Obergrenze der Pixeldichte nach Geräteklasse */
  dprMax: number;
  bloom: boolean; dof: boolean; fps: number;
}

export const DPR_MIN = 1.5;
/** Untergrenze der Pixeldichte: auf Retina 1,5; ein Bildschirm mit weniger wird nie unter seine eigene Dichte gezeichnet */
export const dprUntergrenze = (geraetDpr: number) => Math.min(geraetDpr > 0 ? geraetDpr : 1, DPR_MIN);

/** Leiter der Stufen, beste zuerst. Reihenfolge: Tiefenunschärfe weg, Bloom weg, Pixeldichte auf die Untergrenze, Bildrate 30. */
export function leiter(g: Geraet): Stufe[] {
  const dev = g.geraetDpr > 0 ? g.geraetDpr : 1;
  const unten = dprUntergrenze(dev); const oben = Math.max(Math.min(dev, g.dprMax), unten);
  const l: Stufe[] = [{ dpr: oben, bloom: g.bloom, dof: g.dof, fps: g.fps }];
  if (g.dof) l.push({ dpr: oben, bloom: g.bloom, dof: false, fps: g.fps });
  if (g.bloom) l.push({ dpr: oben, bloom: false, dof: false, fps: g.fps });
  if (unten < oben) l.push({ dpr: unten, bloom: false, dof: false, fps: g.fps });
  if (g.fps > 30) l.push({ dpr: unten, bloom: false, dof: false, fps: 30 });
  return l;
}

export interface Regeln {
  /** Länge eines Messfensters und Mindestzahl der Proben darin */
  fensterMs: number; minProben: number;
  /** Unter diesem Anteil des Ziels gilt ein Fenster als langsam, ab diesem als gut (dazwischen: weder noch) */
  langsam: number; gut: number;
  /** So viele langsame Fenster in Folge senken die Stufe */
  langsamFolge: number;
  /** Erholung: so lange muss der Takt gut sein (Anfangswert, Obergrenze nach gescheiterten Versuchen) */
  erholungMs: number; erholungMaxMs: number;
  /** Fällt die Stufe so kurz nach dem Hinaufgehen wieder, war der Versuch verfrüht; hält sie so lange, gilt wieder der Anfangswert */
  probeMs: number; haltMs: number;
  /** Darunter ist die Szene auch auf der untersten Stufe nicht benutzbar (Rückfall auf 2D) */
  zuLangsamFps: number;
  /** Die unterste Stufe muss mindestens so viel schneller sein als die oberste, sonst gilt der Takt als vom Gerät gedeckelt */
  deckelGewinn: number;
}
export const REGELN: Regeln = { fensterMs: 2000, minProben: 4, langsam: .72, gut: .9, langsamFolge: 2, erholungMs: 10000, erholungMaxMs: 300000, probeMs: 20000, haltMs: 60000, zuLangsamFps: 16, deckelGewinn: 1.15 };

export type Ereignis = { art: 'stufe'; stufe: number; grund: string } | { art: 'zuLangsam'; grund: string } | null;

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export class Qualitaet {
  stufe = 0;
  /** Vom Gerät gedeckelter Bildtakt (Bilder je Sekunde) oder null */
  deckel: number | null = null;
  private proben: number[] = []; private start = -1;
  private langsamN = 0; private gutSeit = -1; private warte: number; private hochAm = -1;
  private obenBps: number | null = null; private pruefeDeckel = false;
  readonly leiter: Stufe[]; readonly r: Regeln;
  constructor(l: Stufe[], r: Regeln = REGELN) { if (!l.length) throw new Error('Leiter ohne Stufe'); this.leiter = l; this.r = r; this.warte = r.erholungMs; }

  get aktuell(): Stufe { return this.leiter[this.stufe]; }
  /** Wartezeit bis zum nächsten Versuch hinauf (ms), für Anzeige und Prüfung */
  get wartezeit() { return this.warte; }

  /** Unterbrechung (Pause, Tab im Hintergrund, Größenänderung, Stufenwechsel): das laufende Messfenster verfällt, die gute Folge beginnt neu. */
  unterbrich() { this.proben.length = 0; this.start = -1; this.gutSeit = -1; }

  /** Stufe von außen setzen (Prüfung, künstliche Absenkung). Die Regelung läuft danach normal weiter. */
  setze(stufe: number) { this.stufe = Math.min(this.leiter.length - 1, Math.max(0, Math.round(stufe))); this.langsamN = 0; this.hochAm = -1; this.pruefeDeckel = false; this.unterbrich(); }

  /** Eine Probe: Zeit (ms) vom gezeichneten Bild bis zum nächsten Bildtakt des Browsers; `jetzt` in ms (monoton). Liefert einen Wechsel oder null. */
  probe(ms: number, jetzt: number): Ereignis {
    if (!(ms > 0) || !Number.isFinite(ms)) return null;
    if (this.start < 0) this.start = jetzt - ms;
    this.proben.push(ms);
    if (jetzt - this.start < this.r.fensterMs || this.proben.length < this.r.minProben) return null;
    const bps = 1000 / median(this.proben);
    this.proben.length = 0; this.start = -1;
    return this.fenster(bps, jetzt);
  }

  /** Ein Messfenster auswerten: `bps` = erreichbarer Bildtakt (Bilder je Sekunde). Öffentlich für die Prüfung. */
  fenster(bps: number, jetzt: number): Ereignis {
    const r = this.r; const letzte = this.leiter.length - 1; const b = Math.round(bps);
    if (this.deckel !== null && bps > this.deckel * 1.2) this.deckel = null; // das Gerät bremst nicht mehr
    if (this.hochAm >= 0 && jetzt - this.hochAm > r.haltMs) { this.hochAm = -1; this.warte = r.erholungMs; } // der Versuch hinauf hat gehalten
    const ziel = Math.min(this.aktuell.fps, this.deckel ?? Infinity);

    // Unten angekommen: Hat die Leiter etwas gebracht? Wenn nicht, bremst das Gerät (Stromsparmodus) und nicht die Szene.
    if (this.pruefeDeckel && this.stufe === letzte) {
      this.pruefeDeckel = false;
      if (this.obenBps !== null && bps >= r.zuLangsamFps && bps < this.obenBps * r.deckelGewinn) {
        this.deckel = bps; this.stufe = 0; this.langsamN = 0; this.hochAm = -1; this.unterbrich();
        return { art: 'stufe', stufe: 0, grund: `Bildtakt vom Gerät begrenzt (${b}), volle Qualität` };
      }
    }

    if (bps < r.langsam * ziel) {
      this.gutSeit = -1;
      if (++this.langsamN < r.langsamFolge) return null;
      this.langsamN = 0;
      if (this.stufe < letzte) {
        if (this.stufe === 0) this.obenBps = bps;
        if (this.hochAm >= 0 && jetzt - this.hochAm < r.probeMs) this.warte = Math.min(this.warte * 2, r.erholungMaxMs); // verfrüht hinaufgegangen
        this.hochAm = -1;
        this.stufe = bps < r.zuLangsamFps ? letzte : this.stufe + 1; // weit unter dem Ziel: gleich ganz hinunter
        this.pruefeDeckel = this.stufe === letzte;
        this.unterbrich();
        return { art: 'stufe', stufe: this.stufe, grund: `Bildtakt ${b} < ${Math.round(r.langsam * ziel)}` };
      }
      if (bps < r.zuLangsamFps) return { art: 'zuLangsam', grund: `zu langsam (${b} Bilder/s)` };
      return null;
    }
    this.langsamN = 0;

    // Erholung: Der Takt muss für die Stufe darüber reichen, und zwar eine Wartezeit lang ohne Unterbrechung.
    if (this.stufe > 0) {
      const zielHoch = Math.min(this.leiter[this.stufe - 1].fps, this.deckel ?? Infinity);
      if (bps >= r.gut * zielHoch) {
        if (this.gutSeit < 0) this.gutSeit = jetzt - r.fensterMs;
        if (jetzt - this.gutSeit >= this.warte) {
          this.stufe--; this.hochAm = jetzt; this.unterbrich();
          return { art: 'stufe', stufe: this.stufe, grund: `Bildtakt ${b} hält, eine Stufe hinauf` };
        }
      } else this.gutSeit = -1;
    }
    return null;
  }
}

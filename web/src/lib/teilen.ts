// Ablauf „Teilen“ für einen Anhang, ohne React (in Node testbar: tests/teilen-ablauf.test.mjs).
// Am iPhone muss navigator.share() direkt in der Nutzergeste laufen. Ein Netzabruf zwischen Tippen und share() kann sie aufbrauchen
// (NotAllowedError). Deshalb liegt die Datei vor dem Tippen schon bereit:
// - kleine Dateien (bis `vorab` Bytes) lädt der Knopf beim Anzeigen vorab,
// - größere Dateien und „Daten sparen“: erstes Tippen „Vorbereiten“ (lädt), zweites Tippen teilt,
// - über MAX_TEILEN oder ohne Share-API: Herunterladen.

/** Vorab-Laden in Listen (Inbox-Anhänge): höchstens 5 MB je Datei, sonst erst auf Tippen. */
export const VORAB_LISTE = 5 * 1024 * 1024;
/** Vorab-Laden in der Datei-Ansicht (eine Datei, bewusst geöffnet). */
export const VORAB_ANSICHT = 25 * 1024 * 1024;
/** Größte Datei, die überhaupt über das Teilen-Menü geht (Speicher am Handy); darüber nur Herunterladen. */
export const MAX_TEILEN = 25 * 1024 * 1024;

export type Zustand = 'pruefen' | 'vorbereiten' | 'laedt' | 'bereit' | 'teilt' | 'fehler' | 'download';
export type Meldung = { text: string; ton: 'info' | 'fehler' } | null;

export interface TeilenUmgebung {
  /** Datei holen; `null` = größer als `max` (laut Content-Length) */
  hole: (max: number, signal: AbortSignal) => Promise<Blob | null>;
  kannTeilen: (f: File) => boolean;
  teile: (f: File) => Promise<void>;
  datenSparen: boolean;
}

export const MELDUNG = {
  vorbereiten: { text: 'Große Datei: erst vorbereiten, dann noch einmal tippen zum Teilen', ton: 'info' },
  bereitNachTippen: { text: 'Bereit. Noch einmal tippen zum Teilen', ton: 'info' },
  ladeFehler: { text: 'Datei konnte nicht geladen werden', ton: 'fehler' },
  blockiert: { text: 'Teilen wurde blockiert, bitte noch einmal tippen', ton: 'fehler' },
  teilFehler: { text: 'Teilen hat nicht geklappt', ton: 'fehler' },
} as const satisfies Record<string, NonNullable<Meldung>>;

/**
 * Steuert einen Knopf. `melde` bekommt jede Änderung von Zustand und Meldung. `start()` beim Anzeigen, `tippe()` beim Tippen
 * (synchron bis share()), `ende()` beim Abbauen. Nach `ende()` oder einem neuen Laden meldet ein alter Abruf nichts mehr (C4).
 */
export class TeilenSteuerung {
  zustand: Zustand = 'pruefen';
  meldung: Meldung = null;
  /** true: Datei wurde erst auf Tippen geladen → Knopf sagt „Jetzt teilen“ */
  aufTippen = false;
  private datei: File | null = null;
  private ac: AbortController | null = null;
  private u: TeilenUmgebung;
  private name: string;
  private typ: string;
  private melde: () => void;

  constructor(u: TeilenUmgebung, name: string, typ: string, melde: () => void) {
    this.u = u; this.name = name; this.typ = typ; this.melde = melde;
  }

  private setze(z: Zustand, m: Meldung = this.meldung) { this.zustand = z; this.meldung = m; this.melde(); }

  start(bytes: number | null | undefined, vorab: number) {
    if (!this.u.kannTeilen(new File([''], this.name, { type: this.typ })) || (bytes != null && bytes > MAX_TEILEN)) return this.setze('download', null);
    if (this.u.datenSparen || (bytes != null && bytes > vorab)) return this.setze('vorbereiten', MELDUNG.vorbereiten);
    void this.lade(vorab, false);
  }

  ende() { this.ac?.abort(); this.ac = null; }

  async lade(max: number, manuell: boolean) {
    this.ac?.abort();
    const ac = new AbortController(); this.ac = ac;
    this.datei = null; this.aufTippen = manuell;
    this.setze('laedt', null);
    try {
      const blob = await this.u.hole(max, ac.signal);
      if (ac.signal.aborted) return; // abgebaut oder neu geladen: nichts mehr setzen (C4)
      if (!blob) return manuell ? this.setze('download', null) : this.setze('vorbereiten', MELDUNG.vorbereiten);
      const f = new File([blob], this.name, { type: blob.type || this.typ });
      if (!this.u.kannTeilen(f)) return this.setze('download', null);
      this.datei = f;
      this.setze('bereit', manuell ? MELDUNG.bereitNachTippen : null);
    } catch {
      if (ac.signal.aborted) return;
      this.setze('fehler', MELDUNG.ladeFehler);
    }
  }

  /** Tippen. Teilen ruft share() ohne await davor auf. Während „lädt“ und „teilt“ wird Tippen ignoriert (C5). */
  tippe() {
    if (this.zustand === 'laedt' || this.zustand === 'teilt' || this.zustand === 'download' || this.zustand === 'pruefen') return;
    const f = this.datei;
    if (!f) { void this.lade(MAX_TEILEN, true); return; } // vorbereiten oder Ladefehler: (neu) laden, danach noch einmal tippen
    this.setze('teilt', null);
    const scheitert = (e: unknown) => {
      const n = e instanceof Error || (typeof DOMException !== 'undefined' && e instanceof DOMException) ? (e as Error).name : '';
      if (n === 'AbortError') return this.setze('bereit', null); // Teilen-Menü geschlossen
      this.setze('fehler', n === 'NotAllowedError' ? MELDUNG.blockiert : MELDUNG.teilFehler);
    };
    try { this.u.teile(f).then(() => this.setze('bereit', null), scheitert); } catch (e) { scheitert(e); }
  }

  /** Datei liegt bereit (für den Text „Erneut teilen“ statt „Erneut laden“) */
  get hatDatei() { return this.datei !== null; }
}

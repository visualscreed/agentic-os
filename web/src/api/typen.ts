// Formate der Server-API (server/http/server.mjs). Die Inbox folgt cockpit.inbox/1 (PLAN 3.3).
export type Art = 'frage' | 'freigabe' | 'info' | 'auftrag';   // D1k: 'auftrag' (vom Inhaber aus dem Cockpit, Ziel = Projekt oder hq)
export type InboxStatus = 'offen' | 'beantwortet' | 'erledigt' | 'zurueckgezogen';

export interface Anhang { name: string; datei: string | null; artefakt: string | null; art: string | null; bytes?: number | null }
/** Ein Schritt im Verlauf; `notiz` z. B. „Ticket benutzt“ (Wache) oder „Ticket zurückgezogen“. */
export interface VerlaufSchritt { zeit: string; status: InboxStatus; von: string; notiz?: string }
export interface InboxEintrag {
  schema: string; id: string; version: number; erstellt: string; aktualisiert: string;
  projekt: string; art: Art; titel: string; frage: string;
  optionen: { id: string; label: string; beschreibung?: string }[];
  empfehlung: { option: string | null; grund: string } | null;
  dringlichkeit: 'normal' | 'hoch'; frist: string | null; anhaenge: Anhang[];
  von: { agent: string; sitzung_name?: string | null; session_id?: string | null; rc_session?: string | null };
  status: InboxStatus;
  antwort: { text: string; option: string | null; von: string; kanal: 'app' | 'cockpit'; zeit: string } | null;
  verlauf: VerlaufSchritt[];
  /** D1k: Einmal-Ticket (nur bei art 'freigabe' für Deploy, Push, Merge) */
  ticket?: Ticket | null;
  /** D1k: Ergebnis-Eintrag → Kennung des Auftrags, auf den er antwortet */
  bezug?: string | null;
  /** D1k: Auftrag → Kennung des Ergebnis-Eintrags, sobald es ihn gibt (vom Server aus `bezug` abgeleitet) */
  ergebnis?: string | null;
  /** D1k: letzte Zustellung aus dem Cockpit (Antwort oder Auftrag): gespeichert → angekommen bzw. nicht erreicht */
  zustellung?: Zustellung | null;
  /** D1k: Auftrag echt aus dem Cockpit (Liste des Servers und gleicher Prüfwert) */
  echt?: boolean;
  /** D1k: Antwort echt über das Cockpit gegeben (Liste des Servers und gleicher Prüfwert) */
  antwort_echt?: boolean;
  /** D1k: Prüfwert der angezeigten Frage; nur bei Einträgen, die man beantworten kann. Geht mit der Antwort zurück an den Server. */
  frage_pruefwert?: string;
  /** D1k: Herkunft eines Auftrags ('cockpit' oder 'agent') */
  quelle?: string;
}
/** D1k: Zustellung einer Antwort oder eines Auftrags an die Sitzung (Bote). `sitzung` = Anzeigename („HQ“, Projektname); null ohne Ziel. */
export interface Zustellung { status: 'gespeichert' | 'angekommen' | 'nicht_erreicht'; zeit: string; sitzung: string | null }
/** D1k: Zustand eines Einmal-Tickets (vom Server). 'unbekannt' = lesende Instanz ohne Schlüsseldatei: Stand nur im Tailnet prüfbar. */
export type TicketZustand = 'offen' | 'freigegeben' | 'ausgefuehrt' | 'abgelaufen' | 'abgelehnt' | 'unbekannt';
/** D1k: Einmal-Ticket. `kurz` = genaue Aktion in einem Satz, `angaben` = Zeilen der Karte, `befehl` = Befehl, den die Wache prüft. */
export interface Ticket {
  aktion: 'deploy' | 'push' | 'merge'; kurz: string;
  angaben: { k: string; v: string; mono?: boolean }[];
  befehl: string; gueltig_min: number; zustand: TicketZustand;
  freigegeben?: string | null; gueltig_bis?: string | null; verbraucht?: string | null; abgelehnt?: string | null; grund?: string | null;
  zurueckgezogen?: boolean;
}
export interface InboxFehler { datei: string; grund: string }

export interface Projekt { slug: string; name: string; status: 'aktiv' | 'pausiert' | 'abgeschlossen'; repo?: string | null; worktrees?: boolean; artefakt_ordner?: string[] }
export type Stand =
  | { status: 'fehlt' } | { status: 'ausfall' }
  | { status: 'ok'; updated_at: string; alter: number; veraltet: boolean; projekt: string; datum: string; stand: string; naechster: string; wartet: string; entschieden: string; live: string };

export interface Datei { id: string; name: string; art: string; bytes: number; zeit: string; bild?: { w: number; h: number } }
export interface Artefakt { id: string; buendel: boolean; art: string; projekt: string | null; titel: string; beschreibung?: string; ordner: string; zeit: string; von: string | null; anzahl: number; dateien: Datei[] }
export interface ArtefaktListe { gesamt: number; artefakte: Artefakt[]; arten: string[]; projekte: (string | null)[] }
export interface DateiText { id: string; name: string; html: string; gekuerzt: boolean }
export interface EntwurfZugang { url: string; ablauf: string }

export type SkillStatus = 'neu' | 'geändert' | 'gelöscht' | 'unverändert';
export interface Skill {
  name: string; art: 'skill' | 'agent'; status: SkillStatus; agent: string | null; zeit: string | null;
  quelle: 'git' | 'pruefwert'; commit?: string; beschreibung: string; projekt: string | null; dateien: { name: string; status: string }[];
}
export interface DiffZeile { t: string; n?: number; text: string }
export interface DiffDatei { datei: string; zeilen: DiffZeile[]; gekuerzt?: { gezeigt: number; gesamt: number } }
export interface SkillDetail extends Skill { diff: DiffDatei[] }

export interface Commit { hash: string; zeit: string; autor: string; agent: string | null; text: string }
export interface CommitInfo { haupt?: string; main: Commit[]; branches: { name: string; neu: number; zeit: string; autor: string; agent: string | null; text: string }[]; gesamt_main?: number; ausfall?: boolean }

export interface Quelle { id: string; label: string; ok: boolean; detail: string; hinweis?: string }
export interface Agent {
  id: string; name: string; rolle: string; kuerzel: string;
  /** Farbidentität aus der Konfiguration des Mandanten: [dunkel, hell] oder [dunkel, hell, Körper] als #rrggbb. Fehlt sie, gilt der Standard-Satz. */
  farbe?: [string, string] | [string, string, string];
}
export type AgentZustand = 'arbeitet' | 'wartet' | 'bereit' | 'still' | 'fehler';
export interface AgentLage { agent: Agent; zustand: AgentZustand; offen: number; detail: string; lebenszeichen: string | null }

export type OrbitArt = 'entwurf' | 'pdf' | 'bild' | 'bericht' | 'commit' | 'skill';
export interface OrbitObjekt {
  id: string; art: OrbitArt; agent: string; zeit: string;
  /** Alter in Tagen (Bruchteil) zum Zeitpunkt des Scans */
  alter: number; titel: string;
  /** Anzahl gebündelter Dateien oder Commits (1 = Einzelobjekt) */
  n: number; projekt: string | null;
  /** Adresse der Detailansicht, z. B. /artefakte/<id> */
  ziel: string; status?: 'neu' | 'geändert';
  /** Kennungen, unter denen die Suche dieses Objekt findet */
  ids: string[];
  /** D1j: woran das Objekt kreist: Projekt-Slug oder 'hq' (ohne Projekt) */
  gruppe: string;
  /** D1j: Sammelobjekt „N ältere …“ (kein Punkt, nur Liste und Zähler) */
  sammel?: boolean;
  /** D1j: Reihenfolge der Aufnahme beim Server (gerechte Verteilung); eine Stufe mit Budget b zeigt die Punkte mit rang < b */
  rang?: number;
}

/** D1j: Projekt im Orbit, wie es der Server liefert (server/projekte.mjs). Platz, Farbe und Zeichen rechnet der Server. */
export interface ProjektLage {
  slug: string; name: string; status: 'aktiv' | 'pausiert' | 'abgeschlossen';
  /** index = Platz in Register-Reihenfolge, bahn 0 = innen, winkel in Grad (−90 = oben) */
  platz: { index: number; bahn: number; winkel: number };
  /** [dunkel, hell, Körper] als #rrggbb */
  farbe: [string, string, string]; zeichen: string; gedaempft: boolean;
  /** offene Fragen und Freigaben (Infos zählen nicht), davon überfällig; neu = Objekte seit dem letzten Besuch */
  offen: number; ueberfaellig: number; neu: number; zustand: 'wartet' | 'bereit';
  /** D1l: An dem Projekt wird gerade gearbeitet (Reiter beschäftigt oder offene Laufmarke). Beide Instanzen. */
  laeuft?: boolean;
  /** D1l: Was läuft, höchstens 5, älteste zuerst. NUR die schreibende Instanz (Tailscale); die Cloudflare-Instanz liefert das Feld nicht. */
  laeufe?: Lauf[];
}

/** D1l: Rolle einer Laufmarke (Q2). Unbekannte Werte zeigt die Oberfläche als „sonstiges“. */
export type LaufRolle = 'designer' | 'researcher' | 'coder' | 'librarian' | 'sonstiges';
/** D1l: Ein Lauf. quelle 'reiter' = der Chat des Reiters arbeitet (Q1, ohne Rolle); 'lauf' = Laufmarke eines Subagents (Q2).
 *  von = wer die Marke schrieb (HQ oder der Reiter des Projekts); seit = Start (Q2: start, Q1: statusUpdatedAt). Kein Text, keine Kennungen. */
export interface Lauf { quelle: 'reiter' | 'lauf'; rolle: LaufRolle | null; von: 'hq' | 'reiter' | null; seit: string }
/** D1l: Arbeitet das HQ selbst (rc-hq beschäftigt oder Laufmarke mit projekt 'hq')? laeufe nur auf der schreibenden Instanz. */
export interface HqLauf { laeuft: boolean; laeufe?: Lauf[] }

export interface Kern {
  system: { anzeige_name: string; version: string; index_zeit: string; generation: number; scan_sekunden: number; letzter_besuch: string; quellen: Quelle[]; gedaechtnis: boolean; agenten_live: boolean };
  /** nutzer: Name des Inhabers aus dem Register (Antworten und Aufträge aus dem Cockpit tragen ihn); Anzeige „Du“ */
  register: { projekte: Projekt[]; nutzer?: string | null };
  inbox: InboxEintrag[]; fehler: InboxFehler[];
  stand: Record<string, Stand>; commits: Record<string, CommitInfo>; skills: Skill[];
  erkannt: { name: string; art: string; zeit: string }[];
  agenten: AgentLage[]; orbit: { tage: number; objekte: OrbitObjekt[]; projekte: ProjektLage[]; /** D1l */ hq?: HqLauf };
  neu: { seit: string; artefakte: number; commits: number; skills: number };
  artefakte_anzahl: number; artefakte_letzte: Record<string, Artefakt[]>;
  /** D1j: Anzeigename je Urheber-Kennung (server/urheber.mjs) */
  urheber: Record<string, string>;
}
export interface SystemInfo {
  anzeige_name: string; version: string; index_zeit: string; scan_ms: number; scan_sekunden: number; quellen: Quelle[];
  ausgeblendet: { geheimnis: number; thema: number }; passkeys: number; gedaechtnis: boolean; sitzung_bis: string;
}
export interface AuthStatus {
  /** Identitätsquelle der Instanz; „tailscale“ (Feld unten) ist der Stand der Prüfung, gleich welcher Quelle. */
  quelle?: 'tailscale' | 'cloudflare-access' | 'keine';
  /** Fehlt, solange die Identität (Tailscale bzw. Cloudflare Access) nicht geprüft ist. */
  name?: string; angemeldet: boolean; tailscale: 'ok' | 'aus' | 'nicht_freigegeben'; eingerichtet: boolean;
  sitzung_grund: string | null; darf_registrieren: boolean; gesperrt_s: number; passkeys?: number; sitzung_bis?: string;
  /** D1k: Diese Instanz darf schreiben (Antworten, Aufträge, Tickets). Cloudflare-Instanz: false. */
  schreiben?: boolean;
  /** D1k: Adresse der schreibenden Instanz im Tailnet (nur Anzeige als Link „Im Tailnet öffnen“), optional */
  schreib_url?: string | null;
  /** D1k: Sprache in Text umwandeln ist auf dieser Instanz eingerichtet */
  sprache?: boolean;
  /** 0.5.2: Adresse des Vorschau-Dienstes für Entwürfe (nur Tailscale-Instanz), sonst null */
  entwuerfe_url?: string | null;
}

export type Gruppe = 'inbox' | 'projekte' | 'artefakte' | 'skills' | 'commits' | 'gedaechtnis';
export interface Treffer { id: string; gruppe: Gruppe; titel: string; meta: string; ziel: string; orbit_ids: string[]; zeit?: string; art?: string; snippet?: string; score: number }
export interface SuchAntwort { q: string; dauer_ms: number; index_alter_s: number; gruppen: { gruppe: Gruppe; gesamt: number; treffer: Treffer[] }[] }
export interface GedaechtnisAntwort { quelle: string; treffer: Treffer[]; dauer_ms: number }

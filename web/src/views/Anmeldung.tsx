// Anmeldung mit Passkey und Einrichtung über den Einmal-Link. Zeigt nie Daten des Cockpits.
// Der Einladungs-Code steht hinter dem „#“ der Adresse: Er erreicht den Server nur im Anfragekörper, nie in einer Adresse oder einem Protokoll.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useDaten } from '../data/Daten';
import { bereiteAnmeldungVor, bereiteRegistrierungVor, deuteFehler, meldeAn, nochFrisch, passkeysMoeglich, registriere, type RegistrierVorbereitung } from '../api/passkey';
import { Banner } from '../components/ui';
import { Icon } from '../components/Icon';
import { go } from '../lib/router';
import { mmss } from '../lib/time';

type Zustand =
  | 'laedt' | 'bereit' | 'pruefung' | 'abgebrochen' | 'fehlgeschlagen' | 'gesperrt' | 'nicht-freigegeben' | 'sitzung-abgelaufen' | 'nicht-unterstuetzt' | 'nicht-eingerichtet' | 'verbindung'
  | 'einladung' | 'einladung-pruefung' | 'einladung-abgelaufen' | 'einladung-benutzt' | 'einladung-ungueltig' | 'einladung-fertig' | 'schon-vorhanden';
type Tone = '' | 'err' | 'ok' | 'warn';

function geraeteName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android-Gerät';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows-Rechner';
  return 'Mein Gerät';
}

/** Zählt Sekunden bis zu einem Zeitpunkt herunter (0, wenn vorbei). */
function useRest(bis: number | null) {
  const [, setN] = useState(0);
  useEffect(() => { if (!bis) return; const id = setInterval(() => setN((x) => x + 1), 1000); return () => clearInterval(id); }, [bis]);
  return bis ? Math.max(0, Math.ceil((bis - Date.now()) / 1000)) : 0;
}

export default function Anmeldung({ einladung = false }: { einladung?: boolean }) {
  const { status, abmeldeGrund, nachAnmeldung, phase } = useDaten();
  const name = status?.name ?? 'Cockpit';
  const [z, setZ] = useState<Zustand>('laedt');
  const [sperreBis, setSperreBis] = useState<number | null>(null);
  const [geraet, setGeraet] = useState(geraeteName);
  const [anzahl, setAnzahl] = useState(0);
  const token = useRef<string | null>(null);
  const anm = useRef<Awaited<ReturnType<typeof bereiteAnmeldungVor>> | null>(null);
  const reg = useRef<RegistrierVorbereitung | null>(null);
  const [linkBis, setLinkBis] = useState<number | null>(null);
  const sperrRest = useRest(z === 'gesperrt' ? sperreBis : null);
  const linkRest = useRest(z === 'einladung' ? linkBis : null);

  const setzeFehler = useCallback((e: unknown) => {
    const f = deuteFehler(e);
    if (f.art === 'gesperrt') { setSperreBis(Date.now() + (f.warten_s ?? 300) * 1000); setZ('gesperrt'); } else setZ(f.art);
  }, []);

  // ---- Einladung: Code aus der Adresse nehmen (und dort entfernen), Gültigkeit beim Server erfragen ----
  const holeRegistrierung = useCallback(async () => {
    try { const v = await bereiteRegistrierungVor(token.current); reg.current = v; setLinkBis(Date.parse(v.ablauf)); setZ('einladung'); } catch (e) { reg.current = null; setzeFehler(e); }
  }, [setzeFehler]);
  // Wird ein Einladungs-Link in die schon offene Seite eingefügt, ändert sich nur der Teil hinter „#“: dann neu auswerten.
  const [hashLauf, setHashLauf] = useState(0);
  useEffect(() => { if (!einladung) return; const on = () => setHashLauf((n) => n + 1); window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on); }, [einladung]);
  useEffect(() => {
    if (!einladung) return;
    const m = /^#t=([A-Za-z0-9_-]{20,200})$/.exec(location.hash);
    if (m) { token.current = m[1]; history.replaceState(null, '', location.pathname); }
    if (!passkeysMoeglich()) { setZ('nicht-unterstuetzt'); return; }
    if (!token.current && phase === 'start') return; // Status abwarten: ohne Code geht es nur direkt nach der ersten Einrichtung
    if (!token.current && !(status?.angemeldet && status.darf_registrieren)) { setZ('einladung-ungueltig'); return; }
    void holeRegistrierung();
  }, [einladung, phase, hashLauf]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Anmeldung: Ausgangszustand aus dem Status, Abfrage vorab holen ----
  const holeAnmeldung = useCallback(async () => { try { anm.current = await bereiteAnmeldungVor(); } catch (e) { anm.current = null; setzeFehler(e); } }, [setzeFehler]);
  useEffect(() => {
    if (einladung || !status) return;
    if (!passkeysMoeglich()) { setZ('nicht-unterstuetzt'); return; }
    if (status.tailscale === 'nicht_freigegeben') { setZ('nicht-freigegeben'); return; }
    if (status.gesperrt_s > 0) { setSperreBis(Date.now() + status.gesperrt_s * 1000); setZ('gesperrt'); return; }
    if (!status.eingerichtet) { setZ('nicht-eingerichtet'); return; }
    setZ(abmeldeGrund === 'abgelaufen' ? 'sitzung-abgelaufen' : 'bereit');
    void holeAnmeldung();
  }, [einladung, status, abmeldeGrund, holeAnmeldung]);
  useEffect(() => { if (z === 'gesperrt' && sperreBis && sperrRest === 0) { setZ('bereit'); void holeAnmeldung(); } }, [z, sperreBis, sperrRest, holeAnmeldung]);
  useEffect(() => { if (z === 'einladung' && linkBis && linkRest === 0) setZ('einladung-abgelaufen'); }, [z, linkBis, linkRest]);

  const anmelden = async () => {
    setZ('pruefung');
    try {
      if (!nochFrisch(anm.current)) anm.current = await bereiteAnmeldungVor();
      const v = anm.current; anm.current = null;
      await meldeAn(v);
      await nachAnmeldung();
    } catch (e) { setzeFehler(e); void holeAnmeldung(); }
  };
  const anlegen = async () => {
    setZ('einladung-pruefung');
    try {
      if (!nochFrisch(reg.current)) reg.current = await bereiteRegistrierungVor(token.current);
      const v = reg.current; reg.current = null;
      const r = await registriere(v, token.current, geraet.trim() || geraeteName());
      token.current = null; // der Code ist verbraucht; ein zweiter Passkey läuft über die frische Sitzung
      setAnzahl(r.anzahl); setZ('einladung-fertig');
    } catch (e) {
      const f = deuteFehler(e);
      // Abbruch am Gerät oder abgelehnter Passkey: die Einladung bleibt gültig. Neue Abfrage holen, dann den Grund zeigen.
      if (f.art === 'abgebrochen' || f.art === 'fehlgeschlagen') { await holeRegistrierung(); if (reg.current) setZ(f.art); } else setzeFehler(e);
    }
  };
  const zumCockpit = async () => { go('/', { ersetzen: true }); await nachAnmeldung(); };

  const Gross = ({ onClick, icon = 'fingerprint', children }: { onClick: () => void; icon?: string; children: ReactNode }) => <button type="button" className="btn btn-primary auth__big" onClick={onClick}><Icon name={icon} size={22} />{children}</button>;
  const Warte = ({ children }: { children: ReactNode }) => <span className="btn btn-primary auth__big" aria-disabled="true" role="status"><span className="spinner" aria-hidden="true" />{children}</span>;
  const befehl = <p className="auth__code">agentic-os einladung &lt;mandant&gt;</p>;

  const cf = status?.quelle === 'cloudflare-access';
  let b: { icon: string; tone?: Tone; title: string; text: string; body: ReactNode; foot?: string };
  switch (z) {
    case 'laedt': b = { icon: 'fingerprint', title: 'Einen Moment', text: 'Die Anmeldung wird vorbereitet.', body: <Warte>Lädt …</Warte> }; break;
    case 'pruefung': b = { icon: 'fingerprint', title: 'Passkey wird geprüft', text: 'Bestätige die Abfrage auf deinem Gerät.', body: <Warte>Prüfe …</Warte> }; break;
    case 'abgebrochen': b = einladung
      ? { icon: 'alert', tone: 'warn', title: 'Einrichtung abgebrochen', text: 'Die Abfrage wurde abgebrochen. Es wurde kein Passkey angelegt.', body: <Gross onClick={() => setZ('einladung')} icon="key">Noch einmal versuchen</Gross> }
      : { icon: 'alert', tone: 'warn', title: 'Anmeldung abgebrochen', text: 'Die Abfrage wurde abgebrochen oder hat dich nicht erkannt. Es wurde nichts geändert.', body: <Gross onClick={() => void anmelden()}>Noch einmal versuchen</Gross>, foot: 'Hilft das nicht: Wähle in der Abfrage „Anderes Gerät“ oder nutze deinen zweiten Passkey.' };
      break;
    case 'fehlgeschlagen': b = einladung
      ? { icon: 'x', tone: 'err', title: 'Passkey nicht angelegt', text: 'Das Gerät hat keinen gültigen Passkey geliefert. Verlangt wird eine Bestätigung mit Face ID, Fingerabdruck oder Geräte-Code.', body: <Gross onClick={() => setZ('einladung')} icon="key">Noch einmal versuchen</Gross> }
      : { icon: 'x', tone: 'err', title: 'Anmeldung nicht möglich', text: 'Dieser Passkey ist für dieses Cockpit nicht hinterlegt.', body: <><Banner kind="err" title="Passkey nicht erkannt" text="Möglicherweise wurde er für eine andere Adresse angelegt." /><Gross onClick={() => void anmelden()}>Anderen Passkey wählen</Gross></>, foot: 'Wurde der Rechnername geändert, sind alte Passkeys unbrauchbar. Dann hilft ein neuer Einladungs-Link.' };
      break;
    case 'gesperrt': b = { icon: 'lock', tone: 'warn', title: 'Zu viele Versuche', text: 'Aus Sicherheitsgründen ist die Anmeldung kurz gesperrt.', body: <span className="btn btn-secondary auth__big tnum" aria-disabled="true" role="timer">Erneut möglich in {mmss(sperrRest)}</span> }; break;
    case 'nicht-freigegeben': b = { icon: 'shield', tone: 'err', title: cf ? 'Dieser Zugang ist nicht freigegeben' : 'Dieses Tailscale-Konto ist nicht freigegeben', text: 'Das Cockpit erlaubt nur die in der Konfiguration eingetragenen Konten.', body: <Banner kind="err" title="Kein Zugriff" text={cf ? 'Melde dich bei Cloudflare Access mit der freigegebenen E-Mail an und lade die Seite neu.' : 'Melde dich in Tailscale mit dem freigegebenen Konto an und lade die Seite neu.'} />, foot: 'Es werden keine Daten angezeigt.' }; break;
    case 'sitzung-abgelaufen': b = { icon: 'clock', tone: 'warn', title: 'Sitzung abgelaufen', text: 'Nach 2 Stunden ohne Aktivität oder 12 Stunden Gesamtdauer meldest du dich neu an.', body: <Gross onClick={() => void anmelden()}>Mit Passkey anmelden</Gross>, foot: 'Du landest wieder auf derselben Seite.' }; break;
    case 'nicht-unterstuetzt': b = { icon: 'alert', tone: 'warn', title: 'Passkeys werden nicht unterstützt', text: 'Dieser Browser oder dieses Gerät kann keine Passkeys nutzen.', body: <Banner kind="warn" title="Browser prüfen" text="Safari ab iOS 16 und aktuelle Browser am Desktop funktionieren." /> }; break;
    case 'nicht-eingerichtet': b = { icon: 'key', tone: 'warn', title: 'Noch kein Passkey eingerichtet', text: 'Für dieses Cockpit ist noch kein Passkey hinterlegt. Die Einrichtung läuft über einen Einmal-Link.', body: <><p>Erzeuge am Server einen Link und öffne ihn auf diesem Gerät:</p>{befehl}</>, foot: 'Der Link gilt 10 Minuten und nur einmal.' }; break;
    case 'verbindung': b = { icon: 'wifi-off', tone: 'warn', title: 'Keine Verbindung', text: cf ? 'Das Cockpit ist gerade nicht erreichbar. Prüfe die Internetverbindung.' : 'Das Cockpit ist gerade nicht erreichbar. Prüfe die Verbindung zum Tailnet.', body: <Gross onClick={() => location.reload()} icon="clock">Neu laden</Gross> }; break;
    case 'einladung': b = { icon: 'key', title: token.current ? 'Passkey einrichten' : 'Zweiten Passkey anlegen', text: token.current ? 'Mit diesem Einmal-Link legst du deinen Passkey an. Danach ist er an dieses Gerät gebunden.' : 'Ein zweiter Passkey auf einem anderen Gerät ist dein Ersatz, falls dieses verloren geht.',
      body: <>
        <span className="chip chip--warn tnum" role="timer"><Icon name="clock" size={14} />{token.current ? 'Link' : 'Einrichtung'} gültig noch {mmss(linkRest)}</span>
        <div className="field"><label htmlFor="gname">Name des Geräts</label><input className="input" id="gname" type="text" maxLength={40} autoComplete="off" value={geraet} onChange={(e) => setGeraet(e.target.value)} aria-describedby="gh" /></div>
        <p className="auth__hint" id="gh">Der Name hilft dir später, den richtigen Passkey zu erkennen.</p>
        <Gross onClick={() => void anlegen()} icon="key">Passkey anlegen</Gross>
        {!token.current && <button type="button" className="btn btn-secondary" onClick={() => void zumCockpit()}>Später, zum Cockpit</button>}
      </> }; break;
    case 'einladung-pruefung': b = { icon: 'key', title: 'Passkey wird angelegt', text: 'Bestätige die Abfrage auf deinem Gerät.', body: <Warte>Warte auf das Gerät …</Warte> }; break;
    case 'einladung-abgelaufen': b = { icon: 'clock', tone: 'err', title: 'Einladung abgelaufen', text: 'Einmal-Links gelten 10 Minuten und nur einmal.', body: <><Banner kind="err" title="Link nicht mehr gültig" text="Es wurde kein Passkey angelegt." /><p>Erzeuge am Server einen neuen Link:</p>{befehl}</> }; break;
    case 'einladung-benutzt': b = { icon: 'x', tone: 'err', title: 'Einladung schon benutzt', text: 'Mit diesem Link wurde bereits ein Passkey angelegt.', body: <><button type="button" className="btn btn-primary auth__big" onClick={() => go('/', { ersetzen: true })}><Icon name="fingerprint" size={22} />Zur Anmeldung</button><p>Für ein weiteres Gerät erzeugst du am Server einen neuen Link:</p>{befehl}</> }; break;
    case 'einladung-ungueltig': b = { icon: 'x', tone: 'err', title: 'Einladung ungültig', text: 'Dieser Link ist unvollständig oder gehört nicht zu diesem Cockpit.', body: <><p>Erzeuge am Server einen neuen Link und öffne ihn vollständig:</p>{befehl}<button type="button" className="btn btn-secondary" onClick={() => go('/', { ersetzen: true })}>Zur Anmeldung</button></> }; break;
    case 'schon-vorhanden': b = { icon: 'info', tone: 'warn', title: 'Auf diesem Gerät gibt es schon einen Passkey', text: 'Für dieses Cockpit ist hier bereits ein Passkey gespeichert. Ein Ersatz gehört auf ein anderes Gerät.', body: <button type="button" className="btn btn-primary auth__big" onClick={() => void zumCockpit()}>Zum Cockpit</button> }; break;
    case 'einladung-fertig': b = { icon: 'check', tone: 'ok', title: 'Passkey angelegt', text: anzahl >= 2 ? `Du bist angemeldet. Es sind jetzt ${anzahl} Passkeys hinterlegt.` : 'Du bist angemeldet. Lege in den nächsten 10 Minuten einen zweiten Passkey als Ersatz an, falls dieses Gerät verloren geht.',
      body: <><button type="button" className="btn btn-primary auth__big" onClick={() => void zumCockpit()}>Zum Cockpit</button>{anzahl < 2 && <button type="button" className="btn btn-secondary" onClick={() => { setZ('laedt'); void holeRegistrierung(); }}><Icon name="key" size={18} />Zweiten Passkey anlegen</button>}</>,
      foot: anzahl < 2 ? 'Den zweiten Passkey legst du am besten auf einem anderen Gerät an (in der Abfrage „Anderes Gerät“ wählen).' : undefined }; break;
    default: b = { icon: 'fingerprint', title: 'Anmelden', text: cf ? 'Zugang über Cloudflare Access geprüft. Bestätige mit Face ID oder deinem Passkey.' : 'Dieses Cockpit ist nur in deinem Tailnet erreichbar. Bestätige mit Face ID oder deinem Passkey.', body: <><Gross onClick={() => void anmelden()}>Mit Passkey anmelden</Gross><p className="auth__hint">{status?.tailscale === 'ok' && !cf ? 'Tailscale-Konto erkannt. ' : ''}Es wird kein Passwort verwendet.</p></>, foot: 'Passkey verloren? Am Server einen neuen Einladungs-Link erzeugen lassen.' };
  }

  useEffect(() => { document.title = `${b.title} · ${name}`; }, [b.title, name]);
  const tone = b.tone ? ` auth__icon--${b.tone}` : '';
  return (
    <main className="auth" id="main">
      <div className="auth__atmo" aria-hidden="true" />
      <div className="auth__card">
        <div className="auth__brand"><span className="logo" aria-hidden="true" />{name}</div>
        <span className={`auth__icon${tone}`}><span className="auth__ring" aria-hidden="true" /><Icon name={b.icon} size={34} /></span>
        <h1>{b.title}</h1>
        <p>{b.text}</p>
        {b.body}
      </div>
      {b.foot && <p className="auth__foot">{b.foot}</p>}
    </main>
  );
}

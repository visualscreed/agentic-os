import { useApp } from '../app/AppContext';
import type { Theme } from '../app/theme';
import { useAbruf, useDaten, useKern } from '../data/Daten';
import { pfade } from '../api/client';
import type { SystemInfo } from '../api/typen';
import { Banner, Chip, Sect } from '../components/ui';
import { Icon } from '../components/Icon';
import { dayTime, sekundenSeit } from '../lib/time';

export default function System() {
  const k = useKern();
  const { takt, status, abmelden, veraltet } = useDaten();
  const { theme, setTheme, orbitModus, setOrbitModus } = useApp();
  void takt;
  const { daten: sys } = useAbruf<SystemInfo>(pfade.system);
  const bad = k.system.quellen.some((q) => !q.ok);
  const th: [Theme, string, string][] = [['dunkel', 'Dunkel', 'moon'], ['hell', 'Hell', 'sun'], ['system', 'Wie das Gerät', 'layers']];
  return (
    <div className="view page">
      <header className="ph"><h1>System</h1><p className="ph__sub">Index vor {sekundenSeit(k.system.index_zeit)} Sekunden aktualisiert. Er erneuert sich alle {k.system.scan_sekunden} Sekunden, solange das Cockpit offen ist.</p></header>
      {veraltet && <Banner kind="warn" icon="wifi-off" title="Keine Verbindung zum Cockpit" text="Du siehst den letzten bekannten Stand." />}
      {bad && <Banner kind="warn" title="Mindestens eine Quelle ist ausgefallen" text="Die Seite lädt weiter. Betroffene Teile zeigen einen Hinweis." />}
      <div className="list">
        {k.system.quellen.map((q) => (
          <div key={q.id} className="row">
            <span className={`row__mark ${q.ok ? 'row__mark--ok' : 'row__mark--danger'}`}><Icon name={q.ok ? 'check' : 'alert'} /></span>
            <span className="row__body"><span className="row__title">{q.label}</span><span className="row__meta">{q.detail}{q.hinweis ? ' · ' + q.hinweis : ''}</span></span>
            <Chip kind={q.ok ? 'ok' : 'danger'}>{q.ok ? 'ok' : 'Ausfall'}</Chip>
          </div>
        ))}
      </div>
      <p className="sect__sub mt">Das Cockpit liest nur: Git-Verläufe, freigegebene Ordner, Projektstände aus einer festen Gedächtnis-Bank, Skill-Ordner und die Inbox. {k.system.gedaechtnis ? 'Die Suche fragt zusätzlich das Gedächtnis ab (mit Sperrliste).' : 'Die Gedächtnis-Suche ist ausgeschaltet.'}</p>

      <Sect id="sys-schutz" title="Schutz">
        <div className="card stand"><dl>
          <div><dt>Ausgeblendet seit dem Start des Dienstes</dt><dd>{sys ? `${sys.ausgeblendet.geheimnis} Stellen mit Geheimnis-Muster, ${sys.ausgeblendet.thema} mit gesperrtem Thema` : '…'}</dd></div>
          <div><dt>Passkeys</dt><dd>{sys ? sys.passkeys : status?.passkeys ?? '…'}{(sys?.passkeys ?? status?.passkeys ?? 2) < 2 ? ' · lege einen zweiten als Ersatz an (neuer Einladungs-Link am Server)' : ''}</dd></div>
          <div><dt>Sitzung gültig bis</dt><dd>{sys ? dayTime(sys.sitzung_bis) : '…'} · endet früher nach 2 Stunden ohne Aktivität</dd></div>
        </dl></div>
        {status?.darf_registrieren && <p className="mt"><a className="btn btn-secondary" href="/einladung">Zweiten Passkey jetzt anlegen</a></p>}
      </Sect>

      <Sect id="sys-th" title="Ansicht">
        <div className="seg seg--btn seg--wide" role="group" aria-label="Farbschema">
          {th.map(([key, l, ic]) => <button key={key} type="button" aria-pressed={theme === key} onClick={() => setTheme(key)}><Icon name={ic} size={18} />{l}</button>)}
        </div>
        <p className="sect__sub">Standard: „Wie das Gerät“. Bei Sonne hilft „Hell“.</p>
        <div className="seg seg--btn seg--wide mt" role="group" aria-label="Darstellung des Orbits">
          {([['auto', 'Orbit automatisch'], ['3d', 'Orbit in 3D'], ['2d', 'Orbit einfach (2D)']] as const).map(([key, l]) => <button key={key} type="button" aria-pressed={orbitModus === key} onClick={() => setOrbitModus(key)}>{l}</button>)}
        </div>
        <p className="sect__sub">Automatisch zeigt 3D nur, wenn das Gerät es trägt, und sonst die einfache Ansicht (auch bei reduzierter Bewegung, Datensparen und schwachem Akku). Die Wahl gilt, bis die Seite neu geladen wird.</p>
      </Sect>

      <div className="sect"><button type="button" className="btn btn-secondary" onClick={() => void abmelden()}><Icon name="lock" size={18} />Abmelden</button></div>
      <p className="syszeile mono">{k.system.anzeige_name} · Version {k.system.version}{sys ? ` · letzter Scan ${sys.scan_ms} ms` : ''}</p>
    </div>
  );
}

// Zeit- und Textformate. Zeitzone und Uhr kommen vom Gerät.
const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('de-DE', opts);
const fTime = fmt({ hour: '2-digit', minute: '2-digit', hour12: false });
const fDay = fmt({ day: '2-digit', month: '2-digit' });
const fLong = fmt({ day: 'numeric', month: 'long' });
const fWeek = fmt({ weekday: 'long', day: 'numeric', month: 'long' });

const jetzt = () => Date.now();
const gueltig = (iso: string | null | undefined): iso is string => !!iso && !Number.isNaN(Date.parse(iso));
export const time = (iso: string) => (gueltig(iso) ? fTime.format(new Date(iso)) : '–');
export const day = (iso: string) => (gueltig(iso) ? fDay.format(new Date(iso)) : '–');
export const dayTime = (iso: string) => `${day(iso)}, ${time(iso)}`;
export const longDate = (iso?: string) => fWeek.format(new Date(iso ?? jetzt()));
const tagBeginn = (d: string | number) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
const dayDiff = (iso: string) => Math.round((tagBeginn(jetzt()) - tagBeginn(iso)) / 86400000);

export function dayLabel(iso: string) {
  if (!gueltig(iso)) return '–';
  const d = dayDiff(iso);
  if (d === 0) return 'Heute';
  if (d === 1) return 'Gestern';
  return fLong.format(new Date(iso));
}
export function rel(iso: string | null | undefined) {
  if (!gueltig(iso)) return '–';
  const min = Math.round((jetzt() - Date.parse(iso)) / 60000);
  if (min < 1) return 'gerade eben';
  if (min < 60) return `vor ${min} Min.`;
  const d = dayDiff(iso);
  if (d === 0) return `vor ${Math.floor(min / 60)} Std.`;
  if (d === 1) return 'gestern';
  return `vor ${d} Tagen`;
}
export const sekundenSeit = (iso: string) => Math.max(0, Math.round((jetzt() - Date.parse(iso)) / 1000));

export interface Frist { over: boolean; short: string; long: string }
export function frist(iso: string | null | undefined): Frist | null {
  if (!gueltig(iso)) return null;
  const t = Date.parse(iso);
  if (t < jetzt()) {
    const min = Math.round((jetzt() - t) / 60000);
    const txt = min < 60 ? `${min} Min.` : min < 1440 ? `${Math.floor(min / 60)} Std.` : `${Math.floor(min / 1440)} Tagen`;
    return { over: true, short: 'Überfällig', long: `Überfällig seit ${txt}` };
  }
  const min = Math.round((t - jetzt()) / 60000);
  const d = dayDiff(iso);
  const when = d === 0 ? time(iso) : d === -1 ? `morgen ${time(iso)}` : dayTime(iso);
  return { over: false, short: `Frist ${when}`, long: `Frist ${when}${min < 60 ? ` (in ${min} Min.)` : ''}` };
}
export function bytes(n: number) {
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + ' MB';
  if (n >= 1e3) return Math.round(n / 1e3) + ' KB';
  return n + ' B';
}
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export function alterText(tage: number) {
  if (tage < 1 / 24) return 'gerade eben';
  if (tage < 1) return `vor ${Math.max(1, Math.round(tage * 24))} Std.`;
  if (tage < 2) return 'gestern';
  return `vor ${Math.floor(tage)} Tagen`;
}
export function mmss(sek: number) { const s = Math.max(0, Math.round(sek)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

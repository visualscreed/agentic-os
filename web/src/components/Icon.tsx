import type { SVGProps } from 'react';

// Eigene Linien-Symbole (24 × 24, Strich 1,75). Kein Icon-Font, keine Fremdbibliothek.
export const PATHS: Record<string, string> = {
  home: 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  inbox: 'M3 13l3-8h12l3 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z M3 13h5l1 3h6l1-3h5',
  image: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M3 17l5-5 4 4 3-3 6 6 M9 9.5h.01',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  chev: 'M9 6l6 6-6 6',
  'chev-left': 'M15 6l-6 6 6 6',
  'chev-down': 'M6 9l6 6 6-6',
  check: 'M5 12l5 5 9-10',
  alert: 'M12 3l10 18H2z M12 10v5 M12 18v.01',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  msg: 'M4 5h16v11H9l-5 4z',
  seal: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M8 12l3 3 5-6',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 11v6 M12 7.5v.01',
  term: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M7 10l3 2-3 2 M12 15h5',
  commit: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M3 12h6 M15 12h6',
  branch: 'M6 3v12 M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M18 9c0 6-12 3-12 6',
  ext: 'M14 4h6v6 M20 4l-9 9 M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  file: 'M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M14 3v5h5',
  'file-text': 'M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M14 3v5h5 M8 13h8 M8 17h6',
  download: 'M12 4v11 M7 11l5 5 5-5 M5 20h14',
  key: 'M8 14a4 4 0 1 1 3.4-6H21v3h-2v2h-3v-2h-4.6A4 4 0 0 1 8 14z M7 10h.01',
  fingerprint: 'M12 11v3c0 3-1 5-2 6 M8 20c1-1 2-3 2-6a2 2 0 0 1 4 0c0 4-1 7-2 8 M5 17c.6-1.2 1-2.8 1-5a6 6 0 0 1 12 0c0 1 0 2-.2 3 M3 10a9 9 0 0 1 18 0c0 1 0 2-.2 3',
  lock: 'M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z M8 11V8a4 4 0 0 1 8 0v3',
  'wifi-off': 'M3 3l18 18 M5 12a10 10 0 0 1 4-2.4 M14.5 9.7A10 10 0 0 1 19 12 M8.5 15.5a5 5 0 0 1 4.5-1.4 M12 19v.01',
  x: 'M6 6l12 12 M18 6L6 18',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  skill: 'M12 6c-2-1.5-5-2-8-2v14c3 0 6 .5 8 2 2-1.5 5-2 8-2V4c-3 0-6 .5-8 2z M12 6v14',
  agent: 'M12 3v3 M6 8h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z M9 13h.01 M15 13h.01 M9.5 16.5h5',
  video: 'M4 6h11a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z M16 10l5-3v10l-5-3',
  pdf: 'M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M14 3v5h5 M8 15h1.5a1.2 1.2 0 0 0 0-2.4H8V17 M12 13v4h1a2 2 0 0 0 0-4z',
  filter: 'M3 5h18l-7 8v6l-4-2v-4z',
  layout: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M3 9h18 M9 9v11',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M20 20l-4-4',
  command: 'M9 9V6a3 3 0 1 0-3 3h3z M9 9h6 M15 9V6a3 3 0 1 1 3 3h-3z M9 9v6 M15 9v6 M9 15v3a3 3 0 1 1-3-3h3z M15 15v3a3 3 0 1 0 3-3h-3z M9 15h6',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z',
  pulse: 'M3 12h4l2-6 4 12 2-6h6',
  layers: 'M12 3l9 5-9 5-9-5z M3 13l9 5 9-5',
  brain: 'M12 3.5a3.5 3.5 0 0 0-6.4 1.9A3.6 3.6 0 0 0 4 12a3.6 3.6 0 0 0 1.8 3.1A3.4 3.4 0 0 0 9 20a3 3 0 0 0 3-2.4 M12 3.5a3.5 3.5 0 0 1 6.4 1.9A3.6 3.6 0 0 1 20 12a3.6 3.6 0 0 1-1.8 3.1A3.4 3.4 0 0 1 15 20a3 3 0 0 1-3-2.4 M12 3.5v14.1 M8.5 9H12 M12 13h3.5',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z M5 11a7 7 0 0 0 14 0 M12 18v3 M9 21h6',
  orbit: 'M12 13.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4z M3 12c0-2.8 4-5 9-5s9 2.2 9 5-4 5-9 5-9-2.2-9-5z M18.5 6.5a1.1 1.1 0 1 0 0-.01',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6',
  logo: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3.5 12.5h6 M14.5 12.5h6 M12 6.5v3.2',
  // D1k (Im Cockpit arbeiten)
  plus: 'M12 5v14 M5 12h14',
  send: 'M5 12h13 M13 6l6 6-6 6',
  stop: 'M8 8h8v8H8z',
  ticket: 'M4 7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v3a2 2 0 0 0 0 4v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-3a2 2 0 0 0 0-4z M14 6v2 M14 11v2 M14 16v2',
  faceid: 'M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8 M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8 M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16 M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16 M9 9.5v1 M15 9.5v1 M12 9.5v3.5h-1 M9.5 16a4 4 0 0 0 5 0',
  server: 'M5 4h14a1 1 0 0 1 1 1v5H4V5a1 1 0 0 1 1-1z M4 10h16v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z M7.5 7h.01 M7.5 13h.01 M12 16v4 M8 20h8',
  retry: 'M4 12a8 8 0 0 1 14-5.3 M18 3v4h-4 M20 12a8 8 0 0 1-14 5.3 M6 21v-4h4',
  reply: 'M9 7l-5 5 5 5 M4 12h11a5 5 0 0 1 5 5v2',
  share: 'M12 3v12 M8 7l4-4 4 4 M7 10H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-1',
};

export function Icon({ name, size = 24, className, ...rest }: { name: string; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false" {...rest} className={`ic ${className ?? ''}`.trim()}>
      <path d={PATHS[name] || PATHS.file} />
    </svg>
  );
}

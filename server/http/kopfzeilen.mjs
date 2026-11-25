// Kopfzeilen für jede Antwort (PLAN 3.6): strenge CSP für die Cockpit-Seiten, eigene Regeln für Dateien und HTML-Entwürfe.
import { schreibenErlaubt } from '../schreiben/tor.mjs';
export const CSP_APP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'self'; media-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const CSP_DATEI = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
export const CSP_PDF = "default-src 'none'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'";
// HTML-Entwürfe: Sandbox ohne allow-same-origin. Der Entwurf läuft wie auf einer fremden Seite und kommt nicht an das Cockpit-Cookie.
// Dazu eine Netzgrenze (Befund M3): Laden und Anfunken darf der Entwurf nur seinen eigenen Ordner unter /entwurf/<token>/.
// Die Quelle steht als volle Adresse da und nicht als 'self': In der Sandbox ist der Ursprung des Dokuments „opak“, und ob
// 'self' dann noch die eigene Adresse meint, hängt vom Browser ab. Eine ausgeschriebene Adresse gilt überall gleich.
// Kein eval, keine Formulare, keine Rahmen, keine Plugins, kein <base>. Inline-Skripte und -Stile bleiben erlaubt (Prototypen).
export function cspEntwurf(eigen) {
  return [
    'sandbox allow-scripts', "default-src 'none'",
    `script-src ${eigen} 'unsafe-inline'`, `style-src ${eigen} 'unsafe-inline'`,
    `img-src ${eigen} data: blob:`, `font-src ${eigen} data:`, `media-src ${eigen} data: blob:`,
    `connect-src ${eigen}`, `manifest-src ${eigen}`,
    "frame-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'",
  ].join('; ');
}

/**
 * Content-Disposition für Downloads: ein ASCII-Rückfall in Anführungszeichen (nur druckbare Zeichen, ohne " \\ ; %) und der volle Name
 * als filename* nach RFC 5987/6266 (UTF-8, Prozent-kodiert, auch ' ( ) *). So kann kein Zeichen aus einem Dateinamen eine Kopfzeile
 * beenden oder einen weiteren Parameter anhängen (Header-Injection).
 */
export function anhangKopf(name) {
  const n = String(name || '').toWellFormed().normalize('NFC');
  const ascii = n.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]|["\\;%]/g, '_').trim() || 'datei';
  const kodiert = encodeURIComponent(n || 'datei').replace(/['()*]/g, (z) => '%' + z.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${kodiert}`;
}

/** Anzeigename für den Download: `rein` (Text-Filter) kann den Namen samt Endung ersetzen („password=….pdf“ → „[ausgeblendet]“).
 *  Dann die ursprüngliche Endung wieder anhängen, damit das Gerät den Dateityp erkennt (Befund C6). Die Endung selbst stammt aus der
 *  festen Liste erlaubter Endungen des Index. */
export function ladeName(name, rein) {
  const roh = String(name || '');
  const punkt = roh.lastIndexOf('.');
  const endung = punkt > 0 ? roh.slice(punkt) : '';
  const r = rein(roh);
  return endung && !r.toLowerCase().endsWith(endung.toLowerCase()) ? r + endung : r;
}

export function grundKopfzeilen(config) {
  const k = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    // Mikrofon nur für die eigene Seite und nur auf der schreibenden Instanz mit Spracheingabe (Aufgabe 14), sonst überall aus.
    'Permissions-Policy': `camera=(), geolocation=(), microphone=(${schreibenErlaubt(config) && config.schreiben?.sprache ? 'self' : ''}), payment=(), usb=()`,
    'X-Robots-Tag': 'noindex, nofollow',
  };
  if (config.auth.origin.startsWith('https:')) k['Strict-Transport-Security'] = 'max-age=31536000';
  return k;
}

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.pdf': 'application/pdf',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

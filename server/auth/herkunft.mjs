// Herkunft einer lokalen Verbindung (Befund M1): Unter welchem Linux-Konto läuft der Prozess am anderen Ende?
// Der Dienst hört nur auf 127.0.0.1. Dort kann aber jeder Prozess des Rechners anklopfen und die Tailscale-Kopfzeile
// selbst setzen. Tailscale Serve reicht Anfragen aus dem Prozess „tailscaled“ weiter, der als root läuft. Deshalb gilt die
// Kopfzeile nur, wenn der Client-Socket der Verbindung dem erwarteten Konto gehört (Standard: 0 = root).
// Quelle ist die Socket-Tabelle des Kerns (/proc/net/tcp, Spalte uid = Besitzer des Sockets). Kein Kindprozess, kein Netz.
// Lässt sich die Herkunft nicht feststellen (kein Linux, Tabelle nicht lesbar, Verbindung nicht gefunden), gilt sie als fremd.
import fs from 'node:fs';
import os from 'node:os';

const TABELLE = '/proc/net/tcp';
const KLEIN_ZUERST = os.endianness() === 'LE';
const AUFGEBAUT = '01'; // TCP_ESTABLISHED

/** IPv4-Adresse in der Schreibweise der Socket-Tabelle (127.0.0.1 → 0100007F auf Little-Endian-Rechnern). */
function hexAdresse(ip) {
  const t = String(ip || '').replace(/^::ffff:/i, '').split('.').map(Number);
  if (t.length !== 4 || t.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return (KLEIN_ZUERST ? t.reverse() : t).map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase();
}
const hexPort = (p) => Number(p).toString(16).padStart(4, '0').toUpperCase();

/**
 * Sucht in der Socket-Tabelle den Client-Socket der Verbindung (aus seiner Sicht: lokal = Client, fern = Server) und
 * liefert die Benutzernummer seines Besitzers. null, wenn es ihn nicht genau einmal gibt oder er nicht aufgebaut ist.
 */
export function uidAusTabelle(tabelle, { clientAdresse, clientPort, serverAdresse, serverPort }) {
  const c = hexAdresse(clientAdresse); const s = hexAdresse(serverAdresse);
  if (!c || !s || !Number.isInteger(clientPort) || !Number.isInteger(serverPort)) return null;
  const lokal = `${c}:${hexPort(clientPort)}`; const fern = `${s}:${hexPort(serverPort)}`;
  let uid = null; let treffer = 0;
  for (const zeile of String(tabelle).split('\n')) {
    const f = zeile.trim().split(/\s+/); // sl, local_address, rem_address, st, tx:rx, tr:tm->when, retrnsmt, uid, …
    if (f[1] !== lokal || f[2] !== fern) continue;
    if (f[3] !== AUFGEBAUT || !/^\d+$/.test(f[7] || '')) return null;
    treffer++; uid = Number(f[7]);
  }
  return treffer === 1 ? uid : null;
}

const gemerkt = new WeakMap(); // Socket → Benutzernummer (eine Verbindung wechselt ihren Besitzer nicht)

/** Benutzernummer des Prozesses am anderen Ende der Verbindung, oder null. */
export function verbindungsUid(socket, lies = () => fs.readFileSync(TABELLE, 'utf8')) {
  if (!socket) return null;
  if (gemerkt.has(socket)) return gemerkt.get(socket);
  let uid = null;
  try {
    uid = uidAusTabelle(lies(), { clientAdresse: socket.remoteAddress, clientPort: socket.remotePort, serverAdresse: socket.localAddress, serverPort: socket.localPort });
  } catch { uid = null; }
  if (uid !== null) gemerkt.set(socket, uid);
  return uid;
}

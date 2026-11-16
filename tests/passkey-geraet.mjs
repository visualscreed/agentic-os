// Software-Passkey für die Tests: verhält sich wie ein Gerät mit Face ID (ES256, Nutzerprüfung, Format „none“).
// So läuft die echte Prüfung von @simplewebauthn/server durch, ohne Browser.
import crypto from 'node:crypto';

const b64 = (b) => Buffer.from(b).toString('base64url');

function cbor(v) {
  const kopf = (typ, n) => {
    if (n < 24) return Buffer.from([(typ << 5) | n]);
    if (n < 256) return Buffer.from([(typ << 5) | 24, n]);
    if (n < 65536) { const b = Buffer.alloc(3); b[0] = (typ << 5) | 25; b.writeUInt16BE(n, 1); return b; }
    const b = Buffer.alloc(5); b[0] = (typ << 5) | 26; b.writeUInt32BE(n, 1); return b;
  };
  if (typeof v === 'number') return v >= 0 ? kopf(0, v) : kopf(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([kopf(2, v.length), v]);
  if (typeof v === 'string') { const t = Buffer.from(v, 'utf8'); return Buffer.concat([kopf(3, t.length), t]); }
  if (v instanceof Map) return Buffer.concat([kopf(5, v.size), ...[...v].flatMap(([k, w]) => [cbor(k), cbor(w)])]);
  throw new Error('cbor: Typ nicht unterstützt');
}

export function neuesGeraet({ rpId, origin }) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = crypto.randomBytes(32);
  const rpHash = crypto.createHash('sha256').update(rpId).digest();
  let nutzer = null;
  const client = (typ, challenge, herkunft = origin, crossOrigin = false) => Buffer.from(JSON.stringify({ type: typ, challenge, origin: herkunft, crossOrigin }));

  return {
    id: b64(credId),
    /** Öffentlicher Schlüssel als JWK (für die Schlüsseldatei der Ticket-Prüfung) */
    jwk,
    /** Privater Schlüssel (PKCS#8, Base64) – nur für Browser-Belege: CDP WebAuthn.addCredential legt damit dasselbe Gerät im
     *  virtuellen Authentifikator des Prüf-Browsers an (tests/pw-hilfen.mjs, passkeyImBrowser). */
    pkcs8: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
    rpId,
    origin,
    /** Antwort auf navigator.credentials.create() */
    registriere(optionen, { herkunft, ohneNutzerpruefung = false } = {}) {
      nutzer = optionen.user.id;
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const laenge = Buffer.alloc(2); laenge.writeUInt16BE(credId.length);
      const authData = Buffer.concat([rpHash, Buffer.from([0x40 | 0x01 | (ohneNutzerpruefung ? 0 : 0x04)]), Buffer.alloc(4), Buffer.alloc(16), laenge, credId, cose]);
      const att = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
      return {
        id: b64(credId), rawId: b64(credId), type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {},
        response: { clientDataJSON: b64(client('webauthn.create', optionen.challenge, herkunft)), attestationObject: b64(att), transports: ['internal'] },
      };
    },
    /** Antwort auf navigator.credentials.get() */
    melde(optionen, { herkunft, andererSchluessel = false, ohneNutzerpruefung = false, typ = 'webauthn.get', crossOrigin = false } = {}) {
      const cdj = client(typ, optionen.challenge, herkunft, crossOrigin);
      const authData = Buffer.concat([rpHash, Buffer.from([ohneNutzerpruefung ? 0x01 : 0x01 | 0x04]), Buffer.alloc(4)]);
      const schluessel = andererSchluessel ? crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey : privateKey;
      const signatur = crypto.sign('sha256', Buffer.concat([authData, crypto.createHash('sha256').update(cdj).digest()]), schluessel);
      return {
        id: b64(credId), rawId: b64(credId), type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {},
        response: { clientDataJSON: b64(cdj), authenticatorData: b64(authData), signature: b64(signatur), userHandle: nutzer },
      };
    },
  };
}

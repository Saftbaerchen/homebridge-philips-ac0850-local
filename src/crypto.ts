import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const SECRET_PREFIX = 'JiangPan';
const CLIENT_KEY_HEX_LEN = 8;
const SHA256_HEX_LEN = 64;

export class PayloadDecryptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayloadDecryptError';
  }
}

export function generateRandomClientKey(): string {
  return randomBytes(4).toString('hex').toUpperCase();
}

export function incrementClientKey(hexKey: string): string {
  const parsed = Number.parseInt(hexKey.trim(), 16);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) {
    return generateRandomClientKey();
  }
  const next = (parsed + 1) >>> 0;
  return next.toString(16).toUpperCase().padStart(CLIENT_KEY_HEX_LEN, '0');
}

export function deriveAesKeyAndIv(hexKey: string): { key: Buffer; iv: Buffer } {
  const digestHex = createHash('md5')
    .update(`${SECRET_PREFIX}${hexKey}`, 'utf8')
    .digest('hex')
    .toUpperCase();

  return {
    key: Buffer.from(digestHex.slice(0, 16), 'utf8'),
    iv: Buffer.from(digestHex.slice(16, 32), 'utf8'),
  };
}

export function encryptPayload(
  payload: Record<string, unknown>,
  currentClientKey: string,
): { nextClientKey: string; encrypted: string } {
  const nextClientKey = incrementClientKey(currentClientKey);
  const { key, iv } = deriveAesKeyAndIv(nextClientKey);

  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const cipher = createCipheriv('aes-128-cbc', key, iv);
  cipher.setAutoPadding(true);

  const encryptedHex = Buffer.concat([cipher.update(plaintext), cipher.final()])
    .toString('hex')
    .toUpperCase();

  const body = `${nextClientKey}${encryptedHex}`;
  const signature = createHash('sha256').update(body, 'utf8').digest('hex').toUpperCase();

  return {
    nextClientKey,
    encrypted: `${body}${signature}`,
  };
}

export function decryptPayload(raw: Buffer | string): Record<string, unknown> {
  const text = (typeof raw === 'string' ? raw : raw.toString('utf8')).trim();
  if (!text) {
    throw new PayloadDecryptError('Leere CoAP-Antwort empfangen.');
  }

  // Fallback falls eine Firmware Klartext-JSON liefert
  if (text.startsWith('{')) {
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch (error) {
      throw new PayloadDecryptError(
        `Ungültiges Klartext-JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (text.length <= CLIENT_KEY_HEX_LEN + SHA256_HEX_LEN) {
    throw new PayloadDecryptError(
      `Verschlüsselte Nutzlast zu kurz (${text.length} Zeichen).`,
    );
  }

  const keyHex = text.slice(0, CLIENT_KEY_HEX_LEN);
  const cipherHex = text.slice(CLIENT_KEY_HEX_LEN, -SHA256_HEX_LEN);
  const expectedDigest = text.slice(-SHA256_HEX_LEN).toUpperCase();

  const actualDigest = createHash('sha256')
    .update(`${keyHex}${cipherHex}`, 'utf8')
    .digest('hex')
    .toUpperCase();

  if (actualDigest !== expectedDigest) {
    throw new PayloadDecryptError('SHA-256 Integritätsprüfung fehlgeschlagen.');
  }

  if (cipherHex.length === 0 || cipherHex.length % 2 !== 0) {
    throw new PayloadDecryptError('Ungültige Hex-Länge des Ciphertexts.');
  }

  const { key, iv } = deriveAesKeyAndIv(keyHex);
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, iv);
    decipher.setAutoPadding(true);
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(cipherHex, 'hex')),
      decipher.final(),
    ]).toString('utf8');

    const cleaned = decrypted.replace(/\0+$/g, '').trim();
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch (error) {
    throw new PayloadDecryptError(
      `AES-128-CBC Entschlüsselung fehlgeschlagen: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

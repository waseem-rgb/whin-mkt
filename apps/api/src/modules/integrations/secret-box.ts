// M00-10: secrets at rest (the API keys we call Finance and CRM with, and the webhook secrets
// they sign with). AES-256-GCM with a key derived from INTEGRATIONS_KEY (HKDF-SHA256), a fresh
// 12-byte nonce per value, and the row it belongs to as additional data, so a value copied to
// another company's or system's row does not decrypt. Stored as "v1.<nonce>.<tag>.<ciphertext>"
// (base64url). Plain secrets never leave this file except to the adapter that sends them.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const VERSION = 'v1';

export class SecretBox {
  private readonly key: Buffer;

  constructor(integrationsKey: string) {
    if (integrationsKey.length < 32) throw new Error('INTEGRATIONS_KEY must be at least 32 characters');
    this.key = Buffer.from(hkdfSync('sha256', integrationsKey, 'whin-mkt', 'integrations secrets v1', 32));
  }

  /** `context` names where the value lives, e.g. "<tenant>/finance/credential". */
  seal(plain: string, context: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    cipher.setAAD(Buffer.from(context, 'utf8'));
    const sealed = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [VERSION, nonce, tag, sealed].map((part) => (typeof part === 'string' ? part : part.toString('base64url'))).join('.');
  }

  /** Throws when the value was changed, belongs to another place, or used another key. */
  open(stored: string, context: string): string {
    const [version, nonce, tag, sealed] = stored.split('.');
    if (version !== VERSION || !nonce || !tag || sealed === undefined) throw new Error('Not a sealed secret');
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(nonce, 'base64url'));
    decipher.setAAD(Buffer.from(context, 'utf8'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(sealed, 'base64url')), decipher.final()]).toString('utf8');
  }
}

/** The last 4 characters of a key: all the API ever shows of it. */
export function lastFour(secret: string): string {
  return secret.slice(-4);
}

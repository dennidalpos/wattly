import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../../db/connection.js';

/**
 * Cifratura AES-256-GCM delle credenziali portale degli agenti.
 * La chiave viene da APP_SECRET (variabile d'ambiente) oppure da data/.secret.key,
 * generata al primo avvio. Senza quel file le credenziali salvate non sono leggibili:
 * includerlo nei backup completi della cartella data/.
 */
const KEY_FILE = path.join(DATA_DIR, '.secret.key');
let cachedKey: Buffer | null = null;

function getKey(): Buffer {
  if (cachedKey) return cachedKey;
  if (process.env.APP_SECRET) {
    cachedKey = crypto.createHash('sha256').update(process.env.APP_SECRET).digest();
    return cachedKey;
  }
  if (!fs.existsSync(KEY_FILE)) {
    fs.writeFileSync(KEY_FILE, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
  }
  cachedKey = Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'base64');
  if (cachedKey.length !== 32) throw new Error('Chiave di cifratura non valida in data/.secret.key');
  return cachedKey;
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptSecret(payload: string | null | undefined): string | null {
  if (!payload) return null;
  const [v, ivB, tagB, encB] = payload.split(':');
  if (v !== 'v1' || !ivB || !tagB || !encB) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivB, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(encB, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

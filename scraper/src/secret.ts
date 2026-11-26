// AES-256-GCM. Формат: base64(iv).base64(tag).base64(ciphertext).
// Ключ — 32 байта в base64. scraper/src/secret.ts — побайтовая копия.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function keyBuf(keyB64: string): Buffer {
  const k = Buffer.from(keyB64, 'base64');
  if (k.length !== 32) throw new Error('Ключ шифрования должен быть 32 байта в base64');
  return k;
}

export function encryptSecret(plain: string, keyB64: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyBuf(keyB64), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
}

export function decryptSecret(enc: string, keyB64: string): string {
  const parts = enc.split('.');
  if (parts.length !== 3) throw new Error('Неверный формат зашифрованной строки');
  const [iv, tag, ct] = parts.map((p) => Buffer.from(p, 'base64'));
  const d = createDecipheriv('aes-256-gcm', keyBuf(keyB64), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

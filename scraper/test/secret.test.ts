import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { encryptSecret, decryptSecret } from '../src/secret';

// Тесты запускаются из scraper/, общие векторы лежат в корне репозитория.
const v = JSON.parse(readFileSync('../test-vectors/secret.json', 'utf8'));
const newKey = () => randomBytes(32).toString('base64');

describe('secret', () => {
  it('round trip, random iv', () => {
    const k = newKey();
    const a = encryptSecret('пароль', k);
    expect(a.split('.')).toHaveLength(3);
    expect(a).not.toBe(encryptSecret('пароль', k));
    expect(decryptSecret(a, k)).toBe('пароль');
  });
  it('decrypts the shared vector', () => expect(decryptSecret(v.enc, v.key)).toBe(v.plain));
  it('wrong key throws', () => expect(() => decryptSecret(v.enc, newKey())).toThrow());
  it('tampered ciphertext throws', () => {
    const [iv, tag, ct] = v.enc.split('.');
    const bad = Buffer.from(ct, 'base64');
    bad[0] ^= 1;
    expect(() => decryptSecret([iv, tag, bad.toString('base64')].join('.'), v.key)).toThrow();
  });
  it('bad key length throws', () => expect(() => encryptSecret('x', 'AAAA')).toThrow());
});

describe('copy of lib/secret.ts', () => {
  it('is byte-identical to the cabinet source', () => {
    expect(readFileSync('src/secret.ts')).toEqual(readFileSync('../lib/secret.ts'));
  });
});

import { describe, it, expect, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { encryptSecret } from '../src/secret';
import { verifyEmailAccount, friendlyEmailError, type EmailDeps } from '../src/send/email';

const key = randomBytes(32).toString('base64');
const row = {
  id: 'id1',
  owner_id: 'o1',
  from_name: 'Тест',
  from_email: 'a@example.com',
  smtp_host: 'smtp.example.com',
  smtp_port: 465,
  smtp_secure: true,
  smtp_user: 'u',
  smtp_password_enc: encryptSecret('pw', key),
  status: 'verifying',
};

function deps(over: Partial<EmailDeps> = {}) {
  const updates: Record<string, unknown>[] = [];
  const sent: unknown[] = [];
  const d: EmailDeps = {
    loadAccount: async () => row,
    saveResult: async (_id, patch) => void updates.push(patch),
    createTransport: () => ({ verify: async () => true, sendMail: async (m: unknown) => void sent.push(m) }),
    resolveHost: async () => ['93.184.216.34'],
    secretKey: key,
    ...over,
  };
  return { d, updates, sent };
}

describe('verifyEmailAccount', () => {
  it('успех -> ok + тестовое письмо себе', async () => {
    const { d, updates, sent } = deps();
    await verifyEmailAccount('id1', d);
    expect(updates[0]).toMatchObject({ status: 'ok', last_error: null, consecutive_errors: 0 });
    expect(updates[0].verified_at).toBeTruthy();
    expect(sent[0]).toMatchObject({ to: 'a@example.com', subject: 'Авторассылка: ящик подключён' });
  });
  it('EAUTH -> «Неверный логин или пароль»', async () => {
    const { d, updates } = deps({
      createTransport: () => ({
        verify: async () => {
          throw Object.assign(new Error('x'), { code: 'EAUTH' });
        },
        sendMail: async () => {},
      }),
    });
    await verifyEmailAccount('id1', d);
    expect(updates[0]).toMatchObject({ status: 'error', last_error: 'Неверный логин или пароль' });
  });
  it('приватный хост -> «Недопустимый адрес сервера», транспорт не создаётся', async () => {
    const ct = vi.fn();
    const { d, updates } = deps({ resolveHost: async () => ['10.0.0.5'], createTransport: ct as never });
    await verifyEmailAccount('id1', d);
    expect(updates[0]).toMatchObject({ status: 'error', last_error: 'Недопустимый адрес сервера' });
    expect(ct).not.toHaveBeenCalled();
  });
  it('хост без точки -> недопустимый адрес', async () => {
    const { d, updates } = deps({ loadAccount: async () => ({ ...row, smtp_host: 'redis' }) });
    await verifyEmailAccount('id1', d);
    expect(updates[0]).toMatchObject({ last_error: 'Недопустимый адрес сервера' });
  });
  it('не verifying -> ничего не делает', async () => {
    const { d, updates } = deps({ loadAccount: async () => ({ ...row, status: 'ok' }) });
    await verifyEmailAccount('id1', d);
    expect(updates).toHaveLength(0);
  });
});

describe('friendlyEmailError', () => {
  it('коды', () => {
    expect(friendlyEmailError({ code: 'EAUTH' })).toBe('Неверный логин или пароль');
    for (const c of ['ETIMEDOUT', 'ECONNREFUSED', 'ESOCKET']) expect(friendlyEmailError({ code: c })).toBe('Сервер не отвечает');
    expect(friendlyEmailError({ code: 'EENVELOPE' })).toBe('Не удалось подключиться: EENVELOPE');
    expect(friendlyEmailError(new Error('boom'))).toBe('Не удалось подключиться: ERROR');
  });
});

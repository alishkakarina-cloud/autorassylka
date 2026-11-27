import { describe, it, expect } from 'vitest';
import { emailAccountSchema, EMAIL_PRESETS } from '@/lib/validation/email-account';

const ok = {
  from_name: 'Алишер',
  from_email: 'a@example.com',
  smtp_host: 'smtp.example.com',
  smtp_port: 465,
  smtp_user: 'a@example.com',
  smtp_password: 'secret',
};

describe('emailAccountSchema', () => {
  it('принимает корректные данные, smtp_secure по умолчанию true при 465', () => {
    const r = emailAccountSchema.parse(ok);
    expect(r.smtp_secure).toBe(true);
  });
  it('порт 587 без явного secure -> false', () => {
    expect(emailAccountSchema.parse({ ...ok, smtp_port: 587 }).smtp_secure).toBe(false);
  });
  it('порт 1234 -> ошибка', () => {
    expect(emailAccountSchema.safeParse({ ...ok, smtp_port: 1234 }).success).toBe(false);
  });
  it('пустой пароль -> ошибка', () => {
    expect(emailAccountSchema.safeParse({ ...ok, smtp_password: '' }).success).toBe(false);
  });
  it('плохой email и хост -> ошибка', () => {
    expect(emailAccountSchema.safeParse({ ...ok, from_email: 'nope' }).success).toBe(false);
    expect(emailAccountSchema.safeParse({ ...ok, smtp_host: 'a b/c' }).success).toBe(false);
    expect(emailAccountSchema.safeParse({ ...ok, smtp_host: 'localhost' }).success).toBe(false);
  });
  it('пресеты', () => {
    expect(EMAIL_PRESETS.find((p) => p.id === 'gmail')).toMatchObject({ host: 'smtp.gmail.com', port: 465 });
    expect(EMAIL_PRESETS.map((p) => p.label)).toEqual(['Gmail (пароль приложения)', 'Yandex', 'Mail.ru', 'Другая']);
  });
  it('IMAP: по умолчанию выключено без хоста, с хостом — 993/secure/enabled', () => {
    const a = emailAccountSchema.parse(ok);
    expect(a).toMatchObject({ imap_host: null, imap_enabled: false, imap_port: 993 });
    const b = emailAccountSchema.parse({ ...ok, imap_host: 'IMAP.Gmail.com' });
    expect(b).toMatchObject({ imap_host: 'imap.gmail.com', imap_port: 993, imap_secure: true, imap_enabled: true });
  });
  it('IMAP: включено без сервера -> ошибка; выключено -> ок; плохой порт -> ошибка', () => {
    expect(emailAccountSchema.safeParse({ ...ok, imap_host: '', imap_enabled: true }).success).toBe(false);
    expect(emailAccountSchema.safeParse({ ...ok, imap_host: '', imap_enabled: false }).success).toBe(true);
    expect(emailAccountSchema.safeParse({ ...ok, imap_host: 'imap.gmail.com', imap_port: 25 }).success).toBe(false);
    expect(emailAccountSchema.parse({ ...ok, imap_host: 'imap.x.com', imap_port: 143 }).imap_secure).toBe(false);
  });
  it('IMAP-пресеты', () => {
    expect(EMAIL_PRESETS.map((p) => p.imapHost)).toEqual(['imap.gmail.com', 'imap.yandex.ru', 'imap.mail.ru', '']);
  });
});

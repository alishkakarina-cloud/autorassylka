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
});

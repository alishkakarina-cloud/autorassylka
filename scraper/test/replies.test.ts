// Живые тесты отправки ответов из кабинета: настоящая БД, подменённая отправка.
import { describe, it, expect, afterAll, vi } from 'vitest';
import { loadLiveEnv } from './live-env';
import type { SendResult } from '../src/send/whatsapp';
import type { EmailSendResult, OutgoingEmail } from '../src/send/email';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
const hasEnv = loadLiveEnv();
const { fixtures, TEST_KEY } = await import('./send-fixtures');
const { runSendTick, usageDay } = await import('../src/send/sender');
const { buildMail } = await import('../src/send/email');

// Суббота 28.11.2026 12:00 по Бишкеку: окно кампаний закрыто, ответы всё равно уходят.
const SATURDAY = new Date('2026-11-28T06:00:00Z');
const acc = { from_name: 'Тест', from_email: 'me@example.com', smtp_host: 'smtp.example.com', smtp_port: 465, smtp_secure: true, smtp_user: 'u' };

describe('unit: письмо-ответ', () => {
  it('In-Reply-To/References и без футера отписки', () => {
    const m = buildMail(acc, { to: 'a@example.com', subject: 'Re: Привет', body: 'Текст', inReplyTo: '<m1@x>', references: ['<m0@x>'] });
    expect(m.inReplyTo).toBe('<m1@x>');
    expect(m.references).toEqual(['<m0@x>', '<m1@x>']);
    expect(m.text).toBe('Текст');
    expect(m.headers).toBeUndefined();
  });
  it('письмо кампании по-прежнему с отпиской', () => {
    const m = buildMail(acc, { to: 'a@example.com', subject: 's', body: 'Текст', unsubscribeToken: 'tok' }, 'https://app.test');
    expect(String(m.text)).toContain('https://app.test/u/tok');
    expect((m.headers as Record<string, string>)['List-Unsubscribe']).toBe('<https://app.test/u/tok>');
  });
});

describe.skipIf(!hasEnv)('live: ответы из кабинета', () => {
  const fx = fixtures('rep');
  afterAll(() => fx.cleanup());

  const wa = (impl: (i: string, to: string, t: string) => SendResult = () => ({ ok: true, id: 'wa-prov-1' })) => {
    const calls: { instance: string; to: string; text: string }[] = [];
    return { calls, fn: async (instance: string, to: string, text: string) => (calls.push({ instance, to, text }), impl(instance, to, text)) };
  };
  const mail = (impl: () => EmailSendResult = () => ({ ok: true, id: '<out-1@example.com>' })) => {
    const calls: { to: string; msg: OutgoingEmail }[] = [];
    return { calls, fn: async (_a: unknown, _p: string, msg: OutgoingEmail) => (calls.push({ to: msg.to, msg }), impl()) };
  };
  const tick = (owner: string, o: { wa?: ReturnType<typeof wa>; mail?: ReturnType<typeof mail>; now?: Date } = {}) =>
    runSendTick({
      now: () => o.now ?? SATURDAY,
      rnd: () => 0.5,
      sendWhatsApp: (o.wa ?? wa()).fn,
      sendEmail: (o.mail ?? mail()).fn as never,
      verifyEmail: async () => {},
      secretKey: TEST_KEY,
      retryDelayMs: 1,
      onlyOwners: [owner],
    });
  const row = async (id: string) =>
    fx.ok(await fx.admin.from('inbox_messages').select('status, error, provider_id, sent_at, attempts, claimed_at').eq('id', id).single()) as {
      status: string;
      error: string | null;
      provider_id: string | null;
      sent_at: string | null;
      attempts: number;
      claimed_at: string | null;
    };
  async function thread(owner: string, o: { wa?: string; email?: string; counterpart: string; providerId?: string; body?: string }) {
    const channel = o.wa ? 'whatsapp' : 'email';
    fx.ok(
      await fx.admin.from('inbox_messages').insert({
        owner_id: owner,
        channel,
        wa_account_id: o.wa ?? null,
        email_account_id: o.email ?? null,
        direction: 'in',
        counterpart: o.counterpart,
        subject: o.email ? 'Вопрос' : null,
        body: 'Входящее',
        status: 'received',
        provider_id: o.providerId ?? `in-${Math.random()}`,
      }),
    );
    const r = fx.ok(
      await fx.admin
        .from('inbox_messages')
        .insert({
          owner_id: owner,
          channel,
          wa_account_id: o.wa ?? null,
          email_account_id: o.email ?? null,
          direction: 'out',
          counterpart: o.counterpart,
          subject: o.email ? 'Re: Вопрос' : null,
          body: o.body ?? 'Ответ',
          status: 'queued',
        })
        .select('id')
        .single(),
    ) as { id: string };
    return r.id;
  }

  it('WhatsApp: ответ уходит вне окна кампаний, sent + provider_id + счётчик', async () => {
    const owner = await fx.client();
    const a = await fx.wa(owner);
    const id = await thread(owner, { wa: a.id, counterpart: '+996555123456', body: 'Здравствуйте!' });
    const w = wa();
    await tick(owner, { wa: w });
    expect(w.calls).toEqual([{ instance: a.instance, to: '+996555123456', text: 'Здравствуйте!' }]);
    const r = await row(id);
    expect(r.status).toBe('sent');
    expect(r.provider_id).toBe('wa-prov-1');
    expect(r.sent_at).not.toBeNull();
    const u = fx.ok(await fx.admin.from('usage_daily').select('sent').eq('account_id', a.id).eq('day', usageDay(SATURDAY))) as { sent: number }[];
    expect(u[0]?.sent).toBe(1);
    await tick(owner, { wa: w });
    expect(w.calls).toHaveLength(1); // повторно не уходит
  });

  it('аккаунт на паузе или отключён → остаётся queued, провайдер не вызывается', async () => {
    const owner = await fx.client();
    const a = await fx.wa(owner);
    const id = await thread(owner, { wa: a.id, counterpart: '+996555222333' });
    fx.ok(await fx.admin.from('wa_accounts').update({ paused_until: new Date(SATURDAY.getTime() + 3600_000).toISOString() }).eq('id', a.id));
    const w = wa();
    await tick(owner, { wa: w });
    expect(w.calls).toHaveLength(0);
    expect((await row(id)).status).toBe('queued');
    fx.ok(await fx.admin.from('wa_accounts').update({ paused_until: null, status: 'disconnected' }).eq('id', a.id));
    await tick(owner, { wa: w });
    expect(w.calls).toHaveLength(0);
    expect((await row(id)).status).toBe('queued');
  });

  it('почта: In-Reply-To последнего входящего, без отписки; письмо уходит вне окна', async () => {
    const owner = await fx.client();
    const e = await fx.emailAccount(owner);
    const id = await thread(owner, { email: e, counterpart: 'client@example.com', providerId: '<in-1@client.example>' });
    const m = mail();
    await tick(owner, { mail: m });
    expect(m.calls).toHaveLength(1);
    expect(m.calls[0].msg).toMatchObject({ to: 'client@example.com', subject: 'Re: Вопрос', body: 'Ответ', inReplyTo: '<in-1@client.example>' });
    expect(m.calls[0].msg.unsubscribeToken).toBeUndefined();
    const r = await row(id);
    expect(r.status).toBe('sent');
    expect(r.provider_id).toBe('<out-1@example.com>');
  });

  it('ошибка получателя → failed с текстом; временная → queued, 3-я → failed', async () => {
    const owner = await fx.client();
    const a = await fx.wa(owner);
    const bad = await thread(owner, { wa: a.id, counterpart: '+996555333444' });
    await tick(owner, { wa: wa(() => ({ ok: false, kind: 'no_whatsapp', message: 'Нет WhatsApp' })) });
    expect(await row(bad)).toMatchObject({ status: 'failed', error: 'Нет WhatsApp' });

    const owner2 = await fx.client();
    const a2 = await fx.wa(owner2);
    const id = await thread(owner2, { wa: a2.id, counterpart: '+996555444555' });
    const boom = wa(() => ({ ok: false, kind: 'error', message: 'таймаут' }));
    await tick(owner2, { wa: boom });
    expect(await row(id)).toMatchObject({ status: 'queued', attempts: 1, error: 'таймаут' });
    await tick(owner2, { wa: boom });
    await tick(owner2, { wa: boom });
    expect((await row(id)).status).toBe('failed');
  });

  it('получатель в стоп-листе → failed «Получатель отписался», не отправляется', async () => {
    const owner = await fx.client();
    const a = await fx.wa(owner);
    const id = await thread(owner, { wa: a.id, counterpart: '+996555555666' });
    fx.ok(await fx.admin.from('stop_list').insert({ owner_id: owner, value: '+996555555666', kind: 'phone', reason: 'тест' }));
    const w = wa();
    await tick(owner, { wa: w });
    expect(w.calls).toHaveLength(0);
    expect(await row(id)).toMatchObject({ status: 'failed', error: 'Получатель отписался' });
  });

  it('адрес, на который письмо не дошло, → failed «Адрес не существует»; отписка → «Получатель отписался»', async () => {
    const owner = await fx.client();
    const e = await fx.emailAccount(owner);
    const bounced = await thread(owner, { email: e, counterpart: 'gone@example.com' });
    const unsub = await thread(owner, { email: e, counterpart: 'unsub@example.com' });
    fx.ok(await fx.admin.from('stop_list').insert({ owner_id: owner, value: 'gone@example.com', kind: 'email', reason: 'Адрес не существует' }));
    fx.ok(await fx.admin.from('stop_list').insert({ owner_id: owner, value: 'unsub@example.com', kind: 'email', reason: 'Отписался по ссылке' }));
    const m = mail();
    await tick(owner, { mail: m });
    expect(m.calls).toHaveLength(0);
    expect(await row(bounced)).toMatchObject({ status: 'failed', error: 'Адрес не существует' });
    expect(await row(unsub)).toMatchObject({ status: 'failed', error: 'Получатель отписался' });
  });

  it('не больше одного ответа на номер за тик; второй уходит в следующий', async () => {
    const owner = await fx.client();
    const a = await fx.wa(owner);
    const id1 = await thread(owner, { wa: a.id, counterpart: '+996555810001' });
    const id2 = await thread(owner, { wa: a.id, counterpart: '+996555810002' });
    const w = wa();
    await tick(owner, { wa: w });
    expect(w.calls).toHaveLength(1);
    expect([(await row(id1)).status, (await row(id2)).status].sort()).toEqual(['queued', 'sent']);
    await tick(owner, { wa: w });
    expect(w.calls).toHaveLength(2);
    expect((await row(id1)).status).toBe('sent');
    expect((await row(id2)).status).toBe('sent');
  });

  it('тема письма длиннее 500 символов отвергается базой', async () => {
    const owner = await fx.client();
    const e = await fx.emailAccount(owner);
    const r = await fx.admin.from('inbox_messages').insert({ owner_id: owner, channel: 'email', email_account_id: e, direction: 'in', counterpart: 'x@example.com', subject: 'я'.repeat(501), body: 'x', status: 'received' });
    expect(r.error).not.toBeNull();
  });

  it('зависший sending: без попытки → queued и уходит; с попыткой → failed без повтора', async () => {
    const owner = await fx.client();
    const a = await fx.wa(owner);
    const old = new Date(Date.now() - 3600_000).toISOString();
    const id1 = await thread(owner, { wa: a.id, counterpart: '+996555666777' });
    const id2 = await thread(owner, { wa: a.id, counterpart: '+996555777888' });
    fx.ok(await fx.admin.from('inbox_messages').update({ status: 'sending', claimed_at: old }).eq('id', id1));
    fx.ok(await fx.admin.from('inbox_messages').update({ status: 'sending', claimed_at: old, attempted_at: old }).eq('id', id2));
    const w = wa();
    await runSendTick({ now: () => new Date(), rnd: () => 0.5, sendWhatsApp: w.fn, verifyEmail: async () => {}, secretKey: TEST_KEY, onlyOwners: [owner] });
    expect(w.calls.map((c) => c.to)).toEqual(['+996555666777']);
    expect((await row(id1)).status).toBe('sent');
    expect((await row(id2)).status).toBe('failed');
  });
});

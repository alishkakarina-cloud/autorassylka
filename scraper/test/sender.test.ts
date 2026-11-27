// Живые тесты движка отправки: настоящая БД, подменённые отправка/часы/случайность.
import { describe, it, expect, afterAll, vi } from 'vitest';
import { loadLiveEnv } from './live-env';
import type { SendResult } from '../src/send/whatsapp';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
const hasEnv = loadLiveEnv();
const { fixtures, TEST_KEY } = await import('./send-fixtures');
const { runSendTick, usageDay } = await import('../src/send/sender');
const { materializeCampaign } = await import('../src/send/materialize');
const { classifyEvolutionError, sendWhatsApp } = await import('../src/send/whatsapp');
const { buildMail, classifyEmailError } = await import('../src/send/email');

// Пн 30.11.2026 12:00 по Бишкеку.
const MONDAY = new Date('2026-11-30T06:00:00Z');
const SATURDAY = new Date('2026-11-28T06:00:00Z');
const STEP = 10 * 60_000;

interface Call {
  instance: string;
  to: string;
  text: string;
}

function fakeWa(impl: (c: Call) => SendResult = () => ({ ok: true, id: 'x' })) {
  const calls: Call[] = [];
  const fn = async (instance: string, to: string, text: string) => {
    const c = { instance, to, text };
    calls.push(c);
    await new Promise((r) => setTimeout(r, 20));
    return impl(c);
  };
  return { fn, calls };
}

function clock(start: Date) {
  let t = start.getTime();
  return { now: () => new Date(t), advance: (ms = STEP) => (t += ms) };
}

describe('unit: классификация ошибок и письмо', () => {
  it('Evolution: бан, отключение, прочее', () => {
    expect(classifyEvolutionError(403, '{"message":"account banned"}').kind).toBe('banned');
    // 401 = неверный API-ключ Evolution: временная ошибка, номер не отключаем
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const k = classifyEvolutionError(401, 'Unauthorized');
    expect(k.kind).toBe('error');
    expect(k.message).toBe('Evolution: неверный API-ключ');
    expect(err).toHaveBeenCalledWith(expect.stringContaining('Evolution: неверный API-ключ'));
    err.mockRestore();
    expect(classifyEvolutionError(401, '{"message":"Connection Closed"}').kind).toBe('error');
    expect(classifyEvolutionError(403, 'Forbidden').kind).not.toBe('banned');
    expect(classifyEvolutionError(403, 'Forbidden').kind).toBe('error');
    expect(classifyEvolutionError(403, '{"message":"Instance not connected"}').kind).toBe('disconnected');
    expect(classifyEvolutionError(400, '{"response":{"message":["Connection Closed"]}}').kind).toBe('disconnected');
    expect(classifyEvolutionError(500, 'boom').kind).toBe('error');
    // «not found» без упоминания инстанса — не отключение.
    expect(classifyEvolutionError(404, '{"message":"Not Found"}').kind).toBe('error');
    expect(classifyEvolutionError(404, '{"response":{"message":["The c_1 instance does not exist"]}}').kind).toBe('disconnected');
    expect(classifyEvolutionError(400, '{"response":{"message":[{"exists":false,"number":"1"}]}}').kind).toBe('no_whatsapp');
  });

  it('sendWhatsApp: номер без WhatsApp → no_whatsapp, отправка не вызывается', async () => {
    const urls: string[] = [];
    const r = await sendWhatsApp('inst', '+996555000111', 'hi', {
      url: 'http://evo',
      apiKey: 'k',
      fetch: async (url) => {
        urls.push(url);
        return { status: 200, text: async () => '[{"exists":false,"number":"996555000111"}]' };
      },
    });
    expect(r).toEqual({ ok: false, kind: 'no_whatsapp', message: 'Нет WhatsApp' });
    expect(urls).toEqual(['http://evo/chat/whatsappNumbers/inst']);
  });

  it('sendWhatsApp: есть WhatsApp → sendText с цифрами номера', async () => {
    const bodies: string[] = [];
    const r = await sendWhatsApp('inst', '+996555000111', 'hi', {
      url: 'http://evo/',
      apiKey: 'k',
      fetch: async (url, init) => {
        bodies.push(`${url} ${init.body}`);
        return url.includes('whatsappNumbers')
          ? { status: 200, text: async () => '[{"exists":true}]' }
          : { status: 201, text: async () => '{"key":{"id":"MSG1"}}' };
      },
    });
    expect(r).toEqual({ ok: true, id: 'MSG1' });
    expect(bodies[1]).toBe('http://evo/message/sendText/inst {"number":"996555000111","text":"hi"}');
  });

  it('SMTP: ящик / получатель / прочее', () => {
    expect(classifyEmailError({ code: 'EAUTH', responseCode: 535 }).kind).toBe('disconnected');
    // Сеть/таймауты/4xx/554 — временные: ящик не переводится в error.
    const transient = [
      { code: 'ECONNECTION' },
      { code: 'ETIMEDOUT' },
      { code: 'ESOCKET' },
      { code: 'EMESSAGE', responseCode: 421 },
      { code: 'EENVELOPE', responseCode: 450 },
      { code: 'EENVELOPE', responseCode: 451 },
      { code: 'EENVELOPE', responseCode: 452 },
      { code: 'EMESSAGE', responseCode: 554 },
    ];
    for (const e of transient) expect(classifyEmailError(e).kind).toBe('error');
    for (const rc of [550, 553, 501]) expect(classifyEmailError({ code: 'EENVELOPE', responseCode: rc }).kind).toBe('recipient');
  });

  it('письмо: ссылка отписки в конце и заголовки List-Unsubscribe', () => {
    const m = buildMail(
      { from_name: 'A', from_email: 'a@x.kg', smtp_host: 'h', smtp_port: 465, smtp_secure: true, smtp_user: 'u' },
      { to: 'b@y.kg', subject: 'S', body: 'Текст', unsubscribeToken: 'abc' },
      'https://app.test/',
    ) as { text: string; headers: Record<string, string> };
    expect(m.text).toBe('Текст\n\n—\nОтписаться: https://app.test/u/abc');
    expect(m.headers).toEqual({ 'List-Unsubscribe': '<https://app.test/u/abc>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  });
});

describe.skipIf(!hasEnv)('runSendTick (live)', () => {
  const f = hasEnv ? fixtures('send') : (null as never);
  afterAll(async () => {
    if (hasEnv) await f.cleanup();
  });
  const noVerify = async () => {};
  const tickDeps = (owner: string, c: ReturnType<typeof clock>, wa: ReturnType<typeof fakeWa>, extra: object = {}) => ({
    onlyOwners: [owner],
    now: c.now,
    rnd: () => 0,
    sendWhatsApp: wa.fn,
    verifyEmail: noVerify,
    secretKey: TEST_KEY,
    ...extra,
  });

  it('стоп-лист (Review Focus 1): добавлен после материализации → skipped, не отправлено', async () => {
    const owner = await f.client();
    const ls = await f.leads(owner, [{ mobile: true }, { mobile: true }, { mobile: true }]);
    await f.wa(owner);
    const id = await f.campaign(owner);
    await materializeCampaign(id, { now: () => MONDAY, rnd: () => 0 });
    await f.addGlobalStop(ls[0].phone!);
    // Свой стоп-лист (значения хранятся нормализованными).
    f.ok(await f.admin.from('stop_list').insert({ owner_id: owner, value: ls[1].phone!, kind: 'phone' }));

    const c = clock(MONDAY);
    const wa = fakeWa();
    for (let i = 0; i < 3; i++) {
      await runSendTick(tickDeps(owner, c, wa));
      c.advance();
    }
    expect(wa.calls.map((x) => x.to)).toEqual([ls[2].phone]);
    const msgs = await f.messages(id);
    const by = (lead: string) => msgs.find((m) => m.lead_id === lead)!;
    expect(by(ls[0].id)).toMatchObject({ status: 'skipped', error: 'В стоп-листе' });
    expect(by(ls[1].id)).toMatchObject({ status: 'skipped', error: 'В стоп-листе' });
    expect(by(ls[2].id).status).toBe('sent');
  });

  it('два тика одновременно (Review Focus 2): каждое сообщение ровно один раз, с номера ≤ 1 за тик; потом done', async () => {
    const owner = await f.client();
    await f.leads(owner, [{ mobile: true }, { mobile: true }, { mobile: true }, { mobile: true }]);
    const a = await f.wa(owner);
    const b = await f.wa(owner);
    const id = await f.campaign(owner);
    const c = clock(MONDAY);
    const wa = fakeWa();

    await Promise.all([runSendTick(tickDeps(owner, c, wa)), runSendTick(tickDeps(owner, c, wa))]);
    expect(wa.calls.length).toBe(2);
    expect(new Set(wa.calls.map((x) => x.instance))).toEqual(new Set([a.instance, b.instance]));

    c.advance();
    await Promise.all([runSendTick(tickDeps(owner, c, wa)), runSendTick(tickDeps(owner, c, wa))]);
    expect(wa.calls.length).toBe(4);
    expect(new Set(wa.calls.map((x) => x.to)).size).toBe(4);

    const msgs = await f.messages(id);
    expect(msgs.every((m) => m.status === 'sent')).toBe(true);
    const { data: usage } = await f.admin.from('usage_daily').select('sent').eq('owner_id', owner);
    expect(usage!.reduce((s, u) => s + (u as { sent: number }).sent, 0)).toBe(4);

    // Все отправлены → кампания done.
    c.advance();
    await runSendTick(tickDeps(owner, c, wa));
    const { data: camp } = await f.admin.from('campaigns').select('status, finished_at').eq('id', id).single();
    expect(camp!.status).toBe('done');
    expect(camp!.finished_at).toBeTruthy();
    expect(wa.calls.length).toBe(4);
  });

  it('вне окна (Review Focus 3): суббота → 0 отправок', async () => {
    const owner = await f.client();
    await f.leads(owner, [{ mobile: true }]);
    await f.wa(owner);
    const id = await f.campaign(owner);
    const wa = fakeWa();
    await runSendTick(tickDeps(owner, clock(SATURDAY), wa));
    // ночь понедельника по Бишкеку (03:00)
    await runSendTick(tickDeps(owner, clock(new Date('2026-11-29T21:00:00Z')), wa));
    expect(wa.calls.length).toBe(0);
    expect((await f.messages(id)).map((m) => m.status)).toEqual(['pending']);
  });

  it('прогрев: номер подключён вчера и 10 уже отправлено → не шлёт; тариф 2 в день → после 2 стоп', async () => {
    const owner = await f.client();
    await f.leads(owner, [{ mobile: true }]);
    const acc = await f.wa(owner, { connectedAt: new Date(MONDAY.getTime() - 86400_000) });
    f.ok(await f.admin.from('usage_daily').insert({ owner_id: owner, account_kind: 'wa', account_id: acc.id, day: usageDay(MONDAY), sent: 10 }));
    await f.campaign(owner);
    const wa = fakeWa();
    await runSendTick(tickDeps(owner, clock(MONDAY), wa));
    expect(wa.calls.length).toBe(0);

    const owner2 = await f.client({ maxMessagesDay: 2 });
    await f.leads(owner2, [{ mobile: true }, { mobile: true }, { mobile: true }, { mobile: true }]);
    await f.wa(owner2);
    const id2 = await f.campaign(owner2);
    const c = clock(MONDAY);
    const wa2 = fakeWa();
    for (let i = 0; i < 4; i++) {
      await runSendTick(tickDeps(owner2, c, wa2));
      c.advance();
    }
    expect(wa2.calls.length).toBe(2);
    expect((await f.messages(id2)).filter((m) => m.status === 'pending').length).toBe(2);
  });

  it('бан (Review Focus 4): сообщение назад в pending, номер banned, следующее уходит со второго номера', async () => {
    const owner = await f.client();
    const ls = await f.leads(owner, [{ mobile: true }, { mobile: true }]);
    const a = await f.wa(owner);
    const b = await f.wa(owner);
    const id = await f.campaign(owner);
    const wa = fakeWa((x) => (x.instance === a.instance ? { ok: false, kind: 'banned', message: 'banned' } : { ok: true, id: '1' }));
    const c = clock(MONDAY);
    await runSendTick(tickDeps(owner, c, wa));

    // Номер A получил бан на первом сообщении, то же сообщение ушло с номера B.
    expect(wa.calls.map((x) => x.instance)).toEqual([a.instance, b.instance]);
    expect(wa.calls[1].to).toBe(wa.calls[0].to);
    const first = ls.find((l) => l.phone === wa.calls[0].to)!;
    const second = ls.find((l) => l !== first)!;
    const { data: accA } = await f.admin.from('wa_accounts').select('status').eq('id', a.id).single();
    expect(accA!.status).toBe('banned');
    let msgs = await f.messages(id);
    expect(msgs.find((m) => m.lead_id === first.id)).toMatchObject({ status: 'sent', wa_account_id: b.id });
    expect(msgs.find((m) => m.lead_id === second.id)!.status).toBe('pending');

    c.advance();
    await runSendTick(tickDeps(owner, c, wa));
    expect(wa.calls.at(-1)).toMatchObject({ instance: b.instance, to: second.phone });
    msgs = await f.messages(id);
    expect(msgs.every((m) => m.status === 'sent')).toBe(true);
  });

  it('3 временные ошибки подряд → paused_until, сообщение failed после 3 попыток, остальные pending', async () => {
    const owner = await f.client();
    await f.leads(owner, [{ mobile: true }, { mobile: true }, { mobile: true }, { mobile: true }, { mobile: true }]);
    const acc = await f.wa(owner);
    const id = await f.campaign(owner);
    const wa = fakeWa(() => ({ ok: false, kind: 'error', message: 'Ошибка Evolution 500' }));
    const c = clock(MONDAY);
    for (let i = 0; i < 4; i++) {
      await runSendTick(tickDeps(owner, c, wa));
      c.advance();
    }
    expect(wa.calls.length).toBe(3);
    const { data: row } = await f.admin.from('wa_accounts').select('paused_until, status').eq('id', acc.id).single();
    expect(row!.status).toBe('connected');
    expect(new Date(row!.paused_until!).getTime()).toBe(MONDAY.getTime() + 2 * STEP + 3600_000);
    // Повторялось одно и то же (самое старое) сообщение; после 3 попыток оно failed, остальные ждут.
    const st = (await f.messages(id)).map((m) => m.status).sort();
    expect(st).toEqual(['failed', 'pending', 'pending', 'pending', 'pending']);
    expect(new Set(wa.calls.map((x) => x.to)).size).toBe(1);
  });

  it('доступ клиента истёк → 0 отправок, кампания остаётся running', async () => {
    const owner = await f.client({ accessUntil: '2026-01-01T00:00:00Z' });
    await f.leads(owner, [{ mobile: true }]);
    await f.wa(owner);
    const id = await f.campaign(owner);
    const wa = fakeWa();
    await runSendTick(tickDeps(owner, clock(MONDAY), wa));
    expect(wa.calls.length).toBe(0);
    const { data: camp } = await f.admin.from('campaigns').select('status, note').eq('id', id).single();
    expect(camp!.status).toBe('running');
    expect(camp!.note).toBe('Доступ закончился — рассылка приостановлена');
    // доступ продлён → отправка возобновляется, заметка снимается
    await f.admin.from('profiles').update({ access_until: null }).eq('id', owner);
    await runSendTick(tickDeps(owner, clock(MONDAY), wa));
    const { data: camp2 } = await f.admin.from('campaigns').select('note').eq('id', id).single();
    expect(camp2!.note).toBeNull();
    expect(wa.calls.length).toBe(1);
  });

  it('отменённая кампания: ожидающие сообщения помечаются skipped на тике', async () => {
    const owner = await f.client();
    await f.leads(owner, [{ mobile: true }, { mobile: true }]);
    await f.wa(owner);
    const id = await f.campaign(owner);
    await runSendTick(tickDeps(owner, clock(SATURDAY), fakeWa())); // вне окна: только материализация
    await f.admin.from('campaigns').update({ status: 'cancelled' }).eq('id', id);
    await runSendTick(tickDeps(owner, clock(MONDAY), fakeWa()));
    const msgs = await f.messages(id);
    expect(msgs.length).toBe(2);
    expect(msgs.every((m) => m.status === 'skipped' && m.error === 'Кампания отменена')).toBe(true);
  });

  it('email: тема/текст и токен отписки передаются; ошибка получателя → failed; ошибка ящика → pending + ящик error', async () => {
    const owner = await f.client();
    const ls = await f.leads(owner, [{ email: true }, { email: true }, { email: true }]);
    const accId = await f.emailAccount(owner);
    const id = await f.campaign(owner, { channel: 'email' });
    const sent: { to: string; subject: string; body: string; unsubscribeToken: string; password: string }[] = [];
    const results = [
      { ok: true as const, id: 'm1' },
      { ok: false as const, kind: 'recipient' as const, message: 'Адрес не принят сервером (550)' },
      { ok: false as const, kind: 'disconnected' as const, message: 'Неверный логин или пароль' },
    ];
    const sendEmail = async (_a: unknown, password: string, m: { to: string; subject: string; body: string; unsubscribeToken: string }) => {
      sent.push({ ...m, password });
      return results[sent.length - 1];
    };
    const c = clock(MONDAY);
    for (let i = 0; i < 3; i++) {
      await runSendTick(tickDeps(owner, c, fakeWa(), { sendEmail }));
      c.advance();
    }
    expect(sent.map((s) => s.to).sort()).toEqual(ls.map((l) => l.email).sort());
    expect(sent[0].password).toBe('secret');
    expect(sent[0].subject).toMatch(/^Для Тест /);
    expect(sent[0].unsubscribeToken).toMatch(/^[0-9a-f]{64}$/);
    const msgs = await f.messages(id);
    const by = (e: string | null) => msgs.find((m) => m.to_address === e)!;
    expect(by(sent[0].to).status).toBe('sent');
    expect(by(sent[1].to)).toMatchObject({ status: 'failed', error: 'Адрес не принят сервером (550)' });
    expect(by(sent[2].to)).toMatchObject({ status: 'pending', email_account_id: null });
    const { data: acc } = await f.admin.from('email_accounts').select('status, last_error').eq('id', accId).single();
    expect(acc).toMatchObject({ status: 'error', last_error: 'Неверный логин или пароль' });
  });
  it('provider_id сохраняется: WhatsApp (key.id) и email (Message-ID)', async () => {
    const owner = await f.client();
    await f.leads(owner, [{ mobile: true, email: true }]);
    await f.wa(owner);
    await f.emailAccount(owner);
    const id = await f.campaign(owner, { channel: 'both', both_mode: 'both' });
    const c = clock(MONDAY);
    const sendEmail = async () => ({ ok: true as const, id: '<abc@example.com>' });
    await runSendTick(tickDeps(owner, c, fakeWa(() => ({ ok: true, id: 'WA-KEY-1' })), { sendEmail }));
    const rows = f.ok(await f.admin.from('campaign_messages').select('channel, status, provider_id').eq('campaign_id', id)) as { channel: string; status: string; provider_id: string | null }[];
    const pid = (ch: string) => rows.find((r) => r.channel === ch);
    expect(pid('whatsapp')).toMatchObject({ status: 'sent', provider_id: 'WA-KEY-1' });
    expect(pid('email')).toMatchObject({ status: 'sent', provider_id: '<abc@example.com>' });
  });
});

describe.skipIf(!hasEnv)('runSendTick: исправления по ревью (live)', () => {
  const f = hasEnv ? fixtures('sendfix') : (null as never);
  afterAll(async () => {
    if (hasEnv) await f.cleanup();
  });
  const base = (owner: string, c: ReturnType<typeof clock>, extra: object = {}) => ({
    onlyOwners: [owner],
    now: c.now,
    rnd: () => 0,
    sendWhatsApp: fakeWa().fn,
    verifyEmail: async () => {},
    secretKey: TEST_KEY,
    ...extra,
  });

  it('пауза от момента отправки: медленный провайдер всё равно даёт ≥ паузы между сообщениями с номера', async () => {
    const owner = await f.client();
    await f.leads(owner, [{ mobile: true }, { mobile: true }, { mobile: true }]);
    await f.wa(owner);
    await f.campaign(owner, { wa_delay_min: 120, wa_delay_max: 120 });
    const c = clock(MONDAY);
    const spans: { start: number; end: number }[] = [];
    const slow = async () => {
      const start = c.now().getTime();
      c.advance(100_000); // провайдер отвечал 100 с
      spans.push({ start, end: c.now().getTime() });
      return { ok: true as const, id: 'x' };
    };
    for (let i = 0; i < 6; i++) {
      await runSendTick(base(owner, c, { sendWhatsApp: slow }));
      c.advance(30_000);
    }
    expect(spans.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < spans.length; i++) expect(spans[i].start - spans[i - 1].end).toBeGreaterThanOrEqual(120_000);
  });

  it('зависшие sending: без attempted_at → pending, с attempted_at → failed без повтора', async () => {
    const owner = await f.client();
    await f.leads(owner, [{ mobile: true }, { mobile: true }]);
    await f.wa(owner);
    const id = await f.campaign(owner);
    await materializeCampaign(id, { now: () => MONDAY, rnd: () => 0 });
    const msgs = await f.messages(id);
    const old = new Date(Date.now() - 11 * 60_000).toISOString();
    f.ok(await f.admin.from('campaign_messages').update({ status: 'sending', claimed_at: old }).eq('id', msgs[0].id));
    f.ok(await f.admin.from('campaign_messages').update({ status: 'sending', claimed_at: old, attempted_at: old }).eq('id', msgs[1].id));
    const wa = fakeWa();
    await runSendTick(base(owner, clock(SATURDAY), { sendWhatsApp: wa.fn })); // вне окна: только сброс зависших
    expect(wa.calls.length).toBe(0);
    const after = await f.messages(id);
    expect(after.find((m) => m.id === msgs[0].id)!.status).toBe('pending');
    expect(after.find((m) => m.id === msgs[1].id)).toMatchObject({
      status: 'failed',
      error: 'Неизвестно, ушло ли сообщение — не отправляем повторно',
    });
  });

  it('email: нет токена отписки → failed без отправки; пароль не расшифровывается → ящик error', async () => {
    let calls = 0;
    const sendEmail = async () => {
      calls++;
      return { ok: true as const, id: 'x' };
    };
    const owner = await f.client();
    await f.leads(owner, [{ email: true }]);
    await f.emailAccount(owner);
    const id = await f.campaign(owner, { channel: 'email' });
    await materializeCampaign(id, { now: () => MONDAY, rnd: () => 0 });
    f.ok(await f.admin.from('campaign_messages').update({ unsubscribe_token: null }).eq('campaign_id', id));
    await runSendTick(base(owner, clock(MONDAY), { sendEmail }));
    expect(calls).toBe(0);
    expect((await f.messages(id))[0]).toMatchObject({ status: 'failed', error: 'Нет ссылки отписки' });

    const owner2 = await f.client();
    await f.leads(owner2, [{ email: true }]);
    const acc2 = await f.emailAccount(owner2);
    const id2 = await f.campaign(owner2, { channel: 'email' });
    await runSendTick(base(owner2, clock(MONDAY), { sendEmail, secretKey: Buffer.alloc(32, 7).toString('base64') }));
    expect(calls).toBe(0);
    const { data: acc } = await f.admin.from('email_accounts').select('status, last_error').eq('id', acc2).single();
    expect(acc).toMatchObject({ status: 'error', last_error: 'Не удалось расшифровать пароль — подключите почту заново' });
    expect((await f.messages(id2))[0].status).toBe('pending');
  });
});

describe.skipIf(!hasEnv)('runSendTick: потолок попыток (live)', () => {
  const f = hasEnv ? fixtures('sendcap') : (null as never);
  afterAll(async () => {
    if (hasEnv) await f.cleanup();
  });

  it('«ядовитое» сообщение (всегда временная ошибка) → failed после 3 попыток, остальные отправлены', async () => {
    const owner = await f.client();
    const ls = await f.leads(owner, [{ mobile: true }, { mobile: true }, { mobile: true }]);
    await f.wa(owner);
    const id = await f.campaign(owner);
    const poison = ls[1].phone!;
    const wa = fakeWa((x) => (x.to === poison ? { ok: false, kind: 'error', message: 'Ошибка Evolution 500' } : { ok: true, id: '1' }));
    const c = clock(MONDAY);
    for (let i = 0; i < 6; i++) {
      await runSendTick({ onlyOwners: [owner], now: c.now, rnd: () => 0, sendWhatsApp: wa.fn, verifyEmail: async () => {}, secretKey: TEST_KEY });
      c.advance(61 * 60_000); // дольше паузы номера после 3 ошибок
    }
    expect(wa.calls.filter((x) => x.to === poison).length).toBe(3);
    const msgs = await f.messages(id);
    const by = (phone: string | null) => msgs.find((m) => m.to_address === phone)!;
    expect(by(poison)).toMatchObject({ status: 'failed', error: 'Не удалось отправить после 3 попыток' });
    expect(by(ls[0].phone).status).toBe('sent');
    expect(by(ls[2].phone).status).toBe('sent');
  });
});

// Входящая почта: разбор писем (фикстуры .eml), привязка, стоп-слова, недоставки, дубли, ошибки входа.
import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadLiveEnv } from './live-env';
import type { ImapLike, ImapDeps, ImapFetched } from '../src/inbox/imap';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
const hasEnv = loadLiveEnv();
const { parseIncomingMail, pollMailbox, runImapTick } = await import('../src/inbox/imap');
const { fixtures, TEST_KEY } = await import('./send-fixtures');

const eml = (n: string) => fs.readFileSync(fileURLToPath(new URL(`./fixtures/${n}.eml`, import.meta.url)));

describe('parseIncomingMail', () => {
  it('обычный ответ: In-Reply-To, References, цитата убрана', async () => {
    const m = await parseIncomingMail(eml('mail-reply'));
    expect(m.kind).toBe('message');
    expect(m.from).toBe('client1@example.net');
    expect(m.inReplyTo).toBe('<orig-1@example.com>');
    expect(m.references).toEqual(['<orig-0@example.com>', '<orig-1@example.com>']);
    expect(m.messageId).toBe('<reply-1@example.net>');
    expect(m.text).toContain('пришлите прайс');
    expect(m.text).not.toContain('Отписаться');
    expect(m.text).not.toContain('написал');
  });

  it('HTML со script: только текст', async () => {
    const m = await parseIncomingMail(eml('mail-html-script'));
    expect(m.text).toContain('Добрый день');
    expect(m.text).not.toMatch(/<|alert|onerror|script/i);
  });

  it('письмо 1 МБ обрезано до 20 000 символов', async () => {
    const big = Buffer.from(
      'From: a@example.net\r\nTo: b@example.com\r\nSubject: big\r\nMessage-ID: <big@example.net>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n' +
        'я'.repeat(1_000_000),
    );
    const m = await parseIncomingMail(big);
    expect(m.text.length).toBeLessThanOrEqual(20_000);
    expect(m.text.length).toBeGreaterThan(1000);
  });

  it('недоставка: bounce и адрес из DSN', async () => {
    const m = await parseIncomingMail(eml('mail-bounce'));
    expect(m.kind).toBe('bounce');
    expect(m.bouncedAddress).toBe('nobody@example.org');
  });

  it('«Undelivered» в теме без DSN-части — обычное письмо, не недоставка', async () => {
    const raw = Buffer.from('From: x@example.net\r\nTo: b@example.com\r\nSubject: Undelivered Mail Returned\r\nMessage-ID: <u@example.net>\r\n\r\nПишите <ivan@example.net> срочно');
    const m = await parseIncomingMail(raw);
    expect(m.kind).toBe('message');
    expect(m.bouncedAddress).toBeNull();
    expect(m.text).toContain('<ivan@example.net>');
  });

  it('автоответ', async () => {
    const m = await parseIncomingMail(eml('mail-autoreply'));
    expect(m.kind).toBe('auto_reply');
    expect(m.bouncedAddress).toBeNull();
  });

  it('вложение: только имя', async () => {
    const raw = Buffer.from(
      'From: a@example.net\r\nTo: b@example.com\r\nSubject: s\r\nMessage-ID: <att@example.net>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="B"\r\n\r\n--B\r\nContent-Type: text/plain\r\n\r\nсм. файл\r\n--B\r\nContent-Type: application/pdf; name="price.pdf"\r\nContent-Disposition: attachment; filename="price.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0=\r\n--B--\r\n',
    );
    expect((await parseIncomingMail(raw)).attachmentNames).toEqual(['price.pdf']);
  });
});

/** Поддельный клиент IMAP: письма уже «лежат» в ящике. */
function fakeImap(opts: { mails?: { uid: number; source: Buffer }[]; uidValidity?: number; authFail?: boolean; uidNext?: number }) {
  const mails = opts.mails ?? [];
  const calls: { search?: Record<string, unknown>; fetchRange?: string; fetchQuery?: unknown } = {};
  const client: ImapLike = {
    async connect() {
      if (opts.authFail) throw Object.assign(new Error('Invalid credentials'), { authenticationFailed: true });
    },
    async getMailboxLock() {
      return { release() {} };
    },
    mailbox: { uidValidity: opts.uidValidity ?? 1, uidNext: opts.uidNext ?? (mails.at(-1)?.uid ?? 0) + 1 },
    async search(q) {
      calls.search = q;
      const from = Number(String(q.uid).split(':')[0]);
      return mails.map((m) => m.uid).filter((u) => u >= from);
    },
    fetch(range: string, query: Record<string, unknown>) {
      calls.fetchRange = range;
      calls.fetchQuery = query;
      const want = new Set(range.split(',').map(Number));
      const out: ImapFetched[] = mails.filter((m) => want.has(m.uid));
      return (async function* () {
        for (const o of out) yield o;
      })();
    },
    async logout() {},
  };
  return { client, calls };
}

describe.skipIf(!hasEnv)('pollMailbox (живая БД)', () => {
  const f = fixtures('imap');
  afterAll(() => f.cleanup());

  async function setup() {
    const owner = await f.client();
    const accId = await f.emailAccount(owner);
    f.ok(await f.admin.from('email_accounts').update({ imap_host: 'imap.example.com' }).eq('id', accId));
    const [lead] = await f.leads(owner, [{ email: `lead-${f.RUN}@example.org` }]);
    const campaignId = await f.campaign(owner, { channel: 'email' });
    const cm = f.ok(
      await f.admin
        .from('campaign_messages')
        .insert({
          campaign_id: campaignId,
          owner_id: owner,
          lead_id: lead.id,
          channel: 'email',
          to_address: 'client1@example.net',
          subject: 'Предложение',
          body: 'x',
          status: 'sent',
          sent_at: new Date().toISOString(),
          email_account_id: accId,
          provider_id: '<orig-1@example.com>',
        })
        .select('id')
        .single(),
    ) as { id: string };
    return { owner, accId, campaignId, cmId: cm.id, leadId: lead.id };
  }

  const deps = (client: ImapLike): ImapDeps => ({
    db: () => f.admin,
    createClient: () => client,
    resolveHost: async () => ['93.184.216.34'],
    secretKey: TEST_KEY,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Row = Record<string, any>;
  const inbox = async (owner: string) =>
    f.ok(await f.admin.from('inbox_messages').select('*').eq('owner_id', owner).order('created_at')) as Row[];

  it('ответ привязывается к сообщению кампании; повторное чтение не даёт дублей', async () => {
    const s = await setup();
    const { client, calls } = fakeImap({ mails: [{ uid: 5, source: eml('mail-reply') }] });
    const r1 = await pollMailbox(s.accId, deps(client));
    expect(r1).toEqual({ fetched: 1, stored: 1 });
    expect(calls.fetchQuery).toMatchObject({ source: expect.anything() });
    const rows = await inbox(s.owner);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      direction: 'in', channel: 'email', kind: 'message', counterpart: 'client1@example.net',
      campaign_message_id: s.cmId, campaign_id: s.campaignId, lead_id: s.leadId, email_account_id: s.accId,
    });
    const acc = f.ok(await f.admin.from('email_accounts').select('imap_status, imap_error, imap_last_uid, imap_uidvalidity').eq('id', s.accId).single()) as Row;
    expect(acc).toMatchObject({ imap_status: 'ok', imap_error: null, imap_last_uid: 5, imap_uidvalidity: 1 });

    // сбой посреди работы: курсор откатился, то же письмо пришло снова (Review Focus 3)
    f.ok(await f.admin.from('email_accounts').update({ imap_last_uid: 0 }).eq('id', s.accId));
    const r2 = await pollMailbox(s.accId, deps(client));
    expect(r2).toEqual({ fetched: 1, stored: 0 });
    expect(await inbox(s.owner)).toHaveLength(1);
  });

  it('читает только UID после imap_last_uid; смена uidvalidity — последние 50', async () => {
    const s = await setup();
    f.ok(await f.admin.from('email_accounts').update({ imap_uidvalidity: 1, imap_last_uid: 5 }).eq('id', s.accId));
    const mails = [4, 5, 6].map((uid) => ({ uid, source: eml('mail-stop') }));
    const { client, calls } = fakeImap({ mails, uidValidity: 1 });
    await pollMailbox(s.accId, deps(client));
    expect(calls.fetchRange).toBe('6');
    const { client: c2, calls: k2 } = fakeImap({ mails, uidValidity: 2, uidNext: 100 });
    await pollMailbox(s.accId, deps(c2));
    expect(String(k2.search?.uid)).toBe('50:*');
    await f.admin.from('global_stop_list').delete().eq('value', 'bob@example.net');
  });

  it('недоставка: сообщение failed «Адрес не существует», адрес в стоп-листе клиента, не ответ', async () => {
    const s = await setup();
    f.ok(await f.admin.from('campaign_messages').update({ to_address: 'nobody@example.org' }).eq('id', s.cmId));
    const { client } = fakeImap({ mails: [{ uid: 1, source: eml('mail-bounce') }] });
    await pollMailbox(s.accId, deps(client));
    const cm = f.ok(await f.admin.from('campaign_messages').select('status, error').eq('id', s.cmId).single()) as Row;
    expect(cm).toEqual({ status: 'failed', error: 'Адрес не существует' });
    const stop = f.ok(await f.admin.from('stop_list').select('value, reason').eq('owner_id', s.owner)) as Row[];
    expect(stop).toEqual([{ value: 'nobody@example.org', reason: 'Адрес не существует' }]);
    const rows = await inbox(s.owner);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'bounce', counterpart: 'nobody@example.org', campaign_message_id: s.cmId });
  });

  it('автоответ сохраняется как auto_reply и стоп-лист не трогает', async () => {
    const s = await setup();
    const { client } = fakeImap({ mails: [{ uid: 1, source: eml('mail-autoreply') }] });
    await pollMailbox(s.accId, deps(client));
    const rows = await inbox(s.owner);
    expect(rows[0]).toMatchObject({ kind: 'auto_reply', counterpart: 'anna@example.net', campaign_message_id: s.cmId });
    expect(f.ok(await f.admin.from('stop_list').select('id').eq('owner_id', s.owner)) as Row[]).toHaveLength(0);
  });

  it('«Стоп, не пишите» от адреса, которому писали → стоп-листы, pending → skipped', async () => {
    const s = await setup();
    const [l2, l3] = await f.leads(s.owner, [{ email: 'bob@example.net' }, { email: 'bob2@example.net' }]);
    const camp2 = await f.campaign(s.owner, { channel: 'email' });
    const camp3 = await f.campaign(s.owner, { channel: 'email' });
    const ins = async (campaign_id: string, lead_id: string, status: string) =>
      f.ok(
        await f.admin
          .from('campaign_messages')
          .insert({ campaign_id, owner_id: s.owner, lead_id, channel: 'email', to_address: 'bob@example.net', body: 'x', status, sent_at: status === 'sent' ? new Date().toISOString() : null })
          .select('id')
          .single(),
      ) as { id: string };
    await ins(camp2, l2.id, 'sent');
    const pend = await ins(camp3, l3.id, 'pending');
    const { client } = fakeImap({ mails: [{ uid: 1, source: eml('mail-stop') }] });
    try {
      await pollMailbox(s.accId, deps(client));
      const own = f.ok(await f.admin.from('stop_list').select('value, kind').eq('owner_id', s.owner)) as Row[];
      expect(own).toEqual([{ value: 'bob@example.net', kind: 'email' }]);
      const glob = f.ok(await f.admin.from('global_stop_list').select('value').eq('value', 'bob@example.net')) as Row[];
      expect(glob).toHaveLength(1);
      const cm = f.ok(await f.admin.from('campaign_messages').select('status').eq('id', pend.id).single()) as Row;
      expect(cm.status).toBe('skipped');
    } finally {
      await f.admin.from('global_stop_list').delete().eq('value', 'bob@example.net');
    }
  });

  it('поддельный «стоп» от адреса, которому не писали → письмо не сохранено, стоп-листов нет', async () => {
    const s = await setup();
    const { client } = fakeImap({ mails: [{ uid: 1, source: eml('mail-stop') }] });
    await pollMailbox(s.accId, deps(client));
    expect(await inbox(s.owner)).toHaveLength(0);
    expect(f.ok(await f.admin.from('stop_list').select('id').eq('owner_id', s.owner)) as Row[]).toHaveLength(0);
    expect(f.ok(await f.admin.from('global_stop_list').select('value').eq('value', 'bob@example.net')) as Row[]).toHaveLength(0);
  });

  it('поддельная недоставка: адрес, на который не писали → ничего не меняется', async () => {
    const s = await setup(); // клиент писал только client1@example.net
    const { client } = fakeImap({ mails: [{ uid: 1, source: eml('mail-bounce') }] });
    await pollMailbox(s.accId, deps(client));
    const cm = f.ok(await f.admin.from('campaign_messages').select('status, error').eq('id', s.cmId).single()) as Row;
    expect(cm).toEqual({ status: 'sent', error: null });
    expect(f.ok(await f.admin.from('stop_list').select('id').eq('owner_id', s.owner)) as Row[]).toHaveLength(0);
    expect((await inbox(s.owner))[0]).toMatchObject({ kind: 'bounce' });
  });

  it('DSN со ссылкой на Message-ID другого адреса → то сообщение не failed', async () => {
    const s = await setup(); // cm: client1, provider_id <orig-1@example.com>
    const raw = Buffer.from(
      eml('mail-bounce').toString('utf8').replace('Subject: Undelivered', 'References: <orig-1@example.com>\nIn-Reply-To: <orig-1@example.com>\nSubject: Undelivered'),
    );
    const { client } = fakeImap({ mails: [{ uid: 1, source: raw }] });
    await pollMailbox(s.accId, deps(client));
    const cm = f.ok(await f.admin.from('campaign_messages').select('status').eq('id', s.cmId).single()) as Row;
    expect(cm.status).toBe('sent');
  });

  it('недоставка: pending этого клиента на тот адрес → skipped «Адрес не существует»; общий стоп-лист не трогается', async () => {
    const s = await setup();
    f.ok(await f.admin.from('campaign_messages').update({ to_address: 'nobody@example.org' }).eq('id', s.cmId));
    const [l2] = await f.leads(s.owner, [{ email: 'nobody@example.org' }]);
    const camp2 = await f.campaign(s.owner, { channel: 'email' });
    const pend = f.ok(
      await f.admin
        .from('campaign_messages')
        .insert({ campaign_id: camp2, owner_id: s.owner, lead_id: l2.id, channel: 'email', to_address: 'nobody@example.org', body: 'x', status: 'pending' })
        .select('id')
        .single(),
    ) as { id: string };
    const { client } = fakeImap({ mails: [{ uid: 1, source: eml('mail-bounce') }] });
    await pollMailbox(s.accId, deps(client));
    const cm = f.ok(await f.admin.from('campaign_messages').select('status, error').eq('id', pend.id).single()) as Row;
    expect(cm).toEqual({ status: 'skipped', error: 'Адрес не существует' });
    expect(f.ok(await f.admin.from('global_stop_list').select('value').eq('value', 'nobody@example.org')) as Row[]).toHaveLength(0);
  });

  it('мягкая недоставка (4.x.x): сохраняется как bounce, без последствий', async () => {
    const s = await setup();
    f.ok(await f.admin.from('campaign_messages').update({ to_address: 'nobody@example.org' }).eq('id', s.cmId));
    const raw = Buffer.from(eml('mail-bounce').toString('utf8').replace('Status: 5.1.1', 'Status: 4.2.2'));
    const { client } = fakeImap({ mails: [{ uid: 1, source: raw }] });
    await pollMailbox(s.accId, deps(client));
    const cm = f.ok(await f.admin.from('campaign_messages').select('status').eq('id', s.cmId).single()) as Row;
    expect(cm.status).toBe('sent');
    expect(f.ok(await f.admin.from('stop_list').select('id').eq('owner_id', s.owner)) as Row[]).toHaveLength(0);
    expect((await inbox(s.owner))[0]).toMatchObject({ kind: 'bounce' });
  });

  it('плохое письмо не блокирует ящик: остальные обработаны, курсор сдвинут', async () => {
    const s = await setup();
    const { client } = fakeImap({
      mails: [
        { uid: 1, source: {} as unknown as Buffer },
        { uid: 2, source: eml('mail-reply') },
      ],
    });
    const r = await pollMailbox(s.accId, deps(client));
    expect(r).toEqual({ fetched: 2, stored: 1 });
    const acc = f.ok(await f.admin.from('email_accounts').select('imap_status, imap_last_uid').eq('id', s.accId).single()) as Row;
    expect(acc).toMatchObject({ imap_status: 'ok', imap_last_uid: 2 });
  });

  it('посторонний отправитель (клиент ему не писал, переписки нет) → ничего не сохраняется; с существующей перепиской — сохраняется', async () => {
    const s = await setup(); // клиент писал только client1@example.net; mail-stop — от bob@example.net
    const { client } = fakeImap({ mails: [{ uid: 1, source: eml('mail-stop') }] });
    expect(await pollMailbox(s.accId, deps(client))).toEqual({ fetched: 1, stored: 0 });
    expect(await inbox(s.owner)).toHaveLength(0);
    f.ok(await f.admin.from('inbox_messages').insert({ owner_id: s.owner, channel: 'email', direction: 'out', counterpart: 'bob@example.net', body: 'раньше', status: 'sent', sent_at: new Date().toISOString() }).select('id').single());
    f.ok(await f.admin.from('email_accounts').update({ imap_last_uid: 0, imap_uidvalidity: 1 }).eq('id', s.accId));
    try {
      expect(await pollMailbox(s.accId, deps(client))).toEqual({ fetched: 1, stored: 1 });
      expect((await inbox(s.owner)).find((r) => r.direction === 'in')).toMatchObject({ counterpart: 'bob@example.net', campaign_id: null });
    } finally {
      await f.admin.from('global_stop_list').delete().eq('value', 'bob@example.net');
    }
  });

  it('автоответ от адреса, которому не писали → не сохраняется', async () => {
    const s = await setup();
    f.ok(await f.admin.from('campaign_messages').update({ to_address: 'other@example.net' }).eq('id', s.cmId));
    const raw = Buffer.from(eml('mail-autoreply').toString('utf8').replace(/^(In-Reply-To|References):.*\r?\n/gim, ''));
    const { client } = fakeImap({ mails: [{ uid: 1, source: raw }] });
    expect(await pollMailbox(s.accId, deps(client))).toEqual({ fetched: 1, stored: 0 });
    expect(await inbox(s.owner)).toHaveLength(0);
  });

  /** Ящик с N письмами без тела (разбор мгновенный): fetch отдаёт первые `yieldN`, потом бросает ошибку или зависает. */
  function interrupted(total: number, yieldN: number, mode: 'throw' | 'hang') {
    const { client } = fakeImap({ mails: Array.from({ length: total }, (_, i) => ({ uid: i + 1, source: undefined as unknown as Buffer })) });
    client.fetch = () =>
      (async function* () {
        for (let uid = 1; uid <= yieldN; uid++) yield { uid } as ImapFetched;
        if (mode === 'throw') throw Object.assign(new Error('reset'), { code: 'ECONNRESET' });
        await new Promise(() => {});
      })();
    return client;
  }
  const cursor = async (id: string) =>
    f.ok(await f.admin.from('email_accounts').select('imap_last_uid, imap_uidvalidity, imap_status').eq('id', id).single()) as Row;

  it('обрыв после 15 из 30 писем: курсор сдвинут на 15-е, не остаётся на старом месте', async () => {
    const s = await setup();
    f.ok(await f.admin.from('email_accounts').update({ imap_uidvalidity: 1, imap_last_uid: 0 }).eq('id', s.accId));
    await pollMailbox(s.accId, deps(interrupted(30, 15, 'throw')));
    expect(await cursor(s.accId)).toMatchObject({ imap_last_uid: 15, imap_uidvalidity: 1, imap_status: 'error' });
    // следующий опрос продолжает с 16-го
    const { client, calls } = fakeImap({ mails: Array.from({ length: 30 }, (_, i) => ({ uid: i + 1, source: undefined as unknown as Buffer })) });
    await pollMailbox(s.accId, deps(client));
    expect(String(calls.search?.uid)).toBe('16:*');
    expect((await cursor(s.accId)).imap_last_uid).toBe(30);
  });

  it('таймаут посреди чтения (сервер завис после 12 писем): курсор сохранён на 12-м', async () => {
    const s = await setup();
    f.ok(await f.admin.from('email_accounts').update({ imap_uidvalidity: 1, imap_last_uid: 0 }).eq('id', s.accId));
    await pollMailbox(s.accId, deps(interrupted(30, 12, 'hang')), 1500);
    expect(await cursor(s.accId)).toMatchObject({ imap_last_uid: 12, imap_status: 'error' });
  });

  it('за один опрос не больше 50 писем; остальные — в следующий', async () => {
    const s = await setup();
    const mails = Array.from({ length: 120 }, (_, i) => ({ uid: i + 1, source: undefined as unknown as Buffer }));
    const { client } = fakeImap({ mails });
    f.ok(await f.admin.from('email_accounts').update({ imap_uidvalidity: 1, imap_last_uid: 0 }).eq('id', s.accId));
    expect((await pollMailbox(s.accId, deps(client))).fetched).toBe(50);
    expect((await cursor(s.accId)).imap_last_uid).toBe(50);
  });

  it('зависший сервер: таймаут ящика → imap_status=error', async () => {
    const s = await setup();
    const { client } = fakeImap({});
    client.connect = () => new Promise(() => {});
    await pollMailbox(s.accId, deps(client), 200);
    const acc = f.ok(await f.admin.from('email_accounts').select('imap_status, imap_error').eq('id', s.accId).single()) as Row;
    expect(acc).toMatchObject({ imap_status: 'error', imap_error: 'Сервер входящих не отвечает' });
  });

  it('старый ящик без imap_host: сервер берётся из SMTP и сохраняется', async () => {
    const s = await setup();
    f.ok(await f.admin.from('email_accounts').update({ imap_host: null }).eq('id', s.accId));
    const { client } = fakeImap({});
    const resolved: string[] = [];
    await pollMailbox(s.accId, { ...deps(client), resolveHost: async (h) => (resolved.push(h), ['93.184.216.34']) });
    expect(resolved).toEqual(['imap.example.com']);
    const acc = f.ok(await f.admin.from('email_accounts').select('imap_host, imap_status').eq('id', s.accId).single()) as Row;
    expect(acc).toMatchObject({ imap_host: 'imap.example.com', imap_status: 'ok' });
  });

  it('порт: 143 → STARTTLS (не secure), чужой порт → «Недопустимый порт IMAP»', async () => {
    const s = await setup();
    const { client } = fakeImap({});
    const seen: { port: number; secure: boolean }[] = [];
    const d: ImapDeps = { ...deps(client), createClient: (c) => (seen.push({ port: c.port, secure: c.secure }), client) };
    f.ok(await f.admin.from('email_accounts').update({ imap_port: 143 }).eq('id', s.accId));
    await pollMailbox(s.accId, d);
    expect(seen).toEqual([{ port: 143, secure: false }]);
    f.ok(await f.admin.from('email_accounts').update({ imap_port: 25 }).eq('id', s.accId));
    await pollMailbox(s.accId, d);
    expect(seen).toHaveLength(1);
    const acc = f.ok(await f.admin.from('email_accounts').select('imap_error').eq('id', s.accId).single()) as Row;
    expect(acc.imap_error).toBe('Недопустимый порт IMAP');
  });

  it('неверный пароль: imap_status=error, понятный текст, статус отправки не тронут (Review Focus 5)', async () => {
    const s = await setup();
    const { client } = fakeImap({ authFail: true });
    expect(await pollMailbox(s.accId, deps(client))).toEqual({ fetched: 0, stored: 0 });
    const acc = f.ok(await f.admin.from('email_accounts').select('status, last_error, imap_status, imap_error').eq('id', s.accId).single()) as Row;
    expect(acc).toMatchObject({ status: 'ok', last_error: null, imap_status: 'error', imap_error: 'Неверный логин или пароль для входящих' });
  });

  it('приватный хост отклоняется (SSRF)', async () => {
    const s = await setup();
    const { client } = fakeImap({});
    await pollMailbox(s.accId, { ...deps(client), resolveHost: async () => ['10.0.0.5'] });
    const acc = f.ok(await f.admin.from('email_accounts').select('imap_error').eq('id', s.accId).single()) as Row;
    expect(acc.imap_error).toBe('Недопустимый адрес сервера');
  });

  it('runImapTick: выключенные ящики пропускаются, после ошибки входа — пауза на час', async () => {
    const s = await setup();
    f.ok(await f.admin.from('email_accounts').update({ imap_enabled: false }).eq('id', s.accId));
    const { client } = fakeImap({ authFail: true });
    let created = 0;
    const d: ImapDeps = { ...deps(client), createClient: () => (created++, client) };
    await runImapTick(d, Date.now, [s.accId]);
    expect(created).toBe(0);
    f.ok(await f.admin.from('email_accounts').update({ imap_enabled: true }).eq('id', s.accId));
    await runImapTick(d, Date.now, [s.accId]); // ошибка входа
    expect(created).toBe(1);
    await runImapTick(d, Date.now, [s.accId]); // меньше часа — не стучимся
    expect(created).toBe(1);
    await runImapTick(d, () => Date.now() + 61 * 60_000, [s.accId]); // час прошёл
    expect(created).toBe(2);
  });
});

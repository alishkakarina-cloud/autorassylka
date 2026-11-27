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

  it('«Стоп, не пишите» → общий и личный стоп-листы, pending → skipped', async () => {
    const s = await setup();
    const [l2] = await f.leads(s.owner, [{ email: 'bob@example.net' }]);
    const camp2 = await f.campaign(s.owner, { channel: 'email' });
    const pend = f.ok(
      await f.admin
        .from('campaign_messages')
        .insert({ campaign_id: camp2, owner_id: s.owner, lead_id: l2.id, channel: 'email', to_address: 'bob@example.net', body: 'x', status: 'pending' })
        .select('id')
        .single(),
    ) as { id: string };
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

  it('runImapTick пропускает ящики без imap_enabled', async () => {
    const s = await setup();
    f.ok(await f.admin.from('email_accounts').update({ imap_enabled: false }).eq('id', s.accId));
    const { client } = fakeImap({ authFail: true });
    await runImapTick(deps(client));
    const acc = f.ok(await f.admin.from('email_accounts').select('imap_status').eq('id', s.accId).single()) as Row;
    expect(acc.imap_status).toBeNull();
  });
});

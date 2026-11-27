// campaign_stats (SQL): атрибуция ответов и отписок к кампаниям. Живая БД, тестовые клиенты @example.com.
import { describe, it, expect, afterAll, vi } from 'vitest';
import { loadLiveEnv } from './live-env';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
const hasEnv = loadLiveEnv();
const { fixtures } = await import('./send-fixtures');

describe.skipIf(!hasEnv)('campaign_stats', () => {
  const f = fixtures('stat');
  afterAll(() => f.cleanup());

  const stats = async (owner: string) =>
    f.ok(await f.admin.rpc('campaign_stats', { p_owner: owner })) as { campaign_id: string; sent: number; replied: number; unsubscribed: number; reply_rate: number }[];
  const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

  async function sentTo(owner: string, camp: string, wa: string, lead: string, phone: string, sentAt = iso(-3600_000)) {
    return f.ok(
      await f.admin
        .from('campaign_messages')
        .insert({ campaign_id: camp, owner_id: owner, lead_id: lead, channel: 'whatsapp', to_address: phone, body: 'x', status: 'sent', sent_at: sentAt, wa_account_id: wa })
        .select('id')
        .single(),
    ) as { id: string };
  }
  const inb = async (owner: string, o: Record<string, unknown>) =>
    f.ok(
      await f.admin
        .from('inbox_messages')
        .insert({ owner_id: owner, channel: 'whatsapp', direction: 'in', body: 'x', status: 'received', kind: 'message', provider_id: `p-${Math.random()}`, ...o })
        .select('id')
        .single(),
    );

  it('ответили = разные собеседники с campaign_id кампании (только входящие сообщения); %', async () => {
    const owner = await f.client();
    const wa = await f.wa(owner);
    const [l1, l2, l3, l4] = await f.leads(owner, [{ mobile: true }, { mobile: true }, { mobile: true }, { mobile: true }]);
    const c1 = await f.campaign(owner);
    const c2 = await f.campaign(owner);
    for (const l of [l1, l2, l3, l4]) await sentTo(owner, c1, wa.id, l.id, l.phone!);
    await sentTo(owner, c2, wa.id, l1.id, l1.phone!);
    await inb(owner, { counterpart: l1.phone, campaign_id: c1 }); // ответил дважды — один человек
    await inb(owner, { counterpart: l1.phone, campaign_id: c1 });
    await inb(owner, { counterpart: l2.phone, campaign_id: c1 });
    await inb(owner, { counterpart: l3.phone, campaign_id: c1, kind: 'auto_reply' }); // не ответ
    await inb(owner, { counterpart: l4.phone, campaign_id: c1, direction: 'out', status: 'sent' }); // исходящее
    await inb(owner, { counterpart: '+996700999000', campaign_id: null }); // без кампании
    await inb(owner, { counterpart: l1.phone, campaign_id: c2 });
    const rows = await stats(owner);
    const a = rows.find((r) => r.campaign_id === c1)!;
    const b = rows.find((r) => r.campaign_id === c2)!;
    expect(a).toMatchObject({ sent: 4, replied: 2, reply_rate: 0.5 });
    expect(b).toMatchObject({ sent: 1, replied: 1, reply_rate: 1 });
  });

  it('отписались = отправленным получателям стоп создан не раньше отправки; старый стоп и недоставка не считаются', async () => {
    const owner = await f.client();
    const wa = await f.wa(owner);
    const [l1, l2, l3] = await f.leads(owner, [{ mobile: true }, { mobile: true }, { mobile: true }]);
    const c = await f.campaign(owner);
    await sentTo(owner, c, wa.id, l1.id, l1.phone!); // стоп после отправки → считаем
    await sentTo(owner, c, wa.id, l2.id, l2.phone!); // стоп был ДО отправки → нет
    await sentTo(owner, c, wa.id, l3.id, l3.phone!); // недоставка → нет
    f.ok(await f.admin.from('stop_list').insert({ owner_id: owner, value: l1.phone, kind: 'phone', reason: 'Ответил «стоп» в WhatsApp', created_at: iso(-60_000) }));
    f.ok(await f.admin.from('stop_list').insert({ owner_id: owner, value: l2.phone, kind: 'phone', reason: 'Отписался по ссылке', created_at: iso(-2 * 3600_000) }));
    f.ok(await f.admin.from('stop_list').insert({ owner_id: owner, value: l3.phone, kind: 'phone', reason: 'Адрес не существует', created_at: iso(-60_000) }));
    const r = (await stats(owner)).find((x) => x.campaign_id === c)!;
    expect(r).toMatchObject({ sent: 3, unsubscribed: 1, replied: 0, reply_rate: 0 });
  });

  it('чужие кампании не попадают в статистику владельца', async () => {
    const a = await f.client();
    const b = await f.client();
    const cb = await f.campaign(b);
    expect((await stats(a)).find((r) => r.campaign_id === cb)).toBeUndefined();
  });
});

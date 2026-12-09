// Живые тесты материализации кампании (настоящая БД).
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { loadLiveEnv } from './live-env';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
const hasEnv = loadLiveEnv();
const { fixtures } = await import('./send-fixtures');
const { materializeCampaign, leadAddresses } = await import('../src/send/materialize');

const NOW = new Date('2026-11-30T06:00:00Z');
const deps = { now: () => NOW, rnd: () => 0 };

describe('leadAddresses', () => {
  it('wa_first: почта только тем, у кого нет мобильного; адреса нормализуются', () => {
    expect(leadAddresses({ phone: '+996 555 123-456', phone_is_mobile: true, email: 'A@X.KG ' }, 'both', 'wa_first')).toEqual({
      wa: '+996555123456',
      email: null,
    });
    expect(leadAddresses({ phone: '+996312000000', phone_is_mobile: false, email: 'A@X.KG' }, 'both', 'wa_first')).toEqual({
      wa: null,
      email: 'a@x.kg',
    });
    // «мобильный» без самого номера → как без мобильного: письмо уходит
    expect(leadAddresses({ phone: null, phone_is_mobile: true, email: 'a@x.kg' }, 'both', 'wa_first')).toEqual({ wa: null, email: 'a@x.kg' });
    expect(leadAddresses({ phone: '+996555123456', phone_is_mobile: true, email: 'a@x.kg' }, 'both', 'both')).toEqual({
      wa: '+996555123456',
      email: 'a@x.kg',
    });
  });
});

describe.skipIf(!hasEnv)('materializeCampaign (live)', () => {
  const f = hasEnv ? fixtures('mat') : (null as never);
  afterAll(async () => {
    if (hasEnv) await f.cleanup();
  });

  let owner: string;
  let searchId: string;
  beforeAll(async () => {
    owner = await f.client();
    searchId = await f.search(owner);
  });

  it('5 лидов (3 мобильных, 2 email), wa_first → 3 WA + 1 email; повторный вызов не дублирует', async () => {
    const ls = await f.leads(owner, [
      { mobile: true, searchId },
      { mobile: true, searchId },
      { mobile: true, email: true, searchId },
      { landline: true, email: true, searchId },
      { landline: true, searchId },
    ]);
    // Лид другого клиента с тем же search_id не должен попасть в кампанию.
    const other = await f.client();
    await f.leads(other, [{ mobile: true, email: true, searchId }]);

    const id = await f.campaign(owner, { channel: 'both', both_mode: 'wa_first', search_ids: [searchId] });
    const r = await materializeCampaign(id, deps);
    expect(r).toMatchObject({ started: true, total: 4 });

    const msgs = await f.messages(id);
    const wa = msgs.filter((m) => m.channel === 'whatsapp');
    const em = msgs.filter((m) => m.channel === 'email');
    expect(wa.map((m) => m.lead_id).sort()).toEqual([ls[0].id, ls[1].id, ls[2].id].sort());
    expect(em.map((m) => m.lead_id)).toEqual([ls[3].id]);
    expect(em[0].to_address).toBe(ls[3].email);
    expect(em[0].unsubscribe_token).toMatch(/^[0-9a-f]{64}$/);
    expect(em[0].subject).toMatch(/^Для Тест /);
    expect(wa[0].body).toMatch(/^Здравствуйте, Тест .+!$/);
    expect(msgs.every((m) => m.status === 'pending')).toBe(true);

    const { data: c } = await f.admin.from('campaigns').select('status, total, started_at, materialized_at').eq('id', id).single();
    expect(c).toMatchObject({ status: 'running', total: 4 });
    expect(c!.started_at).toBeTruthy();
    expect(c!.materialized_at).toBeTruthy();

    // Повтор: уже running → ничего не делает.
    expect((await materializeCampaign(id, deps)).started).toBe(false);
    // Даже если статус вернуть в scheduled — дублей нет (on conflict do nothing).
    await f.admin.from('campaigns').update({ status: 'scheduled' }).eq('id', id);
    expect(await materializeCampaign(id, deps)).toMatchObject({ started: true, total: 4 });
    expect((await f.messages(id)).length).toBe(4);
  });

  it('start_at в будущем → не стартует; notContacted исключает лидов с отправленными сообщениями', async () => {
    const o = await f.client();
    const ls = await f.leads(o, [{ mobile: true }, { mobile: true }]);
    const future = await f.campaign(o, { start_at: new Date(NOW.getTime() + 3600_000).toISOString() });
    expect((await materializeCampaign(future, deps)).started).toBe(false);
    const { data: c } = await f.admin.from('campaigns').select('status').eq('id', future).single();
    expect(c!.status).toBe('scheduled');

    // Первому лиду уже писали в прошлой кампании.
    const old = await f.campaign(o, { status: 'done' });
    f.ok(
      await f.admin.from('campaign_messages').insert({
        campaign_id: old,
        owner_id: o,
        lead_id: ls[0].id,
        channel: 'whatsapp',
        to_address: ls[0].phone!,
        body: 'x',
        status: 'sent',
      }),
    );
    const id = await f.campaign(o, { lead_filters: { notContacted: true } });
    expect(await materializeCampaign(id, deps)).toMatchObject({ started: true, total: 1 });
    expect((await f.messages(id)).map((m) => m.lead_id)).toEqual([ls[1].id]);
  });

  it('notContacted: не пишет тем, кто в очереди другой кампании, и на тот же номер у другого лида', async () => {
    const o = await f.client();
    const [queued, twin, clean] = await f.leads(o, [{ mobile: true }, { mobile: true }, { mobile: true }]);
    const other = await f.campaign(o, { status: 'running' });
    // queued ждёт отправки в другой кампании; у twin тот же номер, что у уже отправленного сообщения.
    f.ok(
      await f.admin.from('campaign_messages').insert([
        { campaign_id: other, owner_id: o, lead_id: queued.id, channel: 'whatsapp', to_address: queued.phone!, body: 'x', status: 'pending' },
      ]),
    );
    const done = await f.campaign(o, { status: 'done' });
    const [ghost] = await f.leads(o, [{ mobile: true, phone: twin.phone! }]);
    f.ok(
      await f.admin.from('campaign_messages').insert({
        campaign_id: done, owner_id: o, lead_id: ghost.id, channel: 'whatsapp', to_address: twin.phone!, body: 'x', status: 'sent',
      }),
    );
    const id = await f.campaign(o, { lead_filters: { notContacted: true } });
    await materializeCampaign(id, deps);
    const got = (await f.messages(id)).map((m) => m.lead_id);
    expect(got).toContain(clean.id);
    expect(got).not.toContain(queued.id);
    expect(got).not.toContain(twin.id);
    expect(got).not.toContain(ghost.id);
  });
});

describe.skipIf(!hasEnv)('materializeCampaign: общий адрес у двух лидов (live)', () => {
  const f = hasEnv ? fixtures('matdup') : (null as never);
  afterAll(async () => {
    if (hasEnv) await f.cleanup();
  });

  it('два лида с одним номером и одной почтой → по одному сообщению на адрес', async () => {
    const o = await f.client();
    const [a] = await f.leads(o, [{ mobile: true, email: true }]);
    await f.leads(o, [{ mobile: true, phone: a.phone!, email: a.email!.toUpperCase() }]);
    const id = await f.campaign(o, { channel: 'both' });
    expect(await materializeCampaign(id, deps)).toMatchObject({ started: true, total: 2 });
    const msgs = await f.messages(id);
    expect(msgs.map((m) => m.channel).sort()).toEqual(['email', 'whatsapp']);
    expect(msgs.map((m) => m.to_address).sort()).toEqual([a.email, a.phone].sort());
  });
});

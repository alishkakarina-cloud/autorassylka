// Входящие WhatsApp и статусы доставки: живая БД, тестовые клиенты @example.com.
import { describe, it, expect, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadLiveEnv } from './live-env';
import { AUTH } from './worker-auth';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });
loadLiveEnv();
const { fixtures } = await import('./send-fixtures');
const { handleInboundWa } = await import('../src/inbox/inbound-wa');
const { isStopMessage } = await import('../src/inbox/stop-words');
const { buildServer } = await import('../src/server');

const vectors = JSON.parse(readFileSync('../test-vectors/stop-words.json', 'utf8')) as { stop: string[]; go: string[] };
const block = (s: string) => s.replace(/\r\n/g, '\n').match(/\/\/ <isStopMessage>\n[\s\S]*?\/\/ <\/isStopMessage>/)?.[0];

describe('копия isStopMessage', () => {
  it('блок побайтово совпадает с lib/stoplist.ts', () => {
    const lib = block(readFileSync('../lib/stoplist.ts', 'utf8'));
    expect(lib).toBeTruthy();
    expect(block(readFileSync('src/inbox/stop-words.ts', 'utf8'))).toBe(lib);
  });
  it('общие примеры', () => {
    for (const t of vectors.stop) expect(isStopMessage(t), t).toBe(true);
    for (const t of vectors.go) expect(isStopMessage(t), t).toBe(false);
  });
});

const f = fixtures('inb');
afterAll(async () => {
  await f.cleanup();
});

let seq = 0;
const jid = (phone: string) => phone.replace(/\D/g, '') + '@s.whatsapp.net';
const upsert = (instance: string, key: Record<string, unknown>, message: Record<string, unknown> | undefined, extra: Record<string, unknown> = {}) => ({
  event: 'messages.upsert',
  instance,
  data: { key, message, messageTimestamp: Math.floor(Date.now() / 1000), ...extra },
});

async function setup() {
  const owner = await f.client();
  const [lead] = await f.leads(owner, [{ mobile: true }]);
  const wa = await f.wa(owner);
  const camp = await f.campaign(owner);
  const cm = f.ok(
    await f.admin
      .from('campaign_messages')
      .insert({
        campaign_id: camp,
        owner_id: owner,
        lead_id: lead.id,
        channel: 'whatsapp',
        to_address: lead.phone,
        body: 'Привет',
        status: 'sent',
        sent_at: new Date().toISOString(),
        provider_id: `OUT${++seq}${f.RUN}`,
        wa_account_id: wa.id,
      })
      .select('id, provider_id')
      .single(),
  ) as { id: string; provider_id: string };
  return { owner, lead, wa, camp, cm, phone: lead.phone! };
}
const inbox = async (owner: string) =>
  f.ok(await f.admin.from('inbox_messages').select('*').eq('owner_id', owner).order('created_at')) as Record<string, any>[];

describe('messages.upsert', () => {
  it('входящее от адреса из кампании → привязка к лиду и кампании; дубль — одна строка', async () => {
    const s = await setup();
    const ev = upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: false, id: `IN${s.cm.provider_id}` }, { conversation: 'Здравствуйте, интересно' });
    expect(await handleInboundWa(ev)).toEqual({ stored: 1, status: 0, stopped: 0 });
    expect(await handleInboundWa(ev)).toEqual({ stored: 0, status: 0, stopped: 0 });
    const rows = await inbox(s.owner);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      direction: 'in',
      channel: 'whatsapp',
      counterpart: s.phone,
      body: 'Здравствуйте, интересно',
      lead_id: s.lead.id,
      campaign_id: s.camp,
      campaign_message_id: s.cm.id,
      wa_account_id: s.wa.id,
      status: 'received',
      kind: 'message',
      has_attachments: false,
      read_at: null,
    });
  });

  it('группа и неизвестный инстанс игнорируются; @lid без номера — пропуск, с remoteJidAlt — сохраняется', async () => {
    const s = await setup();
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: '120363000@g.us', participant: jid(s.phone), fromMe: false, id: 'G1' }, { conversation: 'hi' }))).stored).toBe(0);
    expect((await handleInboundWa(upsert(`t_nope_${f.RUN}`, { remoteJid: jid(s.phone), fromMe: false, id: 'U1' }, { conversation: 'hi' }))).stored).toBe(0);
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: '12345@lid', fromMe: false, id: 'L1' }, { conversation: 'hi' }))).stored).toBe(0);
    expect(await inbox(s.owner)).toHaveLength(0);
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: '12345@lid', remoteJidAlt: jid(s.phone), fromMe: false, id: 'L2' }, { extendedTextMessage: { text: 'через lid' } }))).stored).toBe(1);
    const rows = await inbox(s.owner);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ counterpart: s.phone, body: 'через lid', lead_id: s.lead.id });
  });

  it('медиа: подписи и заглушки; реакции и служебные пропускаются; имя файла ≤ 200 символов', async () => {
    const s = await setup();
    const ev = (id: string, message: Record<string, unknown>) => handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: false, id }, message));
    await ev('D1', { documentMessage: { fileName: 'price.pdf' } });
    await ev('D2', { imageMessage: { caption: 'вот фото' } });
    await ev('D3', { imageMessage: {} });
    await ev('D4', { audioMessage: { ptt: true } });
    await ev('D5', { videoMessage: {} });
    await ev('D6', { stickerMessage: {} });
    await ev('D7', { documentMessage: {} });
    await ev('D8', { documentMessage: { fileName: 'x'.repeat(300) } });
    await ev('D9', { reactionMessage: { text: '👍' } });
    await ev('D10', { protocolMessage: { type: 0 } });
    const rows = await inbox(s.owner);
    expect(rows).toHaveLength(8);
    const by = (id: string) => rows.find((r) => r.provider_id === id)!;
    expect(by('D1')).toMatchObject({ body: '[документ: price.pdf]', has_attachments: true, attachment_names: ['price.pdf'] });
    expect(by('D2')).toMatchObject({ body: 'вот фото', has_attachments: true });
    expect(by('D3')).toMatchObject({ body: '[фото]', has_attachments: true });
    expect(by('D4')).toMatchObject({ body: '[голосовое сообщение]', has_attachments: true });
    expect(by('D5')).toMatchObject({ body: '[видео]', has_attachments: true });
    expect(by('D6')).toMatchObject({ body: '[стикер]', has_attachments: true });
    expect(by('D7')).toMatchObject({ body: '[документ]', has_attachments: true, attachment_names: null });
    expect(by('D8').attachment_names[0]).toHaveLength(200);
  });

  it('привязка только к отправленным: pending-сообщение на номер не считается — ответ не сохраняется', async () => {
    const s = await setup();
    const [other] = await f.leads(s.owner, [{ mobile: true }]);
    f.ok(
      await f.admin
        .from('campaign_messages')
        .insert({ campaign_id: s.camp, owner_id: s.owner, lead_id: other.id, channel: 'whatsapp', to_address: other.phone, body: 'x', status: 'pending' })
        .select('id')
        .single(),
    );
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(other.phone!), fromMe: false, id: 'P1' }, { conversation: 'алло' }))).stored).toBe(0);
    expect((await inbox(s.owner)).find((r) => r.provider_id === 'P1')).toBeUndefined();
  });

  it('посторонний отправитель (клиент ему не писал, переписки нет) → ничего не сохраняется', async () => {
    const s = await setup();
    const r = await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid('+996700000001'), fromMe: false, id: 'X1' }, { conversation: 'реклама' }));
    expect(r).toEqual({ stored: 0, status: 0, stopped: 0 });
    expect(await inbox(s.owner)).toHaveLength(0);
  });

  it('посторонний, но переписка уже есть (например, ответ клиента из кабинета) → сохраняется без привязки к кампании', async () => {
    const s = await setup();
    const phone = '+996700000002';
    f.ok(await f.admin.from('inbox_messages').insert({ owner_id: s.owner, channel: 'whatsapp', direction: 'out', counterpart: phone, body: 'старое', status: 'sent', sent_at: new Date().toISOString() }).select('id').single());
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(phone), fromMe: false, id: 'X2' }, { conversation: 'отвечаю' }))).stored).toBe(1);
    expect((await inbox(s.owner)).find((r) => r.provider_id === 'X2')).toMatchObject({ direction: 'in', campaign_id: null });
  });

  it('личный чат клиента с телефона (fromMe, переписки нет) → ничего не сохраняется', async () => {
    const s = await setup();
    const r = await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid('+996700000003'), fromMe: true, id: 'X3' }, { conversation: 'мама, привет' }));
    expect(r.stored).toBe(0);
    expect(await inbox(s.owner)).toHaveLength(0);
  });

  it('«СТОП» → сохранено, стоп-листы, pending → skipped', async () => {
    const s = await setup();
    const camp2 = await f.campaign(s.owner);
    const pend = f.ok(
      await f.admin
        .from('campaign_messages')
        .insert({ campaign_id: camp2, owner_id: s.owner, lead_id: s.lead.id, channel: 'whatsapp', to_address: s.phone, body: 'x', status: 'pending' })
        .select('id')
        .single(),
    ) as { id: string };
    await f.addGlobalStop(s.phone); // регистрирует номер для уборки
    await f.admin.from('global_stop_list').delete().eq('value', s.phone);
    const r = await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: false, id: 'S1' }, { conversation: 'СТОП!' }));
    expect(r).toEqual({ stored: 1, status: 0, stopped: 1 });
    expect(f.ok(await f.admin.from('global_stop_list').select('kind').eq('value', s.phone))).toEqual([{ kind: 'phone' }]);
    expect(f.ok(await f.admin.from('stop_list').select('reason, kind').eq('owner_id', s.owner).eq('value', s.phone))).toEqual([
      { reason: 'Ответил «стоп» в WhatsApp', kind: 'phone' },
    ]);
    const m = f.ok(await f.admin.from('campaign_messages').select('status, error').eq('id', pend.id).single()) as { status: string; error: string };
    expect(m).toEqual({ status: 'skipped', error: 'Получатель отписался' });
    await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: false, id: 'S1' }, { conversation: 'СТОП!' }));
    expect(f.ok(await f.admin.from('stop_list').select('id').eq('owner_id', s.owner).eq('value', s.phone))).toHaveLength(1);
  });

  it('«СТОП» от номера, которому клиент не писал → не сохранено, стоп-листы пусты', async () => {
    const s = await setup();
    const [stranger] = await f.leads(s.owner, [{ mobile: true }]); // лид есть, сообщений ему не отправляли
    await f.addGlobalStop(stranger.phone!); // для уборки
    await f.admin.from('global_stop_list').delete().eq('value', stranger.phone!);
    const r = await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(stranger.phone!), fromMe: false, id: 'S9' }, { conversation: 'стоп' }));
    expect(r).toEqual({ stored: 0, status: 0, stopped: 0 });
    expect(f.ok(await f.admin.from('global_stop_list').select('value').eq('value', stranger.phone!))).toHaveLength(0);
    expect(f.ok(await f.admin.from('stop_list').select('id').eq('owner_id', s.owner))).toHaveLength(0);
  });

  it('эхо: тот же текст тому же номеру за 5 минут (кампания или исходящее в инбоксе) — не дублируется', async () => {
    const s = await setup();
    // совпадает с текстом кампании «Привет», другой id
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: true, id: 'E1' }, { conversation: 'Привет' }))).stored).toBe(0);
    // исходящее из приложения (Task 4) уже лежит в инбоксе
    f.ok(
      await f.admin.from('inbox_messages').insert({ owner_id: s.owner, channel: 'whatsapp', direction: 'out', counterpart: s.phone, body: 'Ответ из приложения', status: 'sent', sent_at: new Date().toISOString() }).select('id').single(),
    );
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: true, id: 'E2' }, { conversation: 'Ответ из приложения' }))).stored).toBe(0);
    // другой текст — сохраняется
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: true, id: 'E3' }, { conversation: 'Другое' }))).stored).toBe(1);
    // тот же текст, но кампания старше 5 минут — сохраняется
    f.ok(await f.admin.from('campaign_messages').update({ sent_at: new Date(Date.now() - 10 * 60_000).toISOString() }).eq('id', s.cm.id));
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: true, id: 'E4' }, { conversation: 'Привет' }))).stored).toBe(1);
  });

  it('fromMe: в существующей переписке сохраняется как исходящее sent; эхо нашей кампании и дубль — нет; без переписки — нет', async () => {
    const s = await setup();
    const own = upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: true, id: s.cm.provider_id }, { conversation: 'Привет' });
    expect((await handleInboundWa(own)).stored).toBe(0);
    const ev = upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: true, id: 'M1' }, { conversation: 'Ответил с телефона' });
    expect((await handleInboundWa(ev)).stored).toBe(0); // переписки ещё нет (клиент только писал в кампании)
    expect(await inbox(s.owner)).toHaveLength(0);
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: false, id: 'M0' }, { conversation: 'Здравствуйте' }))).stored).toBe(1);
    expect((await handleInboundWa(ev)).stored).toBe(1);
    expect((await handleInboundWa(ev)).stored).toBe(0);
    const rows = await inbox(s.owner);
    const out = rows.find((r) => r.provider_id === 'M1')!;
    expect(out).toMatchObject({ direction: 'out', status: 'sent', body: 'Ответил с телефона', counterpart: s.phone, lead_id: s.lead.id });
    expect(out.sent_at).toBeTruthy();
  });

  it('эхо: ответ из кабинета, пролежавший в очереди дольше 5 минут, но отправленный только что — не дублируется', async () => {
    const s = await setup();
    const old = new Date(Date.now() - 30 * 60_000).toISOString();
    f.ok(
      await f.admin
        .from('inbox_messages')
        .insert({ owner_id: s.owner, channel: 'whatsapp', direction: 'out', counterpart: s.phone, body: 'Долго ждал', status: 'sent', created_at: old, claimed_at: new Date().toISOString(), sent_at: new Date().toISOString() })
        .select('id')
        .single(),
    );
    expect((await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: true, id: 'Q1' }, { conversation: 'Долго ждал' }))).stored).toBe(0);
  });

  it('«стоп» в исходящем (fromMe) стоп-листы не трогает', async () => {
    const s = await setup();
    await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: false, id: 'M2a' }, { conversation: 'привет' }));
    const r = await handleInboundWa(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: true, id: 'M2' }, { conversation: 'стоп' }));
    expect(r.stopped).toBe(0);
    expect(f.ok(await f.admin.from('stop_list').select('id').eq('owner_id', s.owner))).toHaveLength(0);
  });
});

describe('messages.update', () => {
  const upd = (instance: string, keyId: string, status: string) => ({
    event: 'messages.update',
    instance,
    data: { keyId, remoteJid: '1@s.whatsapp.net', fromMe: true, status },
  });
  const get = async (id: string) =>
    f.ok(await f.admin.from('campaign_messages').select('delivered_at, read_at').eq('id', id).single()) as { delivered_at: string | null; read_at: string | null };

  it('DELIVERY_ACK → delivered_at; READ → read_at; доставка не затирается', async () => {
    const s = await setup();
    expect((await handleInboundWa(upd(s.wa.instance, s.cm.provider_id, 'DELIVERY_ACK'))).status).toBe(1);
    const a = await get(s.cm.id);
    expect(a.delivered_at).toBeTruthy();
    expect(a.read_at).toBeNull();
    await handleInboundWa(upd(s.wa.instance, s.cm.provider_id, 'READ'));
    const b = await get(s.cm.id);
    expect(b.read_at).toBeTruthy();
    expect(b.delivered_at).toBe(a.delivered_at);
  });

  it('PLAYED без доставки → read_at и delivered_at; SERVER_ACK = доставка; прочее и чужой id — нет', async () => {
    const s = await setup();
    expect((await handleInboundWa(upd(s.wa.instance, s.cm.provider_id, 'PENDING'))).status).toBe(0);
    expect((await handleInboundWa(upd(s.wa.instance, 'NOPE', 'READ'))).status).toBe(0);
    await handleInboundWa(upd(s.wa.instance, s.cm.provider_id, 'PLAYED'));
    const g = await get(s.cm.id);
    expect(g.read_at).toBeTruthy();
    expect(g.delivered_at).toBeTruthy();
    const s2 = await setup();
    await handleInboundWa(upd(s2.wa.instance, s2.cm.provider_id, 'SERVER_ACK'));
    expect((await get(s2.cm.id)).delivered_at).toBeTruthy();
  });

  it('статус от чужого инстанса сообщение не меняет', async () => {
    const a = await setup();
    const b = await setup();
    expect((await handleInboundWa(upd(b.wa.instance, a.cm.provider_id, 'READ'))).status).toBe(0);
    expect((await get(a.cm.id)).read_at).toBeNull();
  });

  it('массив событий в data', async () => {
    const s = await setup();
    const r = await handleInboundWa({ event: 'messages.update', instance: s.wa.instance, data: [{ keyId: s.cm.provider_id, status: 'READ' }] });
    expect(r.status).toBe(1);
  });
});

describe('POST /jobs/inbound-wa', () => {
  const app = buildServer();
  const post = (payload: string, ct = 'application/json') =>
    app.inject({ method: 'POST', url: '/jobs/inbound-wa', payload, headers: { 'content-type': ct, ...AUTH } });
  it('мусор и чужой формат → 202; большое тело → 413; не JSON → 202 или 415', async () => {
    expect((await post('"строка"')).statusCode).toBe(202);
    expect((await post('{"foo":1}')).statusCode).toBe(202);
    expect((await post('[1,2]')).statusCode).toBe(202);
    expect((await post(JSON.stringify({ event: 'messages.upsert', instance: 'x', data: 'y'.repeat(300_000) }))).statusCode).toBe(413);
    expect((await post('hello', 'text/plain')).statusCode).toBe(202);
    expect((await post('<a/>', 'application/xml')).statusCode).toBe(415);
  });
  it('без секрета или с чужим → 401', async () => {
    const body = JSON.stringify({ event: 'messages.upsert' });
    const h = { 'content-type': 'application/json' };
    expect((await app.inject({ method: 'POST', url: '/jobs/inbound-wa', payload: body, headers: h })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/jobs/inbound-wa', payload: body, headers: { ...h, 'x-worker-secret': 'nope' } })).statusCode).toBe(401);
  });
  it('настоящее событие через маршрут сохраняется', async () => {
    const s = await setup();
    const r = await post(JSON.stringify(upsert(s.wa.instance, { remoteJid: jid(s.phone), fromMe: false, id: 'R1' }, { conversation: 'через маршрут' })));
    expect(r.statusCode).toBe(202);
    expect(await inbox(s.owner)).toHaveLength(1);
  });
});

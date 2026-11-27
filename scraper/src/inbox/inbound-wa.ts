// Входящие WhatsApp и статусы доставки: тело вебхука Evolution (пересылает n8n) → inbox_messages / campaign_messages.
import { check, sdb } from '../send/db';
import { isStopMessage } from './stop-words';
import { threadExists } from './imap';

export interface InboundResult {
  stored: number;
  status: number;
  stopped: number;
}

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const personal = (x: unknown): x is string => typeof x === 'string' && x.endsWith('@s.whatsapp.net');
const MAX_BODY = 20000;

/** Номер собеседника в E.164 или null (группа, @lid без номера, мусор). */
function counterpartPhone(m: Obj): string | null {
  const key: Obj = isObj(m.key) ? m.key : {};
  if (typeof key.remoteJid === 'string' && key.remoteJid.endsWith('@g.us')) return null;
  const jid = [key.remoteJid, key.remoteJidAlt, key.senderPn, m.senderPn].find(personal);
  if (!jid) return null;
  const digits = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  return /^[0-9]{8,15}$/.test(digits) ? '+' + digits : null;
}

interface Content {
  /** Настоящий текст (для стоп-слов); пусто у медиа без подписи. */
  text: string;
  /** Что сохраняем в body: текст, подпись или заглушка вроде «[фото]». */
  body: string;
  attachments: string[];
  hasAttachments: boolean;
}

function parseContent(m: Obj): Content | null {
  const c: Obj = isObj(m.message) ? m.message : {};
  if (c.reactionMessage || c.protocolMessage) return null;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const doc: Obj = c.documentMessage ?? c.documentWithCaptionMessage?.message?.documentMessage ?? {};
  const text = (
    str(c.conversation) ||
    str(c.extendedTextMessage?.text) ||
    str(c.imageMessage?.caption) ||
    str(c.videoMessage?.caption) ||
    str(doc.caption)
  ).trim();
  const fileName = str(doc.fileName).slice(0, 200);
  const hasDoc = !!(c.documentMessage || c.documentWithCaptionMessage);
  const media = c.audioMessage
    ? '[голосовое сообщение]'
    : c.imageMessage
      ? '[фото]'
      : c.videoMessage
        ? '[видео]'
        : hasDoc
          ? fileName
            ? `[документ: ${fileName}]`
            : '[документ]'
          : c.stickerMessage
            ? '[стикер]'
            : null;
  if (!text && !media) return null;
  return { text, body: text || media!, attachments: fileName ? [fileName] : [], hasAttachments: !!media };
}

const timestamp = (m: Obj): string => {
  const t = Number(m.messageTimestamp);
  return Number.isFinite(t) && t > 1e9 && t < 1e11 ? new Date(t * 1000).toISOString() : new Date().toISOString();
};

interface Account {
  id: string;
  owner_id: string;
}

async function findAccount(instance: unknown): Promise<Account | null> {
  if (typeof instance !== 'string' || !instance || instance.length > 100) return null;
  const rows = check(await sdb().from('wa_accounts').select('id, owner_id').eq('instance_name', instance).limit(1), 'wa account') as Account[];
  return rows[0] ?? null;
}

async function linkFor(owner: string, phone: string) {
  const rows = check(
    await sdb()
      .from('campaign_messages')
      .select('id, lead_id, campaign_id')
      .eq('owner_id', owner)
      .eq('channel', 'whatsapp')
      .eq('status', 'sent')
      .eq('to_address', phone)
      .order('sent_at', { ascending: false, nullsFirst: false })
      .limit(1),
    'link',
  ) as { id: string; lead_id: string; campaign_id: string }[];
  const r = rows[0];
  return { lead_id: r?.lead_id ?? null, campaign_id: r?.campaign_id ?? null, campaign_message_id: r?.id ?? null };
}

/** Вставка с игнором дубля (уникальный индекс owner_id, channel, provider_id). true — строка новая. */
async function insertInbox(row: Obj): Promise<boolean> {
  const r = await sdb().from('inbox_messages').insert(row).select('id');
  if (r.error) {
    if (r.error.code === '23505') return false;
    throw new Error(`db inbox insert: ${r.error.message}`);
  }
  return true;
}

const ECHO_WINDOW_MS = 5 * 60_000;

/** Эхо нашей же отправки (кампания или ответ из приложения): тот же текст тому же номеру за последние 5 минут. */
async function isOurEcho(owner: string, phone: string, body: string, providerId: string | null): Promise<boolean> {
  if (providerId) {
    const r = check(
      await sdb().from('campaign_messages').select('id').eq('owner_id', owner).eq('provider_id', providerId).limit(1),
      'own provider id',
    ) as unknown[];
    if (r.length) return true;
  }
  const since = new Date(Date.now() - ECHO_WINDOW_MS).toISOString();
  const camp = check(
    await sdb().from('campaign_messages').select('id').eq('owner_id', owner).eq('channel', 'whatsapp').eq('to_address', phone).eq('body', body).gte('sent_at', since).limit(1),
    'echo campaign',
  ) as unknown[];
  if (camp.length) return true;
  // Окно считаем от захвата/отправки, а не от создания: ответ мог пролежать в очереди дольше 5 минут.
  const inb = check(
    await sdb()
      .from('inbox_messages')
      .select('id')
      .eq('owner_id', owner)
      .eq('channel', 'whatsapp')
      .eq('direction', 'out')
      .eq('counterpart', phone)
      .eq('body', body)
      .in('status', ['sending', 'sent'])
      .or(`claimed_at.gte.${since},sent_at.gte.${since}`)
      .limit(1),
    'echo inbox',
  ) as unknown[];
  return inb.length > 0;
}

async function applyStop(owner: string, phone: string): Promise<void> {
  check(await sdb().from('global_stop_list').upsert({ value: phone, kind: 'phone' }, { onConflict: 'value' }), 'global stop');
  check(
    await sdb()
      .from('stop_list')
      .upsert({ owner_id: owner, value: phone, kind: 'phone', reason: 'Ответил «стоп» в WhatsApp' }, { onConflict: 'owner_id,value', ignoreDuplicates: true }),
    'stop',
  );
  check(
    await sdb().from('campaign_messages').update({ status: 'skipped', error: 'Получатель отписался' }).eq('to_address', phone).eq('status', 'pending'),
    'skip pending',
  );
}

async function handleUpsert(acc: Account, data: unknown, res: InboundResult): Promise<void> {
  const msgs: unknown[] = Array.isArray(data) ? data : isObj(data) && Array.isArray(data.messages) ? data.messages : [data];
  for (const raw of msgs.slice(0, 50)) {
    if (!isObj(raw)) continue;
    const key: Obj = isObj(raw.key) ? raw.key : {};
    const phone = counterpartPhone(raw);
    const content = parseContent(raw);
    if (!phone || !content) continue;
    const providerId = typeof key.id === 'string' && key.id ? key.id.slice(0, 200) : null;
    const base = {
      owner_id: acc.owner_id,
      channel: 'whatsapp',
      wa_account_id: acc.id,
      counterpart: phone,
      body: content.body.slice(0, MAX_BODY),
      has_attachments: content.hasAttachments,
      attachment_names: content.attachments.length ? content.attachments : null,
      kind: 'message',
      provider_id: providerId,
      created_at: timestamp(raw),
    };
    if (key.fromMe) {
      // Сообщение клиента с телефона. Храним только в уже существующей переписке (личные чаты клиента не сохраняем).
      if (!(await threadExists(sdb(), acc.owner_id, 'whatsapp', phone))) continue;
      // Наши же отправки (кампании, ответы из приложения) уже сохранены.
      if (await isOurEcho(acc.owner_id, phone, content.body, providerId)) continue;
      const link = await linkFor(acc.owner_id, phone);
      if (await insertInbox({ ...base, ...link, direction: 'out', status: 'sent', sent_at: base.created_at })) res.stored++;
      continue;
    }
    const link = await linkFor(acc.owner_id, phone);
    // Храним только ответы на кампании: номер из рассылки клиента или уже существующая переписка.
    if (!link.campaign_message_id && !(await threadExists(sdb(), acc.owner_id, 'whatsapp', phone))) continue;
    if (await insertInbox({ ...base, ...link, direction: 'in', status: 'received' })) res.stored++;
    // «Стоп» действует только от адресата, которому этот клиент реально писал.
    if (link.campaign_message_id && content.text && isStopMessage(content.text)) {
      await applyStop(acc.owner_id, phone);
      res.stopped++;
    }
  }
}

const DELIVERED = new Set(['SERVER_ACK', 'DELIVERY_ACK']);
const READ = new Set(['READ', 'PLAYED']);

async function handleStatus(acc: Account, data: unknown, res: InboundResult): Promise<void> {
  const items: unknown[] = Array.isArray(data) ? data : isObj(data) && Array.isArray(data.messages) ? data.messages : [data];
  for (const it of items.slice(0, 50)) {
    if (!isObj(it)) continue;
    const id = typeof it.keyId === 'string' ? it.keyId : isObj(it.key) && typeof it.key.id === 'string' ? it.key.id : null;
    const status = typeof it.status === 'string' ? it.status.toUpperCase() : '';
    if (!id || (!DELIVERED.has(status) && !READ.has(status))) continue;
    const now = new Date().toISOString();
    const upd = async (patch: Obj, nullCol: string) =>
      check(
        await sdb().from('campaign_messages').update(patch).eq('owner_id', acc.owner_id).eq('provider_id', id).is(nullCol, null).select('id'),
        'status update',
      ) as unknown[];
    if (READ.has(status)) {
      const a = await upd({ read_at: now }, 'read_at');
      const b = await upd({ delivered_at: now }, 'delivered_at');
      res.status += Math.max(a.length, b.length);
    } else {
      res.status += (await upd({ delivered_at: now }, 'delivered_at')).length;
    }
  }
}

/** Разбор тела вебхука Evolution (messages.upsert / messages.update). Чужой формат и неизвестный инстанс — молча игнор. */
export async function handleInboundWa(event: unknown): Promise<InboundResult> {
  const res: InboundResult = { stored: 0, status: 0, stopped: 0 };
  if (!isObj(event)) return res;
  const name = String(event.event ?? '').toLowerCase().replace(/_/g, '.');
  if (name !== 'messages.upsert' && name !== 'messages.update') return res;
  const instance = typeof event.instance === 'string' ? event.instance : isObj(event.instance) ? event.instance.instanceName : null;
  const acc = await findAccount(instance);
  if (!acc) return res;
  if (name === 'messages.upsert') await handleUpsert(acc, event.data, res);
  else await handleStatus(acc, event.data, res);
  return res;
}

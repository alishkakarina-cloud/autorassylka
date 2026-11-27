// Входящие WhatsApp и статусы доставки: тело вебхука Evolution (пересылает n8n) → inbox_messages / campaign_messages.
import { check, sdb } from '../send/db';
import { isStopMessage } from './stop-words';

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

function parseContent(m: Obj): { text: string; attachments: string[]; hasAttachments: boolean } | null {
  const c: Obj = isObj(m.message) ? m.message : {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const text =
    str(c.conversation) ||
    str(c.extendedTextMessage?.text) ||
    str(c.imageMessage?.caption) ||
    str(c.videoMessage?.caption) ||
    str(c.documentMessage?.caption) ||
    str(c.documentWithCaptionMessage?.message?.documentMessage?.caption);
  const doc: Obj = c.documentMessage ?? c.documentWithCaptionMessage?.message?.documentMessage ?? {};
  const fileName = str(doc.fileName);
  const hasAttachments = !!(c.imageMessage || c.videoMessage || c.documentMessage || c.documentWithCaptionMessage || c.audioMessage);
  const body = text || fileName;
  if (!body.trim()) return null;
  return { text: body, attachments: fileName ? [fileName] : [], hasAttachments };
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
      body: content.text.slice(0, MAX_BODY),
      has_attachments: content.hasAttachments,
      attachment_names: content.attachments.length ? content.attachments : null,
      kind: 'message',
      provider_id: providerId,
      created_at: timestamp(raw),
    };
    if (key.fromMe) {
      // Сообщение клиента с телефона. Наши же отправки (кампании) уже есть в campaign_messages.
      if (providerId) {
        const ours = check(
          await sdb().from('campaign_messages').select('id').eq('owner_id', acc.owner_id).eq('provider_id', providerId).limit(1),
          'own provider id',
        ) as unknown[];
        if (ours.length) continue;
      }
      const link = await linkFor(acc.owner_id, phone);
      if (await insertInbox({ ...base, ...link, direction: 'out', status: 'sent', sent_at: base.created_at })) res.stored++;
      continue;
    }
    const link = await linkFor(acc.owner_id, phone);
    if (await insertInbox({ ...base, ...link, direction: 'in', status: 'received' })) res.stored++;
    if (isStopMessage(content.text)) {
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

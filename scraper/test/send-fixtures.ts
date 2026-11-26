// Общие заготовки живых тестов движка отправки: тестовые клиенты, лиды, кампании, номера, ящики.
import { randomUUID, randomBytes } from 'node:crypto';
import { adminClient } from './live-env';
import { encryptSecret } from '../src/secret';

export const TEST_KEY = randomBytes(32).toString('base64');

export function fixtures(tag: string) {
  const admin = adminClient();
  const RUN = Math.random().toString(36).slice(2, 8);
  const userIds: string[] = [];
  const businessIds: string[] = [];
  const globalValues: string[] = [];
  const usedPhones = new Set<string>();
  let n = 0;

  const ok = <T>(r: { data: T; error: unknown }): T => {
    if (r.error) throw r.error;
    return r.data;
  };

  async function freshPhone(): Promise<string> {
    for (;;) {
      const p = '+996555' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
      if (usedPhones.has(p)) continue;
      const found = ok(await admin.from('businesses').select('id').eq('phone', p)) as unknown[];
      if (!found.length) {
        usedPhones.add(p);
        return p;
      }
    }
  }

  async function client(o: { maxMessagesDay?: number; accessUntil?: string | null } = {}): Promise<string> {
    const { data, error } = await admin.auth.admin.createUser({
      email: `${tag}-${RUN}-${userIds.length}@example.com`,
      password: randomUUID(),
      email_confirm: true,
    });
    if (error) throw error;
    userIds.push(data.user.id);
    ok(
      await admin
        .from('profiles')
        .update({ is_blocked: false, max_messages_day: o.maxMessagesDay ?? 1000, access_until: o.accessUntil ?? null })
        .eq('id', data.user.id),
    );
    return data.user.id;
  }

  async function search(owner: string): Promise<string> {
    const row = ok(
      await admin
        .from('searches')
        .insert({ owner_id: owner, niche: `тест ${RUN}`, country: 'KG', city: 'Бишкек', sources: ['google'], max_leads: 10, status: 'done' })
        .select('id')
        .single(),
    ) as { id: string };
    return row.id;
  }

  interface LeadSpec {
    mobile?: boolean;
    landline?: boolean;
    email?: string | boolean;
    /** Свой номер (например, общий с другим лидом). */
    phone?: string;
    searchId?: string | null;
  }

  /** Лиды с новыми организациями (номера, которых нет в справочнике). */
  async function leads(owner: string, specs: LeadSpec[]): Promise<{ id: string; phone: string | null; email: string | null }[]> {
    const out: { id: string; phone: string | null; email: string | null }[] = [];
    for (const s of specs) {
      const phone = s.phone ?? (s.mobile || s.landline ? await freshPhone() : null);
      const email = s.email === true ? `${tag}-${RUN}-${n++}@example.com` : typeof s.email === 'string' ? s.email : null;
      const b = ok(
        await admin
          .from('businesses')
          .insert({ name: `Тест ${RUN} ${n++}`, city: 'Бишкек', category: 'кофейня', country: 'KG', phone, phone_is_mobile: !!s.mobile, email, sources: ['google'] })
          .select('id')
          .single(),
      ) as { id: string };
      businessIds.push(b.id);
      const l = ok(
        await admin.from('leads').insert({ owner_id: owner, business_id: b.id, search_id: s.searchId ?? null }).select('id').single(),
      ) as { id: string };
      out.push({ id: l.id, phone, email });
    }
    return out;
  }

  async function campaign(owner: string, o: Record<string, unknown> = {}): Promise<string> {
    const row = ok(
      await admin
        .from('campaigns')
        .insert({
          owner_id: owner,
          name: `Тест ${RUN}`,
          channel: 'whatsapp',
          wa_template: '{Здравствуйте|Добрый день}, {название}!',
          email_subject: 'Для {название}',
          email_template: 'Здравствуйте, {название} из {город}.',
          country: 'KG',
          days: [1, 2, 3, 4, 5],
          hour_from: 10,
          hour_to: 19,
          status: 'scheduled',
          ...o,
        })
        .select('id')
        .single(),
    ) as { id: string };
    return row.id;
  }

  async function wa(owner: string, o: { connectedAt?: Date; dailyLimit?: number } = {}): Promise<{ id: string; instance: string }> {
    const instance = `t_${RUN}_${n++}`;
    const row = ok(
      await admin
        .from('wa_accounts')
        .insert({
          owner_id: owner,
          instance_name: instance,
          phone: await freshPhone(),
          status: 'connected',
          daily_limit: o.dailyLimit ?? 50,
          connected_at: (o.connectedAt ?? new Date(Date.now() - 30 * 86400_000)).toISOString(),
        })
        .select('id')
        .single(),
    ) as { id: string };
    return { id: row.id, instance };
  }

  async function emailAccount(owner: string): Promise<string> {
    const row = ok(
      await admin
        .from('email_accounts')
        .insert({
          owner_id: owner,
          from_name: 'Тест',
          from_email: `${tag}-${RUN}-from@example.com`,
          smtp_host: 'smtp.example.com',
          smtp_port: 465,
          smtp_secure: true,
          smtp_user: 'user',
          smtp_password_enc: encryptSecret('secret', TEST_KEY),
          status: 'ok',
        })
        .select('id')
        .single(),
    ) as { id: string };
    return row.id;
  }

  async function messages(campaignId: string) {
    return ok(
      await admin
        .from('campaign_messages')
        .select('id, lead_id, channel, to_address, subject, body, status, error, wa_account_id, email_account_id, unsubscribe_token, sent_at')
        .eq('campaign_id', campaignId)
        .order('created_at'),
    ) as {
      id: string;
      lead_id: string;
      channel: string;
      to_address: string;
      subject: string | null;
      body: string;
      status: string;
      error: string | null;
      wa_account_id: string | null;
      email_account_id: string | null;
      unsubscribe_token: string | null;
      sent_at: string | null;
    }[];
  }

  async function addGlobalStop(value: string) {
    globalValues.push(value);
    ok(await admin.from('global_stop_list').upsert({ value, kind: value.includes('@') ? 'email' : 'phone' }));
  }

  async function cleanup() {
    if (globalValues.length) await admin.from('global_stop_list').delete().in('value', globalValues);
    for (const id of userIds) await admin.auth.admin.deleteUser(id);
    if (businessIds.length) await admin.from('businesses').delete().in('id', businessIds);
  }

  return { admin, RUN, userIds, client, search, leads, campaign, wa, emailAccount, messages, addGlobalStop, cleanup, ok };
}

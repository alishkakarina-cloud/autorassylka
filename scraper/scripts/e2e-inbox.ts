// Сквозная проверка входящих и статистики (Task 7 части 4) на живой системе, по шагам (каждый запуск короткий).
// Запуск: cd scraper && E2E_STATE=путь.json npx tsx scripts/e2e-inbox.ts <шаг>
// Шаги: setup, send1, wait1, reply, tick, check, cabinet, fresh, fresh-reply, fresh-check, bounce1, bounce-wait, bounce2, verify-bounce, cleanup.
// Письма «приходят» в ящик A через IMAP APPEND (Ethereal не доставляет между ящиками). Ящики — одноразовые Ethereal (никому не доставляются), ключи не печатаются.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { createClient } from '@supabase/supabase-js';
import { loadLiveEnv } from '../test/live-env';

const STATE = process.env.E2E_STATE ?? '.e2e-inbox.json';
const log = (...a: unknown[]) => console.log('[e2e]', ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function envOf(rel: string, key: string): string {
  const t = fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
  const m = t.match(new RegExp(`^${key}=(.*)$`, 'm'));
  if (!m) throw new Error(`${key} нет в ${rel}`);
  return m[1].trim().replace(/^["']|["']$/g, '');
}
if (!loadLiveEnv()) throw new Error('Нет ключей Supabase');
const { fixtures } = await import('../test/send-fixtures');
const { encryptSecret } = await import('../src/secret');
const f = fixtures('e2ei');
const admin = f.admin;
const ok = f.ok;

type Acc = { user: string; pass: string; smtp: { host: string; port: number; secure: boolean }; imap: { host: string; port: number; secure: boolean } };
interface State {
  owner?: string; pw?: string; accA?: Acc; accB?: Acc; accC?: Acc; accD?: Acc;
  campaign1?: string; campaign2?: string; businesses: string[]; globals: string[]; msgId?: string; msgId2?: string; start?: number;
}
const st: State = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { businesses: [], globals: [] };
const save = () => fs.writeFileSync(STATE, JSON.stringify(st));

async function client() {
  const c = createClient(process.env.SUPABASE_URL!, envOf('../../.env.local', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: u } = await admin.auth.admin.getUserById(st.owner!);
  const { error } = await c.auth.signInWithPassword({ email: u.user!.email!, password: st.pw! });
  if (error) throw error;
  return c;
}
// nodemailer.createTestAccount кэширует один ящик на процесс — нужны разные, ходим в API Ethereal напрямую.
const eth = async (): Promise<Acc> => {
  const r = await fetch('https://api.nodemailer.com/user', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestor: 'autorassylka-e2e', version: '1.0' }),
  });
  const a = (await r.json()) as { status: string; user: string; pass: string; smtp: Acc['smtp']; imap: Acc['imap'] };
  if (a.status !== 'success') throw new Error('Ethereal не создал ящик');
  return { user: a.user, pass: a.pass, smtp: a.smtp, imap: a.imap };
};

async function addLead(email: string) {
  const b = ok(await admin.from('businesses').insert({ name: `E2EI ${Date.now()}`, city: 'Бишкек', category: 'кофейня', country: 'KG', email, sources: ['google'] }).select('id').single()) as { id: string };
  st.businesses.push(b.id); save();
  ok(await admin.from('leads').insert({ owner_id: st.owner, business_id: b.id }).select('id').single());
}
async function launch(name: string): Promise<string> {
  const c = await client();
  const { data, error } = await c.from('campaigns').insert({
    owner_id: st.owner, name, channel: 'email', search_ids: [], lead_filters: {},
    email_subject: 'Предложение для {название}', email_template: 'Здравствуйте, {название} из {город}. Хотим предложить сотрудничество.',
    country: 'KG', days: [0, 1, 2, 3, 4, 5, 6, 7], hour_from: 0, hour_to: 24, email_delay_min: 60, email_delay_max: 60,
  }).select('id').single();
  if (error) throw error;
  ok(await admin.from('campaigns').update({ status: 'scheduled' }).eq('id', data.id).eq('status', 'draft').select('id'));
  return data.id;
}
async function dbmsg(cid: string) {
  return ok(await admin.from('campaign_messages').select('id,status,error,to_address,provider_id,sent_at').eq('campaign_id', cid)) as { id: string; status: string; error: string | null; to_address: string; provider_id: string | null; sent_at: string | null }[];
}
async function imapFetch(a: Acc) {
  const c = new ImapFlow({ host: a.imap.host, port: a.imap.port, secure: a.imap.secure, auth: { user: a.user, pass: a.pass }, logger: false });
  await c.connect();
  const out: { subject: string; inReplyTo: string; refs: string }[] = [];
  const lock = await c.getMailboxLock('INBOX');
  try {
    for await (const m of c.fetch('1:*', { envelope: true, headers: ['in-reply-to', 'references'] })) {
      const h = m.headers?.toString() ?? '';
      out.push({ subject: m.envelope?.subject ?? '', inReplyTo: (h.match(/^in-reply-to:\s*(.*)$/im)?.[1] ?? '').trim(), refs: (h.match(/^references:\s*(.*)$/im)?.[1] ?? '').trim() });
    }
  } finally { lock.release(); }
  await c.logout();
  return out;
}
// Ethereal не доставляет письма между ящиками (всё оседает у отправителя), поэтому «приход» письма в ящик A
// имитируем так же, как это сделал бы почтовый сервер: кладём готовое письмо в INBOX командой IMAP APPEND.
async function deliver(a: Acc, from: Acc, opts: { subject: string; text: string; inReplyTo?: string; raw?: string }) {
  const tr = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  const info = opts.raw
    ? { message: Buffer.from(opts.raw) }
    : await tr.sendMail({ from: from.user, to: a.user, subject: opts.subject, text: opts.text, inReplyTo: opts.inReplyTo, references: opts.inReplyTo });
  const c = new ImapFlow({ host: a.imap.host, port: a.imap.port, secure: a.imap.secure, auth: { user: a.user, pass: a.pass }, logger: false });
  await c.connect();
  await c.append('INBOX', info.message as Buffer);
  await c.logout();
}
async function tick() {
  const r = await fetch('http://127.0.0.1:8090/jobs/imap-tick', { method: 'POST', headers: { 'x-worker-secret': envOf('../../docker/.env', 'INBOUND_SECRET') } });
  log('imap-tick', r.status);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const inboxRows = async () => ok(await admin.from('inbox_messages').select('id,direction,kind,status,error,counterpart,campaign_id,lead_id,subject,body,read_at,in_reply_to,created_at').eq('owner_id', st.owner!).order('created_at')) as Record<string, any>[];
const accountId = async () => (ok(await admin.from('email_accounts').select('id').eq('owner_id', st.owner!).single()) as { id: string }).id;

const step = process.argv[2];
let failed = false;
try {
  if (step === 'setup') {
    st.accA = await eth(); st.accB = await eth(); st.accC = await eth(); st.accD = await eth();
    st.pw = `Pw-${Math.random().toString(36).slice(2)}-Aa1`;
    const { data, error } = await admin.auth.admin.createUser({ email: `e2ei-${Date.now()}@example.com`, password: st.pw, email_confirm: true });
    if (error) throw error;
    st.owner = data.user.id; save();
    ok(await admin.from('profiles').update({ is_blocked: false, access_until: null, max_messages_day: 1000 }).eq('id', st.owner));
    const c = await client();
    const A = st.accA;
    const { data: row, error: e2 } = await c.from('email_accounts').insert({
      owner_id: st.owner, label: 'E2E', from_name: 'Тест входящих', from_email: A.user, smtp_host: A.smtp.host, smtp_port: A.smtp.port, smtp_secure: A.smtp.secure,
      smtp_user: A.user, smtp_password_enc: encryptSecret(A.pass, envOf('../../docker/.env', 'EMAIL_SECRET_KEY')),
      imap_host: A.imap.host, imap_port: A.imap.port, imap_secure: A.imap.secure, imap_enabled: true,
    }).select('id').single();
    if (e2) throw e2;
    log('ящик A добавлен клиентом', row.id.slice(0, 8));
    const t0 = Date.now();
    for (let i = 0; i < 8; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const r = ok(await admin.from('email_accounts').select('status,imap_status,imap_error').eq('id', row.id).single()) as any;
      log('status', r.status, 'imap', r.imap_status, r.imap_error ?? '');
      if (r.status === 'ok') { log('✅ ящик ok за', Math.round((Date.now() - t0) / 1000), 'с'); break; }
      await sleep(10_000);
    }
  } else if (step === 'send1') {
    await addLead(st.accB!.user);
    st.campaign1 = await launch('E2E входящие'); st.start = Date.now(); save();
    log('кампания запущена', st.campaign1.slice(0, 8));
  } else if (step === 'wait1') {
    const m = await dbmsg(st.campaign1!);
    log(m.map((x) => `${x.status}${x.error ? ':' + x.error : ''}`).join(', '));
    if (m[0]?.status === 'sent') { st.msgId = m[0].provider_id!; save(); log('✅ ушло, provider_id есть:', !!st.msgId, 'через', Math.round((Date.now() - st.start!) / 1000), 'с'); }
  } else if (step === 'reply') {
    await deliver(st.accA!, st.accB!, { subject: 'Re: Предложение', text: 'Интересно, расскажите подробнее', inReplyTo: st.msgId });
    await sleep(3000);
    await deliver(st.accA!, st.accB!, { subject: 'Отписка', text: 'Стоп' });
    st.start = Date.now(); save();
    log('ответ и «Стоп» отправлены с B');
  } else if (step === 'tick') {
    await tick();
  } else if (step === 'check') {
    const rows = await inboxRows();
    log('inbox:', rows.map((r) => `${r.direction}/${r.kind}/${r.status} ${r.counterpart} "${String(r.body).slice(0, 30)}" camp=${!!r.campaign_id} lead=${!!r.lead_id}`).join(' | '));
    const sl = ok(await admin.from('stop_list').select('value,reason').eq('owner_id', st.owner!)) as unknown[];
    const gl = ok(await admin.from('global_stop_list').select('value').eq('value', st.accB!.user.toLowerCase())) as unknown[];
    log('stop_list:', JSON.stringify(sl), 'global:', JSON.stringify(gl));
    const c = await client();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const stats = ok(await c.rpc('campaign_stats', { p_owner: st.owner })) as any[];
    log('stats:', JSON.stringify(stats.map((s) => ({ total: s.total, sent: s.sent, replied: s.replied, unsub: s.unsubscribed }))));
    const th = ok(await c.from('inbox_threads').select('channel,counterpart,unread_count,campaign_id,lead_id,last_body')) as unknown[];
    log('threads:', JSON.stringify(th));
  } else if (step === 'cabinet') {
    const c = await client();
    const { error } = await c.from('inbox_messages').insert({ owner_id: st.owner, channel: 'email', email_account_id: await accountId(), direction: 'out', counterpart: st.accB!.user, subject: 'Re: Предложение', body: 'Спасибо!' });
    log('вставка ответа стоп-получателю:', error ? `ОТКАЗ «${error.message}»` : '❌ ПРИНЯТО (ожидали отказ)');
    if (!error) failed = true;
  } else if (step === 'fresh') {
    await deliver(st.accA!, st.accC!, { subject: 'Вопрос по услуге', text: 'Здравствуйте, подскажите цену?' });
    st.start = Date.now(); save();
    log('C → A отправлено');
  } else if (step === 'fresh-reply') {
    const c = await client();
    const { error } = await c.from('inbox_messages').insert({ owner_id: st.owner, channel: 'email', email_account_id: await accountId(), direction: 'out', counterpart: st.accC!.user, subject: 'Re: Вопрос по услуге', body: 'Спасибо!' });
    if (error) throw error;
    log('ответ C вставлен клиентом');
  } else if (step === 'fresh-check') {
    const rows = (await inboxRows()).filter((r) => r.counterpart === st.accC!.user.toLowerCase());
    log('C-переписка:', rows.map((r) => `${r.direction}/${r.status}/${r.error ?? ''} irt=${r.in_reply_to ?? ''}`).join(' | '));
    log('исходящее у отправителя (A, Ethereal кладёт копию в ящик отправителя):', JSON.stringify((await imapFetch(st.accA!)).filter((m) => /^Re: Вопрос/.test(m.subject))));
  } else if (step === 'bounce1') {
    await addLead(st.accD!.user);
    st.campaign2 = await launch('E2E недоставка'); save();
    log('кампания 2 запущена');
  } else if (step === 'bounce-wait') {
    const m = await dbmsg(st.campaign2!);
    log(m.map((x) => `${x.to_address === st.accD!.user ? 'D' : 'B'}:${x.status}${x.error ? ':' + x.error : ''}`).join(', '));
    const d = m.find((x) => x.to_address === st.accD!.user);
    if (d?.status === 'sent') { st.msgId2 = d.provider_id!; save(); log('D ушло'); }
  } else if (step === 'bounce2') {
    const D = st.accD!.user;
    const raw = [
      `From: MAILER-DAEMON@example.com`, `To: ${st.accA!.user}`, `Subject: Undelivered Mail Returned to Sender`,
      `MIME-Version: 1.0`, `Content-Type: multipart/report; report-type=delivery-status; boundary="BNDRY"`, ``,
      `--BNDRY`, `Content-Type: text/plain; charset=utf-8`, ``, `Message could not be delivered`, ``,
      `--BNDRY`, `Content-Type: message/delivery-status`, ``,
      `Reporting-MTA: dns; mx.example.com`, ``,
      `Final-Recipient: rfc822; ${D}`, `Action: failed`, `Status: 5.1.1`, `Diagnostic-Code: smtp; 550 5.1.1 User unknown`, ``,
      `--BNDRY`, `Content-Type: message/rfc822`, ``, `Message-ID: ${st.msgId2}`, `Subject: Предложение`, ``, ``, `--BNDRY--`, ``,
    ].join('\r\n');
    await deliver(st.accA!, st.accC!, { subject: '', text: '', raw });
    log('поддельный DSN отправлен A');
  } else if (step === 'verify-bounce') {
    const m = await dbmsg(st.campaign2!);
    log(m.map((x) => `${x.to_address === st.accD!.user ? 'D' : 'B'}:${x.status}:${x.error ?? ''}`).join(', '));
    const sl = ok(await admin.from('stop_list').select('value,reason').eq('owner_id', st.owner!)) as unknown[];
    const gl = ok(await admin.from('global_stop_list').select('value').eq('value', st.accD!.user.toLowerCase())) as unknown[];
    log('stop_list:', JSON.stringify(sl), 'D в global:', gl.length);
    log('bounce rows:', (await inboxRows()).filter((r) => r.kind === 'bounce').length);
  } else if (step === 'cleanup') {
    const vals = [st.accB, st.accC, st.accD].filter(Boolean).map((a) => a!.user.toLowerCase());
    if (vals.length) await admin.from('global_stop_list').delete().in('value', vals);
    if (st.owner) await admin.auth.admin.deleteUser(st.owner);
    if (st.businesses.length) await admin.from('businesses').delete().in('id', st.businesses);
    const left = ok(await admin.from('profiles').select('id').eq('id', st.owner!)) as unknown[];
    log('удалено; профиль остался:', left.length);
    fs.unlinkSync(STATE);
  }
} catch (e) {
  failed = true;
  console.error('[e2e] ❌', e instanceof Error ? e.message : JSON.stringify(e));
}
process.exit(failed ? 1 : 0);

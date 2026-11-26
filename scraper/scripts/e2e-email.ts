// Сквозная проверка почтовой рассылки (Task 8 части 3) на живой системе.
// Запуск: cd scraper && npx tsx scripts/e2e-email.ts
// Нужно: запущенный docker (воркер + n8n send-ticker), .env.local и docker/.env.
// Письма уходят через одноразовый ящик Ethereal (никому не доставляются) на адреса @example.com.
// Ключи не печатаются. В конце всё тестовое удаляется.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import { loadLiveEnv } from '../test/live-env';

function loadDockerKey(): string {
  const file = fileURLToPath(new URL('../../docker/.env', import.meta.url));
  const m = fs.readFileSync(file, 'utf8').match(/^EMAIL_SECRET_KEY=(.*)$/m);
  if (!m) throw new Error('EMAIL_SECRET_KEY нет в docker/.env');
  return m[1].trim().replace(/^["']|["']$/g, '');
}

if (!loadLiveEnv()) throw new Error('Нет ключей Supabase в .env.local');
const { fixtures } = await import('../test/send-fixtures');
const { encryptSecret } = await import('../src/secret');
const APP = process.env.E2E_APP_URL ?? 'https://autorassylka.vercel.app';

const f = fixtures('e2e');
const log = (...a: unknown[]) => console.log('[e2e]', ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitDone(campaignId: string, minutes: number) {
  const until = Date.now() + minutes * 60_000;
  for (;;) {
    const ms = await f.messages(campaignId);
    const left = ms.filter((m) => m.status === 'pending' || m.status === 'sending').length;
    log(`кампания ${campaignId.slice(0, 8)}: ${ms.map((m) => m.status).join(', ') || 'сообщений ещё нет'}`);
    if (ms.length && !left) return ms;
    if (Date.now() > until) throw new Error('Не дождались отправки');
    await sleep(20_000);
  }
}

let failed = false;
try {
  const acc = await nodemailer.createTestAccount();
  log('создан ящик Ethereal');
  const owner = await f.client();
  const mailbox = f.ok(
    await f.admin
      .from('email_accounts')
      .insert({
        owner_id: owner,
        from_name: 'Тест рассылки',
        from_email: acc.user,
        smtp_host: acc.smtp.host,
        smtp_port: acc.smtp.port,
        smtp_secure: acc.smtp.secure,
        smtp_user: acc.user,
        smtp_password_enc: encryptSecret(acc.pass, loadDockerKey()),
        status: 'ok',
      })
      .select('id')
      .single(),
  ) as { id: string };
  log('ящик клиента добавлен', mailbox.id.slice(0, 8));

  const leads = await f.leads(owner, [{ email: true }, { email: true }, { email: true }]);
  const allDays = { days: [0, 1, 2, 3, 4, 5, 6, 7], hour_from: 0, hour_to: 24, channel: 'email', email_delay_min: 60, email_delay_max: 60 };
  const c1 = await f.campaign(owner, { ...allDays, name: 'E2E письма' });
  // У тестового клиента только эти 3 лида — кампания без фильтров берёт их все.
  void leads;
  log('кампания 1 запущена, ждём отправки (~3–5 мин)');

  const sent = await waitDone(c1, 10);
  const ok = sent.filter((m) => m.status === 'sent');
  if (ok.length !== 3) throw new Error(`Отправлено ${ok.length} из 3: ${sent.map((m) => m.error).join('; ')}`);
  if (!sent.every((m) => m.unsubscribe_token)) throw new Error('У письма нет токена отписки');
  log('✅ 3 письма отправлены через Ethereal');

  // Отписка: страница подтверждения открывается, one-click POST отписывает.
  const target = sent[0];
  const url = `${APP}/u/${target.unsubscribe_token}`;
  const page = await fetch(url);
  log('страница отписки:', page.status);
  if (page.status !== 200) throw new Error('Страница отписки не открылась');
  const post = await fetch(url, { method: 'POST' });
  log('one-click отписка:', post.status);
  if (post.status !== 200) throw new Error('POST отписки не 200');
  const stop = f.ok(await f.admin.from('global_stop_list').select('value').eq('value', target.to_address.toLowerCase())) as unknown[];
  if (!stop.length) throw new Error('Адрес не попал в общий стоп-лист');
  await f.addGlobalStop(target.to_address.toLowerCase()); // чтобы очистка удалила запись
  log('✅ отписка работает, адрес в стоп-листе');

  const c2 = await f.campaign(owner, { ...allDays, name: 'E2E повтор' });
  const second = await waitDone(c2, 10);
  const again = second.find((m) => m.to_address === target.to_address);
  if (again?.status !== 'skipped') throw new Error(`Отписанному адресу статус ${again?.status}`);
  log('✅ повторная кампания: отписанный адрес пропущен');
} catch (e) {
  failed = true;
  console.error('[e2e] ❌', e instanceof Error ? e.message : e);
} finally {
  await f.cleanup();
  log('тестовые данные удалены');
  process.exit(failed ? 1 : 0);
}


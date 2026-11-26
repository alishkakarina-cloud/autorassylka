# Авторассылка — Часть 3: Почта клиента, кампании и отправка

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Клиент подключает свою почту (SMTP), создаёт кампанию (выбор лидов, канал, шаблон с вариантами фраз, расписание), запускает её, и рассылка сама уходит в WhatsApp и на email с паузами, дневными лимитами, прогревом номеров и стоп-листами. Получатель может отписаться, и ему больше никто не пишет.

**Architecture:** Как в части 2: вся логика отправки — в Docker-сервисе (папка `scraper/`, теперь это общий «воркер»), тестируемая обычными тестами. n8n раз в минуту дёргает `POST /jobs/send-tick` (ответ 202, работа в фоне, один тик за раз). Кабинет пишет и читает только Supabase. Пароли почты шифруются AES-256-GCM в кабинете (Vercel) общим ключом `EMAIL_SECRET_KEY` и расшифровываются только воркером. WhatsApp уходит через Evolution API, email — через nodemailer по SMTP клиента.

**Tech Stack:** как в частях 1–2; воркер + `nodemailer`; Evolution API `POST /message/sendText/{instance}` и `POST /chat/whatsappNumbers/{instance}`.

**Spec:** `docs/superpowers/specs/2026-11-24-autorassylka-design.md` (разделы 5.2–5.4, 6, 7а)

**Не входит (часть 4):** раздел «Входящие», чтение ответов по IMAP, страница статистики. Здесь только счётчики в карточке кампании и обнаружение «стоп» в WhatsApp.

## Global Constraints

- Всё из частей 1–2 в силе: русский интерфейс; `service_role` только на сервере, в воркере и n8n; изменения БД только миграциями с RLS; `requireAccess()` первым в каждом server action и route handler; секреты только в `.env.local`, `docker/.env`, Vercel и сейфе; без ИИ и платных API; VPS не используется.
- Экономия (решение Алишера 25.11): отдельный проверяющий только для Task 1 (схема), Task 5 (движок отправки), Task 6 (стоп-механизмы) и финала части. Остальные задачи — дешёвой моделью, контроль тестами и сборкой.
- Защита от бана, значения по умолчанию (клиент может только увеличить паузы и уменьшить лимиты):
  - WhatsApp: пауза 60–180 с (случайно) между сообщениями с номера; лимит номера 50/день; прогрев по дням с `connected_at`: дни 1–2 → 10, 3–4 → 20, 5–6 → 35, с 7-го → `daily_limit` (по умолчанию 50). Админ может менять `daily_limit` номера.
  - Email: пауза 60–120 с; 100 писем в день с ящика.
  - Тариф `max_messages_day` — общий потолок клиента на все каналы за сутки.
  - Окно отправки по местному времени клиента (часовой пояс страны кампании: KG `Asia/Bishkek`, KZ `Asia/Almaty`, RU `Europe/Moscow`, UZ `Asia/Tashkent`, AE `Asia/Dubai`, TR `Europe/Istanbul`, US `America/New_York`, DE `Europe/Berlin`), по умолчанию 10:00–19:00, дни пн–пт.
- Стоп-листы: свой у клиента и общий (только нормализованный телефон E.164 или email в нижнем регистре, без привязки к клиенту). Перед каждой отправкой — проверка обоих. Никогда не писать одному лиду дважды в рамках одной кампании и канала.
- 3 ошибки отправки подряд на номере или ящике → он ставится на паузу (`paused_until = now() + 1 час`), сообщения остаются в очереди, а в кабинете появляется предупреждение. Ответ Evolution о бане/разлогине → номер `disconnected`/`banned` (как в части 1).
- У каждого письма: ссылка отписки в конце и заголовки `List-Unsubscribe`, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
- Доступ клиента закончился или заблокирован → его кампании не отправляют (статус остаётся `running`, при восстановлении доступа отправка продолжится).

## Review Focus

1. **Получатель в стоп-листе (своём или общем), включая добавленного после создания кампании** → сообщение не уходит, статус `skipped` с причиной «в стоп-листе». Тест: `scraper/test/sender.test.ts` (Task 5).
2. **Два тика одновременно или повтор после сбоя** → ни одно сообщение не уходит дважды, лимиты номера и тарифа не превышаются. Тест: `scraper/test/sender.test.ts` (Task 5), атомарный захват.
3. **Вне окна отправки (ночь, выходные по часовому поясу кампании)** → ничего не уходит. Тест: `scraper/test/schedule.test.ts` (Task 2) и `sender.test.ts`.
4. **Номер забанили или отключили посреди кампании** → его сообщения остаются `pending`, номер `banned`/`disconnected`, рассылка продолжается с других номеров клиента; если других нет — кампания ждёт, а в кабинете предупреждение. Тест: `sender.test.ts` (Task 5).
5. **Шаблон с ошибкой (`{Привет|Здравствуйте` без закрывающей скобки, неизвестная переменная `{имя}`)** → понятная ошибка в форме, кампанию нельзя запустить. Тест: `scraper/test/template.test.ts` и `tests/campaign-validation.test.ts` (Task 2, Task 4).

---

### Task 1: Схема: почта, кампании, сообщения, стоп-листы, счётчики

**Files:**
- Create: `supabase/migrations/20261126000001_campaigns_schema.sql`, `tests/campaigns-rls.test.ts`
- Modify: `lib/supabase/types.ts` (перегенерировать)

**Interfaces:**
- Produces:
  - `public.email_accounts`: `id uuid pk`, `owner_id uuid not null references profiles on delete cascade`, `label text`, `from_name text not null`, `from_email text not null`, `smtp_host text not null`, `smtp_port int not null check (smtp_port in (25,465,587,2525))`, `smtp_secure boolean not null` (true для 465), `smtp_user text not null`, `smtp_password_enc text not null` (base64 `iv.tag.ciphertext`), `status text not null default 'verifying' check (status in ('verifying','ok','error','paused'))`, `last_error text`, `daily_limit int not null default 100`, `next_send_at timestamptz`, `paused_until timestamptz`, `consecutive_errors int not null default 0`, `verified_at timestamptz`, `created_at timestamptz not null default now()`.
    - RLS: клиент видит свои строки, но **колонка `smtp_password_enc` недоступна** клиенту: `revoke all`, затем `grant select (id, owner_id, label, from_name, from_email, smtp_host, smtp_port, smtp_secure, smtp_user, status, last_error, daily_limit, paused_until, verified_at, created_at)` и `grant insert (owner_id, label, from_name, from_email, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_password_enc)` для authenticated; insert только `owner_id = auth.uid() and has_access()` и не больше `max_email_accounts` (триггер с блокировкой профиля, как у `wa_accounts`). Update/delete клиенту нельзя (через server actions + admin-клиент).
  - `wa_accounts` добавить: `next_send_at timestamptz`, `paused_until timestamptz`, `consecutive_errors int not null default 0`.
  - `public.campaigns`: `id uuid pk`, `owner_id`, `name text not null` (1–100), `channel text not null check (channel in ('whatsapp','email','both'))`, `both_mode text not null default 'both' check (both_mode in ('both','wa_first'))`, `search_ids uuid[] not null default '{}'` (пусто = все лиды клиента), `lead_filters jsonb not null default '{}'` (ключи `SearchFilters` из части 2 + `notContacted boolean`), `wa_template text`, `email_subject text`, `email_template text`, `country text not null` (для часового пояса), `days int[] not null default '{1,2,3,4,5}'` (1=пн … 7=вс), `hour_from int not null default 10 check (0–23)`, `hour_to int not null default 19 check (1–24, > hour_from)`, `wa_delay_min int not null default 60 check (wa_delay_min >= 60)`, `wa_delay_max int not null default 180 check (wa_delay_max >= wa_delay_min)`, `email_delay_min int not null default 60 check (>= 60)`, `email_delay_max int not null default 120 check (>= email_delay_min)`, `start_at timestamptz`, `status text not null default 'draft' check (status in ('draft','scheduled','running','paused','done','cancelled'))`, `total int not null default 0`, `note text`, `created_at`, `started_at`, `finished_at`. Check: шаблон нужного канала не пустой при статусе не `draft`.
    - Клиенту: select своих; insert и update только колонок настройки (всё, кроме `status`, `total`, `note`, `started_at`, `finished_at`) и только пока `status = 'draft'`; смена статуса — через server actions (admin-клиент + проверка владельца).
  - `public.campaign_messages`: `id uuid pk`, `campaign_id uuid not null references campaigns on delete cascade`, `owner_id uuid not null`, `lead_id uuid not null references leads on delete cascade`, `channel text not null check (channel in ('whatsapp','email'))`, `to_address text not null` (E.164 или email), `subject text`, `body text not null`, `status text not null default 'pending' check (status in ('pending','sending','sent','failed','skipped'))`, `wa_account_id uuid references wa_accounts on delete set null`, `email_account_id uuid references email_accounts on delete set null`, `unsubscribe_token text unique`, `error text`, `claimed_at timestamptz`, `sent_at timestamptz`, `created_at`. `unique (campaign_id, lead_id, channel)`. Индекс `(owner_id, channel, status)`.
    - Клиенту только select своих.
  - `public.stop_list`: `id uuid pk`, `owner_id`, `value text not null` (E.164 или email lower), `kind text check (kind in ('phone','email'))`, `reason text`, `created_at`; `unique(owner_id, value)`. Клиенту: select, insert (`owner_id = auth.uid()`), delete своих строк.
  - `public.global_stop_list`: `value text pk`, `kind text`, `created_at`. Только service_role.
  - `public.usage_daily`: `owner_id`, `account_kind text check in ('wa','email')`, `account_id uuid`, `day date`, `sent int not null default 0`, `primary key (account_kind, account_id, day)`. Клиенту select своих.
  - функция `public.messages_sent_today(p_owner uuid, p_day date) returns int` (security definer, service_role + authenticated для себя).
- [ ] **Step 1: Падающий тест `tests/campaigns-rls.test.ts`:**
  - клиент A добавляет почтовый ящик → ок; select возвращает строку **без** `smtp_password_enc` (запрос этой колонки → ошибка прав); B не видит ящик A; второй ящик при `max_email_accounts = 1` → ошибка.
  - A создаёт кампанию `draft`; меняет `name` → ок; не может выставить `status:'running'` или `total:100`; после того как service_role поставил `running`, A не может менять `wa_template`.
  - A не может вставить в `campaign_messages`, `usage_daily`, `global_stop_list`; видит свои `campaign_messages`, B — нет.
  - A добавляет и удаляет запись своего `stop_list`; B её не видит.
  - `wa_delay_min: 30` → ошибка check.
- [ ] **Step 2:** FAIL → миграция через Management API → PASS; перегенерировать типы; `npm test`; `npm run test:cleanup`.
- [ ] **Step 3:** Commit: `feat: campaigns schema`. **Отдельный проверяющий: да.**

### Task 2: Общие функции воркера: шаблоны, расписание, лимиты, шифрование

**Files:**
- Create: `scraper/src/send/template.ts`, `scraper/src/send/schedule.ts`, `scraper/src/send/limits.ts`, `scraper/src/secret.ts`, `lib/secret.ts`, `lib/template.ts` (копия-реэкспорт той же логики для кабинета — см. ниже), `scraper/test/template.test.ts`, `scraper/test/schedule.test.ts`, `scraper/test/limits.test.ts`, `scraper/test/secret.test.ts`, `tests/secret.test.ts`, `tests/template.test.ts`

**Interfaces:**
- Produces:
  - `validateTemplate(tpl: string): { ok: true } | { ok: false; error: string }` — ошибки по-русски: «Не закрыта фигурная скобка», «Пустой вариант в {…}», «Неизвестная переменная {имя}. Доступно: {название}, {город}, {категория}».
  - `renderTemplate(tpl: string, vars: { название: string; город: string; категория: string }, rnd: () => number): string` — вложенные `{a|b{c|d}}`, переменные; пустая категория → пропуск слова (двойные пробелы схлопываются).
  - `previewVariants(tpl, vars, n=3): string[]`.
  - Кабинет и воркер используют **один и тот же код шаблонов**: `lib/template.ts` — исходник; `scraper/src/send/template.ts` — его копия, а тест `scraper/test/template.test.ts` и `tests/template.test.ts` гоняют одинаковый набор кейсов из `test-vectors/template-cases.json` (в корне репозитория), чтобы реализации не разошлись.
  - `timezoneFor(country: string): string` (таблица из Global Constraints, иначе `UTC`).
  - `inSendWindow(now: Date, c: { country; days: number[]; hour_from: number; hour_to: number }): boolean` (через `Intl.DateTimeFormat` с `timeZone`).
  - `warmupLimit(connectedAt: Date, dailyLimit: number, now: Date): number` (10/20/35/daily_limit по дням 1–2/3–4/5–6/7+, где день 1 — дата подключения по Бишкеку).
  - `nextDelaySeconds(min: number, max: number, rnd): number`.
  - `encryptSecret(plain: string, keyB64: string): string` / `decryptSecret(enc: string, keyB64: string): string` — AES-256-GCM, формат `base64(iv).base64(tag).base64(ct)`; одинаковые в `lib/secret.ts` и `scraper/src/secret.ts`; общий тестовый вектор в `test-vectors/secret.json` (ключ, открытый текст, шифртекст) — обе стороны расшифровывают его.
- [ ] **Step 1: Падающие тесты:** шаблоны (`{Здравствуйте|Добрый день}, {название}!` с фиксированным `rnd` → ожидаемая строка; вложенность; ошибки из Review Focus 5); `inSendWindow` (Бишкек, пн 09:59 → false, 10:00 → true, 18:59 → true, 19:00 → false, сб 12:00 → false; Алматы и Бишкек сейчас UTC+5 и UTC+6 — проверить разницу); `warmupLimit` (день 1 → 10, день 3 → 20, день 5 → 35, день 8 → 50, админ поставил 30 → на 8-й день 30, на 1-й день min(10,30)); шифрование (свой круг и общий вектор).
- [ ] **Step 2:** FAIL → реализовать → PASS (обе стороны).
- [ ] **Step 3:** Commit: `feat: templates, schedule, limits, secret helpers`.

### Task 3: Почтовые ящики клиента

**Files:**
- Create: `app/(app)/app/channels/email-accounts.tsx`, `app/(app)/app/channels/email-actions.ts`, `lib/validation/email-account.ts`, `tests/email-account-validation.test.ts`, `scraper/src/send/email.ts`, `scraper/test/email.test.ts`
- Modify: `app/(app)/app/channels/page.tsx` (блок «Почта» под WhatsApp), `scraper/src/server.ts` (`POST /jobs/verify-email`), `docker/docker-compose.yml` и `docker/.env.example` (`EMAIL_SECRET_KEY`), `n8n/workflows/` — нет (проверку дёргает тик, см. Task 5).

**Interfaces:**
- Produces:
  - `emailAccountSchema` (zod): `from_name` 1–100, `from_email` email, `smtp_host` хост, `smtp_port` из (465, 587, 25, 2525), `smtp_secure` boolean (по умолчанию true при 465), `smtp_user` 1–200, `smtp_password` 1–200, `label?`.
  - Подсказки в форме: готовые настройки «Gmail (пароль приложения)» → smtp.gmail.com:465; «Yandex» → smtp.yandex.ru:465; «Mail.ru» → smtp.mail.ru:465; «Другая».
  - server actions: `addEmailAccount(input)` (requireAccess, шифрует пароль `encryptSecret(..., process.env.EMAIL_SECRET_KEY)`, вставка от имени клиента со `status='verifying'`), `retryEmailVerify(id)`, `removeEmailAccount(id)` (владелец, admin-клиент, удаление).
  - воркер: `createSmtpTransport(acc, password)` (nodemailer), `verifyEmailAccount(id): Promise<void>` — `transport.verify()` и тестовое письмо самому себе «Авторассылка: ящик подключён»; успех → `status='ok', verified_at`; ошибка → `status='error', last_error` (понятный русский текст: «Неверный логин или пароль», «Сервер не отвечает», иначе «Не удалось подключиться: <код>»).
  - Тик (Task 5) первым делом проверяет все ящики в `verifying`.
  - UI: список ящиков (адрес, статус-бейдж «Проверяется / Подключён / Ошибка / Пауза», дневной лимит), кнопка «Подключить почту» (неактивна по лимиту тарифа), подсказка «Используйте отдельный домен для рассылок — так основной не попадёт в спам».
- Ключ: сгенерировать 32 байта, `EMAIL_SECRET_KEY` (base64) в сейф (`AUTORASSYLKA_EMAIL_SECRET_KEY`), `.env.local`, Vercel (все окружения), `docker/.env`.
- [ ] **Step 1: Тесты:** схема (порт 1234 → ошибка; пустой пароль → ошибка); `verifyEmailAccount` с подменённым транспортом: успех → `ok`; ошибка `EAUTH` → «Неверный логин или пароль».
- [ ] **Step 2:** FAIL → реализовать → PASS; `npm run build`.
- [ ] **Step 3: Живая проверка:** тестовый ящик на Ethereal (`nodemailer.createTestAccount()` — бесплатный поддельный SMTP для разработки, письма никуда не уходят) → добавить через кабинет тестовым клиентом → после тика (или ручного `POST /jobs/verify-email` при `DEBUG_ROUTES=1`) статус «Подключён».
- [ ] **Step 4:** Commit: `feat: client email accounts`.

### Task 4: Кампании в кабинете

**Files:**
- Create: `lib/validation/campaign.ts`, `lib/campaign.ts`, `tests/campaign-validation.test.ts`, `tests/campaign-helpers.test.ts`, `app/(app)/app/campaigns/page.tsx` (заменить заглушку), `app/(app)/app/campaigns/new/page.tsx`, `app/(app)/app/campaigns/campaign-form.tsx`, `app/(app)/app/campaigns/[id]/page.tsx`, `app/(app)/app/campaigns/[id]/campaign-status.tsx`, `app/(app)/app/campaigns/actions.ts`

**Interfaces:**
- Produces:
  - `campaignSchema` (zod): `name`, `channel`, `both_mode`, `search_ids` (uuid[] ≤ 20), `lead_filters` (как SearchFilters + `notContacted?: boolean`), шаблоны (обязателен для выбранного канала; `validateTemplate` из `lib/template.ts`; ≤ 2000 символов; тема письма ≤ 150), `country` (тот же список стран, что в поисках), `days` (непустой, 1–7), `hour_from`/`hour_to`, паузы (не меньше значений по умолчанию), `start_at` (null = сразу).
  - `campaignStatusLabel(status)`: draft «Черновик», scheduled «Запланирована», running «Идёт», paused «На паузе», done «Завершена», cancelled «Отменена».
  - server actions: `saveCampaign(input, id?)` (черновик), `countRecipients(input)` → `{ wa: number; email: number; stopped: number }` (лиды по фильтрам: у кого есть мобильный — для WA, email — для почты; минус стоп-листы), `launchCampaign(id)` (проверка: шаблоны валидны; для WA есть хотя бы один `connected` номер, для email — хотя бы один ящик `ok`; иначе понятная ошибка; ставит `scheduled`), `pauseCampaign(id)`, `resumeCampaign(id)`, `cancelCampaign(id)` (pending-сообщения → `skipped` с причиной «Кампания отменена»).
  - UI:
    - Список: название, канал, статус, «отправлено / всего», дата; кнопка «Новая кампания».
    - Форма в один экран по блокам: 1) Кому (выбор поисков-галочками или «все мои лиды», фильтры, кнопка «Посчитать получателей»); 2) Канал; 3) Текст (поле шаблона, подсказки по переменным и синтаксису `{вариант1|вариант2}`, кнопка «Показать 3 варианта» на примере первого лида); 4) Когда (страна → часовой пояс, дни, часы, старт сейчас/дата); 5) Паузы (по умолчанию, «можно только увеличить»). Кнопки «Сохранить черновик» и «Запустить».
    - Карточка: параметры, статус, счётчики `pending/sent/failed/skipped` (обновление раз в 10 с, пока `running`), предупреждения («Номер +996… на паузе после ошибок», «Нет подключённых номеров — рассылка ждёт», «Сейчас вне окна отправки — продолжим в пн 10:00»), кнопки «Пауза / Продолжить / Отменить».
- [ ] **Step 1: Тесты:** схема (нет шаблона для WA при канале whatsapp → ошибка; `wa_delay_min: 30` → ошибка «Пауза не меньше 60 секунд»; `hour_to <= hour_from` → ошибка; битый шаблон → текст ошибки из `validateTemplate`); метки статусов.
- [ ] **Step 2:** FAIL → реализовать → PASS; `npm run build`; ручная проверка в preview тестовым клиентом: создать черновик, посчитать получателей, показать варианты, запустить (без номеров → ошибка «Подключите номер WhatsApp»).
- [ ] **Step 3:** Commit: `feat: campaigns section in cabinet`.

### Task 5: Движок отправки (тик)

**Files:**
- Create: `scraper/src/send/sender.ts`, `scraper/src/send/materialize.ts`, `scraper/src/send/whatsapp.ts`, `scraper/src/send/db.ts`, `scraper/test/sender.test.ts`, `scraper/test/materialize.test.ts`
- Modify: `scraper/src/server.ts` (`POST /jobs/send-tick`), `supabase/migrations/20261126000002_send_claim.sql`, `docker/docker-compose.yml` (воркеру: `EVOLUTION_URL`, `EVOLUTION_API_KEY`, `EMAIL_SECRET_KEY`, `PUBLIC_APP_URL=https://autorassylka.vercel.app`)

**Interfaces:**
- Produces:
  - SQL `public.claim_next_message(p_channel text, p_account uuid, p_owner uuid) returns setof campaign_messages` (security definer, только service_role): в одной транзакции берёт самое старое `pending` сообщение владельца по каналу из кампаний `running`, у получателя которого нет записи в стоп-листах, `FOR UPDATE SKIP LOCKED`, ставит `sending`, `claimed_at`, аккаунт.
  - SQL `public.bump_usage(p_kind text, p_account uuid, p_owner uuid, p_day date) returns int` — атомарный `+1`, возвращает новое значение.
  - `materializeCampaign(id)`: для `scheduled` с наступившим `start_at` — выбрать лидов (поиски/фильтры/`notContacted` = нет `sent` сообщений этому лиду ни в одной кампании клиента), для каждого канала с адресом вставить `campaign_messages` (`renderTemplate` на лиде, для email — тема и текст + `unsubscribe_token` = 32 случайных байта hex), `on conflict do nothing`; `both_mode='wa_first'` → email только тем, у кого нет мобильного; `total`; статус `running`, `started_at`.
  - `sendWhatsApp(instance, toE164, text)` → `{ ok: true; id } | { ok: false; kind: 'no_whatsapp' | 'banned' | 'disconnected' | 'error'; message }`; перед отправкой `POST /chat/whatsappNumbers/{instance}` → нет WhatsApp → `no_whatsapp`.
  - `sendEmail(acc, password, msg)` через nodemailer с `List-Unsubscribe: <https://…/u/<token>>`, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, текст + в конце «\n\n—\nОтписаться: https://…/u/<token>».
  - `runSendTick(deps?)`, порядок:
    1. ящики в `verifying` → `verifyEmailAccount`;
    2. `materializeCampaign` для всех готовых к старту;
    3. для каждого владельца с `running` кампаниями: если доступ не `ok` — пропустить; если вне окна всех его кампаний — пропустить;
    4. для каждого его аккаунта, готового к отправке (`connected`/`ok`, не на паузе, `next_send_at <= now`, сегодня отправлено `< warmupLimit` для WA или `< daily_limit` для email, и `messages_sent_today(owner) < max_messages_day`): `claim_next_message` → повторная проверка стоп-листов (на случай гонки) → отправка → `sent` + `bump_usage` + `next_send_at = now + nextDelaySeconds(кампания)` + `consecutive_errors = 0`; или ошибка: `no_whatsapp` → `skipped «Нет WhatsApp»`, `banned`/`disconnected` → сообщение назад в `pending`, номер `banned`/`disconnected`; прочие → `failed` (если 3 подряд — `paused_until = now + 1 ч`, предупреждение) — сообщение при ошибке канала возвращается в `pending`, при ошибке получателя (неверный адрес) — `failed`;
    5. зависшие `sending` старше 10 минут → обратно в `pending` (после сбоя воркера);
    6. кампании без `pending`/`sending` → `done`, `finished_at`.
    - За один тик с одного аккаунта уходит не больше одного сообщения (паузы ≥ 60 с всё равно больше минуты тика).
  - `POST /jobs/send-tick` → 202, работа в фоне; если тик уже идёт в процессе — 409.
- [ ] **Step 1: Падающие тесты** (живая БД + подменённые `sendWhatsApp`/`sendEmail`/часы):
  - материализация: 5 лидов, у 3 мобильный, у 2 email → `wa_first`: 3 WA + (email только у тех, у кого нет мобильного); повторный вызов не дублирует.
  - стоп-лист (Review Focus 1): лид добавлен в общий стоп-лист после материализации → сообщение `skipped` и не отправлено.
  - два параллельных `runSendTick` → каждое сообщение отправлено ровно один раз, на номер ушло не больше 1 за тик (Review Focus 2).
  - вне окна (подменённые часы, суббота) → 0 отправок (Review Focus 3).
  - прогрев: номер подключён вчера, 10 уже отправлено сегодня → больше не шлёт; тариф `max_messages_day = 2` → после 2 отправок стоп.
  - бан (Review Focus 4): подменённая отправка отвечает `banned` → сообщение `pending`, номер `banned`, следующее сообщение уходит со второго номера.
  - 3 ошибки подряд → `paused_until` выставлен, сообщения в `pending`.
  - доступ клиента истёк → 0 отправок.
  - все отправлены → кампания `done`.
- [ ] **Step 2:** FAIL → миграция + реализация → PASS; `npx tsc --noEmit`; пересобрать воркер.
- [ ] **Step 3:** Commit: `feat: send engine`. **Отдельный проверяющий: да.**

### Task 6: Отписка и стоп-слова

**Files:**
- Create: `app/u/[token]/page.tsx`, `app/u/[token]/route.ts` (POST one-click), `lib/stoplist.ts`, `tests/stoplist.test.ts`, `app/(app)/app/campaigns/stop-list/page.tsx`, `app/(app)/app/campaigns/stop-list/actions.ts`
- Modify: `n8n/workflows/evolution-webhook.json` (входящие сообщения), `docker/docker-compose.yml` (`WEBHOOK_EVENTS_MESSAGES_UPSERT=true` у Evolution), `app/(app)/admin/clients/[id]/page.tsx` (номера клиента и поле «Лимит в день» для каждого), `app/(app)/admin/actions.ts` (`setWaDailyLimit(id, limit)` 1–200)

**Interfaces:**
- Produces:
  - `isStopMessage(text: string): boolean` — без регистра и пунктуации, целиком сообщение или его начало: «стоп», «stop», «отписаться», «отпишите», «не пишите», «unsubscribe», «хватит», «удалите мой номер».
  - `/u/<token>` (публичная, без входа): GET показывает «Вы отписались от рассылок» и уже отписывает (через admin-клиент: адрес сообщения → `global_stop_list` + `stop_list` владельца, оставшиеся `pending` этому адресу → `skipped`); POST (one-click из почтовых клиентов) делает то же и отвечает 200. Неизвестный токен → «Ссылка недействительна». Ни название клиента, ни другие данные не показываются.
  - evolution-webhook: событие `messages.upsert`, входящее (`fromMe=false`), текст проходит `isStopMessage` (та же логика в Code-узле — копия с тестовыми кейсами в `test-vectors/stop-words.json`, которые проверяет и `tests/stoplist.test.ts`) → телефон отправителя (E.164) в `global_stop_list` и в `stop_list` владельца номера (по `instance_name`), `pending` этому номеру → `skipped`.
  - Страница «Стоп-лист» (в разделе «Кампании»): список своих записей, добавить вручную (телефон или email, нормализация), удалить свою запись. Записи общего списка клиенту не показываются.
  - Админка: в карточке клиента — его номера WhatsApp и поле дневного лимита для каждого.
- [ ] **Step 1: Тесты:** `isStopMessage` (общие кейсы: «СТОП!» → true, «Стоп, а сколько стоит?» → true, «стоимость» → false, «не пишите больше» → true); отписка по токену в тесте через route handler + живую БД: адрес в обоих списках, pending → skipped; повторная отписка идемпотентна; клиент B не видит запись стоп-листа клиента A.
- [ ] **Step 2:** FAIL → реализовать → PASS; `npm run build`; обновить сценарий n8n через API и выгрузить JSON; пересоздать только Evolution (`docker compose up -d evolution`) — номера и сессии хранятся в его базе и не теряются (проверить, что подключённые номера остались `connected`).
- [ ] **Step 3:** Commit: `feat: unsubscribe and stop words`. **Отдельный проверяющий: да.**

### Task 7: Сценарий n8n `send-ticker`, ключи, деплой

**Files:**
- Create: `n8n/workflows/send-ticker.json`
- Modify: `docker/README.md` (четыре сценария, новые переменные), `CLAUDE.md` (раздел «Рассылка»)

- [ ] **Step 1:** Сценарий: Schedule каждые 60 с + Code-узел: `POST http://scraper:8090/jobs/send-tick` (таймаут 15 с); 202/409 — ок; прочее — лог. Активировать, выгрузить без секретов.
- [ ] **Step 2:** `EMAIL_SECRET_KEY` и `PUBLIC_APP_URL` в Vercel (все окружения) и `docker/.env`; redeploy; Vercel Ready.
- [ ] **Step 3:** CLAUDE.md «Рассылка» по-русски для непрограммиста: как идёт отправка, лимиты и прогрев, окно, стоп-листы и отписка, где логи (`docker compose logs scraper`), что делать при «номер на паузе». Commit: `feat: send-ticker workflow and docs`.

### Task 8: Сквозная проверка

- [ ] **Step 1: Email:** тестовый клиент + ящик Ethereal + 3 тестовых лида с email на Ethereal-адресах (не реальные люди) → кампания «email», окно на текущее время → в течение ~5 минут 3 письма `sent` (видны в веб-интерфейсе Ethereal), в письме есть ссылка отписки; открыть её → адрес в стоп-листе; повторная кампания на те же адреса → `skipped`.
- [ ] **Step 2: WhatsApp:** только если у Алишера к этому моменту подключён тестовый номер (QR из части 1). Тогда кампания на 1–2 номера самого Алишера (с его согласия, текст «Тест рассылки»), проверить доставку и стоп-слово «стоп» в ответ. Иначе — отметить «проверено на подменённой отправке, живой WhatsApp ждёт подключения номера».
- [ ] **Step 3:** Удалить тестовых пользователей; финальная проверка части (отдельный проверяющий на самой сильной модели) и одна волна исправлений.

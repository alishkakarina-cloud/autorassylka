# Авторассылка — Часть 4: Входящие и статистика

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ответы получателей из WhatsApp и почты появляются в кабинете клиента в виде переписок; клиент отвечает прямо из кабинета тем же каналом. Статистика показывает по кампаниям и в целом: отправлено, доставлено (WhatsApp), прочитано (WhatsApp), ответы, % ответов, отписки, ошибки; по номерам и ящикам — сколько ушло сегодня и лимит. У админа — сводка по всем клиентам.

**Architecture:** Как в частях 2–3: логика в воркере (`scraper/`), тестируемая. Входящие WhatsApp: Evolution → n8n `evolution-webhook` → пересылает события `messages.upsert` и `messages.update` в воркер `POST /jobs/inbound-wa` (202). Входящая почта: n8n `inbox-ticker` раз в 5 минут → `POST /jobs/imap-tick` → воркер читает IMAP каждого ящика (только новые письма по UID). Ответы из кабинета кладутся в очередь `inbox_messages` (исходящие), их отправляет тот же тик отправки. Кабинет по-прежнему читает и пишет только Supabase.

**Tech Stack:** как раньше + `imapflow` и `mailparser` в воркере.

**Spec:** `docs/superpowers/specs/2026-11-24-autorassylka-design.md` (5.5, 5.6, 5.7, 6)

## Global Constraints

- Всё из частей 1–3 в силе (русский интерфейс, RLS, `requireAccess()` первым, секреты только в сейфе/env, без ИИ, VPS не используется, `service_role` только на сервере/воркере/n8n, пароль почты расшифровывает только воркер).
- Экономия: отдельный проверяющий только для Task 1 (схема), Task 2 (входящие WhatsApp — внешний ввод), Task 3 (IMAP — внешний ввод) и финала. Остальное — дешёвой моделью, контроль тестами и сборкой.
- Входящие из внешнего мира — недоверенные данные: текст хранится как есть, в кабинете выводится только как текст (никакого HTML из писем; из письма берётся текстовая часть, HTML превращается в текст); размер тела ≤ 20 000 символов (обрезать); вложения не сохраняются (только отметка «есть вложение: имя.pdf»).
- Привязка ответа к лиду и кампании: по адресу отправителя среди адресов, на которые этот клиент отправлял (`campaign_messages.to_address` со статусом `sent`), для почты сначала по `In-Reply-To`/`References` = `Message-ID` нашего письма. Сообщения от людей, которым клиент не писал, тоже сохраняются (как «Без кампании»), но не попадают в статистику ответов.
- Стоп-слова (`isStopMessage`) в ответах по почте работают так же, как в WhatsApp: адрес в общий и личный стоп-лист, `pending` этому адресу → `skipped`.
- Автоответы и недоставки почты (`Auto-Submitted: auto-replied`, `X-Autoreply`, отправитель `mailer-daemon`/`postmaster`, тема «Undelivered»/«Delivery Status Notification»/«Автоответ»): недоставка → исходное сообщение `failed` с ошибкой «Адрес не существует» и адрес в личный стоп-лист клиента; автоответ сохраняется, но не считается ответом.
- Ответ клиента из кабинета: уходит со следующего тика (≤ 1 мин), тем же номером/ящиком, через который шла переписка; окно отправки и дневные лимиты на ответы не действуют (это разговор, а не рассылка), но номер/ящик должен быть подключён и не на паузе; в `usage_daily` ответ учитывается.
- Счётчик непрочитанных в меню «Входящие».

## Review Focus

1. **Письмо с вредным HTML/скриптом или огромное письмо** → в кабинете только текст, ничего не исполняется, тело обрезано до 20 000 символов. Тест: `scraper/test/imap.test.ts` (Task 3).
2. **Чужой клиент** → не видит переписки другого клиента, не может ответить в чужую переписку (подставив id). Тест: `tests/inbox-rls.test.ts` (Task 1) и `tests/inbox-actions.test.ts` (Task 4).
3. **Одно и то же входящее пришло дважды** (повтор вебхука, повторное чтение IMAP после сбоя) → в базе одно сообщение. Тест: `scraper/test/inbound-wa.test.ts`, `scraper/test/imap.test.ts` (уникальность по id провайдера).
4. **Недоставка почты** → исходное сообщение `failed «Адрес не существует»`, адрес в стоп-листе клиента, в статистике — ошибка, а не ответ. Тест: `scraper/test/imap.test.ts`.
5. **Ящик с неверным IMAP-паролем или сервер недоступен** → ошибка видна на карточке ящика («Не удаётся читать входящие»), отправка с ящика при этом продолжается. Тест: `scraper/test/imap.test.ts`.

---

### Task 1: Схема входящих и статистики

**Files:**
- Create: `supabase/migrations/20261127000001_inbox_schema.sql`, `tests/inbox-rls.test.ts`
- Modify: `lib/supabase/types.ts`

**Interfaces:**
- Produces:
  - `email_accounts` + `imap_host text`, `imap_port int default 993`, `imap_secure boolean default true`, `imap_enabled boolean not null default true`, `imap_uidvalidity bigint`, `imap_last_uid bigint`, `imap_status text check in ('ok','error') `, `imap_error text`, `imap_checked_at timestamptz`. Клиенту: select колонок `imap_host, imap_port, imap_secure, imap_enabled, imap_status, imap_error, imap_checked_at`; insert `imap_host, imap_port, imap_secure, imap_enabled`. Логин и пароль IMAP = SMTP (отдельных полей нет).
  - `campaign_messages` + `provider_id text` (id сообщения WhatsApp / `Message-ID` письма), `delivered_at timestamptz`, `read_at timestamptz`; индекс по `provider_id`.
  - `public.inbox_messages`: `id uuid pk`, `owner_id uuid not null references profiles on delete cascade`, `channel text check in ('whatsapp','email')`, `wa_account_id uuid references wa_accounts on delete set null`, `email_account_id uuid references email_accounts on delete set null`, `direction text check in ('in','out')`, `counterpart text not null` (E.164 или email lower — собеседник), `lead_id uuid references leads on delete set null`, `campaign_id uuid references campaigns on delete set null`, `campaign_message_id uuid references campaign_messages on delete set null`, `subject text`, `body text not null` (≤ 20 000), `has_attachments boolean default false`, `attachment_names text[]`, `kind text not null default 'message' check in ('message','auto_reply','bounce')`, `status text not null default 'received' check in ('received','queued','sending','sent','failed')` (для `out`: queued→sending→sent/failed), `error text`, `provider_id text`, `in_reply_to text`, `read_at timestamptz`, `created_at timestamptz not null default now()`, `sent_at timestamptz`. Уникальность: `unique (owner_id, channel, provider_id)` где `provider_id is not null`. Индексы: `(owner_id, counterpart, created_at desc)`, `(owner_id, read_at) where direction='in' and read_at is null`.
    - Клиенту: select своих; insert только исходящих ответов: колонки `(owner_id, channel, wa_account_id, email_account_id, direction, counterpart, lead_id, subject, body)` при `owner_id = auth.uid() and has_access() and direction = 'out'` (статус по умолчанию для `out` — триггером ставится `queued`); update только колонки `read_at` своих входящих.
  - view `public.inbox_threads` (`security_invoker`): по `(owner_id, channel, counterpart)` — `last_at`, `last_body` (первые 200 символов), `last_direction`, `unread_count`, `lead_id`, `lead_name` (из `my_leads`), `campaign_id`, `account_id`.
  - функция `public.campaign_stats(p_owner uuid)` (security definer, для authenticated только свой id или админ): по каждой кампании владельца — `campaign_id, name, status, total, pending, sent, failed, skipped, delivered, read, replied` (уникальные собеседники с входящим `kind='message'` после первой отправки им в этой кампании), `unsubscribed` (адреса кампании в стоп-листе клиента с причиной отписки), `reply_rate` (replied / sent, 0..1).
  - функция `public.account_stats(p_owner uuid)`: по каждому номеру и ящику — `kind, account_id, label/phone/email, status, sent_today, limit_today` (для WA — прогрев, для почты — `daily_limit`).
  - функция `public.admin_summary()` (только админ): по каждому клиенту — `owner_id, email, full_name, sent_today, sent_30d, replies_30d, active_campaigns, wa_numbers, email_accounts`.
- [ ] **Step 1: Падающий тест `tests/inbox-rls.test.ts`:** A видит свои `inbox_messages`, B — нет; A может вставить исходящий ответ (`direction:'out'`), но не входящий и не со статусом `sent`; A может отметить своё входящее прочитанным и не может менять `body`; A не может вставить ответ с `owner_id` B; `campaign_stats(B)` от имени A → пусто; `admin_summary()` от клиента → ошибка/пусто, от админа → строки; `inbox_threads` A показывает одну переписку на собеседника с верным `unread_count`; A не видит колонку `smtp_password_enc` по-прежнему.
- [ ] **Step 2:** FAIL → миграция → PASS; типы; `npm test`.
- [ ] **Step 3:** Commit: `feat: inbox and stats schema`. **Проверяющий: да.**

### Task 2: Входящие WhatsApp и статусы доставки

**Files:**
- Create: `scraper/src/inbox/inbound-wa.ts`, `scraper/test/inbound-wa.test.ts`
- Modify: `scraper/src/server.ts` (`POST /jobs/inbound-wa`), `scraper/src/send/sender.ts` (сохранять `provider_id` при отправке WhatsApp и email — `Message-ID` из nodemailer `info.messageId`), `n8n/workflows/evolution-webhook.json` (события `messages.upsert` и `messages.update` → переслать тело в `http://scraper:8090/jobs/inbound-wa`; стоп-слова остаются, но логику стоп-слов перенести в воркер, Code-узел только пересылает), `docker/docker-compose.yml` (`WEBHOOK_EVENTS_MESSAGES_UPDATE=true` у Evolution)

**Interfaces:**
- Produces:
  - `handleInboundWa(event: unknown): Promise<{ stored: number; status: number; stopped: number }>` — разбор:
    - `messages.upsert`, `fromMe=false`, не группа (`@g.us`), есть текст (`conversation` / `extendedTextMessage.text` / подписи медиа — `imageMessage.caption`, `documentMessage.fileName` → `has_attachments`) → номер отправителя (E.164; `@lid` → `remoteJidAlt`/`senderPn`, иначе пропуск) → владелец по `instance_name` → вставка `inbox_messages` (`direction 'in'`, `provider_id = key.id`, привязка к лиду/кампании по `counterpart`) с `on conflict do nothing`; `isStopMessage` → стоп-листы + `skipped` (как в части 3).
    - `messages.upsert`, `fromMe=true` (клиент написал с телефона) → сохранить как исходящее `sent` (чтобы переписка была полной), если `provider_id` ещё не наш.
    - `messages.update` со статусом `DELIVERY_ACK`/`SERVER_ACK` → `campaign_messages.delivered_at` по `provider_id`; `READ`/`PLAYED` → `read_at` (и `delivered_at`, если пусто).
  - Защита: `/jobs/inbound-wa` принимает только JSON ≤ 256 КБ; неизвестный `instance_name` или чужой формат → 202 и игнор.
- [ ] **Step 1: Падающие тесты** (живая БД, тестовые пользователи `@example.com`): входящее от адреса, которому шла кампания → привязано к лиду и кампании; дубль того же события → одна строка (Review Focus 3); группа и `fromMe` от собеседника не путаются; «СТОП» → стоп-листы; `messages.update READ` → `read_at`; `@lid` без альтернативного номера → пропуск; неизвестный инстанс → игнор.
- [ ] **Step 2:** FAIL → реализовать → PASS; обновить живой сценарий n8n через API и выгрузить JSON; пересоздать только Evolution (номера остаются).
- [ ] **Step 3:** Commit: `feat: inbound whatsapp and delivery statuses`. **Проверяющий: да.**

### Task 3: Входящая почта (IMAP)

**Files:**
- Create: `scraper/src/inbox/imap.ts`, `scraper/test/imap.test.ts`, `scraper/test/fixtures/mail-*.eml`, `n8n/workflows/inbox-ticker.json`
- Modify: `scraper/src/server.ts` (`POST /jobs/imap-tick`), `app/(app)/app/channels/email-accounts.tsx` и `email-actions.ts`, `lib/validation/email-account.ts` (поля IMAP с пресетами: Gmail imap.gmail.com:993, Yandex imap.yandex.ru:993, Mail.ru imap.mail.ru:993; галочка «Читать входящие»)

**Interfaces:**
- Produces:
  - `parseIncomingMail(raw: Buffer): { from: string; subject: string; text: string; inReplyTo: string | null; references: string[]; messageId: string | null; kind: 'message' | 'auto_reply' | 'bounce'; bouncedAddress: string | null; attachmentNames: string[] }` — `mailparser`; текст из `text`, иначе HTML → текст (`html-to-text` из mailparser или простая очистка), без цитаты предыдущего письма, если её легко отделить (строки, начинающиеся с `>`, блок «… написал(а):») — не обязательно идеально; ≤ 20 000 символов.
  - `pollMailbox(accountId): Promise<{ fetched: number; stored: number }>` — `imapflow`, `INBOX`, только UID > `imap_last_uid` (при смене `uidvalidity` — с последних 50 писем, без дублей благодаря уникальности), не больше 200 писем за раз; письма не помечаются прочитанными (`BODY.PEEK`); SSRF-проверка хоста как для SMTP; ошибка входа/сети → `imap_status='error'`, `imap_error` понятным русским текстом, отправка не трогается (Review Focus 5).
  - Обработка: `message` → `inbox_messages` (привязка: `In-Reply-To`/`References` = `campaign_messages.provider_id`, иначе по адресу отправителя); стоп-слова → стоп-листы; `bounce` → исходное `campaign_messages` → `failed «Адрес не существует»`, адрес в стоп-лист клиента (причина «Адрес не существует»), сохраняется с `kind='bounce'`; `auto_reply` → сохраняется, не считается ответом.
  - `runImapTick()`: все ящики `imap_enabled` и `status in ('ok','paused')`, по одному, общий дедлайн 4 минуты; `POST /jobs/imap-tick` → 202, 409 если уже идёт.
  - n8n `inbox-ticker`: раз в 5 минут → `/jobs/imap-tick` (таймаут 15 с).
- [ ] **Step 1: Падающие тесты** на фикстурах `.eml`: обычный ответ с `In-Reply-To` → привязка к сообщению кампании; HTML-письмо со `<script>` → только текст (Review Focus 1); письмо 1 МБ → обрезано; недоставка (DSN от mailer-daemon с адресом) → `bounce` + `bouncedAddress` (Review Focus 4); автоответ (`Auto-Submitted`) → `auto_reply`; «Стоп, не пишите» → стоп-листы; повторный разбор того же `Message-ID` → одна строка (Review Focus 3); `pollMailbox` с подменённым клиентом IMAP, который бросает ошибку входа → `imap_status='error'`, «Неверный логин или пароль для входящих» (Review Focus 5).
- [ ] **Step 2:** FAIL → реализовать → PASS; форма ящика с полями IMAP; сценарий n8n создан и активен.
- [ ] **Step 3:** Commit: `feat: inbound email via imap`. **Проверяющий: да.**

### Task 4: Ответы из кабинета (отправка)

**Files:**
- Create: `app/(app)/app/inbox/actions.ts`, `tests/inbox-actions.test.ts`, `scraper/test/replies.test.ts`
- Modify: `scraper/src/send/sender.ts` (шаг «ответы» в тике)

**Interfaces:**
- Produces:
  - server actions: `sendReply(threadKey: { channel; counterpart }, body: string)` — requireAccess; тело 1–4000 символов; переписка должна существовать у клиента (есть хотя бы одно сообщение с этим `counterpart` и каналом); аккаунт — тот, через который шла переписка (последнее сообщение), он должен принадлежать клиенту; для почты тема «Re: <последняя тема>»; вставка исходящего `queued` от имени клиента. `markThreadRead(threadKey)`.
  - воркер: в начале каждого тика отправки — все `inbox_messages` `out`/`queued` (атомарный захват, как `claim_next_message`): WhatsApp `sendText`; почта — nodemailer с `In-Reply-To`/`References` последнего входящего `provider_id` и без футера отписки (это личный ответ); успех → `sent`, `provider_id`, `bump_usage`; аккаунт отключён/на паузе → остаётся `queued`; ошибка получателя → `failed` с текстом. Окно и лимиты не применяются (см. Global Constraints).
- [ ] **Step 1: Тесты:** `sendReply` в чужую переписку (клиент B подставляет `counterpart` клиента A) → ошибка «Переписка не найдена» (Review Focus 2); пустой текст → ошибка; воркер: ответ уходит вне окна отправки; аккаунт на паузе → остаётся `queued`; письмо-ответ содержит `In-Reply-To`.
- [ ] **Step 2:** FAIL → реализовать → PASS; `npm run build`.
- [ ] **Step 3:** Commit: `feat: replies from cabinet`.

### Task 5: Раздел «Входящие»

**Files:**
- Create: `app/(app)/app/inbox/page.tsx` (заменить заглушку), `app/(app)/app/inbox/thread-view.tsx`, `lib/inbox.ts`, `tests/inbox-helpers.test.ts`
- Modify: `app/(app)/app/_components/cabinet-nav.tsx` (бейдж непрочитанных)

**Interfaces:**
- Produces:
  - Список переписок слева (на мобильном — отдельный экран): имя лида (или номер/адрес), канал-иконка, последнее сообщение (200 символов), время, жирным непрочитанные, бейдж количества; фильтры «Все / Непрочитанные / WhatsApp / Почта», поиск по имени/адресу.
  - Переписка справа: сообщения пузырями (свои справа), время, отметки «доставлено/прочитано» для наших WhatsApp-сообщений кампании, тема письма, «вложение: имя» без скачивания, пометки «Автоответ» и «Недоставка»; ссылка на лида и кампанию; поле ответа (Enter — отправить, Shift+Enter — перенос; для почты подпись «уйдёт с ящика …»); статус своего ответа «В очереди / Отправлено / Ошибка».
  - Открытие переписки отмечает её прочитанной. Обновление раз в 10 с.
  - Текст сообщений выводится только как текст (React по умолчанию экранирует — не использовать `dangerouslySetInnerHTML`), ссылки в тексте не делаются кликабельными.
  - Бейдж в меню «Входящие (N)» — число непрочитанных переписок.
  - `lib/inbox.ts`: `threadTitle(t)`, `formatTime(date, now)` («14:05», «вчера», «12 ноя»), `channelLabel`.
- [ ] **Step 1: Тесты** для `lib/inbox.ts`; `npm run build`; ручная проверка в preview тестовым клиентом с данными, вставленными service-role, на 375 px и десктопе.
- [ ] **Step 2:** Commit: `feat: inbox section`.

### Task 6: Статистика и сводка админа

**Files:**
- Create: `app/(app)/app/stats/page.tsx` (заменить заглушку), `app/(app)/admin/summary/page.tsx` (или блок на `/admin`), `lib/stats.ts`, `tests/stats-helpers.test.ts`
- Modify: `app/(app)/app/campaigns/[id]/campaign-status.tsx` (показать доставлено/прочитано/ответы/отписки из `campaign_stats`)

**Interfaces:**
- Produces:
  - Страница «Статистика»: сверху итоги за период (7 / 30 дней / всё время): отправлено, доставлено (WA), прочитано (WA), ответы, % ответов, отписки, ошибки; таблица кампаний с теми же колонками; блок «Номера и ящики»: статус, отправлено сегодня / лимит сегодня (прогрев), пауза. Без графиков (простые цифры и таблицы).
  - `lib/stats.ts`: `percent(a, b)` («12,5 %», «—» при b=0), `sumStats(rows)`.
  - Админка: «Сводка» — таблица клиентов из `admin_summary()`.
- [ ] **Step 1: Тесты** для `lib/stats.ts`; `npm run build`; ручная проверка с тестовыми данными.
- [ ] **Step 2:** Commit: `feat: stats and admin summary`.

### Task 7: Сквозная проверка, деплой, финал

- [ ] **Step 1: Почта:** два ящика Ethereal: A — ящик клиента (SMTP + IMAP), B — «получатель». Кампания клиента на адрес B → письмо ушло. С ящика B ответить на него (SMTP B, с `In-Reply-To`) и отправить письмо «Стоп». Через ≤ 5 мин (inbox-ticker) ответ виден во «Входящих» клиента, привязан к кампании, стоп-слово сработало, в статистике «ответы: 1». Ответить из кабинета → письмо пришло в ящик B с `In-Reply-To`. Недоставка: отправить в A поддельный DSN → сообщение кампании `failed «Адрес не существует»`.
- [ ] **Step 2: WhatsApp:** только если подключён номер — тест на второй номер Алишера (с его согласия): входящий ответ виден, отметки «доставлено/прочитано», ответ из кабинета дошёл. Иначе — отметить «ждёт подключения номера».
- [ ] **Step 3:** Удалить тестовые данные; пуш → Vercel Ready; CLAUDE.md раздел «Входящие и статистика»; финальная проверка части (отдельный проверяющий) и одна волна исправлений.

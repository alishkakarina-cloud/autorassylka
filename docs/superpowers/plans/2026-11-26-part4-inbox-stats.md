# Авторассылка — Часть 4: Входящие и статистика

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ответы лидов из WhatsApp и почты попадают в кабинет как диалоги, клиент отвечает прямо оттуда, а на странице «Статистика» видно, сколько отправлено, сколько ошибок, ответов и отписок, и в каком состоянии номера и ящики. Админ видит сводку по всем клиентам.

**Architecture:** Как в части 3: логика в воркере (`scraper/`), n8n только будит его. WhatsApp: глобальный вебхук Evolution → n8n `evolution-webhook` → `POST http://scraper:8090/hooks/wa-inbound`. Почта: n8n раз в 5 минут → `POST /jobs/inbox-tick`, воркер читает IMAP каждого ящика. Обе дороги сходятся в одной функции `ingestInbound`. Ответ из кабинета — строка `conversation_messages` со статусом `pending`, её отправляет тот же `send-tick` (pull-модель: кабинет пишет только в Supabase).

**Tech Stack:** как в частях 1–3; воркер + `imapflow`, `mailparser`.

**Spec:** `docs/superpowers/specs/2026-11-24-autorassylka-design.md` (5.5, 5.6, 6); задел под `docs/superpowers/specs/2026-11-26-ai-seller-design.md`.

## Global Constraints

- Всё из частей 1–3 в силе: русский интерфейс; `service_role` только в воркере, n8n и серверном коде; изменения БД только миграциями с RLS; `requireAccess()` первым в каждом server action и route handler; секреты только в `.env.local`, `docker/.env`, Vercel и сейфе; без платных API; VPS не используется.
- **Приватность:** сохраняются только сообщения от адресов, которым этот клиент отправлял кампанию (`campaign_messages.status = 'sent'`). Личные чаты на номере клиента, группы (`@g.us`), статусы (`status@broadcast`) и свои исходящие (`fromMe = true`) не сохраняются никогда.
- Входящее «стоп» обрабатывается как в части 3 (стоп-листы, `pending` → `skipped`), и сообщение сохраняется в диалоге.
- Ответы из кабинета не ограничены окном отправки и паузами кампаний; уходят в ближайший тик (≤ 1 мин), считаются в `usage_daily`, но не блокируются дневным лимитом. Если номер или ящик отключён, ответ получает статус `failed` с понятной ошибкой.
- Экономия (решение Алишера 25.11): отдельный проверяющий только для Task 1 (схема), Task 2 (приём входящих), Task 4 (отправка ответов) и финала части. Остальное — дешёвой моделью, контроль тестами и сборкой.
- Задел под ИИ-продажника: у диалога поле `mode` (`'human'` сейчас единственное значение, `'ai'` добавит его план), `ingestInbound` возвращает id диалога. Никакой ИИ-логики в этой части.

## Review Focus

1. **Пишет человек, которому клиент рассылку не отправлял (родственник, другой клиент, группа)** → ничего не сохраняется, в кабинете не появляется. Тест: `scraper/test/inbound.test.ts` (Task 2).
2. **Один и тот же вебхук или письмо пришли дважды (повтор Evolution, повторное чтение IMAP)** → в диалоге одно сообщение. Тест: `inbound.test.ts` (Task 2), уникальность `external_id`.
3. **Два тика отправки одновременно или ответ отправлен, а отметка не записалась** → ответ лиду уходит ровно один раз. Тест: `scraper/test/replies.test.ts` (Task 4).
4. **Ответ в письме вместе с цитатой нашего письма** → в диалоге только новый текст; если после отрезания пусто — весь текст. Тест: `scraper/test/quote.test.ts` (Task 3).
5. **Клиент B открывает `/app/inbox/<id диалога клиента A>` или шлёт ответ в чужой диалог** → «Не найдено», ничего не создаётся. Тест: `tests/inbox-rls.test.ts` (Task 5).

---

### Task 1: Схема: диалоги, сообщения, IMAP, статистика

**Files:**
- Create: `supabase/migrations/20261127000001_inbox.sql`, `tests/inbox-rls.test.ts`
- Modify: `lib/supabase/types.ts` (перегенерировать)

**Interfaces:**
- Produces:
  - `conversations`: `id`, `owner_id`, `lead_id` (not null), `campaign_id` (последняя кампания, из которой писали этому адресу), `channel` (`whatsapp`|`email`), `address` (E.164 или email в нижнем регистре), `wa_account_id`, `email_account_id`, `mode text default 'human' check (mode in ('human'))`, `unread int default 0`, `last_message_at`, `last_inbound_at`, `created_at`; `unique (owner_id, channel, address)`.
  - `conversation_messages`: `id`, `conversation_id`, `owner_id`, `direction` (`in`|`out`), `source` (`campaign`|`manual`), `body`, `subject`, `status` (`received`|`pending`|`sending`|`sent`|`failed`), `external_id`, `error`, `attempts int default 0`, `claimed_at`, `sent_at`, `created_at`; `unique (owner_id, external_id)`.
  - `campaign_messages` + `external_id text` (id сообщения Evolution / Message-ID письма), `unsubscribed_at timestamptz`.
  - `email_accounts` + `imap_host text`, `imap_port int default 993 check (imap_port in (143, 993))`, `imap_uidvalidity bigint`, `imap_last_uid bigint`, `imap_error text`, `imap_checked_at timestamptz`. Клиент может писать `imap_host`, `imap_port`.
  - RLS: клиент видит свои диалоги и сообщения, админ все; клиент не пишет в таблицы напрямую (только server actions через `send_reply` и `mark_read`).
  - `send_reply(p_conversation uuid, p_body text) returns uuid` — security definer: проверяет `owner_id = auth.uid()` и `has_access()`, тело 1–4000 символов, вставляет `out/manual/pending`, обновляет `last_message_at`. Чужой диалог → ошибка `not_found`.
  - `mark_read(p_conversation uuid)` — `unread = 0` только своего.
  - `campaign_stats(p_owner uuid)` → строки `(campaign_id, name, status, sent, failed, skipped, replied, unsubscribed)`; `replied` = число диалогов с хотя бы одним входящим и этим `campaign_id`. Клиент вызывает только для себя, админ — для любого.
  - `admin_summary()` → `(owner_id, email, sent_today, sent_7d, replies_7d, wa_connected, wa_total, email_ok, email_total)`; только админ.
- [ ] **Step 1:** Тесты `tests/inbox-rls.test.ts` (живая БД, как `campaigns-rls.test.ts`): клиент A видит свой диалог, B — нет (select пустой); B `send_reply` в диалог A → ошибка, сообщений не добавилось (Review Focus 5); A `send_reply('')` → ошибка; A `send_reply('Добрый день')` → строка `pending`; прямой `insert` в `conversation_messages` клиентом → отказ; `admin_summary()` клиентом → ошибка; `campaign_stats` клиентом для чужого `p_owner` → ошибка.
- [ ] **Step 2:** FAIL → миграция (`apply_migration`) → PASS; перегенерировать типы; `npm run build`.
- [ ] **Step 3:** Commit `feat: inbox schema`. **Отдельный проверяющий: да.**

### Task 2: Приём входящих (общая часть + WhatsApp)

**Files:**
- Create: `scraper/src/inbox/ingest.ts`, `scraper/src/inbox/stop.ts` (копия `isStopMessage` из `lib/stoplist.ts` с теми же `test-vectors/stop-words.json`), `scraper/test/inbound.test.ts`
- Modify: `scraper/src/server.ts` (`POST /hooks/wa-inbound`), `scraper/src/send/sender.ts` (сохранять `external_id` при `sent`), `n8n/workflows/evolution-webhook.json` (входящий `messages.upsert` дополнительно пересылается воркеру; стоп-логика из Code-узла переезжает в воркер)

**Interfaces:**
- Produces:
  - `ingestInbound(m: { ownerId: string; channel: 'whatsapp' | 'email'; accountId: string; from: string; body: string; subject?: string | null; externalId: string; at: Date; inReplyTo?: string[] }): Promise<{ conversationId: string } | { ignored: 'unknown_sender' | 'duplicate' }>`
    - находит последнее `sent` сообщение кампании этого владельца на адрес `from` (для почты сначала по `inReplyTo` ∩ `campaign_messages.external_id`); нет → `unknown_sender`;
    - создаёт/находит диалог (`unique owner+channel+address`); при создании копирует отправленное сообщение кампании как первое `out/campaign/sent`;
    - вставляет `in/received` (`on conflict (owner_id, external_id) do nothing` → `duplicate`), `unread + 1`, `last_message_at`, `last_inbound_at`;
    - если `isStopMessage(body)` — стоп-листы и `skip_stopped_messages` как в части 3, `campaign_messages.unsubscribed_at = now()` у последнего отправленного на адрес.
  - `POST /hooks/wa-inbound` с телом вебхука Evolution `messages.upsert`: по `instance` → `wa_accounts` (owner); пропуск `fromMe`, `@g.us`, `status@broadcast`; номер из `remoteJid` → E.164; текст из `conversation` | `extendedTextMessage.text` | подпись медиа; медиа без текста → `«[вложение]»`; `externalId = key.id`. Ответ 200 всегда (кроме неверного тела → 400), чтобы Evolution не слал повторы.
- [ ] **Step 1:** Падающие тесты (живая БД, фикстуры части 3): ответ от адресата кампании → диалог, первое сообщение — текст кампании, второе — входящее, `unread = 1`; незнакомый номер / группа / `fromMe` → ничего (Review Focus 1); тот же `key.id` дважды → одно сообщение (Review Focus 2); «Стоп, не пишите» → сообщение сохранено, адрес в обоих стоп-листах, `pending` → `skipped`, `unsubscribed_at` выставлен; номер клиента A, ответ адресату кампании клиента B → игнор.
- [ ] **Step 2:** FAIL → реализация → PASS; `npx tsc --noEmit`; пересобрать воркер; обновить сценарий n8n через API, выгрузить JSON без секретов.
- [ ] **Step 3:** Commit `feat: whatsapp inbound`. **Отдельный проверяющий: да.**

### Task 3: Почта: чтение IMAP

**Files:**
- Create: `scraper/src/inbox/imap.ts`, `scraper/src/inbox/quote.ts`, `scraper/test/quote.test.ts`, `scraper/test/imap.test.ts`, `n8n/workflows/inbox-ticker.json`
- Modify: `scraper/src/server.ts` (`POST /jobs/inbox-tick`, 202 / 409 если уже идёт), `scraper/src/send/email.ts` (Message-ID письма → `external_id`), `app/(app)/app/channels/email-accounts.tsx` + `email-actions.ts` (поля IMAP-сервер и порт; по умолчанию `smtp.` → `imap.`, 993)

**Interfaces:**
- Produces:
  - `stripQuote(text: string): string` — отрезает с первой строки, начинающейся с `>`, или строки вида `On … wrote:` / `… пишет:` / `-----Original Message-----` / `—\nОтписаться:`; если результат пуст — исходный текст.
  - `runInboxTick(deps?: { fetchNew?: (acc, since) => Promise<Mail[]>; onlyOwners?: string[] }): Promise<{ accounts: number; ingested: number; errors: number }>` — для каждого `email_accounts.status = 'ok'` с IMAP: письма `INBOX` с UID > `imap_last_uid` (при смене `uidvalidity` — только за последние 24 ч), по каждому `ingestInbound`, затем сохранить `imap_last_uid`, `imap_checked_at`. Ошибка входа → `imap_error` (ящик для отправки не трогается). Таймаут на ящик 60 с.
- [ ] **Step 1:** Тесты: `quote.test.ts` — gmail-цитата, «пишет:», только цитата → исходный, ответ без цитаты не меняется (Review Focus 4); `imap.test.ts` с подменённым `fetchNew`: ответ по `In-Reply-To` на наше письмо → диалог; письмо от незнакомого адреса → игнор; повторный тик → без дублей; ошибка входа → `imap_error`, остальные ящики обработаны.
- [ ] **Step 2:** FAIL → реализация → PASS; сценарий n8n `inbox-ticker` (Schedule 5 мин → `POST http://scraper:8090/jobs/inbox-tick`, таймаут 15 с), активировать, выгрузить; миграция не нужна (поля в Task 1); `npm run build`.
- [ ] **Step 3:** Commit `feat: email inbound via imap`.

### Task 4: Отправка ответов из диалогов

**Files:**
- Create: `supabase/migrations/20261127000002_reply_claim.sql`, `scraper/src/inbox/replies.ts`, `scraper/test/replies.test.ts`
- Modify: `scraper/src/send/sender.ts` (`runSendTick` в начале вызывает `sendReplies`)

**Interfaces:**
- Consumes: `sendWhatsApp`, `sendEmail`, `bump_usage` из части 3.
- Produces:
  - `claim_reply()` (SQL, `for update skip locked`): одно `pending` → `sending`, `claimed_at`, `attempts + 1`.
  - `sendReplies(deps): Promise<{ sent: number; failed: number }>` — пока есть что брать: канал диалога через его `wa_account_id` / `email_account_id`; аккаунт не `connected`/`ok` → `failed` «Номер (ящик) отключён — переподключите в разделе Каналы»; адрес в стоп-листе → `failed` «Получатель отписался»; отправка → `sent` + `external_id` + `bump_usage`; письмо — тема `Re: <тема последнего письма>`, заголовки `In-Reply-To`/`References`. Зависшие `sending` > 10 мин с `attempts >= 3` → `failed`, иначе обратно `pending`.
- [ ] **Step 1:** Тесты (живая БД, подменённая отправка): ответ уходит в ближайший тик даже ночью и в субботу; два параллельных `sendReplies` → одна отправка (Review Focus 3); отключённый номер → `failed` с текстом; адрес в стоп-листе → `failed`; письмо ответа содержит `In-Reply-To`.
- [ ] **Step 2:** FAIL → миграция + реализация → PASS; пересобрать воркер.
- [ ] **Step 3:** Commit `feat: send inbox replies`. **Отдельный проверяющий: да.**

### Task 5: Раздел «Входящие» в кабинете

**Files:**
- Create: `app/(app)/app/inbox/[id]/page.tsx`, `app/(app)/app/inbox/[id]/reply-form.tsx`, `app/(app)/app/inbox/actions.ts`, `app/(app)/app/inbox/auto-refresh.tsx`
- Modify: `app/(app)/app/inbox/page.tsx`, `app/(app)/app/_components/*` (счётчик непрочитанных в меню)

**Interfaces:**
- Consumes: `send_reply`, `mark_read` (Task 1).
- Produces:
  - Список: диалоги по `last_message_at desc`, у каждого название лида, канал (значок WA / почта), начало последнего сообщения, время, жирным и с числом — непрочитанные; фильтр «Все / Непрочитанные / WhatsApp / Почта»; пустое состояние «Пока никто не ответил на рассылки».
  - Диалог: шапка (название, телефон/почта, кампания, ссылка на лида), сообщения пузырями (входящие слева, исходящие справа, статус: «отправляется», «отправлено», «ошибка: …»), форма ответа (Ctrl+Enter — отправить), при открытии `mark_read`. Чужой или несуществующий id → `notFound()`.
  - `replyAction(conversationId: string, body: string): Promise<{ ok: true } | { error: string }>` — `requireAccess()`, валидация zod 1–4000, `send_reply`.
  - Обновление каждые 15 с (`router.refresh()`), пока вкладка видима.
- [ ] **Step 1:** Тест `tests/inbox-actions.test.ts`: пустой текст → ошибка; текст 4001 символ → ошибка; к Review Focus 5 — уже в Task 1.
- [ ] **Step 2:** FAIL → реализация → PASS; `npm run build`; проверка в браузере на localhost (тестовый клиент с диалогом из фикстур): список, открытие, отправка, мобильная ширина 375px.
- [ ] **Step 3:** Commit `feat: inbox section`.

### Task 6: Статистика и сводка в админке

**Files:**
- Modify: `app/(app)/app/stats/page.tsx`, `app/(app)/admin/page.tsx`

**Interfaces:**
- Consumes: `campaign_stats`, `admin_summary` (Task 1), `usage_daily`, `wa_accounts`, `email_accounts`.
- Produces:
  - «Статистика»: итог за 7 и 30 дней (отправлено, ошибки, ответы, % ответов = ответы / отправлено, отписки); таблица по кампаниям из `campaign_stats`; карточки номеров и ящиков: отправлено сегодня / лимит сегодня (с прогревом, функция из части 3), статус по-русски, для ящика — «почта читается» или `imap_error`.
  - Админка: таблица `admin_summary()` по клиентам.
  - Деление на ноль → «—».
- [ ] **Step 1:** Тест `tests/stats.test.ts` (живая БД): кампания 4 отправлено, 1 ошибка, 2 ответивших, 1 отписка → `campaign_stats` даёт эти числа.
- [ ] **Step 2:** FAIL → реализация → PASS; `npm run build`; проверка в браузере.
- [ ] **Step 3:** Commit `feat: stats and admin summary`.

### Task 7: Сквозная проверка, документация, деплой

- [ ] **Step 1:** Расширить `scraper/scripts/e2e-email.ts`: после отправки ответить на письмо через Ethereal SMTP с ящика-получателя (тот же аккаунт Ethereal), дождаться `inbox-tick` → диалог с ответом; отправить ответ из диалога через `send_reply` → `sent`.
- [ ] **Step 2:** WhatsApp — только если подключён тестовый номер Алишера; иначе отметить «проверено на подменённом вебхуке».
- [ ] **Step 3:** `CLAUDE.md` раздел «Входящие и статистика» по-русски для непрограммиста; `docker/README.md` (пять сценариев n8n). `npm run build`, commit `docs: inbox`, push, Vercel Ready.
- [ ] **Step 4:** Финальная проверка части (отдельный проверяющий на самой сильной модели) и одна волна исправлений.

# Авторассылка — Часть 1: Основа (кабинет, админка, Docker, подключение WhatsApp)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Клиент входит в кабинет, админ (Алишер) создаёт клиентов и тарифы, а клиент подключает свой WhatsApp по QR-коду через Evolution API, которым управляет n8n на ноутбуке.

**Architecture:** Next.js-кабинет на Vercel пишет только в Supabase. n8n в Docker на ноутбуке раз в 30 секунд сам забирает задания из Supabase (pull-модель) и общается с Evolution API в той же Docker-сети. Evolution шлёт вебхуки в n8n, n8n обновляет Supabase, кабинет опрашивает Supabase.

**Tech Stack:** Next.js 15 (App Router, TypeScript), Tailwind + shadcn/ui, @supabase/ssr, zod, vitest; Supabase (Postgres, Auth, RLS); Docker Compose: n8n, evolution-api v2, postgres 16, redis 7.

**Spec:** `docs/superpowers/specs/2026-11-24-autorassylka-design.md`

## Дорожная карта (отдельные планы, пишутся по очереди)

1. **Часть 1 — Основа** (этот план).
2. Часть 2 — Сборщик: Google Карты, 2ГИС, дополнение из Instagram, справочник `businesses`, `searches`, `leads`, фильтры, CSV.
3. Часть 3 — Почта клиента (SMTP/IMAP), кампании, шаблоны с вариантами, очередь отправки в n8n, лимиты, прогрев, стоп-листы.
4. Часть 4 — Входящие и статистика.
5. Часть 5 — Переезд на VPS (после «да» Алишера на покупку), автозапуск, бэкапы.

## Global Constraints

- Все тексты интерфейса на русском. Светлая тема, аккуратный SaaS-вид.
- Никаких вызовов ИИ и платных API в рантайме.
- `service_role`-ключ только на сервере (server actions, route handlers) и в `.env` n8n; никогда не попадает в клиентский бандл.
- `.env*` в `.gitignore`; ключи в `.env.local`, в Vercel (все окружения) и в `C:\Users\User\.secrets\keys.env`. В git не коммитятся.
- Любое изменение БД — только файлом в `supabase/migrations/`, RLS на каждой таблице.
- Публичной регистрации нет: аккаунты создаёт только админ.
- Роли: `admin` | `client`. Клиент видит только свои строки, админ — все.
- Кабинет никогда не обращается к ноутбуку/VPS напрямую, только к Supabase.
- Платные действия (VPS, домен, платный план Supabase) — только после «да» Алишера.

## Review Focus

1. **Клиент открывает чужие данные, подставив id в URL или запрос** → должен получить пусто/404. Тест: `tests/rls.test.ts` (Task 2).
2. **Доступ клиента истёк (`access_until` в прошлом) или он заблокирован** → вход в кабинет показывает экран «Доступ закончился», действия недоступны. Тест: `tests/access.test.ts` (Task 3).
3. **QR-код протух (Evolution обновляет его каждые ~40 с), клиент не успел отсканировать** → в кабинете появляется новый QR без перезагрузки; через 5 минут без скана статус `failed` и кнопка «Попробовать снова». Проверка: Task 7, шаг ручной проверки.
4. **Клиент превышает лимит номеров по тарифу (`max_wa_accounts`)** → кнопка «Подключить» неактивна, сервер отклоняет вставку. Тест: `tests/wa-accounts.test.ts` (Task 7).
5. **Ноутбук/n8n выключен, клиент нажал «Подключить»** → строка висит в `pending`, кабинет пишет «Сервер подключения недоступен, попробуйте позже» через 2 минуты, а не крутит загрузку вечно. Проверка: Task 7.

---

### Task 1: Каркас проекта и репозиторий

**Files:**
- Create: `C:\Users\User\Desktop\autorassylka\` — Next.js-приложение в корне (`app/`, `lib/`, `components/`), `vitest.config.ts`, `.gitignore`, `.env.example`, `CLAUDE.md`
- Test: `tests/smoke.test.ts`

**Interfaces:**
- Produces: `npm run build`, `npm test` (vitest run), алиас `@/` → корень.

- [ ] **Step 1:** `npx create-next-app@latest . --ts --tailwind --app --eslint --no-src-dir --import-alias "@/*"` в папке проекта (папка `docs/` уже есть — сохранить). Установить `@supabase/supabase-js @supabase/ssr zod`, dev: `vitest @vitejs/plugin-react dotenv`. `npx shadcn@latest init` (стиль new-york, базовый цвет neutral), добавить компоненты `button input label card table badge dialog select sonner`.
- [ ] **Step 2:** Тест `tests/smoke.test.ts`: `expect(1 + 1).toBe(2)`. Скрипт `"test": "vitest run"`. Run: `npm test` → PASS.
- [ ] **Step 3:** `.gitignore` содержит `.env*` кроме `.env.example`, `docker/data/`. `CLAUDE.md` — 10–15 строк: что за проект, ссылки на spec/plans, стек, правило pull-модели и service_role.
- [ ] **Step 4:** `npm run build` → успешно.
- [ ] **Step 5:** `git init`, `gh repo create autorassylka --private --source . --push` (аккаунт проверить `gh auth status`). Commit: `chore: scaffold next.js app`.

### Task 2: Supabase-проект и схема профилей/тарифов

**Files:**
- Create: `supabase/migrations/20261124000001_profiles.sql`, `lib/supabase/types.ts` (сгенерированные), `tests/rls.test.ts`, `tests/helpers/supabase.ts`

**Interfaces:**
- Produces:
  - таблица `public.profiles`: `id uuid pk references auth.users on delete cascade`, `email text not null`, `full_name text`, `role text not null default 'client' check (role in ('admin','client'))`, `tariff_name text not null default 'base'`, `max_leads_month int not null default 1000`, `max_messages_day int not null default 100`, `max_wa_accounts int not null default 1`, `max_email_accounts int not null default 1`, `access_until timestamptz`, `is_blocked boolean not null default false`, `created_at timestamptz not null default now()`.
  - функция `public.is_admin() returns boolean` (security definer, `stable`): есть ли у `auth.uid()` профиль с `role='admin'`.
  - функция `public.has_access() returns boolean`: профиль не заблокирован и (`access_until` is null или > now()), либо is_admin().
  - триггер `on_auth_user_created` → вставляет строку в `profiles` с `email` из `auth.users`.
  - helper `tests/helpers/supabase.ts`: `createTestUser(role: 'admin'|'client'): Promise<{ id: string; client: SupabaseClient }>` и `deleteTestUser(id: string)` (через service_role из `.env.local`).

- [ ] **Step 1:** Supabase: через MCP посмотреть организацию; если есть свободный бесплатный слот — создать проект `autorassylka` (регион Frankfurt). Если слота нет — стоп, спросить Алишера (платно). Ключи URL/anon/service_role → `.env.local`, сейф, Vercel позже (Task 8).
- [ ] **Step 2: Написать падающий тест `tests/rls.test.ts`:**
  - `client A не видит профиль client B`: `A.from('profiles').select().eq('id', B.id)` → `data` пустой массив.
  - `client не может поднять себе role/лимиты`: `A.from('profiles').update({ role: 'admin', max_wa_accounts: 99 }).eq('id', A.id)` → после повторного чтения service_role-ом `role === 'client'` и `max_wa_accounts === 1`.
  - `admin видит всех`: `admin.from('profiles').select()` содержит A и B.
- [ ] **Step 3:** Run `npm test -- rls` → FAIL (таблицы нет).
- [ ] **Step 4:** Миграция: таблица, функции, триггер, RLS: `select` — `id = auth.uid() or is_admin()`; `update` — только `is_admin()`; `insert/delete` — никому (только триггер и service_role). Применить через MCP `apply_migration`.
- [ ] **Step 5:** Run `npm test -- rls` → PASS. Сгенерировать типы в `lib/supabase/types.ts`.
- [ ] **Step 6:** Создать аккаунт админа на личный Gmail Алишера через `auth.admin.createUser`, пароль сгенерировать и положить в сейф как `AUTORASSYLKA_ADMIN_PASSWORD` (в чат не выводить). Роль `admin` выставить разовым `update profiles set role='admin'` через MCP `execute_sql` (это данные, а не схема, поэтому не миграцией; личный email в git не попадает) и записать факт в CLAUDE.md.
- [ ] **Step 7:** Commit: `feat: profiles schema with rls`.

### Task 3: Вход и защита страниц

**Files:**
- Create: `lib/supabase/server.ts`, `lib/supabase/browser.ts`, `lib/supabase/admin.ts` (service_role, с `import 'server-only'`), `middleware.ts`, `app/login/page.tsx`, `app/login/actions.ts`, `app/(app)/layout.tsx`, `app/(app)/no-access/page.tsx`, `lib/access.ts`, `tests/access.test.ts`

**Interfaces:**
- Produces:
  - `createServerClient(): SupabaseClient<Database>` (`lib/supabase/server.ts`), `createBrowserClient()` (`lib/supabase/browser.ts`), `createAdminClient()` (`lib/supabase/admin.ts`).
  - `accessState(p: Pick<Profile,'role'|'is_blocked'|'access_until'>, now: Date): 'ok' | 'blocked' | 'expired'` (`lib/access.ts`).
  - `getCurrentProfile(): Promise<Profile | null>` (`lib/access.ts`, серверная).
  - Маршруты: `/login`, `/app` (кабинет клиента), `/admin` (только admin), `/no-access`.

- [ ] **Step 1: Падающий тест `tests/access.test.ts`:**
  - `accessState({role:'client',is_blocked:false,access_until:null}, now)` → `'ok'`
  - `access_until` вчера → `'expired'`; завтра → `'ok'`
  - `is_blocked:true` → `'blocked'` (даже с будущим access_until)
  - `role:'admin'`, `is_blocked:false`, `access_until` вчера → `'ok'`
- [ ] **Step 2:** `npm test -- access` → FAIL.
- [ ] **Step 3:** Реализовать `accessState` и клиенты Supabase.
- [ ] **Step 4:** `npm test -- access` → PASS.
- [ ] **Step 5:** `middleware.ts`: без сессии → `/login`; `/admin/*` для не-admin → `/app`; в `app/(app)/layout.tsx` — `accessState !== 'ok'` → `redirect('/no-access')`. Страница `/login`: email + пароль, ошибка «Неверный email или пароль», без ссылки на регистрацию. `/no-access`: «Доступ закончился или приостановлен. Напишите администратору.» + кнопка «Выйти».
- [ ] **Step 6:** `npm run build` → успешно. Ручная проверка в preview: вход админом → `/admin`, неверный пароль → ошибка.
- [ ] **Step 7:** Commit: `feat: auth and access gate`.

### Task 4: Админка — клиенты и тарифы

**Files:**
- Create: `app/admin/page.tsx` (список), `app/admin/clients/new/page.tsx`, `app/admin/clients/[id]/page.tsx`, `app/admin/actions.ts`, `lib/validation/client.ts`, `tests/client-validation.test.ts`

**Interfaces:**
- Consumes: `createAdminClient()`, `getCurrentProfile()`.
- Produces:
  - `clientSchema` (zod) в `lib/validation/client.ts`: `email` (email), `full_name` (1–100), `tariff_name` (1–50), `max_leads_month` int 0–100000, `max_messages_day` int 0–10000, `max_wa_accounts` int 0–50, `max_email_accounts` int 0–50, `access_until` ISO-дата или null.
  - server actions: `createClient(input): Promise<{ ok: true; tempPassword: string } | { ok: false; error: string }>`, `updateClient(id: string, input)`, `setBlocked(id: string, blocked: boolean)`. Каждая сначала проверяет `is_admin` текущего пользователя.

- [ ] **Step 1: Падающий тест `tests/client-validation.test.ts`:** валидный объект проходит; `max_wa_accounts: 51` → ошибка; `email: 'abc'` → ошибка; `access_until: null` проходит.
- [ ] **Step 2:** FAIL → реализовать схему → PASS.
- [ ] **Step 3:** `createClient`: `auth.admin.createUser({ email, password: temp, email_confirm: true })`, затем update профиля полями тарифа. Временный пароль — 12 символов (буквы+цифры), показывается админу один раз в диалоге с кнопкой «Скопировать».
- [ ] **Step 4:** Список клиентов: таблица (имя, email, тариф, доступ до, статус-бейдж «Активен / Истёк / Заблокирован»), кнопка «Новый клиент». Карточка клиента: форма тарифа, кнопка «Заблокировать/Разблокировать».
- [ ] **Step 5:** `npm run build` → OK. Ручная проверка: создать тестового клиента, войти им в другом окне → видит `/app`; заблокировать → `/no-access`. Удалить тестового клиента после проверки.
- [ ] **Step 6:** Commit: `feat: admin clients management`.

### Task 5: Оболочка кабинета клиента

**Files:**
- Create: `app/(app)/app/layout.tsx` (боковое меню), `app/(app)/app/page.tsx` (Главная), заглушки `app/(app)/app/{searches,leads,channels,campaigns,inbox,stats}/page.tsx`

**Interfaces:**
- Produces: маршруты `/app/channels` (наполняется в Task 7), остальные — заглушки «Скоро» до следующих частей.

- [ ] **Step 1:** Меню: Поиски, Лиды, Каналы, Кампании, Входящие, Статистика; внизу — имя клиента, тариф, «Выйти». На мобильном меню сворачивается в выпадающее (кнопка ≥ 44px).
- [ ] **Step 2:** Главная: карточка тарифа (лимиты из профиля, «доступ до»).
- [ ] **Step 3:** `npm run build` → OK; проверка в preview на 375px и десктопе.
- [ ] **Step 4:** Commit: `feat: client cabinet shell`.

### Task 6: Docker-инфраструктура на ноутбуке

**Files:**
- Create: `docker/docker-compose.yml`, `docker/.env.example`, `docker/README.md`

**Interfaces:**
- Produces: сервисы в сети `rassylka`: `n8n` (порт 5678, хост `http://n8n:5678` внутри сети), `evolution` (порт 8080, `http://evolution:8080`), `evo-postgres`, `evo-redis`. Переменные: `EVOLUTION_API_KEY`, `N8N_ENCRYPTION_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GENERIC_TIMEZONE=Asia/Bishkek`.

- [ ] **Step 1:** Docker Desktop не установлен. Спросить Алишера разрешение на скачивание установщика Docker Desktop с docker.com (≈600 МБ, нужен WSL2 и перезагрузка); установку он подтверждает в окне Windows сам.
- [ ] **Step 2:** `docker-compose.yml`: образы `n8nio/n8n:latest` (том `./data/n8n`), `evoapicloud/evolution-api:latest` (с `DATABASE_PROVIDER=postgresql`, `CACHE_REDIS_ENABLED=true`, `AUTHENTICATION_API_KEY=${EVOLUTION_API_KEY}`, `WEBHOOK_GLOBAL_ENABLED=true`, `WEBHOOK_GLOBAL_URL=http://n8n:5678/webhook/evolution`, `WEBHOOK_EVENTS_QRCODE_UPDATED=true`, `WEBHOOK_EVENTS_CONNECTION_UPDATE=true`), `postgres:16`, `redis:7`. `restart: unless-stopped` у всех. Значения ключей сгенерировать, положить в `docker/.env` и сейф.
- [ ] **Step 3:** `docker compose up -d` → все 4 контейнера `running` (`docker compose ps`). `curl http://localhost:8080` с заголовком `apikey` → JSON с версией Evolution. `http://localhost:5678` открывается; создать владельца n8n (пароль в сейф).
- [ ] **Step 4:** В n8n создать credential Supabase (service_role) и credential Header Auth для Evolution.
- [ ] **Step 5:** Commit: `chore: docker stack for n8n and evolution`.

### Task 7: Подключение WhatsApp по QR-коду

**Files:**
- Create: `supabase/migrations/20261124000002_wa_accounts.sql`, `app/(app)/app/channels/page.tsx`, `app/(app)/app/channels/wa-connect.tsx` (client component), `app/(app)/app/channels/actions.ts`, `n8n/workflows/wa-connect.json`, `n8n/workflows/evolution-webhook.json`, `tests/wa-accounts.test.ts`

**Interfaces:**
- Consumes: `profiles.max_wa_accounts`, `has_access()`, `is_admin()`.
- Produces:
  - таблица `public.wa_accounts`: `id uuid pk default gen_random_uuid()`, `owner_id uuid not null references profiles on delete cascade`, `label text`, `instance_name text unique` (= `'c_' || replace(id::text,'-','')`, заполняется n8n), `phone text`, `status text not null default 'pending' check (status in ('pending','qr','connected','disconnected','failed','banned'))`, `qr_base64 text`, `qr_updated_at timestamptz`, `daily_limit int not null default 50`, `created_at timestamptz default now()`, `connected_at timestamptz`, `last_error text`, `delete_requested boolean not null default false`.
  - функция `public.wa_slots_left() returns int` (security definer, stable): `max_wa_accounts` текущего пользователя минус число его строк со статусом не `failed`.
  - RLS: select — `owner_id = auth.uid() or is_admin()`; insert — `owner_id = auth.uid() and has_access() and wa_slots_left() > 0`; update и delete клиенту запрещены напрямую — server actions `retryWaConnect`/`removeWaAccount` проверяют владельца и меняют строку через `createAdminClient()`; всё остальное меняет n8n (service_role). `daily_limit` клиент менять не может.
  - server actions: `requestWaConnect(label: string)`, `retryWaConnect(id: string)` (ставит `status='pending'`, чистит qr), `removeWaAccount(id: string)` (ставит `status='disconnected'` + флаг `delete_requested boolean default false` = true; n8n удаляет инстанс в Evolution и строку).
  - n8n `wa-connect`: Schedule каждые 30 с → выбрать `status='pending'` → `POST /instance/create` (`instanceName`, `qrcode: true`, `integration: 'WHATSAPP-BAILEYS'`) → записать `instance_name`, `qr_base64`, `status='qr'`, `qr_updated_at`. Ещё ветки: `delete_requested=true` → `DELETE /instance/delete/{name}` → удалить строку; `status='qr'` и `created_at` старше 5 минут → `status='failed'`, `last_error='QR не отсканирован за 5 минут'`, удалить инстанс.
  - n8n `evolution-webhook` (`POST /webhook/evolution`): `qrcode.updated` → обновить `qr_base64`, `qr_updated_at`; `connection.update` со `state='open'` → `status='connected'`, `phone` (из `wuid`), `connected_at`, очистить `qr_base64`; `state='close'` → `status='disconnected'`.

- [ ] **Step 1: Падающий тест `tests/wa-accounts.test.ts`:**
  - клиент с `max_wa_accounts=1` вставляет 1 строку → ок; вторую → ошибка RLS.
  - клиент B не видит строку клиента A.
  - клиент не может `update({ status: 'connected', daily_limit: 500 })` своей строки → после чтения service_role значения не изменились.
  - клиент не может `delete` свою строку напрямую (строка остаётся).
  - после удаления строки service_role-ом клиент может вставить новую (слот освобождается); строка со `status='failed'` слот не занимает.
  - клиент с истёкшим `access_until` не может вставить строку.
- [ ] **Step 2:** FAIL → миграция через MCP → PASS. Обновить типы.
- [ ] **Step 3:** Страница «Каналы → WhatsApp»: список номеров (бейджи статуса: Ожидание / Сканируйте QR / Подключён / Отключён / Ошибка), кнопка «Подключить номер» (неактивна, если лимит тарифа исчерпан, с подписью «Лимит номеров по тарифу: N»). Диалог подключения: опрос строки каждые 3 с, показывает QR (`<img src="data:image/png;base64,...">` — учесть, что Evolution уже отдаёт `data:`-префикс), инструкцию «WhatsApp → Связанные устройства → Привязать устройство», закрывается сам при `connected`. Если `pending` дольше 2 минут — текст «Сервер подключения недоступен, попробуйте позже». Предупреждение под списком: «Холодные рассылки могут привести к блокировке номера. Используйте отдельный номер».
- [ ] **Step 4:** Собрать оба n8n-сценария, активировать, экспортировать JSON в `n8n/workflows/` (без credential-секретов).
- [ ] **Step 5: Ручная проверка end-to-end:** клиентом нажать «Подключить» → QR появился ≤ 40 с → отсканировать тестовым номером Алишера (попросить Алишера) → статус «Подключён», номер отображается. Подождать 1 минуту — QR обновляется, если не сканировать. Остановить n8n (`docker compose stop n8n`) → подключить → через 2 минуты сообщение «Сервер подключения недоступен». Удалить номер → строка и инстанс исчезают.
- [ ] **Step 6:** Commit: `feat: whatsapp connect via qr`.

### Task 8: Деплой кабинета на Vercel

**Files:**
- Modify: `CLAUDE.md` (ссылка на сайт, где ключи)

- [ ] **Step 1:** Через Vercel MCP/CLI создать проект `autorassylka` из GitHub-репо, добавить `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` во все окружения.
- [ ] **Step 2:** Деплой, `vercel ls` → Ready. Открыть сайт: вход админом работает, создание клиента работает, подключение WhatsApp с боевого сайта даёт QR (n8n на ноутбуке запущен).
- [ ] **Step 3:** В Supabase Auth → URL Configuration: Site URL = адрес Vercel.
- [ ] **Step 4:** Commit + push: `chore: vercel deploy`. Прислать Алишеру ссылку.

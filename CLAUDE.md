# Авторассылка

Сервис холодных рассылок (SaaS): кабинет на Next.js + Supabase, позже воркер на n8n.

## Документы
- Дизайн (spec): `docs/superpowers/specs/2026-11-24-autorassylka-design.md`
- План части 1 (фундамент): `docs/superpowers/plans/2026-11-24-part1-foundation.md`

## Стек
- Next.js (App Router, TypeScript, без `src/`), Tailwind, shadcn/ui (radix-vega, neutral)
- Supabase (`@supabase/supabase-js`, `@supabase/ssr`), валидация — `zod`
- Тесты: vitest (`npm test`), сборка: `npm run build`. Алиас `@/` = корень проекта.

## Правила
- Pull-модель: n8n сам забирает задачи из Supabase, кабинет никому не отправляет вызовы.
- `SUPABASE_SERVICE_ROLE_KEY` — только на сервере, никогда во фронтенде и не в `NEXT_PUBLIC_*`.
- Файлы `.env*` не коммитим (кроме `.env.example`). Любые изменения базы — через миграции в `supabase/migrations/`.
- Для таблиц сразу включаем RLS и пишем политики.

## База данных (Supabase)
- Проект Supabase: ref `nskhvtbgljesxlctgjiv`. Миграции — в `supabase/migrations/`, типы — `lib/supabase/types.ts` (генерируются `supabase gen types`).
- Роль `admin` у первого аккаунта выставлена разовым SQL `update public.profiles set role='admin'` (это данные, не миграция). Логин и пароль админа лежат в сейфе (`AUTORASSYLKA_ADMIN_EMAIL`, `AUTORASSYLKA_ADMIN_PASSWORD`).
- Клиент не может менять свой профиль (role/лимиты): `update` разрешён только админу, `insert/delete` — только триггеру и service_role.
- Каждый server action и route handler обязан первой строкой вызывать `requireAccess()` (`lib/access.ts`); для админских — `requireAccess({ admin: true })`.

## Деплой
- Боевой сайт (Vercel, проект `autorassylka`): https://autorassylka.vercel.app — репо подключено к Vercel, пуш в main деплоит сам.
- Переменные на Vercel (production/preview/development): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Значения — в `.env.local` (не в git) и в Vercel; токены (`VERCEL_TOKEN`, `AUTORASSYLKA_SUPABASE_ACCESS_TOKEN`) — в сейфе `~/.secrets/keys.env`.
- Supabase Auth: Site URL = адрес Vercel, в allow-list ещё `http://localhost:3200/**`.
- n8n и Evolution работают в Docker на ноутбуке и на Vercel не деплоятся. Образ n8n закреплён на версии 2.49.5.

## Тесты и боевая база
- Тесты (`npm test`) работают с БОЕВЫМ проектом Supabase и создают тестовых пользователей с email `...@example.com`.
- Если прогон прервали (Ctrl+C, сбой), в базе могут остаться тестовые пользователи. Убрать: `npm run test:cleanup` (удаляет всех `@example.com` вместе с их WhatsApp-аккаунтами, печатает только числа).

## Сборщик (папка `scraper/`)
- Отдельный сервис в Docker (Node 22 + TypeScript через tsx + Playwright): собирает компании с 2ГИС и Google Карт и пишет в Supabase. Порт `127.0.0.1:8090`, проверка: `GET /health` → `{"ok":true}`.
- Это отдельный npm-пакет со своими `package.json` и тестами; в сборку Next.js не входит (исключён из `tsconfig`/eslint корня).
- Тесты сборщика: `cd scraper && npm install && npm test` (корневой `npm test` их не запускает).
- Версия `playwright` в `scraper/package.json` и тег образа в `scraper/Dockerfile` (`mcr.microsoft.com/playwright:v<версия>-noble`) должны совпадать; менять только вместе.
- Логика без браузера: `normalize.ts` (телефоны, домены, Instagram, названия), `merge.ts` (слияние дублей), `filters.ts` (фильтры поиска), `limiter.ts` (ограничитель параллельности).

### Как работает сборщик (в двух словах)
1. Клиент в кабинете создаёт поиск (ниша, город, источники, лимит) — строка в таблице `searches` со статусом `queued`.
2. n8n (сценарий `search-runner`) каждые 30 секунд смотрит очередь и отдаёт поиск сборщику (`scraper`) — тот работает в фоне.
3. Сборщик ходит на 2ГИС / Google Карты, склеивает дубли, пишет компании в `businesses` и лиды клиента в `leads`; статус меняется `queued` → `running` → `done` (или `failed`). Повторный такой же поиск берётся из кэша `search_cache` и готов за секунды.
4. Клиент видит лиды в кабинете и может скачать CSV.

### Логи и поломки
- Журнал сборщика: `cd docker; docker compose logs scraper` (добавь `--tail 100` или `-f`). Журнал n8n: `docker compose logs n8n`.
- Ошибка «не удалось разобрать выдачу» в поиске — значит 2ГИС или Google поменяли вёрстку сайта и сборщик перестал понимать страницу. Сам не починится: скажи Claude, он обновит разбор.
- Реалистичное время: 2ГИС ~7 секунд на карточку, Google ~4 секунды на место, плюс обогащение сайтов. Поиск на 30 лидов занимает примерно 15–25 минут; повтор того же запроса из кэша — секунды.
- Поиски идут по одному, для всех клиентов сразу (функция `claim_next_search` в базе берёт следующий, только если ничего не running). Остальные ждут в очереди — в кабинете видно «В очереди».
- 2ГИС работает только в 6 городах (Бишкек, Ош, Алматы, Астана, Шымкент, Караганда); для остальных — только Google Карты.
- Статусы поиска: `queued` (в очереди) → `running` (идёт сбор) → `done` / `failed` / `cancelled` (клиент отменил; уже найденные лиды остаются).
- Максимум лидов в одном поиске — 200. Если нашлось меньше, в примечании поиска написано, сколько мест нашлось, сколько новых для клиента и сколько подошло по фильтрам.
- Зависший поиск: сборщик пишет «пульс» (`heartbeat_at`) каждые ~30 секунд. Если пульса нет 10 минут, n8n сам переводит поиск в `failed` («Сбор прерван: сборщик перезапускался»); при старте сборщика все `running` тоже помечаются прерванными. Что делать: проверь `docker compose ps` и `docker compose logs scraper --tail 100`, при необходимости `docker compose restart scraper`, затем клиент повторяет поиск кнопкой в кабинете.
- Маршруты `/debug/*` выключены; для отладки включи `DEBUG_ROUTES=1` в `docker/.env`.
- Ноутбук и Docker Desktop должны быть включены, иначе поиски стоят в очереди (`queued`). После перезагрузки контейнеры поднимаются сами.
- Instagram выключен до получения сессии (нужен cookie `sessionid` служебного аккаунта, см. `docker/README.md`).

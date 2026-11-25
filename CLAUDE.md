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

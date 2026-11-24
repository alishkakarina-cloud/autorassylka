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

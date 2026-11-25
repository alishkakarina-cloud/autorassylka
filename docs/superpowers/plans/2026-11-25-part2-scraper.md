# Авторассылка — Часть 2: Сборщик базы (Google Карты, 2ГИС, Instagram)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Клиент в кабинете создаёт «Поиск» (ниша, страна, город, источники, критерии, лимит). Сборщик на ноутбуке находит бизнесы в 2ГИС и Google Картах, дополняет их email с сайта и данными Instagram, убирает дубли, применяет фильтры и складывает лидов клиенту. Клиент видит лидов, фильтрует и выгружает CSV.

**Architecture:** Новый Docker-сервис `scraper` (Node 22 + TypeScript + Playwright) содержит всю логику сбора, нормализации, дедупликации и записи в Supabase. Она тестируема обычными тестами. n8n остаётся «диспетчером»: раз в 30 с атомарно забирает поиск из очереди, вызывает `scraper` и закрывает поиск. Кабинет, как и раньше, пишет и читает только Supabase (pull-модель). Общий справочник `businesses` переиспользуется между клиентами, а свежие (до 30 дней) результаты той же ниши и города берутся из `search_cache` без нового сбора.

**Tech Stack:** Next.js 16 (как в части 1), Supabase; scraper: Node 22, TypeScript (запуск через `tsx`), `fastify`, `playwright` (образ `mcr.microsoft.com/playwright:v1.x-noble`), `libphonenumber-js`, `@supabase/supabase-js`, `vitest`; n8n 2.49.5 (Code-узлы, как в части 1).

**Spec:** `docs/superpowers/specs/2026-11-24-autorassylka-design.md` (разделы 5.1, 6, 7а)

## Global Constraints

- Всё из Global Constraints части 1 остаётся в силе: интерфейс на русском, `service_role` только на сервере, в `scraper` и n8n; изменения БД только миграциями; RLS на каждой таблице; каждый server action и route handler начинается с `await requireAccess(...)`; секреты только в `.env.local`, `docker/.env` и сейфе.
- Без прокси, без платных API, без ИИ. Сбор медленный и вежливый: случайные паузы 1,5–4 с между действиями в браузере, не больше 2 браузерных страниц одновременно на весь сервис.
- Instagram только дополняет найденных (по ссылке на профиль из карточки или сайта). Самостоятельного поиска по хэштегам нет. Если сессия Instagram не задана или заблокирована, сбор идёт без Instagram, в админке и в логе появляется предупреждение.
- Страны: KG и KZ (2ГИС + Google), любая другая (только Google). Телефоны хранятся в E.164, «мобильный» определяется через `libphonenumber-js`.
- Общий справочник обновляется, если запись старше 30 дней. В лимит тарифа (`max_leads_month`) идут лиды, добавленные клиенту за текущий календарный месяц (UTC), даже если они взяты из справочника.
- Лимит одного поиска — `max_leads` от 1 до 1000.
- `scraper` слушает только внутри Docker-сети и на `127.0.0.1:8090` для отладки.
- VPS не используется: всё работает на ноутбуке (решение Алишера от 25.11).

## Review Focus

1. **Источник поменял вёрстку или ответ → сборщик ничего не находит** → поиск завершается со статусом `failed` и понятной ошибкой («2ГИС: не удалось разобрать выдачу»), а не висит в `running` и не пишет «готово, 0 лидов». Тест: `scraper/test/runner.test.ts` (Task 6), источник бросает ошибку разбора.
2. **Один и тот же бизнес в 2ГИС и Google с телефоном в разном формате** (`0555 123 456`, `+996555123456`, `996 555 12-34-56`) → одна запись в `businesses` с двумя источниками. Тест: `scraper/test/merge.test.ts` (Task 2).
3. **Клиент упёрся в месячный лимит посреди поиска** → добавлено ровно столько, сколько осталось, поиск `done` с пометкой «Достигнут месячный лимит лидов». Тест: `scraper/test/runner.test.ts` (Task 6).
4. **Клиент отменил поиск во время сбора** → сбор останавливается в пределах одной карточки, уже найденные лиды остаются, статус `cancelled`. Тест: `scraper/test/runner.test.ts` (Task 6).
5. **Ноутбук или Docker выключен, поиск в очереди** → в кабинете у поиска «В очереди» и подсказка «Сборщик сейчас недоступен» через 2 минуты. После включения поиск подхватывается, а зависший `running` старше 60 минут переводится в `failed`. Тест: `tests/search-helpers.test.ts` (Task 8), плюс проверка в Task 7.

---

### Task 1: Схема: справочник, поиски, лиды, кэш

**Files:**
- Create: `supabase/migrations/20261125000001_scraper_schema.sql`, `tests/searches-rls.test.ts`
- Modify: `lib/supabase/types.ts` (перегенерировать), `scripts/cleanup-test-users.mjs` (без изменений, если каскады работают)

**Interfaces:**
- Produces:
  - `public.businesses`: `id uuid pk default gen_random_uuid()`, `name text not null`, `category text`, `address text`, `city text`, `country text not null` (ISO2), `lat double precision`, `lng double precision`, `phone text` (E.164), `phone_is_mobile boolean not null default false`, `email text`, `website text`, `website_domain text`, `instagram text` (username без @), `instagram_followers int`, `rating numeric(2,1)`, `reviews_count int`, `sources text[] not null default '{}'` (из `'google'`, `'2gis'`, `'instagram'`, `'website'`), `google_place_id text unique`, `dgis_id text unique`, `source_urls jsonb not null default '{}'`, `scraped_at timestamptz not null default now()`, `enriched_at timestamptz`. Индексы: `(country, city)`, `phone`, `website_domain`.
  - `public.searches`: `id uuid pk`, `owner_id uuid not null references profiles on delete cascade`, `niche text not null` (2–100), `country text not null` (2 буквы), `city text not null` (1–100), `sources text[] not null` (подмножество `{google,2gis,instagram}`, не пустое, хотя бы один из google/2gis), `filters jsonb not null default '{}'`, `max_leads int not null check (between 1 and 1000)`, `status text not null default 'queued' check (status in ('queued','running','done','failed','cancelled'))`, `cancel_requested boolean not null default false`, `found_count int not null default 0`, `added_count int not null default 0`, `note text`, `error text`, `created_at timestamptz default now()`, `started_at timestamptz`, `finished_at timestamptz`, `claimed_at timestamptz`.
  - `public.leads`: `id uuid pk`, `owner_id uuid not null references profiles on delete cascade`, `business_id uuid not null references businesses on delete cascade`, `search_id uuid references searches on delete set null`, `status text not null default 'new'`, `notes text`, `created_at timestamptz default now()`, `unique(owner_id, business_id)`.
  - `public.search_cache`: `id uuid pk`, `country text`, `city_norm text`, `niche_norm text`, `source text`, `business_ids uuid[] not null`, `scraped_at timestamptz not null default now()`, `unique(country, city_norm, niche_norm, source)`.
  - view `public.my_leads` (`with (security_invoker = true)`): колонки: `lead_id, owner_id, search_id, lead_status, notes, created_at, business_id, name, category, address, city, country, phone, phone_is_mobile, email, website, instagram, instagram_followers, rating, reviews_count, sources`.
  - функция `public.lead_quota_left(p_owner uuid) returns int` (security definer, stable, `set search_path = public`): `max_leads_month` − число `leads` владельца с `created_at >= date_trunc('month', now() at time zone 'utc')`, не меньше 0. Execute: только `service_role` и `authenticated` (для authenticated разрешено только `p_owner = auth.uid()`, иначе 0).
  - RLS и права (сначала `revoke all ... from anon, authenticated` на всех четырёх таблицах):
    - `searches`: select своих (`owner_id = auth.uid() or is_admin()`); insert колонок `(owner_id, niche, country, city, sources, filters, max_leads)` при `owner_id = auth.uid() and has_access()`; update/delete клиенту нельзя (отмена через server action и admin-клиент).
    - `leads`: select своих или админ; insert/update/delete клиенту нельзя (пишет `scraper`).
    - `businesses`: select, если `is_admin()` или существует `leads` с `owner_id = auth.uid()` и этим `business_id`; запись только `service_role`.
    - `search_cache`: доступ только `service_role`.
    - `grant all` на все четыре таблицы `service_role`.

- [ ] **Step 1: Падающий тест `tests/searches-rls.test.ts`:**
  - клиент A вставляет поиск (`niche:'кофейня', country:'KG', city:'Бишкек', sources:['2gis'], max_leads:20`) → ок; клиент B его не видит.
  - клиент не может вставить поиск с `status:'done'` или `found_count:5` (ошибка прав).
  - клиент не может вставить поиск с `max_leads: 1001` или `sources: ['instagram']` (только instagram) → ошибка check.
  - service_role создаёт `businesses` X и `leads` (A, X); A видит X через `my_leads` и `businesses`; B не видит X.
  - клиент не может вставить в `leads` и `businesses` напрямую.
  - `lead_quota_left(A)` при `max_leads_month=3` и двух лидах этого месяца = 1; лид прошлого месяца (service_role выставляет `created_at`) не считается.
  - клиент с истёкшим доступом не может вставить поиск.
- [ ] **Step 2:** `npm test -- searches-rls` → FAIL.
- [ ] **Step 3:** Миграция, применить через Management API (как в части 1), перегенерировать типы.
- [ ] **Step 4:** `npm test -- searches-rls` → PASS; `npm test` целиком → PASS; `npm run test:cleanup`.
- [ ] **Step 5:** Commit: `feat: scraper schema (businesses, searches, leads, cache)`.

### Task 2: Сервис `scraper`: каркас, нормализация, дедупликация, фильтры

**Files:**
- Create: `scraper/package.json`, `scraper/tsconfig.json`, `scraper/Dockerfile`, `scraper/src/server.ts`, `scraper/src/limiter.ts`, `scraper/src/normalize.ts`, `scraper/src/merge.ts`, `scraper/src/filters.ts`, `scraper/src/types.ts`, `scraper/test/normalize.test.ts`, `scraper/test/merge.test.ts`, `scraper/test/filters.test.ts`
- Modify: `docker/docker-compose.yml` (сервис `scraper`), `docker/.env.example`, `docker/README.md`, `CLAUDE.md`

**Interfaces:**
- Produces (`scraper/src/types.ts`):
  ```ts
  export type Source = 'google' | '2gis';
  export interface RawPlace {            // то, что отдаёт источник
    source: Source; sourceId: string; url: string;
    name: string; category?: string; address?: string; city?: string;
    lat?: number; lng?: number; phones: string[]; website?: string;
    email?: string; instagram?: string; rating?: number; reviewsCount?: number;
  }
  export interface Place {               // после нормализации и слияния
    name: string; category: string | null; address: string | null; city: string | null;
    country: string; lat: number | null; lng: number | null;
    phone: string | null; phoneIsMobile: boolean; email: string | null;
    website: string | null; websiteDomain: string | null; instagram: string | null;
    instagramFollowers: number | null; rating: number | null; reviewsCount: number | null;
    sources: string[]; googlePlaceId: string | null; dgisId: string | null;
    sourceUrls: Record<string, string>;
  }
  export interface SearchFilters {
    ratingMin?: number; ratingMax?: number; reviewsMin?: number; reviewsMax?: number;
    hasWebsite?: boolean; hasPhone?: boolean; hasEmail?: boolean;
    hasInstagram?: boolean; hasWhatsapp?: boolean;  // hasWhatsapp = phoneIsMobile
  }
  ```
- Produces (функции):
  - `normalizePhone(raw: string, country: string): { e164: string; isMobile: boolean } | null` (libphonenumber-js; FIXED_LINE_OR_MOBILE считать мобильным).
  - `normalizeDomain(url: string): string | null` (без `www.`, нижний регистр; соцсети `instagram.com`, `facebook.com`, `wa.me`, `2gis.*`, `google.*` → null).
  - `extractInstagram(urlOrText: string): string | null` (username из ссылки `instagram.com/<user>`, без служебных путей `p`, `reel`, `explore`).
  - `normalizeName(name: string): string` (нижний регистр, без кавычек, знаков и слов-форм `ооо`, `ип`, `тоо`, лишних пробелов).
  - `toPlace(raw: RawPlace, country: string): Place`.
  - `mergePlaces(places: Place[]): Place[]` — объединяет записи, у которых совпадает телефон, или домен сайта, или `normalizeName` + `city`. При слиянии не-null поля из более полной записи, `sources` и `sourceUrls` объединяются.
  - `applyFilters(p: Place, f: SearchFilters): boolean`.
  - `createLimiter(max: number): <T>(fn: () => Promise<T>) => Promise<T>` (`scraper/src/limiter.ts`).
  - HTTP (`server.ts`, fastify, порт 8090): `GET /health` → `{ ok: true }`. Остальные маршруты добавляют следующие задачи.
- Docker: сервис `scraper` (build `../scraper`), env `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `IG_SESSIONID` (может быть пустым), `TZ=Asia/Bishkek`; порт `127.0.0.1:8090:8090`; `restart: unless-stopped`; сеть `rassylka`; `shm_size: 1gb`.

- [ ] **Step 1: Падающие тесты:**
  - `normalize.test.ts`: `normalizePhone('0555 123 456','KG')` → `{e164:'+996555123456', isMobile:true}`; `'996 555 12-34-56'` → тот же e164; `'+7 727 123 45 67','KZ'` (Алматы, городской) → `isMobile:false`; `'+7 701 123 45 67','KZ'` → `isMobile:true`; `'abc'` → null. `normalizeDomain('https://www.Coffee.kg/menu')` → `'coffee.kg'`; `normalizeDomain('https://instagram.com/x')` → null. `extractInstagram('https://www.instagram.com/coffee.kg/?hl=ru')` → `'coffee.kg'`; `extractInstagram('https://instagram.com/p/abc')` → null. `normalizeName('ООО «Кофе Хаус»')` → `'кофе хаус'`.
  - `merge.test.ts` (Review Focus 2): Google-запись с телефоном `'0555 123 456'` и 2ГИС-запись с `'+996555123456'` и другим написанием названия → одна запись, `sources` = `['2gis','google']` (порядок любой), `googlePlaceId` и `dgisId` оба заполнены; две записи с одинаковым `normalizeName`, но разными городами → не сливаются; совпадение домена сайта → сливаются.
  - `filters.test.ts`: `ratingMin: 4` отсекает 3.9 и место без рейтинга (null), пропускает 4.0; `hasWebsite:false` пропускает только без сайта; `hasWhatsapp:true` пропускает только `phoneIsMobile`.
- [ ] **Step 2:** `cd scraper && npm test` → FAIL.
- [ ] **Step 3:** Реализовать, Dockerfile на `mcr.microsoft.com/playwright:<версия, совпадающая с пакетом playwright>-noble`, `CMD ["npx","tsx","src/server.ts"]`.
- [ ] **Step 4:** `npm test` → PASS; `docker compose up -d --build scraper`; `curl http://127.0.0.1:8090/health` → `{"ok":true}`.
- [ ] **Step 5:** README (как пересобрать сборщик), CLAUDE.md (папка `scraper/`, как запускать его тесты). Commit: `feat: scraper service skeleton with normalize/merge/filters`.

### Task 3: Источник 2ГИС

**Files:**
- Create: `scraper/src/sources/dgis.ts`, `scraper/src/sources/dgis-parse.ts`, `scraper/test/fixtures/dgis-*.json`, `scraper/test/dgis-parse.test.ts`, `scraper/scripts/smoke-dgis.ts`
- Modify: `scraper/src/server.ts`

**Interfaces:**
- Consumes: `RawPlace`, `createLimiter`.
- Produces:
  - `parseDgisItems(json: unknown): RawPlace[]` — разбор ответа каталожного API 2ГИС, который вызывает сам сайт (`catalog.api.2gis.com/3.0/items...`): имя, рубрика, адрес, точка, телефоны, сайт, ссылки на Instagram из `contact_groups`, рейтинг и число отзывов из `reviews`, `sourceId` = id, `url` = `https://2gis.<домен>/firm/<id>`.
  - `searchDgis(opts: { niche: string; city: string; country: 'KG'|'KZ'; limit: number; shouldStop: () => Promise<boolean> }): Promise<RawPlace[]>` — Playwright открывает `https://2gis.kg/<city-slug>/search/<niche>` (KZ → `2gis.kz`), перехватывает ответы `catalog.api.2gis.com` и листает выдачу (кнопка следующей страницы или прокрутка), пока не наберёт `limit` или выдача не кончится. Пауза 1,5–4 с между страницами. Слаг города: известные `bishkek`, `osh`, `almaty`, `astana`, `shymkent`, `karaganda`; для остальных — поиск города через строку поиска сайта. Если 2ГИС не поддерживает город — ошибка `Error('2ГИС: город не найден')`.
  - `POST /debug/dgis {niche, city, country, limit}` → `RawPlace[]` (для отладки и smoke).
- [ ] **Step 1:** Один раз снять реальные ответы: `scraper/scripts/smoke-dgis.ts` с `niche='кофейня', city='Бишкек', limit=10` сохраняет перехваченный JSON в `scraper/test/fixtures/dgis-coffee-bishkek.json` (обрезать до 10 элементов; личных данных физлиц нет — это карточки организаций).
- [ ] **Step 2: Падающий тест `dgis-parse.test.ts`** на фикстуре: результат не пустой; у каждого `name` и `sourceId`; хотя бы у одного есть телефон; рейтинг — число от 1 до 5 или undefined; пустой или чужой JSON → `[]`; JSON без ожидаемых полей при непустом массиве → бросает `Error('2ГИС: не удалось разобрать выдачу')` (Review Focus 1).
- [ ] **Step 3:** FAIL → реализовать → PASS.
- [ ] **Step 4: Живая проверка:** `curl -X POST 127.0.0.1:8090/debug/dgis -d '{"niche":"автосервис","city":"Бишкек","country":"KG","limit":30}'` → ≥ 20 записей, у большинства телефон. Записать в отчёт время сбора.
- [ ] **Step 5:** Commit: `feat: 2gis source`.

### Task 4: Источник Google Карты

**Files:**
- Create: `scraper/src/sources/google.ts`, `scraper/src/sources/google-parse.ts`, `scraper/test/fixtures/google-*.html`, `scraper/test/google-parse.test.ts`, `scraper/scripts/smoke-google.ts`
- Modify: `scraper/src/server.ts`

**Interfaces:**
- Produces:
  - `parseGoogleList(html: string): { name: string; url: string; placeId: string; rating?: number; reviewsCount?: number; category?: string }[]` — карточки ленты результатов.
  - `parseGooglePlace(html: string): Partial<RawPlace>` — страница места: телефон, сайт, адрес, категория, координаты из URL.
  - `searchGoogle(opts: { niche: string; city: string; country: string; limit: number; shouldStop: () => Promise<boolean> }): Promise<RawPlace[]>` — открывает `https://www.google.com/maps/search/<niche> <city>?hl=ru`, на странице согласия (consent.google.com) выбирает «Отклонить все», прокручивает ленту до `limit` или конца, затем открывает каждое место (по одному, пауза 1,5–4 с) и дочитывает телефон и сайт. `sourceId` = place id (из `data` в URL или атрибута карточки).
  - `POST /debug/google {...}` → `RawPlace[]`.
- [ ] **Step 1:** Снять фикстуры smoke-скриптом: HTML ленты для «кофейня Бишкек» и HTML двух страниц мест.
- [ ] **Step 2: Падающий тест `google-parse.test.ts`:** лента даёт ≥ 5 карточек с `name`, `url`, `placeId`; страница места даёт телефон, который `normalizePhone(...,'KG')` принимает; HTML без ленты (например, страница согласия) → `[]`; HTML ленты с изменённой разметкой (фикстура с удалёнными ключевыми атрибутами) → бросает `Error('Google Карты: не удалось разобрать выдачу')`.
- [ ] **Step 3:** FAIL → реализовать → PASS.
- [ ] **Step 4: Живая проверка:** `/debug/google` для «стоматология», «Алматы», KZ, limit 20 → ≥ 15 записей, у большинства телефон. Время сбора в отчёт.
- [ ] **Step 5:** Commit: `feat: google maps source`.

### Task 5: Дополнение: email с сайта и Instagram

**Files:**
- Create: `scraper/src/enrich/website.ts`, `scraper/src/enrich/instagram.ts`, `scraper/test/website.test.ts`, `scraper/test/instagram.test.ts`, `scraper/test/fixtures/site-*.html`, `scraper/test/fixtures/ig-profile.json`
- Modify: `scraper/src/server.ts`, `docker/README.md`

**Interfaces:**
- Produces:
  - `extractEmails(html: string, domain: string | null): string[]` — `mailto:` и текстовые адреса; без картинок (`.png@`), без `example.com`, `sentry`, `wixpress`; адреса на домене сайта первыми.
  - `extractSocialLinks(html: string): { instagram: string | null }`.
  - `enrichFromWebsite(url: string): Promise<{ email: string | null; instagram: string | null }>` — `fetch` главной (таймаут 10 с, до 1 МБ), при отсутствии email — ещё одна страница `/contacts` или `/kontakty`, если ссылка есть на главной. Без браузера.
  - `parseInstagramProfile(json: unknown): { followers: number | null; email: string | null; phone: string | null; externalUrl: string | null } | null`.
  - `enrichFromInstagram(username: string): Promise<... | null | 'blocked'>` — запрос `https://i.instagram.com/api/v1/users/web_profile_info/?username=<u>` с cookie `sessionid=$IG_SESSIONID` и заголовком `x-ig-app-id: 936619743392459`; пауза 3–6 с между вызовами; 401/403/редирект на логин или `checkpoint_required` → `'blocked'` (и дальше в этом поиске Instagram не вызывается); без `IG_SESSIONID` → null без запроса.
  - `POST /debug/enrich {website?, instagram?}`.
- [ ] **Step 1: Падающие тесты:** `extractEmails` на фикстуре с `mailto:info@coffee.kg`, `photo@2x.png` и `user@example.com` → `['info@coffee.kg']`; `extractSocialLinks` находит instagram; `parseInstagramProfile` на фикстуре даёт `followers` число; JSON без `data.user` → null.
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3: Живая проверка:** `/debug/enrich` с сайтом одного бизнеса из Task 3/4 → email или честный null. Instagram: если `IG_SESSIONID` пуст, ответ без запроса. В отчёте отметить, что сессию Instagram даёт Алишер (см. Task 10).
- [ ] **Step 4:** README: как Алишеру дать сессию Instagram (войти служебным аккаунтом в браузере, скопировать cookie `sessionid`, прислать — Claude кладёт в сейф и `docker/.env`). Commit: `feat: website and instagram enrichment`.

### Task 6: Исполнитель поиска

**Files:**
- Create: `scraper/src/runner.ts`, `scraper/src/db.ts`, `scraper/test/runner.test.ts`
- Modify: `scraper/src/server.ts`

**Interfaces:**
- Consumes: всё из Task 1–5.
- Produces:
  - `db.ts`: `loadSearch(id)`, `isCancelRequested(id): Promise<boolean>`, `updateProgress(id, {found_count, added_count})`, `upsertBusinesses(places: Place[]): Promise<string[]>` (по `google_place_id`/`dgis_id`, иначе по `phone`, иначе по `website_domain`, иначе вставка; возвращает id в том же порядке), `getCache(country, cityNorm, nicheNorm, source)`, `putCache(...)`, `loadBusinesses(ids)`, `quotaLeft(ownerId)` (RPC `lead_quota_left`), `insertLeads(ownerId, searchId, businessIds): Promise<number>` (`on conflict do nothing`, возвращает число реально добавленных).
  - `runSearch(searchId: string, deps?: { sources?: Partial<Record<Source, typeof searchDgis>>; enrichWebsite?: typeof enrichFromWebsite; enrichInstagram?: typeof enrichFromInstagram; now?: () => Date }): Promise<{ status: 'done' | 'failed' | 'cancelled'; found: number; added: number; note: string | null; error: string | null }>`
    Алгоритм:
    1. Для каждого выбранного источника (`2gis` только для KG/KZ, иначе пропуск с note): если в `search_cache` есть запись моложе 30 дней — взять `business_ids`; иначе собрать `limit = min(max_leads × 3, 300)` сырых мест, `toPlace`, сохранить в кэш после upsert.
    2. `mergePlaces` по всем источникам; дополнить (`enrichFromWebsite` для мест с сайтом без email; `enrichFromInstagram`, если источник `instagram` выбран и известен username) — только для мест, у которых `enriched_at` пуст или старше 30 дней.
    3. `upsertBusinesses`, применить `applyFilters`, взять первые `min(max_leads, quotaLeft)`; `insertLeads`.
    4. Каждые 10 мест — `updateProgress` и `isCancelRequested` (через `shouldStop`); при отмене — сохранить уже найденное, статус `cancelled`.
    5. Если квота закончилась — `note = 'Достигнут месячный лимит лидов'`. Если источник бросил ошибку, а другие дали результат — `done` с note «2ГИС недоступен: …»; если все источники упали — `failed` с текстом ошибки.
  - `POST /jobs/search {searchId}` → результат `runSearch` (запрос держится до конца сбора).
- [ ] **Step 1: Падающий тест `runner.test.ts`** против живой БД (тестовые пользователи `@example.com`, поддельные источники через `deps`):
  - два поддельных источника возвращают по 5 мест, 2 из них совпадают по телефону → `found` = 8, `added` = 8, у клиента 8 лидов, в `businesses` 8 записей.
  - повторный поиск той же ниши и города другим клиентом → источники не вызываются (счётчик вызовов 0), лиды добавлены из кэша.
  - `max_leads_month = 3` → `added` = 3, note «Достигнут месячный лимит лидов» (Review Focus 3).
  - `cancel_requested = true` выставляется после первых 10 мест (источник отдаёт 30) → статус `cancelled`, `added` ≥ 1 и < 30 (Review Focus 4).
  - единственный источник бросает `Error('2ГИС: не удалось разобрать выдачу')` → `failed`, `error` содержит этот текст (Review Focus 1).
  - фильтр `hasWebsite:false` → добавлены только места без сайта.
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3:** Пересобрать контейнер, `npm run test:cleanup`. Commit: `feat: search runner`.

### Task 7: n8n-сценарий `search-runner`

**Files:**
- Create: `n8n/workflows/search-runner.json`
- Modify: `docker/README.md` (третий сценарий в инструкции по восстановлению)

**Interfaces:**
- Consumes: `searches` (Task 1), `POST http://scraper:8090/jobs/search` (Task 6).
- Produces: сценарий (Schedule каждые 30 с + один Code-узел, как в части 1, секреты через `$env`):
  1. Зависшие: `status='running'` и `started_at` старше 60 мин → `failed`, `error='Сбор прерван: сборщик перезапускался'`, `finished_at=now()`.
  2. Если уже есть поиск в `running` (запущенный этим сервисом) — выйти (одновременно не больше одного поиска).
  3. Атомарно забрать самый старый `queued`: `PATCH /rest/v1/searches?id=eq.X&status=eq.queued` → `status='running', started_at=now()` с `Prefer: return=representation`; пусто → выйти.
  4. Если `has_access` владельца ложен (профиль заблокирован или доступ истёк) → `failed`, `error='Доступ клиента закончился'`.
  5. `POST http://scraper:8090/jobs/search` с таймаутом 55 мин → записать `status`, `found_count`, `added_count`, `note`, `error`, `finished_at`.
  6. Ошибка сети или таймаут → `failed` с текстом.
  - Сценарий активен, JSON экспортирован без секретов.
- [ ] **Step 1:** Собрать и активировать сценарий через n8n API (ключ `AUTORASSYLKA_N8N_API_KEY` из сейфа).
- [ ] **Step 2: Живая проверка:** вставить service_role-ом поиск тестового клиента (`'кофейня','KG','Бишкек',['2gis'],10`) → в течение 1 мин `running`, затем `done`, `added_count` > 0. Поиск, выставленный в `running` со `started_at` два часа назад → `failed`. Удалить тестовые данные (`npm run test:cleanup`).
- [ ] **Step 3:** Commit: `feat: n8n search-runner workflow`.

### Task 8: Кабинет: раздел «Поиски»

**Files:**
- Create: `lib/validation/search.ts`, `lib/search.ts`, `tests/search-validation.test.ts`, `tests/search-helpers.test.ts`, `app/(app)/app/searches/page.tsx` (заменить заглушку), `app/(app)/app/searches/new/page.tsx`, `app/(app)/app/searches/new/search-form.tsx`, `app/(app)/app/searches/[id]/page.tsx`, `app/(app)/app/searches/actions.ts`, `app/(app)/app/searches/search-status.tsx`

**Interfaces:**
- Produces:
  - `searchSchema` (zod): `niche` 2–100, `country` одно из `KG`, `KZ`, `RU`, `UZ`, `AE`, `TR`, `US`, `DE` (список стран в форме; 2ГИС-галочка доступна только для KG/KZ), `city` 1–100, `sources` непустой массив из `google|2gis|instagram` с хотя бы одним из `google|2gis`, `filters` (поля `SearchFilters`: числа рейтинга 1–5, отзывы 0–100000, тройные «есть / нет / неважно» → `true|false|undefined`), `max_leads` 1–1000.
  - `searchStatusLabel(status)`: `queued`→«В очереди», `running`→«Идёт сбор», `done`→«Готово», `failed`→«Ошибка», `cancelled`→«Отменён».
  - `searchHint(row, now)`: `'scraper-unavailable'`, если `queued` дольше 2 минут; иначе null (Review Focus 5).
  - server actions: `createSearch(input): Promise<{ok:true; id:string} | {ok:false; error:string}>` (requireAccess, схема, вставка от имени клиента), `cancelSearch(id)` (uuid, владелец, только `queued`/`running`; `queued` → сразу `cancelled`, `running` → `cancel_requested=true`), `repeatSearch(id)` (копия параметров как новый поиск).
- UI:
  - Список: ниша, город, источники, статус-бейдж, «найдено / добавлено», дата; кнопка «Новый поиск». Пока есть `queued`/`running`, список обновляется раз в 5 с.
  - Форма: ниша (свободный ввод + подсказки «кофейня», «автосервис», «салон красоты», «стоматология», «фитнес-клуб», «ресторан», «магазин одежды», «строительная компания»), страна, город, источники-галочки (Instagram подписан «дополнить данными из Instagram»), фильтры, лимит (по умолчанию 100) с подписью «Осталось лидов в этом месяце: N» (`lead_quota_left`).
  - Карточка поиска: параметры, статус, прогресс, `note`/`error` понятным текстом, кнопки «Отменить» и «Повторить», ссылка «Открыть лидов этого поиска» (`/app/leads?search=<id>`).
- [ ] **Step 1: Падающие тесты:** `search-validation.test.ts` (валидный проходит; `sources:['instagram']` → ошибка; `max_leads:0` и `1001` → ошибка; `ratingMin:6` → ошибка; `2gis` при `country:'RU'` → ошибка «2ГИС доступен только для Кыргызстана и Казахстана»); `search-helpers.test.ts` (метки; `searchHint` для `queued` 3 мин → `'scraper-unavailable'`, 1 мин → null, `running` → null).
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3:** `npm run build`. Ручная проверка в preview тестовым клиентом: создать поиск «кофейня, Бишкек, 2ГИС, 10» → статусы меняются до «Готово», открыть лидов; отменить второй поиск во время сбора. Мобильная ширина 375 px.
- [ ] **Step 4:** Commit: `feat: searches section in cabinet`.

### Task 9: Кабинет: раздел «Лиды» и выгрузка CSV

**Files:**
- Create: `lib/leads.ts`, `tests/leads-csv.test.ts`, `app/(app)/app/leads/page.tsx` (заменить заглушку), `app/(app)/app/leads/leads-filters.tsx`, `app/(app)/app/leads/export/route.ts`

**Interfaces:**
- Consumes: `my_leads` (Task 1).
- Produces:
  - `leadsQuerySchema` (zod, из searchParams): `search` uuid?, `q` строка до 100 (поиск по названию), `hasPhone`, `hasWhatsapp`, `hasEmail`, `hasWebsite`, `hasInstagram` (`'1'|'0'`), `ratingMin` 1–5, `page` ≥ 1.
  - `toCsv(rows: MyLead[]): string` — заголовки по-русски: «Название;Категория;Город;Адрес;Телефон;WhatsApp;Email;Сайт;Instagram;Подписчики;Рейтинг;Отзывы;Источники;Добавлен»; разделитель `;`, BOM в начале (Excel открывает кириллицу), экранирование кавычек и переводов строк, защита от формул (ячейки, начинающиеся с `= + - @`, получают префикс `'`).
  - `GET /app/leads/export?<те же параметры>` → `text/csv; charset=utf-8`, имя файла `leads-YYYY-MM-DD.csv`, первой строкой `await requireAccess()`, максимум 10 000 строк.
- UI: таблица (название, категория, телефон с отметкой WhatsApp, email, сайт, Instagram, рейтинг/отзывы, источник), фильтры сверху, пагинация по 50, счётчик «Всего: N», кнопка «Скачать CSV». На мобильном — карточки вместо таблицы.
- [ ] **Step 1: Падающие тесты `leads-csv.test.ts`:** BOM и заголовок; название `Кофе; "Хаус"` экранируется правильно; значение `=HYPERLINK(...)` получает префикс `'`; `leadsQuerySchema` отбрасывает `page=0` и мусорный `search`.
- [ ] **Step 2:** FAIL → реализовать → PASS.
- [ ] **Step 3:** `npm run build`; ручная проверка в preview: фильтр «есть WhatsApp», скачать CSV и открыть (проверить кириллицу). Клиент B не может скачать лидов A (экспорт идёт через RLS-сессию клиента).
- [ ] **Step 4:** Commit: `feat: leads section and csv export`.

### Task 10: Сквозная проверка, Instagram-сессия, деплой

**Files:**
- Modify: `CLAUDE.md`, `docker/README.md`

- [ ] **Step 1:** Пуш в main → Vercel Ready.
- [ ] **Step 2: Сквозная проверка на ноутбуке** тестовым клиентом через preview: поиск «автосервис, Бишкек, Google + 2ГИС, 30» → `done`, ≥ 20 лидов, есть записи с двумя источниками, CSV открывается. Второй клиент ищет то же самое → результат мгновенный из кэша.
- [ ] **Step 3: Instagram:** попросить Алишера завести или выбрать служебный аккаунт Instagram, войти им в браузере и прислать cookie `sessionid` (инструкция из README). Положить в сейф (`AUTORASSYLKA_IG_SESSIONID`) и `docker/.env`, пересоздать `scraper`. Поиск с галочкой Instagram → у части лидов появились подписчики. Если Алишер откладывает — отметить «Instagram выключен до получения сессии».
- [ ] **Step 4:** `npm run test:cleanup`; CLAUDE.md — раздел «Сборщик» (как работает, где логи `docker compose logs scraper`, что делать при «не удалось разобрать выдачу»). Commit: `docs: part 2 scraper`.

# ИИ-изучение компаний — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Сборщик изучает стройкомпании через Claude (сайт + карточка), пишет досье и оценку 0–10; рассылка берёт только подходящих и подставляет `{зацепка}`.

**Architecture:** Фоновый цикл в скрейпере (Docker, ноутбук) раз в минуту берёт пачку неизученных компаний из «ИИ-поисков», читает их сайт (уже есть `safeGet`), спрашивает Claude Haiku, сохраняет JSON-досье в `businesses`. Порог — `lead_filters.minAiScore` кампании (jsonb, без новой колонки). `{зацепка}` — новая переменная шаблона.

**Tech Stack:** Node/TS скрейпер (vitest), Next.js кабинет, Supabase Postgres, `@anthropic-ai/sdk`.

**Spec:** `docs/superpowers/specs/2026-12-12-ai-research-design.md`

## Global Constraints
- Модель: `claude-haiku-5-5` (дешёвая), ключ `ANTHROPIC_API_KEY` в env скрейпера (docker-compose `${ANTHROPIC_API_KEY:-}`); нет ключа → цикл не запускается, всё остальное работает.
- Изучаются только компании, у которых есть лид из поиска с `searches.ai_research = true`.
- `{зацепка}` строится только из данных сайта/карточки; при нехватке данных ИИ даёт нейтральную фразу без фактов.
- Порог по умолчанию в мастере кампании: 6. Кампании без `minAiScore` работают как раньше.
- `lib/template.ts` и `scraper/src/send/template.ts` — побайтовые копии (тест `template.test.ts`).
- Миграции только файлами в `supabase/migrations/`, без DROP/DELETE.

## Review Focus
- Claude вернул не-JSON / score вне 0–10 / пустой hook → компания помечается изученной с `ai_error`, не падает цикл, в кампанию с порогом не попадает.
- Компания без сайта → изучается по карточке (название, рубрика, отзывы, Instagram-подписчики), оценка обычно низкая, но не ошибка.
- `{зацепка}` в шаблоне, а лид не изучен (кампания без порога) → подставляется пустая строка, текст не ломается (нет двойных пробелов/«, ,» в начале).
- Ключ ИИ недоступен/429 → цикл ждёт и повторяет позже, компанию не помечает изученной.
- Один и тот же бизнес у двух поисков → изучается один раз.

---

### Task 1: Миграция — досье в базе

**Files:**
- Create: `supabase/migrations/20261212000001_ai_research.sql`
- Modify: `lib/supabase/types.ts` (перегенерировать), `scraper/src/db.ts` (тип BusinessRow)

**Interfaces:**
- Produces: `businesses.ai_researched_at timestamptz`, `ai_score smallint check (0..10)`, `ai_summary jsonb` (`{activity, size, pto_signals[], reason}`), `ai_hook text`, `ai_error text`; `searches.ai_research boolean not null default false`; view `my_leads` + колонки `ai_score, ai_summary, ai_hook, ai_researched_at`; индекс `businesses (ai_researched_at) where ai_researched_at is null`.

- [ ] Step 1: Написать миграцию; `my_leads` пересоздать `create or replace view` с теми же колонками + новые в конце (security_invoker сохранить, гранты повторить). Бэкфилл: `update searches set ai_research = true where niche ilike '%(ПТО)%'`.
- [ ] Step 2: Применить через MCP `apply_migration` (проект nskhvtbgljesxlctgjiv), проверить `select ai_score from my_leads limit 1`.
- [ ] Step 3: Перегенерировать `lib/supabase/types.ts`, добавить поля в `BusinessRow`.
- [ ] Step 4: `npm run build` + `cd scraper && npx tsc --noEmit` — зелёные. Commit `feat: ai research columns`.

### Task 2: Модуль изучения (чистая логика)

**Files:**
- Create: `scraper/src/enrich/research.ts`, `scraper/test/research.test.ts`

**Interfaces:**
- Produces:
  - `collectSiteText(url: string, get?: typeof safeGet): Promise<string>` — главная + до 2 ссылок того же хоста с `о-нас|about|proekt|project|объект|obekt|portfolio|контакт` в href; html→текст (убрать script/style/теги, схлопнуть пробелы), итог ≤ 8000 символов.
  - `buildPrompt(b: ResearchInput, siteText: string): string` где `ResearchInput = {name, category, city, website, instagram, instagram_followers, rating, reviews_count}`; в промпте критерии оценки из спеки дословно и требование ответить только JSON.
  - `parseResearch(raw: string): ResearchResult | null` где `ResearchResult = {activity: string; size: 'small'|'medium'|'large'|'unknown'; pto_signals: string[]; score: number; reason: string; hook: string}`; вырезает первый `{…}`, score округляет и зажимает в 0..10, hook обрезает до 200 символов и убирает переносы; при ошибке → null.
  - `researchBusiness(b: ResearchInput, deps: {ask(prompt: string): Promise<string>; siteText?: typeof collectSiteText}): Promise<{ok: true; result: ResearchResult} | {ok: false; error: string; retry: boolean}>` — `retry: true` при ошибке сети/429/5xx от `ask`, `false` при плохом JSON.

- [ ] Step 1: Тесты: `parseResearch` (валидный JSON; JSON в ```-блоке; score 12 → 10, -1 → 0, "7" → 7; мусор → null; hook с `\n` → одна строка); `collectSiteText` с фейковым `get` (берёт /about, игнорирует чужой хост, режет до 8000); `researchBusiness` без сайта не зовёт `collectSiteText`; `ask` бросает `{status: 429}` → `retry: true`; `ask` вернул мусор → `ok:false, retry:false`.
- [ ] Step 2: `cd scraper && npx vitest run test/research.test.ts` → FAIL.
- [ ] Step 3: Реализовать.
- [ ] Step 4: → PASS. Commit `feat: company research module`.

### Task 3: Фоновый цикл в скрейпере

**Files:**
- Create: `scraper/src/enrich/research-loop.ts`, `scraper/test/research-loop.test.ts`
- Modify: `scraper/src/server.ts` (запуск цикла при старте), `scraper/package.json` (`@anthropic-ai/sdk`), `docker/docker-compose.yml` (`ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY:-}`), `docker/.env` (ключ из сейфа, не коммитить)

**Interfaces:**
- Consumes: `researchBusiness` (Task 2), колонки Task 1.
- Produces: `runResearchBatch(deps: {load(limit: number): Promise<(ResearchInput & {id: string})[]>; save(id: string, patch: Record<string, unknown>): Promise<void>; research: typeof researchBusiness; ask: (p: string) => Promise<string>}, limit = 5): Promise<{done: number; failed: number; retryLater: number}>`; `startResearchLoop(): void` — если нет `ANTHROPIC_API_KEY`, лог «ИИ-изучение выключено» и выход; иначе `setInterval` 60 с, без наложения (флаг), после `retryLater > 0` пауза 10 мин.
- `load`: компании с `ai_researched_at is null`, у которых есть `leads` из `searches.ai_research = true` (сделать SQL-функцией `ai_research_queue(p_limit int)` security definer, только service_role — добавить в миграцию Task 1 отдельным файлом `20261212000002_ai_research_queue.sql`).
- `save` при успехе: `ai_researched_at=now, ai_score, ai_summary, ai_hook, ai_error=null`; при `retry:false`: `ai_researched_at=now, ai_error`; при `retry:true`: ничего.

- [ ] Step 1: Тесты `runResearchBatch` на фейках: успех → save с score; плохой JSON → save с ai_error и без ai_score; retry → save не вызван, `retryLater=1`.
- [ ] Step 2: FAIL → реализовать → PASS.
- [ ] Step 3: `ask` реальный: `new Anthropic().messages.create({model: 'claude-haiku-5-5', max_tokens: 600, messages: [{role:'user', content: prompt}]})`, вернуть text.
- [ ] Step 4: Пересобрать контейнер скрейпера, в логах видно изученные компании; `select count(*) from businesses where ai_score is not null` растёт. Проверить 5 досье глазами на адекватность. Commit `feat: background ai research loop`.

### Task 4: `{зацепка}` и порог в рассылке

**Files:**
- Modify: `lib/template.ts` и копия `scraper/src/send/template.ts`, `scraper/src/send/materialize.ts`, `lib/campaign.ts` (applyFilters кабинета, подсчёт лидов), `lib/validation/campaign.ts`, `app/(app)/app/campaigns/campaign-wizard.tsx`
- Test: `tests/…template…`, `scraper/test/template.test.ts`, `scraper/test/materialize.test.ts`

**Interfaces:**
- `TemplateVars` + `зацепка: string`; `VARS` + `'зацепка'`.
- `leadFiltersSchema` + `minAiScore: z.number().int().min(0).max(10).optional()`.
- `applyFilters` (оба): `if (typeof f.minAiScore === 'number') q = q.gte('ai_score', f.minAiScore)`.
- materialize: select добавляет `ai_hook`; `vars.зацепка = l.ai_hook ?? ''`; после рендера `body.replace(/^[\s,.!]+/, '').replace(/ {2,}/g, ' ')` только если зацепка пустая.

- [ ] Step 1: Тесты: `renderTemplate('{зацепка} Привет', {…, зацепка: 'Видел ваш ЖК.'})` → `'Видел ваш ЖК. Привет'`; с пустой зацепкой материализация даёт `'Привет'`; `validateTemplate('{зацепка}')` ok; `applyFilters` с `minAiScore: 6` добавляет `gte('ai_score', 6)`.
- [ ] Step 2: FAIL → реализовать → PASS (оба тестовых набора, `template.test.ts` проверяет побайтовую копию).
- [ ] Step 3: Мастер кампании: переключатель «Только подходящие по ИИ» (по умолчанию вкл. если в выбранных поисках есть ai_research) + поле порога (6); подсказка `{зацепка}` в списке переменных шаблона. Счётчик «сколько лидов попадёт» учитывает порог.
- [ ] Step 4: `npm run build`, `npm test`, `cd scraper && npx vitest run`. Commit `feat: ai score filter and hook variable`.

### Task 5: Досье в кабинете

**Files:**
- Modify: `app/(app)/app/leads/page.tsx`, `lib/leads.ts`, `app/(app)/app/searches/new/search-form.tsx` (галочка «Изучать компании ИИ», для ниш ПТО включена), `lib/validation/search.ts`, `lib/search.ts` (сохранить `ai_research`)

- [ ] Step 1: В таблице лидов колонка «ИИ» — оценка цветным бейджем (≥6 зелёный, 3–5 серый, ≤2 красный, нет — «…»); клик раскрывает: чем занимаются, размер, признаки ПТО, причина, зацепка. Фильтр «оценка от». CSV-выгрузка + колонки `ai_score, ai_reason`.
- [ ] Step 2: Тест `tests/leads-csv.test.ts` дополнить новыми колонками → PASS.
- [ ] Step 3: `npm run build`, проверка в браузере на localhost (лиды с досье видны, мобильная ширина 375). Commit `feat: ai dossier in leads`, push, проверить деплой Vercel.

import Anthropic from '@anthropic-ai/sdk';
import type { NichePreset } from '../presets';

const MODEL = 'claude-haiku-5-5';

export interface QueryPlan {
  queries: string[];
  exclude: string[];
}

const clean = (v: unknown, max: number): string[] =>
  (Array.isArray(v) ? v : [])
    .filter((x): x is string => typeof x === 'string')
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter((x) => x.length >= 2 && x.length <= max && !/[{}<>]|https?:/i.test(x));

/** Разбор ответа ИИ: до 6 запросов для карт и до 15 слов-исключений. */
export function parsePlan(raw: string): QueryPlan | null {
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  if (a === -1 || b <= a) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw.slice(a, b + 1));
  } catch {
    return null;
  }
  const queries = [...new Set(clean(o.queries, 60))].slice(0, 6);
  if (!queries.length) return null;
  return { queries, exclude: [...new Set(clean(o.exclude, 25).map((x) => x.toLowerCase()))].slice(0, 15) };
}

export function buildPlanPrompt(niche: string, offer: string, city: string): string {
  return `Ты помогаешь найти компании на картах (Google Карты, 2ГИС) для холодной рассылки.
Клиент ищет: «${niche}». Что он им предлагает: «${offer}». Город: ${city}.

Придумай 5–6 коротких поисковых запросов, которые люди вводят на картах и которые найдут именно таких компаний (разные формулировки и смежные рубрики, на русском, без названия города). Затем перечисли до 15 слов, по которым в названии или рубрике видно, что место НЕ подходит (магазины, розница, случайные услуги и т.п.), в нижнем регистре, корни слов.

Ответь ТОЛЬКО JSON без пояснений:
{"queries": ["запрос 1", "запрос 2"], "exclude": ["слово1", "слово2"]}`;
}

export async function planQueries(
  niche: string,
  offer: string,
  city: string,
  ask: (prompt: string) => Promise<string>,
): Promise<QueryPlan | null> {
  try {
    return parsePlan(await ask(buildPlanPrompt(niche, offer, city)));
  } catch {
    return null;
  }
}

/** Настоящий вызов ИИ; без ключа — null (поиск пойдёт по одной формулировке клиента). */
export function realAsk(): ((prompt: string) => Promise<string>) | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic();
  return async (prompt) => {
    const msg = await client.messages.create({ model: MODEL, max_tokens: 3000, messages: [{ role: 'user', content: prompt }] });
    return msg.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
  };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** План запросов → пресет для сборщика (как у готовых ниш). */
export function planToPreset(niche: string, plan: QueryPlan): NichePreset {
  const queries = [niche, ...plan.queries.filter((q) => q.toLowerCase() !== niche.toLowerCase())].slice(0, 6);
  return {
    label: niche,
    queries,
    queries2gis: queries.slice(0, 2),
    exclude: plan.exclude.length ? new RegExp(plan.exclude.map(esc).join('|'), 'i') : /(?!)/,
  };
}

import Anthropic from '@anthropic-ai/sdk';
import { sdb } from '../send/db';
import { researchBusiness, type ResearchInput } from './research';
import { collectMapsText, createMapsBrowser } from './maps-text';
import { createInstagramClient, instagramText, type InstagramClient } from './instagram';

const MODEL = 'claude-haiku-5-5';
const INTERVAL_MS = 60_000;
const BACKOFF_MS = 10 * 60_000;
const BATCH = 15;
const PARALLEL = 3;

export interface LoopDeps {
  load(limit: number): Promise<(ResearchInput & { id: string })[]>;
  save(id: string, patch: Record<string, unknown>): Promise<void>;
  research: typeof researchBusiness;
  ask(prompt: string): Promise<string>;
  mapsText?: (b: ResearchInput) => Promise<string>;
  instagramText?: (b: ResearchInput) => Promise<string | 'blocked'>;
  /** Перед каждой пачкой (новый клиент Instagram: блокировка живёт в пределах пачки). */
  beforeBatch?: () => void;
  now?: () => Date;
}

/**
 * Одна пачка ИИ-изучения. Временная ошибка ИИ (сеть/429/5xx) — компанию не трогаем и
 * останавливаем пачку: следующие упадут так же, попробуем позже.
 */
export async function runResearchBatch(deps: LoopDeps, limit = BATCH) {
  const stats = { done: 0, failed: 0, retryLater: 0 };
  const now = deps.now ?? (() => new Date());
  deps.beforeBatch?.();
  const items = await deps.load(limit);
  for (let i = 0; i < items.length; i += PARALLEL) {
    const chunk = items.slice(i, i + PARALLEL);
    const results = await Promise.all(
      chunk.map(async (b) => ({ b, r: await deps.research(b, { ask: deps.ask, mapsText: deps.mapsText, instagramText: deps.instagramText }) })),
    );
    let stop = false;
    for (const { b, r } of results) {
      const at = now().toISOString();
      if (r.ok) {
        const { score, hook, activity, size, pto_signals, reason } = r.result;
        await deps.save(b.id, {
          ai_researched_at: at, ai_score: score, ai_hook: hook, ai_error: null,
          ai_summary: { activity, size, pto_signals, reason },
        });
        stats.done++;
      } else if (r.retry) {
        stats.retryLater++;
        stop = true;
      } else {
        await deps.save(b.id, { ai_researched_at: at, ai_error: r.error });
        stats.failed++;
      }
    }
    if (stop) break;
  }
  return stats;
}

function realDeps(client: Anthropic): LoopDeps {
  const maps = createMapsBrowser();
  let ig: InstagramClient = createInstagramClient();
  if (!ig.isEnabled()) console.log('[research] Instagram не подключён (нет IG_SESSIONID) — изучаем без него');
  return {
    beforeBatch: () => {
      ig = createInstagramClient();
    },
    mapsText: (b) => collectMapsText(b.source_urls, maps.open),
    async instagramText(b) {
      if (!b.instagram || !ig.isEnabled()) return '';
      const p = await ig.enrich(b.instagram.replace(/^@/, ''));
      if (p === 'blocked') return 'blocked';
      return p ? instagramText(p) : '';
    },
    async load(limit) {
      // 1) умный поиск: лиды с предложением клиента; 2) обычные ниши ПТО: общие карточки компаний
      const leads = await sdb().rpc('ai_lead_research_queue', { p_limit: limit });
      if (leads.error) throw new Error(leads.error.message);
      const fromLeads = ((leads.data ?? []) as Array<Record<string, unknown>>).map(
        ({ lead_id, ...b }) => ({ ...b, id: `lead:${lead_id}` }) as unknown as ResearchInput & { id: string },
      );
      if (fromLeads.length >= limit) return fromLeads;
      const { data, error } = await sdb().rpc('ai_research_queue', { p_limit: limit - fromLeads.length });
      if (error) throw new Error(error.message);
      return [...fromLeads, ...((data ?? []) as (ResearchInput & { id: string })[])];
    },
    async save(id, patch) {
      if (id.startsWith('lead:')) {
        const { error } = await sdb().from('leads').update(patch).eq('id', id.slice(5));
        if (error) throw new Error(error.message);
        return;
      }
      const { error } = await sdb().from('businesses').update(patch).eq('id', id);
      if (error) throw new Error(error.message);
    },
    research: researchBusiness,
    async ask(prompt) {
      const msg = await client.messages.create({ model: MODEL, max_tokens: 4000, messages: [{ role: 'user', content: prompt }] });
      return msg.content.map((c) => (c.type === 'text' ? c.text : '')).join('');
    },
  };
}

/** Фоновое изучение раз в минуту. Без ANTHROPIC_API_KEY — выключено, остальное работает. */
export function startResearchLoop(): void {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.log('[research] ИИ-изучение выключено: нет ANTHROPIC_API_KEY');
    return;
  }
  const deps = realDeps(new Anthropic());
  let busy = false;
  let pauseUntil = 0;
  const tick = async () => {
    if (busy || Date.now() < pauseUntil) return;
    busy = true;
    try {
      const s = await runResearchBatch(deps);
      if (s.done || s.failed || s.retryLater) console.log('[research]', JSON.stringify(s));
      if (s.retryLater) pauseUntil = Date.now() + BACKOFF_MS;
    } catch (e) {
      console.error('[research] ошибка:', (e as Error).message);
      pauseUntil = Date.now() + BACKOFF_MS;
    } finally {
      busy = false;
    }
  };
  setInterval(tick, INTERVAL_MS).unref();
  void tick();
}

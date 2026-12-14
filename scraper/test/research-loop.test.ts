import { describe, expect, it, vi } from 'vitest';
import { runResearchBatch } from '../src/enrich/research-loop';
import type { ResearchOutcome } from '../src/enrich/research';

const biz = (id: string) => ({
  id, name: 'Ф' + id, category: null, city: null, website: null, instagram: null,
  instagram_followers: null, rating: null, reviews_count: null,
});
const okResult = { activity: 'a', size: 'medium' as const, pto_signals: ['x'], score: 8, reason: 'r', hook: 'h' };

function setup(outcomes: ResearchOutcome[]) {
  const save = vi.fn(async () => {});
  let i = 0;
  const deps = {
    load: vi.fn(async () => outcomes.map((_, k) => biz(String(k)))),
    save,
    research: vi.fn(async () => outcomes[i++]),
    ask: async () => '',
    now: () => new Date('2026-12-12T10:00:00Z'),
  };
  return { deps, save };
}

describe('runResearchBatch', () => {
  it('успех — сохраняет оценку, досье и зацепку', async () => {
    const { deps, save } = setup([{ ok: true, result: okResult }]);
    expect(await runResearchBatch(deps)).toEqual({ done: 1, failed: 0, retryLater: 0 });
    expect(save).toHaveBeenCalledWith('0', {
      ai_researched_at: '2026-12-12T10:00:00.000Z', ai_score: 8, ai_hook: 'h', ai_error: null,
      ai_summary: { activity: 'a', size: 'medium', pto_signals: ['x'], reason: 'r' },
    });
  });
  it('плохой ответ — помечает изученной с ошибкой, без оценки', async () => {
    const { deps, save } = setup([{ ok: false, error: 'ИИ вернул не JSON', retry: false }]);
    expect(await runResearchBatch(deps)).toEqual({ done: 0, failed: 1, retryLater: 0 });
    expect(save).toHaveBeenCalledWith('0', { ai_researched_at: '2026-12-12T10:00:00.000Z', ai_error: 'ИИ вернул не JSON' });
  });
  it('временная ошибка — компанию не сохраняет, следующие группы не берёт', async () => {
    const { deps, save } = setup([
      { ok: false, error: '429', retry: true },
      { ok: true, result: okResult },
      { ok: true, result: okResult },
      { ok: true, result: okResult },
    ]);
    // группа из 3 обрабатывается вместе: успешные из неё сохраняются, 4-я компания не трогается
    expect(await runResearchBatch(deps)).toEqual({ done: 2, failed: 0, retryLater: 1 });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).not.toHaveBeenCalledWith('0', expect.anything());
  });
  it('пустая очередь', async () => {
    const { deps } = setup([]);
    expect(await runResearchBatch(deps)).toEqual({ done: 0, failed: 0, retryLater: 0 });
  });
});

describe('runResearchBatch: карты и Instagram', () => {
  it('передаёт mapsText/instagramText в изучение и вызывает beforeBatch', async () => {
    const research = vi.fn(async () => ({ ok: true as const, result: okResult }));
    const mapsText = async () => 'm';
    const instagramText = async () => 'i';
    const beforeBatch = vi.fn();
    await runResearchBatch({ load: async () => [biz('1')], save: async () => {}, research, ask: async () => '', mapsText, instagramText, beforeBatch });
    expect(beforeBatch).toHaveBeenCalledOnce();
    expect(research).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ mapsText, instagramText }));
  });
});

import { describe, it, expect } from 'vitest';
import { parsePlan, planQueries, planToPreset } from '../src/enrich/planner';

describe('planner', () => {
  it('разбирает запросы и исключения, убирает мусор и дубли', () => {
    const p = parsePlan('текст {"queries":["швейный цех"," швейный цех","ателье оптом","<script>","x"],"exclude":["магазин","Магазин","ремонт обуви"]} конец');
    expect(p).toEqual({ queries: ['швейный цех', 'ателье оптом'], exclude: ['магазин', 'ремонт обуви'] });
  });
  it('не JSON или без запросов — null', () => {
    expect(parsePlan('нет json')).toBeNull();
    expect(parsePlan('{"queries":[],"exclude":[]}')).toBeNull();
  });
  it('ошибка ИИ — null, поиск пойдёт по формулировке клиента', async () => {
    expect(await planQueries('кафе', 'кофе', 'Бишкек', async () => { throw new Error('429'); })).toBeNull();
  });
  it('пресет: ниша клиента первой, исключения — регулярка без спецсимволов', () => {
    const preset = planToPreset('швейные цеха', { queries: ['пошив одежды оптом', 'швейная фабрика'], exclude: ['магазин', 'a.b'] });
    expect(preset.queries[0]).toBe('швейные цеха');
    expect(preset.queries2gis).toHaveLength(2);
    expect(preset.exclude.test('Магазин ткани')).toBe(true);
    expect(preset.exclude.test('aXb')).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { findPreset, isExcluded, withPreset } from '../src/presets';
import type { RawPlace } from '../src/types';

const place = (id: string, name: string, category?: string): RawPlace => ({
  source: '2gis', sourceId: id, url: 'u' + id, name, category, phones: [],
});

describe('пресет «строительные компании (ПТО)»', () => {
  const preset = findPreset('Строительные компании (ПТО)')!;

  it('находится по тексту кнопки без учёта регистра и скобок', () => {
    expect(preset).not.toBeNull();
    expect(findPreset('кофейня')).toBeNull();
  });

  it('отсеивает магазины стройматериалов и риелторов, оставляет стройкомпании', () => {
    expect(isExcluded(place('1', 'Магазин стройматериалов «Ак-Ниет»', 'Строительные материалы'), preset)).toBe(true);
    expect(isExcluded(place('2', 'Агентство недвижимости Дом'), preset)).toBe(true);
    expect(isExcluded(place('3', 'ОсОО «Курулуш Курал»', 'Строительная компания'), preset)).toBe(false);
    expect(isExcluded(place('4', 'Элит Строй', 'Застройщик'), preset)).toBe(false);
  });

  it('ищет по нескольким запросам, убирает дубли и лишнее, держит лимит', async () => {
    const calls: string[] = [];
    const data: Record<string, RawPlace[]> = {
      'строительная компания': [place('a', 'Строй А', 'Строительная компания'), place('m', 'Магазин Строймир', 'Строительные материалы')],
      'застройщик': [place('a', 'Строй А', 'Строительная компания'), place('b', 'Застройщик Б', 'Застройщик')],
      'генеральный подрядчик': [place('c', 'Генподряд В'), place('d', 'Генподряд Г')],
    };
    const fn = async (o: { niche: string; limit: number }) => {
      calls.push(o.niche);
      return data[o.niche] ?? [];
    };
    const got = await withPreset(fn, preset)({ niche: preset.label, limit: 3 });
    expect(got.map((p) => p.sourceId)).toEqual(['a', 'b', 'c']);
    expect(calls).toEqual(['строительная компания', 'застройщик', 'генеральный подрядчик']);
  });

  it('останавливается по отмене', async () => {
    let n = 0;
    const fn = async () => { n++; return [place(String(n), 'Стройка ' + n)]; };
    const got = await withPreset(fn, preset)({ niche: preset.label, limit: 50, shouldStop: async () => n >= 2 });
    expect(got).toHaveLength(2);
  });
});

describe('сбой на следующем запросе', () => {
  it('отдаёт уже собранное, если упал не первый запрос', async () => {
    const preset = findPreset('строительные компании (ПТО)')!;
    let n = 0;
    const fn = async () => { if (++n === 2) throw new Error('2ГИС: капча'); return [place('x' + n, 'Строй ' + n)]; };
    const got = await withPreset(fn, preset, ['a', 'b', 'c'])({ niche: 'x', limit: 10 });
    expect(got.map((p) => p.sourceId)).toEqual(['x1']);
  });
  it('пробрасывает ошибку, если упал первый запрос', async () => {
    const preset = findPreset('строительные компании (ПТО)')!;
    const fn = async () => { throw new Error('2ГИС: капча'); };
    await expect(withPreset(fn, preset)({ niche: 'x', limit: 10 })).rejects.toThrow('капча');
  });
});

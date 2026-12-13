import { describe, expect, it, vi } from 'vitest';
import { collectMapsText } from '../src/enrich/maps-text';

describe('collectMapsText', () => {
  it('берёт текст карточек 2ГИС и Google, подписывает источник', async () => {
    const open = vi.fn(async (u: string) =>
      u.includes('2gis') ? 'Генподряд · Монолитные работы · 3 филиала · Отзыв: строили нам склад' : 'О компании: застройщик',
    );
    const t = await collectMapsText({ '2gis': 'https://2gis.kg/firm/1', google: 'https://www.google.com/maps/place/x' }, open);
    expect(t).toContain('2ГИС:');
    expect(t).toContain('3 филиала');
    expect(t).toContain('Google Карты:');
    expect(t).toContain('застройщик');
  });
  it('пропускает чужие адреса и капчу', async () => {
    const open = vi.fn(async (u: string) => (u.includes('2gis') ? 'Подтвердите, что вы не робот' : 'x'));
    const t = await collectMapsText({ '2gis': 'https://2gis.kg/firm/1', instagram: 'https://evil.com' }, open);
    expect(t).toBe('');
    expect(open).not.toHaveBeenCalledWith('https://evil.com');
  });
  it('ошибка открытия не ломает и режет каждую карточку до 3000', async () => {
    const t1 = await collectMapsText({ '2gis': 'https://2gis.kg/firm/1' }, async () => { throw new Error('timeout'); });
    expect(t1).toBe('');
    const t2 = await collectMapsText({ '2gis': 'https://2gis.kg/firm/1' }, async () => 'а'.repeat(9000));
    expect(t2.length).toBeLessThanOrEqual(3100);
  });
  it('нет ссылок — пусто без вызовов', async () => {
    const open = vi.fn();
    expect(await collectMapsText(null, open)).toBe('');
    expect(open).not.toHaveBeenCalled();
  });
});

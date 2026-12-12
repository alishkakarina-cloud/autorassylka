import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderTemplate, validateTemplate, previewVariants } from '@/lib/template';

const cases = JSON.parse(readFileSync('test-vectors/template-cases.json', 'utf8'));

describe('template (shared vectors)', () => {
  for (const c of cases.render)
    it(`render ${c.tpl} @${c.rnd}`, () => {
      expect(renderTemplate(c.tpl, cases.vars, () => c.rnd)).toBe(c.expected);
    });
  for (const c of cases.renderEmptyCategory)
    it(`empty category: ${c.tpl}`, () => {
      expect(renderTemplate(c.tpl, { ...cases.vars, категория: '' }, () => c.rnd)).toBe(c.expected);
    });
  for (const c of cases.invalid)
    it(`invalid ${c.tpl}`, () => {
      expect(validateTemplate(c.tpl)).toEqual({ ok: false, error: c.error });
      expect(() => renderTemplate(c.tpl, cases.vars, () => 0)).toThrow(c.error);
    });
  for (const t of cases.valid) it(`valid ${t}`, () => expect(validateTemplate(t)).toEqual({ ok: true }));
  it('previewVariants gives n strings', () => {
    expect(previewVariants('{a|b}', cases.vars)).toHaveLength(3);
    expect(previewVariants('{a|b}', cases.vars, 5)).toHaveLength(5);
  });
});

describe('{зацепка}', () => {
  const v = { название: 'СтройИнвест', город: 'Бишкек', категория: 'стройка', зацепка: '' };
  it('пустая зацепка в начале — текст без пробелов и переносов в начале', () => {
    expect(renderTemplate('{зацепка} Здравствуйте!', v, () => 0)).toBe('Здравствуйте!');
    expect(renderTemplate('{зацепка}\n\nЗдравствуйте!', v, () => 0)).toBe('Здравствуйте!');
  });
  it('валидна как переменная', () => {
    expect(validateTemplate('{зацепка} Привет')).toEqual({ ok: true });
  });
});

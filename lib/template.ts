// Шаблоны сообщений: {Привет|Здравствуйте}, {название}!
// Источник правды. scraper/src/send/template.ts — побайтовая копия этого файла
// (проверяется тестом scraper/test/template.test.ts). Правишь здесь — копируй туда.
//
// Синтаксис:
//   {название} {город} {категория} {зацепка} — переменные ({зацепка} — личная первая фраза от ИИ, может быть пустой);
//   {a|b|c} — случайный вариант (группы можно вкладывать: {a|b{c|d}});
//   {слово} без «|» — только одна из переменных.
// Литеральные фигурные скобки в тексте не поддерживаются.

export type TemplateVars = { название: string; город: string; категория: string; зацепка?: string };
export type TemplateCheck = { ok: true } | { ok: false; error: string };

const VARS = ['название', 'город', 'категория', 'зацепка'] as const;

type Node =
  | { t: 'text'; v: string }
  | { t: 'var'; name: (typeof VARS)[number] }
  | { t: 'choice'; alts: Node[][] };

type Parsed = { ok: true; nodes: Node[] } | { ok: false; error: string };

const E_UNCLOSED = 'Не закрыта фигурная скобка';
const E_EXTRA = 'Лишняя закрывающая скобка }';
const E_EMPTY = 'Пустой вариант в {…}';
const unknownVar = (name: string) =>
  `Неизвестная переменная {${name}}. Доступно: ${VARS.map((v) => `{${v}}`).join(', ')}`;

class ParseError extends Error {}

function parse(tpl: string): Parsed {
  let i = 0;

  // Разбирает последовательность до `|` или `}` на этом уровне (или до конца).
  function seq(top: boolean): Node[] {
    const nodes: Node[] = [];
    let buf = '';
    const flush = () => {
      if (buf) nodes.push({ t: 'text', v: buf });
      buf = '';
    };
    while (i < tpl.length) {
      const ch = tpl[i];
      if (ch === '{') {
        flush();
        nodes.push(group());
      } else if (ch === '}') {
        if (top) throw new ParseError(E_EXTRA);
        break;
      } else if (ch === '|' && !top) {
        break;
      } else {
        buf += ch;
        i++;
      }
    }
    flush();
    return nodes;
  }

  function group(): Node {
    const start = i;
    i++; // {
    const alts: Node[][] = [];
    for (;;) {
      alts.push(seq(false));
      if (i >= tpl.length) throw new ParseError(E_UNCLOSED);
      if (tpl[i] === '|') {
        i++;
        continue;
      }
      i++; // }
      break;
    }
    if (alts.length === 1) {
      const only = alts[0];
      if (only.every((n) => n.t === 'text')) {
        const name = only.map((n) => (n as { v: string }).v).join('').trim();
        if ((VARS as readonly string[]).includes(name)) return { t: 'var', name: name as (typeof VARS)[number] };
        throw new ParseError(unknownVar(name));
      }
      throw new ParseError(unknownVar(tpl.slice(start + 1, i - 1)));
    }
    for (const alt of alts) {
      if (!hasContent(alt)) throw new ParseError(E_EMPTY);
    }
    return { t: 'choice', alts };
  }

  try {
    return { ok: true, nodes: seq(true) };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, error: e.message };
    throw e;
  }
}

function hasContent(nodes: Node[]): boolean {
  return nodes.some((n) => (n.t === 'text' ? n.v.trim() !== '' : true));
}

export function validateTemplate(tpl: string): TemplateCheck {
  const p = parse(tpl);
  return p.ok ? { ok: true } : { ok: false, error: p.error };
}

function walk(nodes: Node[], vars: TemplateVars, rnd: () => number): string {
  let out = '';
  for (const n of nodes) {
    if (n.t === 'text') out += n.v;
    else if (n.t === 'var') out += vars[n.name] ?? '';
    else {
      const k = Math.min(n.alts.length - 1, Math.max(0, Math.floor(rnd() * n.alts.length)));
      out += walk(n.alts[k], vars, rnd);
    }
  }
  return out;
}

// Схлопывает двойные пробелы (после пустой переменной) и пробел перед знаком препинания.
function tidy(s: string): string {
  return s
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?;:])/g, '$1')
    .replace(/ +\n/g, '\n')
    .trim();
}

export function renderTemplate(tpl: string, vars: TemplateVars, rnd: () => number): string {
  const p = parse(tpl);
  if (!p.ok) throw new Error(p.error);
  return tidy(walk(p.nodes, vars, rnd));
}

export function previewVariants(tpl: string, vars: TemplateVars, n = 3): string[] {
  return Array.from({ length: n }, () => renderTemplate(tpl, vars, Math.random));
}

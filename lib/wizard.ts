// Чистые помощники мастера «Создать рассылку».

/** Готовые тексты. В [квадратных скобках] — места, которые клиент заменяет на своё. */
export const TEMPLATES = [
  {
    id: "intro",
    title: "Знакомство",
    text: "{Здравствуйте|Добрый день}, {название}! Меня зовут [имя], я [чем занимаетесь]. {Хочу предложить|Могу предложить} вам [что предлагаете] — это поможет привлечь больше клиентов в {город}. Вам было бы интересно узнать подробности?",
  },
  {
    id: "question",
    title: "Короткий вопрос",
    text: "{Здравствуйте|Добрый день|Привет}! Это {название}? {Подскажите|Скажите, пожалуйста}, кто у вас занимается [чем: рекламой, закупками…]? У меня есть для вас предложение: [в двух словах].",
  },
  {
    id: "offer",
    title: "Предложение",
    text: "{Здравствуйте|Добрый день}, {название}! Для компаний в {город} сейчас действует предложение: [что и на каких условиях]. {Могу прислать подробности|Могу рассказать подробнее}? Просто ответьте «да».",
  },
] as const;

/** Остались ли в тексте незаполненные [скобки]. */
export function hasPlaceholders(text: string): boolean {
  return /\[[^\]]*\]/.test(text);
}

/** Ошибку шаблона — простыми словами. */
export function friendlyTemplateError(error: string): string {
  if (error.startsWith("Не закрыта")) return "Где-то открыли { и не закрыли }. Проверьте фигурные скобки.";
  if (error.startsWith("Лишняя")) return "Лишняя закрывающая скобка }. Уберите её или добавьте { в начале.";
  if (error.startsWith("Пустой вариант")) return "В фигурных скобках есть пустой вариант. Уберите лишнюю чёрточку |.";
  if (error.startsWith("Неизвестная переменная")) {
    return `${error.replace(/\. Доступно:.*$/, "")}. Можно только {название}, {город} и {категория}.`;
  }
  return error;
}

/** Вставляет фрагмент в текст на позиции курсора (или в конец). */
export function insertAt(text: string, piece: string, start: number | null, end: number | null): { text: string; cursor: number } {
  const s = start ?? text.length;
  const e = end ?? s;
  const next = text.slice(0, s) + piece + text.slice(e);
  return { text: next, cursor: s + piece.length };
}

export const WEEKDAYS = [1, 2, 3, 4, 5];

/** «по будням 10:00–19:00» / «пн, ср 10:00–19:00». */
export function describeSchedule(days: number[], from: number, to: number, describeDays: (d: number[]) => string): string {
  const sorted = [...days].sort((a, b) => a - b).join(",");
  const when = sorted === WEEKDAYS.join(",") ? "по будням" : describeDays(days);
  return `${when} ${String(from).padStart(2, "0")}:00–${String(to).padStart(2, "0")}:00`;
}

// Копия функции isStopMessage из lib/stoplist.ts (источник правды) — блок между маркерами побайтово одинаков.
// Проверяется тестом scraper/test/inbound-wa.test.ts. Правишь в lib — копируй сюда.
// <isStopMessage>
const STOP_PHRASES = ["стоп", "stop", "отписаться", "отпишите", "не пишите", "unsubscribe", "хватит", "удалите мой номер"];
function isStopMessage(text: unknown): boolean {
  const t = String(text == null ? "" : text)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return false;
  return STOP_PHRASES.some((p) => t === p || t.startsWith(p + " "));
}
// </isStopMessage>
export { isStopMessage };

import { describe, expect, it } from "vitest";
import { searchErrorText, searchHint, searchStatusLabel, triToBool, boolToTri } from "@/lib/search";

const now = new Date("2026-11-25T12:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60000).toISOString();

describe("searchStatusLabel", () => {
  it.each([
    ["queued", "В очереди"],
    ["running", "Идёт сбор"],
    ["done", "Готово"],
    ["failed", "Ошибка"],
    ["cancelled", "Отменён"],
  ])("%s -> %s", (s, l) => expect(searchStatusLabel(s)).toBe(l));
});

describe("searchHint", () => {
  it("queued 3 минуты -> waiting (нейтральная подсказка)", () => {
    expect(searchHint({ status: "queued", created_at: ago(3) }, now)).toBe("waiting");
  });
  it("queued 41 минута -> scraper-unavailable", () => {
    expect(searchHint({ status: "queued", created_at: ago(41) }, now)).toBe("scraper-unavailable");
  });
  it("queued 1 минута -> null", () => {
    expect(searchHint({ status: "queued", created_at: ago(1) }, now)).toBeNull();
  });
  it("running -> null", () => {
    expect(searchHint({ status: "running", created_at: ago(30) }, now)).toBeNull();
  });
});

describe("tri-state", () => {
  it("конвертирует", () => {
    expect(triToBool("yes")).toBe(true);
    expect(triToBool("no")).toBe(false);
    expect(triToBool("any")).toBeUndefined();
    expect(boolToTri(true)).toBe("yes");
    expect(boolToTri(false)).toBe("no");
    expect(boolToTri(undefined)).toBe("any");
  });
});

describe("searchErrorText", () => {
  it.each(["2ГИС: не отвечает", "Google Карты: капча", "Доступ клиента закончился", "Сбор прерван перезапуском"])(
    "пропускает своё сообщение: %s",
    (m) => expect(searchErrorText(m)).toBe(m),
  );
  it("чужое и пустое — общая фраза", () => {
    expect(searchErrorText("ECONNREFUSED 10.0.0.1:5432")).toBe("Сбор не удался. Попробуйте повторить позже.");
    expect(searchErrorText(null)).toBe("Сбор не удался. Попробуйте повторить позже.");
  });
});

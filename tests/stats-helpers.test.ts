import { describe, expect, it } from "vitest";
import { accountStatusLabel, inPeriod, percent, sumStats } from "@/lib/stats";

describe("percent", () => {
  it("считает долю с запятой", () => {
    expect(percent(1, 8)).toBe("12,5 %");
    expect(percent(1, 3)).toBe("33,3 %");
  });
  it("целые без дроби", () => {
    expect(percent(5, 10)).toBe("50 %");
    expect(percent(0, 10)).toBe("0 %");
  });
  it("— при нуле в знаменателе", () => {
    expect(percent(0, 0)).toBe("—");
    expect(percent(3, 0)).toBe("—");
  });
});

describe("sumStats", () => {
  it("пустой список — нули", () => {
    expect(sumStats([])).toEqual({ total: 0, pending: 0, sent: 0, failed: 0, skipped: 0, delivered: 0, read: 0, replied: 0, unsubscribed: 0 });
  });
  it("суммирует поля", () => {
    const a = { total: 5, pending: 1, sent: 3, failed: 1, skipped: 0, delivered: 2, read: 1, replied: 1, unsubscribed: 0 };
    const b = { total: 2, pending: 0, sent: 2, failed: 0, skipped: 0, delivered: 1, read: 0, replied: 0, unsubscribed: 1 };
    expect(sumStats([a, b])).toEqual({ total: 7, pending: 1, sent: 5, failed: 1, skipped: 0, delivered: 3, read: 1, replied: 1, unsubscribed: 1 });
  });
});

describe("inPeriod", () => {
  const now = new Date("2026-11-27T12:00:00Z");
  it("всё время пропускает всё", () => {
    expect(inPeriod("2020-01-01T00:00:00Z", "all", now)).toBe(true);
  });
  it("7 и 30 дней", () => {
    expect(inPeriod("2026-11-25T00:00:00Z", "7", now)).toBe(true);
    expect(inPeriod("2026-11-10T00:00:00Z", "7", now)).toBe(false);
    expect(inPeriod("2026-11-10T00:00:00Z", "30", now)).toBe(true);
    expect(inPeriod("2026-10-01T00:00:00Z", "30", now)).toBe(false);
  });
});

describe("accountStatusLabel", () => {
  it("переводит известные статусы", () => {
    expect(accountStatusLabel("wa", "connected")).toBe("Подключён");
    expect(accountStatusLabel("email", "paused")).toBe("Пауза");
  });
  it("неизвестный отдаёт как есть", () => {
    expect(accountStatusLabel("wa", "xyz")).toBe("xyz");
  });
});

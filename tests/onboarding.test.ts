import { describe, expect, it } from "vitest";
import { onboardingState } from "@/lib/onboarding";
import { daysPhrase, estimateDays } from "@/lib/estimate";
import { autoCampaignName, campaignHeadline } from "@/lib/campaign-text";

describe("onboardingState", () => {
  it("новый клиент: всё не сделано, 3-й шаг закрыт", () => {
    const s = onboardingState({ waConnected: false, leadsCount: 0, launchedCampaigns: 0 });
    expect(s.steps.map((x) => x.done)).toEqual([false, false, false]);
    expect(s.steps[2].locked).toBe(true);
    expect(s.current).toBe("whatsapp");
    expect(s.allDone).toBe(false);
  });
  it("номер и компании есть — можно запускать рассылку", () => {
    const s = onboardingState({ waConnected: true, leadsCount: 5, launchedCampaigns: 0 });
    expect(s.doneCount).toBe(2);
    expect(s.steps[2].locked).toBe(false);
    expect(s.current).toBe("campaign");
  });
  it("только компании: рассылка закрыта, текущий шаг — WhatsApp", () => {
    const s = onboardingState({ waConnected: false, leadsCount: 5, launchedCampaigns: 0 });
    expect(s.steps[2].locked).toBe(true);
    expect(s.current).toBe("whatsapp");
  });
  it("всё сделано", () => {
    const s = onboardingState({ waConnected: true, leadsCount: 1, launchedCampaigns: 1 });
    expect(s.allDone).toBe(true);
    expect(s.current).toBeNull();
  });
});

describe("estimateDays", () => {
  it("нет номеров или получателей — 0", () => {
    expect(estimateDays(0, [{ limitToday: 20 }])).toBe(0);
    expect(estimateDays(40, [])).toBe(0);
  });
  it("один новый номер: 20, 20, 35, 35 = 110", () => {
    expect(estimateDays(20, [{ limitToday: 20 }])).toBe(1);
    expect(estimateDays(40, [{ limitToday: 20 }])).toBe(2);
    expect(estimateDays(75, [{ limitToday: 20 }])).toBe(3);
    expect(estimateDays(110, [{ limitToday: 20 }])).toBe(4);
  });
  it("нет данных о лимите — считаем 20", () => {
    expect(estimateDays(40, [{}])).toBe(2);
    expect(estimateDays(40, [{ limitToday: null }])).toBe(2);
  });
  it("прогретый номер на 50 в день", () => {
    expect(estimateDays(120, [{ limitToday: 50 }])).toBe(3);
  });
  it("два номера быстрее одного", () => {
    expect(estimateDays(40, [{ limitToday: 20 }, { limitToday: 20 }])).toBe(1);
  });
  it("лимит тарифа ограничивает день", () => {
    expect(estimateDays(100, [{ limitToday: 50 }, { limitToday: 50 }], 25)).toBe(4);
  });
});

describe("daysPhrase", () => {
  it("склоняет", () => {
    expect(daysPhrase(1)).toBe("за 1 рабочий день");
    expect(daysPhrase(2)).toBe("примерно за 2 рабочих дня");
    expect(daysPhrase(5)).toBe("примерно за 5 рабочих дней");
    expect(daysPhrase(21)).toBe("примерно за 21 рабочий день");
    expect(daysPhrase(12)).toBe("примерно за 12 рабочих дней");
  });
});

describe("campaign-text", () => {
  it("автоназвание", () => {
    const n = autoCampaignName("кофейня", "Бишкек", new Date("2026-11-28T09:00:00Z"));
    expect(n.startsWith("Кофейня · Бишкек · 28")).toBe(true);
    expect(autoCampaignName("", "", new Date())).toMatch(/^Рассылка/);
  });
  const w = { country: "KG", days: [1, 2, 3, 4, 5], hour_from: 10, hour_to: 19 };
  it("идёт в окне отправки", () => {
    // пятница 12:00 по Бишкеку (UTC+6) = 06:00 UTC
    const t = campaignHeadline({ status: "running", sent: 12, total: 40, replied: 2, window: w, now: new Date("2026-11-27T06:00:00Z") });
    expect(t).toBe("Идёт: отправлено 12 из 40, ответили 2.");
  });
  it("вне окна: следующий день", () => {
    // четверг 20:00 Бишкек = 14:00 UTC -> завтра в 10:00
    const t = campaignHeadline({ status: "running", sent: 12, total: 40, replied: 2, window: w, now: new Date("2026-11-26T14:00:00Z") });
    expect(t).toBe("Идёт: отправлено 12 из 40, ответили 2. Следующие сообщения уйдут завтра в 10:00");
  });
  it("вне окна: выходные", () => {
    // пятница 20:00 Бишкек -> понедельник
    const t = campaignHeadline({ status: "running", sent: 1, total: 4, replied: 0, window: w, now: new Date("2026-11-27T14:00:00Z") });
    expect(t).toContain("в пн 10:00");
  });
  it("другие статусы", () => {
    const base = { sent: 3, total: 10, replied: 1, window: w, now: new Date() };
    expect(campaignHeadline({ ...base, status: "paused" })).toBe("На паузе: отправлено 3 из 10, ответили 1");
    expect(campaignHeadline({ ...base, status: "done" })).toContain("Готово");
  });
});

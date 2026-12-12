import { describe, expect, it } from "vitest";
import {
  inSendWindow,
  nextWindowOpening,
  normalizeEmail,
  normalizePhone,
  tallyRecipients,
  candidateValues,
  campaignWarnings,
  remainingToday,
  warmupLimit,
  usageDay,
  describeWindowOpening,
  applyRecipientFilters,
  type RecipientLead,
} from "@/lib/campaign";

const c = { country: "KG", days: [1, 2, 3, 4, 5], hour_from: 10, hour_to: 19 };
// Бишкек = UTC+6
const at = (iso: string) => new Date(iso);

describe("inSendWindow", () => {
  it("понедельник 10:00 по Бишкеку — внутри", () => {
    expect(inSendWindow(at("2026-11-30T04:00:00Z"), c)).toBe(true);
  });
  it("понедельник 09:59 — снаружи, 18:59 — внутри, 19:00 — снаружи", () => {
    expect(inSendWindow(at("2026-11-30T03:59:00Z"), c)).toBe(false);
    expect(inSendWindow(at("2026-11-30T12:59:00Z"), c)).toBe(true);
    expect(inSendWindow(at("2026-11-30T13:00:00Z"), c)).toBe(false);
  });
  it("суббота в окне часов — снаружи (нет в днях)", () => {
    expect(inSendWindow(at("2026-11-28T06:00:00Z"), c)).toBe(false);
  });
  it("местный день, а не UTC: пятница 23:00 UTC = суббота 05:00 в Бишкеке", () => {
    expect(inSendWindow(at("2026-11-27T23:00:00Z"), { ...c, hour_from: 0, hour_to: 24 })).toBe(false);
  });
  it("hour_to = 24 включает 23:xx; полночь не ломается", () => {
    const w = { country: "DE", days: [1, 2, 3, 4, 5, 6, 7], hour_from: 0, hour_to: 24 };
    expect(inSendWindow(at("2026-11-26T22:30:00Z"), w)).toBe(true); // 23:30 Берлин
    expect(inSendWindow(at("2026-11-26T23:00:00Z"), w)).toBe(true); // 00:00 Берлин
  });
  it("неизвестная страна — UTC", () => {
    expect(inSendWindow(at("2026-11-30T10:00:00Z"), { ...c, country: "XX" })).toBe(true);
  });
});

describe("nextWindowOpening", () => {
  it("в пятницу вечером следующее окно — понедельник 10:00", () => {
    // пятница 20:00 в Бишкеке = 14:00 UTC
    const r = nextWindowOpening(at("2026-11-27T14:00:00Z"), c);
    expect(r).toEqual({ weekday: 1, hour: 10 });
    expect(describeWindowOpening(r!)).toBe("пн 10:00");
  });
  it("нет подходящих дней — null", () => {
    expect(nextWindowOpening(at("2026-11-27T14:00:00Z"), { ...c, days: [] })).toBeNull();
  });
});

const lead = (o: Partial<RecipientLead> & { lead_id: string }): RecipientLead => ({
  phone: null,
  phone_is_mobile: false,
  email: null,
  ...o,
});

describe("нормализация и подсчёт получателей", () => {
  it("normalizePhone/Email", () => {
    expect(normalizePhone("+996 (555) 12-34-56")).toBe("+996555123456");
    expect(normalizePhone(null)).toBeNull();
    expect(normalizeEmail("  Info@Cafe.KG ")).toBe("info@cafe.kg");
    expect(normalizeEmail("")).toBeNull();
  });
  const leads = [
    lead({ lead_id: "1", phone: "+996555000001", phone_is_mobile: true, email: "a@x.kg" }),
    lead({ lead_id: "2", phone: "+996312000002", phone_is_mobile: false, email: "b@x.kg" }),
    lead({ lead_id: "3", phone: "+996555000003", phone_is_mobile: true }),
    lead({ lead_id: "4", email: "D@x.kg" }),
  ];
  it("whatsapp: только мобильные", () => {
    expect(tallyRecipients(leads, () => false, "whatsapp", "both")).toEqual({ wa: 2, email: 0, stopped: 0 });
  });
  it("email: у кого есть адрес", () => {
    expect(tallyRecipients(leads, () => false, "email", "both")).toEqual({ wa: 0, email: 3, stopped: 0 });
  });
  it("both: оба канала", () => {
    expect(tallyRecipients(leads, () => false, "both", "both")).toEqual({ wa: 2, email: 3, stopped: 0 });
  });
  it("wa_first: email только тем, у кого нет мобильного", () => {
    expect(tallyRecipients(leads, () => false, "both", "wa_first")).toEqual({ wa: 2, email: 2, stopped: 0 });
  });
  it("стоп-лист вычитается и считается", () => {
    const stop = new Set(["+996555000001", "d@x.kg"]);
    expect(tallyRecipients(leads, (v) => stop.has(v), "both", "both")).toEqual({ wa: 1, email: 2, stopped: 2 });
  });
  it("candidateValues: уникальные нормализованные адреса нужных каналов", () => {
    expect(candidateValues(leads, "whatsapp", "both").sort()).toEqual(["+996555000001", "+996555000003"]);
    expect(candidateValues(leads, "email", "both").sort()).toEqual(["a@x.kg", "b@x.kg", "d@x.kg"]);
  });
});

describe("campaignWarnings", () => {
  const now = at("2026-11-30T05:00:00Z"); // пн 11:00 Бишкек
  const camp = { channel: "whatsapp", status: "running", ...c };
  const okWa = { phone: "+996555000002", status: "connected", paused_until: null };
  it("нет подключённых номеров", () => {
    const w = campaignWarnings({ campaign: camp, waAccounts: [], emailAccounts: [], now });
    expect(w).toContain("Не подключён WhatsApp — рассылка ждёт");
  });
  it("номер на паузе после ошибок", () => {
    const w = campaignWarnings({
      campaign: camp,
      waAccounts: [{ phone: "+996555000001", status: "connected", paused_until: "2026-11-30T06:00:00Z" }, okWa],
      emailAccounts: [],
      now,
    });
    expect(w).toEqual(["Номер +996555000001 на паузе после ошибок"]);
  });
  it("забаненный номер", () => {
    const w = campaignWarnings({
      campaign: camp,
      waAccounts: [{ phone: "+996555000009", status: "banned", paused_until: null }, okWa],
      emailAccounts: [],
      now,
    });
    expect(w).toEqual(["Номер +996555000009 заблокирован WhatsApp"]);
  });
  it("вне окна: пятница вечером", () => {
    const w = campaignWarnings({
      campaign: camp,
      waAccounts: [okWa],
      emailAccounts: [],
      now: at("2026-11-27T14:00:00Z"),
    });
    expect(w).toEqual(["Сейчас вне окна отправки — продолжим в пн 10:00"]);
  });
  it("почта: нет рабочих ящиков для email-канала; для whatsapp-канала почту не проверяем", () => {
    const e = { ...camp, channel: "email" };
    expect(campaignWarnings({ campaign: e, waAccounts: [], emailAccounts: [], now })).toEqual([
      "Нет рабочих почтовых ящиков — рассылка ждёт",
    ]);
    expect(campaignWarnings({ campaign: camp, waAccounts: [okWa], emailAccounts: [], now })).toEqual([]);
  });
  it("для черновика, завершённой и отменённой предупреждений нет", () => {
    for (const status of ["draft", "done", "cancelled"]) {
      expect(campaignWarnings({ campaign: { ...camp, status }, waAccounts: [], emailAccounts: [], now })).toEqual([]);
    }
  });
});

describe("applyRecipientFilters", () => {
  it("превращает фильтры в вызовы запроса", () => {
    const calls: unknown[][] = [];
    const q: Record<string, (...a: unknown[]) => unknown> = {};
    for (const m of ["eq", "in", "not", "is", "gte", "lte", "or"]) {
      q[m] = (...a: unknown[]) => {
        calls.push([m, ...a]);
        return q;
      };
    }
    applyRecipientFilters(q as never, ["s1"], {
      hasPhone: true,
      hasEmail: false,
      hasWhatsapp: true,
      ratingMin: 4,
      reviewsMax: 50,
    });
    expect(calls).toEqual([
      ["in", "search_id", ["s1"]],
      ["not", "phone", "is", null],
      ["is", "email", null],
      ["eq", "phone_is_mobile", true],
      ["gte", "rating", 4],
      ["lte", "reviews_count", 50],
    ]);
  });
});

describe("лимиты дня на карточке кампании", () => {
  const now = at("2026-11-30T05:00:00Z"); // пн 11:00 Бишкек
  const camp = { channel: "whatsapp", status: "running", ...c };
  // прогрев начат давно → лимит = daily_limit
  const wa = (over = {}) => ({
    phone: "+996555000001",
    status: "connected",
    paused_until: null,
    daily_limit: 50,
    warmup_started_at: "2026-11-01T00:00:00Z",
    sent_today: 0,
    ...over,
  });

  it("warmupLimit и usageDay (Бишкек)", () => {
    expect(warmupLimit(at("2026-11-30T00:00:00Z"), 50, now)).toBe(20);
    expect(warmupLimit(at("2026-11-01T00:00:00Z"), 50, now)).toBe(50);
    expect(usageDay(at("2026-11-30T20:00:00Z"))).toBe("2026-12-01");
  });
  it("тариф исчерпан", () => {
    const w = campaignWarnings({
      campaign: camp,
      waAccounts: [wa()],
      emailAccounts: [],
      usage: { tariffLimit: 100, sentToday: 100 },
      now,
    });
    expect(w).toEqual(["Дневной лимит тарифа исчерпан — продолжим завтра"]);
  });
  it("лимит номера в прогреве", () => {
    const w = campaignWarnings({
      campaign: camp,
      waAccounts: [wa({ warmup_started_at: "2026-11-30T00:00:00Z", sent_today: 20 })],
      emailAccounts: [],
      usage: { tariffLimit: 100, sentToday: 20 },
      now,
    });
    expect(w).toEqual(["Лимит номера +996555000001 на сегодня исчерпан (прогрев: 20 в день)"]);
  });
  it("лимит номера после прогрева — без слова «прогрев»", () => {
    const w = campaignWarnings({
      campaign: camp,
      waAccounts: [wa({ sent_today: 50 })],
      emailAccounts: [],
      usage: { tariffLimit: 500, sentToday: 50 },
      now,
    });
    expect(w).toEqual(["Лимит номера +996555000001 на сегодня исчерпан (50 в день)"]);
  });
  it("лимит ящика", () => {
    const w = campaignWarnings({
      campaign: { ...camp, channel: "email" },
      waAccounts: [],
      emailAccounts: [{ from_email: "a@x.kg", status: "ok", paused_until: null, daily_limit: 100, sent_today: 100 }],
      usage: { tariffLimit: 500, sentToday: 100 },
      now,
    });
    expect(w).toEqual(["Лимит ящика a@x.kg на сегодня исчерпан (100 в день)"]);
  });
  it("без данных о счётчиках лимитных предупреждений нет", () => {
    expect(campaignWarnings({ campaign: camp, waAccounts: [wa()], emailAccounts: [], now })).toEqual([]);
  });
  it("remainingToday: минимум из остатка тарифа и суммы остатков готовых аккаунтов", () => {
    const base = { campaign: { channel: "both" }, now };
    const accs = {
      waAccounts: [wa({ sent_today: 20 }), wa({ sent_today: 50, phone: "+2" }), wa({ paused_until: "2026-11-30T06:00:00Z", phone: "+3" })],
      emailAccounts: [{ status: "ok", paused_until: null, daily_limit: 100, sent_today: 90 }],
    };
    // 30 + 0 + 10 = 40
    expect(remainingToday({ ...base, ...accs, usage: { tariffLimit: 1000, sentToday: 0 } })).toBe(40);
    expect(remainingToday({ ...base, ...accs, usage: { tariffLimit: 100, sentToday: 85 } })).toBe(15);
    expect(remainingToday({ ...base, ...accs })).toBeNull();
    expect(remainingToday({ ...base, waAccounts: [], emailAccounts: [], usage: { tariffLimit: 5, sentToday: 0 } })).toBeNull();
  });
});

describe("applyRecipientFilters: порог ИИ", () => {
  it("minAiScore → gte('ai_score')", () => {
    const calls: unknown[][] = [];
    const q: Record<string, (...a: unknown[]) => unknown> = {};
    for (const m of ["eq", "in", "not", "is", "gte", "lte", "or"]) q[m] = (...a: unknown[]) => (calls.push([m, ...a]), q);
    applyRecipientFilters(q as never, [], { minAiScore: 6 });
    expect(calls).toContainEqual(["gte", "ai_score", 6]);
  });
});

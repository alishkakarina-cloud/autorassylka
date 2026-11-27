import { describe, expect, it } from "vitest";
import {
  channelLabel,
  filterThreads,
  formatTime,
  parseThreadKey,
  threadKey,
  threadTitle,
  unreadThreadsCount,
} from "@/lib/inbox";

describe("threadTitle", () => {
  it("имя лида", () => expect(threadTitle({ lead_name: " Кафе Роза ", counterpart: "+996700" })).toBe("Кафе Роза"));
  it("без имени — номер или адрес", () => {
    expect(threadTitle({ lead_name: null, counterpart: "+996700" })).toBe("+996700");
    expect(threadTitle({ lead_name: "  ", counterpart: "a@b.kg" })).toBe("a@b.kg");
  });
  it("совсем пусто", () => expect(threadTitle({ lead_name: null, counterpart: null })).toBe("Без имени"));
});

describe("channelLabel", () => {
  it("подписи", () => {
    expect(channelLabel("whatsapp")).toBe("WhatsApp");
    expect(channelLabel("email")).toBe("Почта");
    expect(channelLabel(null)).toBe("");
  });
});

describe("formatTime", () => {
  const now = new Date(2026, 10, 27, 15, 0);
  it("сегодня — часы и минуты", () => expect(formatTime(new Date(2026, 10, 27, 14, 5), now)).toBe("14:05"));
  it("вчера", () => expect(formatTime(new Date(2026, 10, 26, 23, 59), now)).toBe("вчера"));
  it("раньше — день и месяц", () => expect(formatTime(new Date(2026, 10, 12, 9, 0), now)).toBe("12 ноя"));
  it("прошлый год — с годом", () => expect(formatTime(new Date(2025, 11, 3, 9, 0), now)).toBe("3 дек 2025"));
  it("строка ISO и мусор", () => {
    expect(formatTime(new Date(2026, 10, 27, 8, 7).toISOString(), now)).toBe("08:07");
    expect(formatTime("oops", now)).toBe("");
    expect(formatTime(null, now)).toBe("");
  });
});

describe("threadKey", () => {
  it("туда и обратно, двоеточия в адресе", () => {
    expect(parseThreadKey(threadKey("whatsapp", "+996700"))).toEqual({ channel: "whatsapp", counterpart: "+996700" });
    expect(parseThreadKey("email:a:b@c.kg")).toEqual({ channel: "email", counterpart: "a:b@c.kg" });
  });
  it("мусор", () => {
    expect(parseThreadKey("sms:1")).toBeNull();
    expect(parseThreadKey("email:")).toBeNull();
    expect(parseThreadKey(undefined)).toBeNull();
  });
});

describe("filterThreads / unread", () => {
  const t = [
    { channel: "whatsapp", counterpart: "+1", lead_name: "Роза", unread_count: 2 },
    { channel: "email", counterpart: "x@y.kg", lead_name: null, unread_count: 0 },
  ];
  it("фильтры", () => {
    expect(filterThreads(t, "all", "")).toHaveLength(2);
    expect(filterThreads(t, "unread", "")).toHaveLength(1);
    expect(filterThreads(t, "email", "")).toHaveLength(1);
    expect(filterThreads(t, "whatsapp", "")[0].counterpart).toBe("+1");
  });
  it("поиск без регистра", () => {
    expect(filterThreads(t, "all", "РОЗ")).toHaveLength(1);
    expect(filterThreads(t, "all", "x@y")).toHaveLength(1);
  });
  it("число непрочитанных переписок", () => expect(unreadThreadsCount(t)).toBe(1));
});

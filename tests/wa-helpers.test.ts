import { describe, expect, it } from "vitest";
import { qrImageSrc, waConnectHint, waConnectView, waSlotsLeft, waStatusLabel, type WaAccount } from "@/lib/wa";

describe("waStatusLabel", () => {
  it.each([
    ["pending", "Ожидание"],
    ["qr", "Сканируйте QR"],
    ["connected", "Подключён"],
    ["disconnected", "Отключён"],
    ["failed", "Ошибка"],
    ["banned", "Заблокирован"],
    ["creating", "Ожидание"],
  ])("%s -> %s", (status, label) => {
    expect(waStatusLabel(status)).toBe(label);
  });
  it("неизвестный статус показывается как есть", () => {
    expect(waStatusLabel("weird")).toBe("weird");
  });
});

describe("waConnectHint", () => {
  const now = new Date("2026-11-24T12:00:00Z");
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

  it("pending дольше 2 минут -> server-unavailable", () => {
    expect(waConnectHint({ status: "pending", created_at: ago(121_000) }, now)).toBe("server-unavailable");
  });
  it("pending меньше 2 минут -> null", () => {
    expect(waConnectHint({ status: "pending", created_at: ago(60_000) }, now)).toBeNull();
  });
  it("qr давно -> null", () => {
    expect(waConnectHint({ status: "qr", created_at: ago(600_000) }, now)).toBeNull();
  });
  it("pending без created_at -> null", () => {
    expect(waConnectHint({ status: "pending", created_at: null }, now)).toBeNull();
  });
  it("после повтора отсчёт идёт от connect_started_at, а не от created_at", () => {
    expect(
      waConnectHint({ status: "pending", created_at: ago(3_600_000), connect_started_at: ago(30_000) }, now),
    ).toBeNull();
  });
});

describe("qrImageSrc", () => {
  it("оставляет готовый data:-префикс", () => {
    expect(qrImageSrc("data:image/png;base64,AAA")).toBe("data:image/png;base64,AAA");
  });
  it("добавляет префикс к голому base64", () => {
    expect(qrImageSrc("AAA")).toBe("data:image/png;base64,AAA");
  });
  it("пусто -> null", () => {
    expect(qrImageSrc(null)).toBeNull();
    expect(qrImageSrc("")).toBeNull();
  });
});

describe("waSlotsLeft", () => {
  it("failed не занимает слот, не уходит в минус", () => {
    expect(waSlotsLeft(2, [{ status: "connected" }, { status: "failed" }])).toBe(1);
    expect(waSlotsLeft(1, [{ status: "qr" }, { status: "pending" }])).toBe(0);
    expect(waSlotsLeft(3, [])).toBe(3);
  });
});

describe("waConnectView", () => {
  const now = new Date("2026-11-24T12:00:00Z");
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const row = (o: Partial<WaAccount>): WaAccount =>
    ({
      id: "x", status: "pending", created_at: ago(10_000), qr_base64: null, qr_updated_at: null,
      delete_requested: false, connect_started_at: null, ...o,
    }) as WaAccount;

  it("пусто -> none", () => expect(waConnectView([], now).kind).toBe("none"));
  it("удаляемые не считаются", () =>
    expect(waConnectView([row({ status: "connected", delete_requested: true })], now).kind).toBe("none"));
  it("подключённый главнее остальных", () =>
    expect(waConnectView([row({ id: "a", status: "failed" }), row({ id: "b", status: "connected" })], now)).toMatchObject({ kind: "connected", row: { id: "b" } }));
  it("pending свежий -> pending", () => expect(waConnectView([row({})], now).kind).toBe("pending"));
  it("pending > 2 минут -> unavailable", () =>
    expect(waConnectView([row({ created_at: ago(130_000) })], now).kind).toBe("unavailable"));
  it("qr свежий -> qr", () =>
    expect(waConnectView([row({ status: "qr", qr_base64: "AAA", qr_updated_at: ago(60_000) })], now).kind).toBe("qr"));
  it("qr старше 5 минут -> expired", () =>
    expect(waConnectView([row({ status: "qr", qr_base64: "AAA", qr_updated_at: ago(301_000) })], now).kind).toBe("expired"));
  it("qr без картинки -> pending", () => expect(waConnectView([row({ status: "qr" })], now).kind).toBe("pending"));
  it("failed/disconnected -> failed, banned -> banned", () => {
    expect(waConnectView([row({ status: "failed" })], now).kind).toBe("failed");
    expect(waConnectView([row({ status: "disconnected" })], now).kind).toBe("failed");
    expect(waConnectView([row({ status: "banned" })], now).kind).toBe("banned");
  });
  it("берёт самую новую строку", () =>
    expect(waConnectView([row({ id: "old", status: "failed", created_at: ago(900_000) }), row({ id: "new" })], now)).toMatchObject({ kind: "pending", row: { id: "new" } }));
});

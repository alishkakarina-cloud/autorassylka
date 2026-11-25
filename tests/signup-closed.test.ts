import { describe, it, expect, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { accessState } from "@/lib/access";
import { adminClient, deleteTestUser, withRetry } from "./helpers/supabase";

describe("новые профили закрыты", () => {
  let id: string | undefined;
  afterAll(async () => {
    if (id) await deleteTestUser(id);
  });

  it("пользователь, созданный без доп. обновлений, получает accessState blocked", async () => {
    const admin = adminClient();
    id = await withRetry("createUser", async () => {
      const { data, error } = await admin.auth.admin.createUser({
        email: `test-${randomUUID()}@example.com`,
        password: `Pw-${randomUUID()}`,
        email_confirm: true,
      });
      if (error || !data.user) throw error ?? new Error("createUser failed");
      return data.user.id;
    });
    const { data, error } = await admin.from("profiles").select("*").eq("id", id).single();
    expect(error).toBeNull();
    expect(data!.is_blocked).toBe(true);
    expect(accessState(data!, new Date())).toBe("blocked");
  }, 30000);
});

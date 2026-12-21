import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { vi } from "vitest";
vi.mock("server-only", () => ({}));
import { GET } from "@/app/api/cron/reminders/route";

// The reminder cron sends customer emails. It must refuse every call unless CRON_SECRET is set and matched.
const SAVED = { ...process.env };
beforeEach(() => {
  process.env.VERCEL_ENV = "production";
});
afterEach(() => {
  process.env = { ...SAVED };
});

const call = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/cron/reminders", { headers });

describe("reminder cron authorization", () => {
  it("refuses everyone when CRON_SECRET is not configured (fails closed)", async () => {
    delete process.env.CRON_SECRET;
    const r = await GET(call());
    expect(r.status).toBe(401);
    const r2 = await GET(call({ authorization: "Bearer anything" }));
    expect(r2.status).toBe(401);
  });

  it("refuses a wrong or missing bearer token", async () => {
    process.env.CRON_SECRET = "test-secret-value";
    expect((await GET(call())).status).toBe(401);
    expect((await GET(call({ authorization: "Bearer wrong" }))).status).toBe(401);
  });
});

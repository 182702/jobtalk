import { describe, expect, it } from "vitest";
import { authCookieOptions, secureCookieFor } from "@/lib/supabase/cookies";

describe("session cookie Secure flag", () => {
  it("is on for real hosts (production HTTPS)", () => {
    expect(secureCookieFor("voicebillpro.com")).toBe(true);
    expect(secureCookieFor("www.voicebillpro.com")).toBe(true);
    expect(secureCookieFor("my-app.vercel.app")).toBe(true);
  });
  it("is off only for local sandbox hosts", () => {
    expect(secureCookieFor("127.0.0.1")).toBe(false);
    expect(secureCookieFor("localhost")).toBe(false);
    expect(secureCookieFor("127.0.0.1:3123")).toBe(false);
    expect(secureCookieFor("[::1]")).toBe(false);
  });
  it("does not look like a local host when the name only starts with one", () => {
    expect(secureCookieFor("localhost.evil.example")).toBe(true);
    expect(secureCookieFor("127.0.0.1.evil.example")).toBe(true);
  });
  it("sets only the Secure flag, so the library's lifetime is not overridden", () => {
    expect(Object.keys(authCookieOptions("voicebillpro.com"))).toEqual(["secure"]);
    expect(authCookieOptions("voicebillpro.com")).not.toHaveProperty("maxAge");
    expect(authCookieOptions("voicebillpro.com")).not.toHaveProperty("expires");
  });
});

import { describe, expect, it } from "vitest";
import { classifySession } from "@/lib/session-state";

describe("classifySession", () => {
  it("signed in when a user is returned", () => {
    expect(classifySession({ user: { id: "u1" }, error: null })).toEqual({ status: "ok", userId: "u1" });
  });

  it("signed out when there is no session at all", () => {
    expect(classifySession({ user: null, error: { name: "AuthSessionMissingError" } })).toEqual({ status: "signed-out" });
    expect(classifySession({ user: null, error: null })).toEqual({ status: "signed-out" });
  });

  it("signed out when the auth server rejects the session (expired or revoked)", () => {
    expect(classifySession({ user: null, error: { name: "AuthApiError", status: 401 } })).toEqual({ status: "signed-out" });
    expect(classifySession({ user: null, error: { name: "AuthApiError", status: 403 } })).toEqual({ status: "signed-out" });
  });

  it("unavailable on a network failure (no HTTP status) so the phone keeps its cache", () => {
    expect(classifySession({ user: null, error: { name: "AuthRetryableFetchError" } })).toEqual({ status: "unavailable" });
  });

  it("unavailable on an auth server error (5xx)", () => {
    expect(classifySession({ user: null, error: { name: "AuthRetryableFetchError", status: 503 } })).toEqual({ status: "unavailable" });
    expect(classifySession({ user: null, error: { name: "AuthApiError", status: 500 } })).toEqual({ status: "unavailable" });
  });
});

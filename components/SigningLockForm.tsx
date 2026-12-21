"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { translator, type UiLang } from "@/lib/ui";

/** Re-entering the contractor's password is the only way out of signing mode. */
export function SigningLockForm({ lang, saved, failed }: { lang: UiLang; saved: string | null; failed: boolean }) {
  const T = translator(lang);
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/signing/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      // Messages are translated here by status (the server's text is English only).
      if (res.status === 403) throw new Error(T("That password is not right."));
      if (!res.ok) throw new Error(T("Couldn't leave signing mode. Try again."));
      router.replace("/invoices");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <section className="card lockCard" aria-labelledby="lock-title">
      <h1 id="lock-title">{T("Signing mode is on")}</h1>
      {saved && <div className="okmsg" role="status">{T("Signature saved.")}</div>}
      {failed && <div className="err" role="alert">{T("Couldn't check signing mode. Try again.")}</div>}
      <p className="muted">
        {T("Hand the phone back to the contractor. Enter the contractor's password to leave signing mode and see the rest of VoiceBill Pro.")}
      </p>
      <form onSubmit={submit}>
        <label htmlFor="lock-password">{T("Password")}</label>
        <input id="lock-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {error && <div className="err" role="alert">{error}</div>}
        <button type="submit" disabled={busy || !password}>
          {busy ? T("Checking…") : T("Leave signing mode")}
        </button>
      </form>
    </section>
  );
}

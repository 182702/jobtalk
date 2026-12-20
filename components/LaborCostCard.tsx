"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { parseDollarsToCents } from "@/lib/job-costs";
import { translator, type UiLang } from "@/lib/ui";

/** Settings card: your private hourly labor cost. Never shown to customers. Saved jobs keep their own cost. */
export function LaborCostCard({ initialCents, lang }: { initialCents: number | null; lang: UiLang }) {
  const T = translator(lang);
  const router = useRouter();
  const [value, setValue] = useState(initialCents === null ? "" : (initialCents / 100).toFixed(2));
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [busy, setBusy] = useState(false);

  async function save() {
    setMsg({});
    const cents = value.trim() === "" ? null : parseDollarsToCents(value);
    if (value.trim() !== "" && cents === null) return setMsg({ err: T("Enter an amount like 35 or 35.50.") });
    setBusy(true);
    try {
      const res = await fetch("/api/job-costs/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ labor_hourly_cost_cents: cents }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setMsg({ err: data.error || T("Couldn't save. Try again.") });
      setMsg({ ok: T("Saved. Only new labor entries use this cost. Saved jobs keep their costs.") });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>{T("Your labor cost (private)")}</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        {T("What your own time costs you per hour. Only you see this. It is not your customer's rate. Leave it empty if you don't want to track labor.")}
      </p>
      <div className="field">
        <label htmlFor="labor-cost">{T("Hourly labor cost")}</label>
        <input id="labor-cost" inputMode="decimal" placeholder="0.00" value={value} onChange={(e) => setValue(e.target.value)} />
      </div>
      <button type="button" onClick={save} disabled={busy}>{T("Save labor cost")}</button>
      {msg.err && <div className="err">{msg.err}</div>}
      {msg.ok && <div className="okmsg">{msg.ok}</div>}
    </div>
  );
}

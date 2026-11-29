"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { busyText } from "@/lib/job-request";
import { translator, type UiLang } from "@/lib/ui";

type Props = { slug: string | null; business: string; baseUrl: string; uiLang: UiLang };

/** Lead Tracker card: the contractor's public job request link and a ready "I'm busy" auto-reply text. */
export function RequestLinkCard({ slug, business, baseUrl, uiLang }: Props) {
  const T = translator(uiLang);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const link = slug ? `${baseUrl}/r/${slug}` : "";
  const reply = slug ? busyText(business, link, uiLang) : "";

  async function call(method: "POST" | "DELETE") {
    if (method === "DELETE" && !confirm(T("Turn off your request link? The link will stop working. Leads you already got stay."))) return;
    setError("");
    setBusy(true);
    const res = await fetch("/api/request-link", { method });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(data.error || T("Something went wrong. Try again."));
    router.refresh();
  }

  async function copy(what: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(""), 1800);
    } catch {
      setCopied("");
    }
  }

  if (!slug) {
    return (
      <div className="card leadCard" style={{ marginTop: 0 }}>
        <b>📲 {T("Never miss a customer while you're working")}</b>
        <span className="muted small">
          {T("Get your own job request link for Facebook, Google and texts. Customers send their job, get an instant reply, and it shows up here.")}
        </span>
        {business ? (
          <button type="button" className="small" style={{ justifySelf: "start", marginTop: 8 }} disabled={busy} onClick={() => call("POST")}>
            {busy ? T("Saving…") : T("Create my link")}
          </button>
        ) : (
          <span className="small" style={{ marginTop: 6 }}>
            <Link href="/settings">{T("Add your business name in Settings first.")}</Link>
          </span>
        )}
        {error && (
          <div className="err" role="alert">
            {error}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="card">
      <b>📲 {T("Your job request link")}</b>
      <p className="muted small" style={{ margin: "2px 0 0" }}>
        {T("Share it anywhere. Customers send their job, get an instant reply, and it shows up here with a reminder for today.")}
      </p>
      <div className="reqLink">
        <code>{link}</code>
      </div>
      <div className="quickPicks">
        <button type="button" className="small" onClick={() => copy("link", link)}>
          {copied === "link" ? T("Copied ✓") : T("Copy link")}
        </button>
        <a className="btn alt small" href={link} target="_blank" rel="noopener noreferrer">
          {T("Open link")}
        </a>
      </div>

      <p style={{ margin: "14px 0 0" }}>
        <b className="small">{T("Busy on a job? Auto-reply text")}</b>
      </p>
      <div className="reqBusy">{reply}</div>
      <div className="quickPicks">
        <button type="button" className="alt small" onClick={() => copy("reply", reply)}>
          {copied === "reply" ? T("Copied ✓") : T("Copy text")}
        </button>
      </div>
      <p className="muted small" style={{ margin: "8px 0 0" }}>
        {T("Set it as your phone's auto-reply. iPhone: Settings → Focus → Driving → Auto-Reply. Samsung: Phone → ⋮ → Settings → Quick decline messages.")}
      </p>
      {error && (
        <div className="err" role="alert">
          {error}
        </div>
      )}
      <p style={{ margin: "10px 0 0" }}>
        <button type="button" className="linkish small" disabled={busy} onClick={() => call("DELETE")}>
          {T("Turn off link")}
        </button>
      </p>
    </div>
  );
}

"use client";

import { useState } from "react";
import { REQUEST_STRINGS, type RequestLang } from "@/lib/job-request";

/** The customer's side of a job request link. */
export function RequestForm({ slug, business, lang: initial }: { slug: string; business: string; lang: RequestLang }) {
  const [lang, setLang] = useState<RequestLang>(initial);
  const S = REQUEST_STRINGS[lang];
  const [f, setF] = useState({ name: "", phone: "", email: "", job: "", address: "", website: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<null | { emailed: boolean; simulated: boolean }>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setF((x) => ({ ...x, [k]: e.target.value }));
    setError("");
  };

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!f.name.trim()) return setError(S.needName);
    if (f.phone.replace(/\D/g, "").length < 7) return setError(S.needPhone);
    if (!f.job.trim()) return setError(S.needJob);
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return setError(S.badEmail);
    setBusy(true);
    const res = await fetch(`/api/requests/${slug}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...f, email: f.email.trim(), lang }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) return setError(data.error || S.error);
    setDone({ emailed: !!data.emailed, simulated: !!data.simulated });
  }

  if (done) {
    return (
      <div className="card reqDone" role="status">
        <div className="reqCheck" aria-hidden="true">✓</div>
        <h1>{S.thanks}</h1>
        <p>{S.thanksBody(business)}</p>
        {done.emailed && <p className="muted small">{S.thanksEmail}</p>}
        {done.simulated && <p className="muted small">{S.simulatedEmail}</p>}
      </div>
    );
  }

  return (
    <form className="card" onSubmit={send} noValidate>
      <div className="reqTop">
        <div className="seg" role="group" aria-label="Language">
          <button type="button" className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>
            English
          </button>
          <button type="button" className={lang === "es" ? "on" : ""} onClick={() => setLang("es")}>
            Español
          </button>
        </div>
      </div>
      <h1 className="reqTitle">{S.title(business)}</h1>
      <p className="muted" style={{ margin: "0 0 14px" }}>
        {S.sub}
      </p>
      <div className="field">
        <label htmlFor="rname">{S.name}</label>
        <input id="rname" value={f.name} onChange={set("name")} maxLength={120} autoComplete="name" />
      </div>
      <div className="row">
        <div className="field">
          <label htmlFor="rphone">{S.phone}</label>
          <input id="rphone" type="tel" value={f.phone} onChange={set("phone")} maxLength={40} autoComplete="tel" />
        </div>
        <div className="field">
          <label htmlFor="remail">{S.email}</label>
          <input id="remail" type="email" value={f.email} onChange={set("email")} maxLength={200} autoComplete="email" placeholder={S.emailHint} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="rjob">{S.job}</label>
        <textarea id="rjob" value={f.job} onChange={set("job")} maxLength={1000} style={{ minHeight: 100 }} placeholder={S.jobPh} />
      </div>
      <div className="field">
        <label htmlFor="raddr">{S.address}</label>
        <input id="raddr" value={f.address} onChange={set("address")} maxLength={200} autoComplete="street-address" />
      </div>
      {/* Hidden from people; bots that fill every field get ignored. */}
      <div className="reqHp" aria-hidden="true">
        <label htmlFor="rweb">Website</label>
        <input id="rweb" tabIndex={-1} autoComplete="off" value={f.website} onChange={set("website")} />
      </div>
      {error && (
        <div className="err" role="alert">
          {error}
        </div>
      )}
      <button type="submit" disabled={busy} style={{ width: "100%", marginTop: 6 }}>
        {busy ? S.sending : S.send}
      </button>
    </form>
  );
}

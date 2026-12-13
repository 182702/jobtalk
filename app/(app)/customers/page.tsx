import Link from "next/link";
import { Icon } from "@/components/Icon";
import { requireProfile } from "@/lib/auth";
import { summarizeCustomers, type DashInvoice } from "@/lib/dashboard";
import { formatDate } from "@/lib/invoice";
import { formatCents } from "@/lib/money";
import { translator } from "@/lib/ui";
import { getUiLang } from "@/lib/ui-server";

export const metadata = { title: "Customers" };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() || "?";
}

/** Every customer from this account's invoices: what they've paid, what they still owe, and the last job. */
export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const { supabase } = await requireProfile();
  const lang = await getUiLang();
  const T = translator(lang);
  const locale = lang === "es" ? "es-US" : "en-US";

  // Payments need the 0011 migration. Without it, fall back to invoices alone (no payments yet).
  const base = "id, customer_name, customer_email, issued_on, status, total_cents, doc_type, paid_at";
  const q1 = () => supabase.from("invoices").select(`${base}, invoice_payments(amount_cents, paid_on)`).order("issued_on", { ascending: false }).limit(1000);
  const q2 = () => supabase.from("invoices").select(base).order("issued_on", { ascending: false }).limit(1000);
  let res: { data: unknown; error: unknown } = await q1();
  if (res.error) res = await q2();
  const invoices = (res.data ?? []) as DashInvoice[];
  const all = summarizeCustomers(invoices);
  const term = (q ?? "").trim().toLowerCase();
  const list = term ? all.filter((c) => c.name.toLowerCase().includes(term) || c.email.toLowerCase().includes(term)) : all;
  const owedTotal = all.reduce((s, c) => s + c.owedCents, 0);

  return (
    <main>
      <div className="dashHead">
        <h1>{T("Customers")}</h1>
      </div>

      {all.length === 0 ? (
        <div className="card empty">
          <div className="emptyIcon">
            <Icon name="customers" size={30} />
          </div>
          <h2>{T("No customers yet")}</h2>
          <p>{T("Every customer you invoice shows up here, with what they've paid and what they still owe. Add one by making your first invoice.")}</p>
          <Link className="btn" href="/new">
            <Icon name="mic" size={18} />
            {T("Create voice invoice")}
          </Link>
        </div>
      ) : (
        <>
          <div className="metrics" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <div className="metric">
              <span className="mLabel">
                <Icon name="customers" size={16} />
                {T("Customers")}
              </span>
              <span className="mValue">{all.length}</span>
            </div>
            <div className="metric owed">
              <span className="mLabel">
                <Icon name="clock" size={16} />
                {T("Still owed")}
              </span>
              <span className="mValue">{formatCents(owedTotal)}</span>
            </div>
          </div>

          <form className="searchBox" action="/customers" method="get" role="search">
            <Icon name="search" size={18} />
            <input name="q" type="search" defaultValue={q ?? ""} placeholder={T("Search by name or email")} aria-label={T("Search by name or email")} />
          </form>

          {list.length === 0 ? (
            <p className="muted">{T("No customer matches that search.")}</p>
          ) : (
            <div className="list">
              {list.map((c) => (
                <Link key={c.name + c.lastInvoiceId} className="item" href={`/invoices/${c.lastInvoiceId}`}>
                  <span className="custRow">
                    <span className="avatar" aria-hidden="true">{initials(c.name)}</span>
                    <span>
                      {c.name}
                      <small>
                        {c.jobs} {c.jobs === 1 ? T("job") : T("jobs")} · {T("Last job")} {formatDate(c.lastJob, locale)}
                      </small>
                    </span>
                  </span>
                  <span className="custMoney">
                    {c.jobs === 0 ? (
                      <span className="muted">{T("Estimate only")}</span>
                    ) : c.owedCents > 0 ? (
                      <span className="owedTxt">
                        {formatCents(c.owedCents)}
                        <small> {T("owed")}</small>
                      </span>
                    ) : (
                      <span className="paidTxt">
                        {formatCents(c.billedCents)}
                        <small> {T("paid up")}</small>
                      </span>
                    )}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </>
      )}
    </main>
  );
}

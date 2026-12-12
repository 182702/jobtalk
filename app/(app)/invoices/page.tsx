import Link from "next/link";
import { TaxExport } from "@/components/TaxExport";
import { requireProfile } from "@/lib/auth";
import { formatDate, invoiceLabel } from "@/lib/invoice";
import { formatCents } from "@/lib/money";
import { balanceCents, paidCents } from "@/lib/payments";
import { collectedIn, invoicedIn, monthKey } from "@/lib/dashboard";
import { Icon } from "@/components/Icon";
import { translator } from "@/lib/ui";
import { getUiLang } from "@/lib/ui-server";

export const metadata = { title: "Invoices" };

type Row = {
  id: string;
  number: number;
  customer_name: string;
  issued_on: string;
  status: "paid" | "unpaid";
  total_cents: number;
  doc_type?: "invoice" | "estimate";
  line_items: { rate_cents: number }[];
  invoice_payments?: { amount_cents: number; paid_on?: string }[];
  viewed_at?: string | null;
  paid_at?: string | null;
};
const COLUMNS = "id, number, customer_name, issued_on, status, total_cents, line_items(rate_cents)";

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show } = await searchParams;
  const filter = show === "unpaid" || show === "paid" || show === "estimates" ? show : "all";
  const { supabase, profile } = await requireProfile();
  const lang = await getUiLang();
  const T = translator(lang);
  const tabLabel = { all: T("All"), unpaid: T("Unpaid"), paid: T("Paid"), estimates: T("Estimates") };

  // Totals always cover every invoice; the filter only changes the list.
  // doc_type needs the 0010 migration; fall back to the older columns without it.
  // Newer columns need later migrations; fall back step by step without them.
  const list500 = (cols: string) => supabase.from("invoices").select(cols).order("number", { ascending: false }).limit(500);
  let res = await list500(`${COLUMNS}, doc_type, viewed_at, paid_at, invoice_payments(amount_cents, paid_on)`);
  if (res.error) res = await list500(`${COLUMNS}, doc_type, invoice_payments(amount_cents)`);
  if (res.error) res = await list500(`${COLUMNS}, doc_type`);
  if (res.error) res = await list500(COLUMNS);
  const rows = res.data;
  const all = (rows ?? []) as unknown as Row[];
  const isEst = (i: Row) => i.doc_type === "estimate";
  // Estimates aren't owed yet, so they never count toward what's outstanding.
  const unpaid = all.filter((i) => i.status === "unpaid" && !isEst(i));
  const owed = (i: Row) => balanceCents({ status: i.status, total_cents: i.total_cents, payments: i.invoice_payments });
  const outstanding = unpaid.reduce((s, i) => s + owed(i), 0);
  const hasEstimates = all.some(isEst);
  const taxYears = [...new Set(all.filter((i) => !isEst(i)).map((i) => Number(i.issued_on.slice(0, 4))))].sort((a, b) => b - a);
  // Real figures only: from this account's own invoices and payments. Nothing is made up.
  const thisMonth = monthKey();
  const lastMonth = monthKey(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1));
  const billedThisMonth = invoicedIn(all, thisMonth);
  const collectedThisMonth = collectedIn(all, thisMonth);
  const collectedLastMonth = collectedIn(all, lastMonth);
  const hasMoney = all.some((i) => !isEst(i));
  const list =
    filter === "all" ? all : filter === "estimates" ? all.filter(isEst) : all.filter((i) => !isEst(i) && i.status === filter);

  return (
    <main>
      <div className="dashHead">
        <h1>{T("Invoices")}</h1>
      </div>
      <Link className="voiceCta" href="/new" aria-label={T("New invoice by voice")}>
        <span className="vcIcon">
          <Icon name="mic" size={30} strokeWidth={2.2} />
        </span>
        <span>
          <b>{T("Create voice invoice")}</b>
          <span>{T("Say what you did. Get the invoice.")}</span>
        </span>
        <span className="vcGo">
          <Icon name="arrow" size={24} strokeWidth={2.4} />
        </span>
      </Link>
      <Link className="item" href="/leads" style={{ marginBottom: 14 }}>
        <span>
          {T("Leads")}
          <small>{T("Follow-ups due")}</small>
        </span>
        <span className="muted" aria-hidden="true">
          <Icon name="arrow" size={20} />
        </span>
      </Link>
      {!profile.business_name && (
        <div className="card">
          <b>{T("Finish setting up (1 minute)")}</b>
          <p className="muted" style={{ margin: "4px 0 10px" }}>{T("Add your business name and rates so your invoices come out right.")}</p>
          <Link className="btn small" href="/start">{T("Start setup")}</Link>
        </div>
      )}
      {hasMoney && (
        <div className="metrics">
          <div className="metric good">
            <span className="mLabel">
              <Icon name="cash" size={16} />
              {T("Collected this month")}
            </span>
            <span className="mValue">{formatCents(collectedThisMonth)}</span>
            <span className="mNote">{T("Last month")}: {formatCents(collectedLastMonth)}</span>
          </div>
          <div className="metric owed">
            <span className="mLabel">
              <Icon name="clock" size={16} />
              {T("Still owed")}
            </span>
            <span className="mValue">{formatCents(outstanding)}</span>
            <span className="mNote">{unpaid.length} {T("unpaid invoices")}</span>
          </div>
          <div className="metric">
            <span className="mLabel">
              <Icon name="invoice" size={16} />
              {T("Invoiced this month")}
            </span>
            <span className="mValue">{formatCents(billedThisMonth)}</span>
          </div>
          <div className="metric">
            <span className="mLabel">
              <Icon name="customers" size={16} />
              {T("Customers")}
            </span>
            <span className="mValue">{new Set(all.filter((i) => !isEst(i)).map((i) => i.customer_name?.trim().toLowerCase())).size}</span>
          </div>
        </div>
      )}

      {all.length === 0 ? (
        <div className="card empty">
          <div className="emptyIcon">
            <Icon name="invoice" size={30} />
          </div>
          <h2>{T("No invoices yet")}</h2>
          <p>{T("Your money shows up here once you send your first invoice. Nothing is made up: every number comes from your own jobs.")}</p>
          <ol className="steps">
            <li className={profile.business_name ? "done" : ""}>
              {profile.business_name ? "✓ " : ""}
              <Link href="/start">{T("Set up your business")}</Link>
            </li>
            <li>{T("Finish a job, tap + New, and say what you did.")}</li>
            <li>{T("Check the invoice and email it to your customer.")}</li>
          </ol>
          <Link className="btn" href="/new">{T("Make your first invoice")}</Link>
        </div>
      ) : (
        <>
          <div className="sectionHead">
            <h2>{T("Recent invoices")}</h2>
          </div>
          <div className="tabs">
            {(hasEstimates ? (["all", "unpaid", "paid", "estimates"] as const) : (["all", "unpaid", "paid"] as const)).map((f) => (
              <Link key={f} href={f === "all" ? "/invoices" : `/invoices?show=${f}`} className={filter === f ? "on" : ""}>
                {tabLabel[f]}
              </Link>
            ))}
          </div>
          <div className="list">
            {list.map((i) => (
              <Link key={i.id} className="item" href={`/invoices/${i.id}`}>
                <span>
                  {i.customer_name || T("Customer")}
                  <small>
                    {invoiceLabel(i.number)} · {formatDate(i.issued_on, lang === "es" ? "es-US" : "en-US")}
                    {i.viewed_at && i.status === "unpaid" && <span className="viewedTag"> · 👀 {T("Viewed")}</span>}
                  </small>
                </span>
                <span style={{ whiteSpace: "nowrap" }}>
                  {(i.line_items ?? []).some((l) => !(l.rate_cents > 0)) ? (
                    <span className="pill missing">{T("Price missing")}</span>
                  ) : i.status === "unpaid" && paidCents(i.invoice_payments) > 0 && !isEst(i) ? (
                    <span title={T("Balance due")}>{formatCents(owed(i))}</span>
                  ) : (
                    formatCents(i.total_cents)
                  )}
                  {isEst(i) ? (
                    <span className="pill estimate">{T("Estimate")}</span>
                  ) : (
                    <span className={`pill ${i.status}`}>
                      {i.status === "paid" ? T("Paid") : paidCents(i.invoice_payments) > 0 ? T("Partly paid") : T("Unpaid")}
                    </span>
                  )}
                </span>
              </Link>
            ))}
            {list.length === 0 && <p className="muted">{T("Nothing here.")}</p>}
          </div>
          {taxYears.length > 0 && <TaxExport years={taxYears} lang={lang} />}
        </>
      )}
    </main>
  );
}

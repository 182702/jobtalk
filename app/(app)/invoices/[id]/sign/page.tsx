import { notFound, redirect } from "next/navigation";
import { SignPageClient } from "@/components/SignPageClient";
import { requireProfile } from "@/lib/auth";
import { loadInvoice } from "@/lib/load-invoice";
import { getUiLang } from "@/lib/ui-server";

export const metadata = { title: "Customer signature" };

/**
 * The customer's screen. It shows only the invoice total and the signing controls: no costs,
 * receipts, profit or other customers. Reachable only while the server lock names this invoice
 * (see lib/signing-lock.ts and proxy.ts); the kind comes from the lock, not the URL.
 */
export default async function SignInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireProfile();
  const { data: lock } = await supabase.from("signing_locks").select("invoice_id, kind").maybeSingle();
  if (!lock || lock.invoice_id !== id) redirect(`/invoices/${id}`);
  const invoice = await loadInvoice(supabase, id);
  if (!invoice) notFound();
  const lang = await getUiLang();
  return (
    <main className="signPage">
      <SignPageClient invoice={invoice} kind={lock.kind === "complete" ? "complete" : "approve"} uiLang={lang} />
    </main>
  );
}

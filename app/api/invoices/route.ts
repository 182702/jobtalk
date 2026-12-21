import { NextResponse } from "next/server";
import { sessionState } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { draftSchema, draftToRpcPayload } from "@/lib/invoice";
import { rememberPrices } from "@/lib/price-list";
import { uiT } from "@/lib/ui-server";

export async function POST(request: Request) {
  const supabase = await createClient();
  const state = await sessionState(supabase);
  if (state.status === "signed-out") return NextResponse.json({ error: await uiT("Please sign in.") }, { status: 401 });
  // Auth could not be reached: nothing is saved, and the phone keeps the draft to send again later.
  if (state.status === "unavailable") return NextResponse.json({ error: await uiT("Couldn't reach the server to check your sign-in. Try again.") }, { status: 503 });
  const user = { id: state.userId };

  const draft = draftSchema.safeParse(await request.json().catch(() => null));
  if (!draft.success) return NextResponse.json({ error: await uiT("Check the invoice fields and try again.") }, { status: 400 });

  const key = draft.data.client_request_id;
  // A retry with a key that already saved an invoice: return that invoice and change nothing.
  // Only the same account can see its own rows (row security), so another account's key never matches.
  if (key) {
    const { data: existing, error: lookupError } = await supabase
      .from("invoices")
      .select("id")
      .eq("client_request_id", key)
      .maybeSingle();
    if (lookupError) {
      console.error("invoice key lookup failed", lookupError.message);
      return NextResponse.json({ error: await uiT("Couldn't save the invoice. Try again.") }, { status: 500 });
    }
    if (existing) return NextResponse.json({ id: existing.id, duplicate: true });
  }

  const { invoice, items } = draftToRpcPayload(draft.data);
  const { data: id, error } = await supabase.rpc("create_invoice", { p_invoice: invoice, p_items: items });
  if (error) {
    console.error("create_invoice failed", error.code, error.message);
    return NextResponse.json({ error: await uiT("Couldn't save the invoice. Try again.") }, { status: 500 });
  }
  if (draft.data.doc_type === "estimate") {
    const { error: typeError } = await supabase.from("invoices").update({ doc_type: "estimate" }).eq("id", id);
    if (typeError) console.error("marking estimate failed (0010 migration not run?)", typeError.message);
  }
  // Remember the prices that were actually saved, not this request's payload. Concurrent
  // retries with the same key then all write the same prices as the stored invoice.
  const { data: saved, error: savedError } = await supabase
    .from("line_items")
    .select("description, rate_cents")
    .eq("invoice_id", id);
  if (savedError) console.error("reading saved line items failed", savedError.message);
  else await rememberPrices(supabase, user.id, saved ?? []);
  return NextResponse.json({ id });
}

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Locks this account to one invoice's signing screen. Only the owner's invoice can be locked. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { invoiceId?: unknown; kind?: unknown };
  const invoiceId = typeof body.invoiceId === "string" ? body.invoiceId : "";
  const kind = body.kind === "approve" || body.kind === "complete" ? body.kind : null;
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId) || !kind) return NextResponse.json({ error: "Bad request." }, { status: 400 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  // RLS limits this read to the signed-in owner's invoices.
  const { data: invoice } = await supabase.from("invoices").select("id").eq("id", invoiceId).maybeSingle();
  if (!invoice) return NextResponse.json({ error: "Invoice not found." }, { status: 404 });

  const { error } = await supabase
    .from("signing_locks")
    .upsert({ user_id: user.id, invoice_id: invoiceId, kind, started_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) return NextResponse.json({ error: "Couldn't start signing. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true });
}

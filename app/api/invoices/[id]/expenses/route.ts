import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { expenseBody, resolveExpense, loadJobCosts } from "@/lib/job-costs-api";
import { uiT } from "@/lib/ui-server";

type Ctx = { params: Promise<{ id: string }> };

/** Add a job expense. Jobs are invoices, so estimates are refused. */
export async function POST(request: Request, { params }: Ctx) {
  const { id } = await params;
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: await uiT("Please sign in.") }, { status: 401 });
  const body = expenseBody.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: await uiT("Check the expense and try again.") }, { status: 400 });

  const { data: invoice } = await supabase.from("invoices").select("id, doc_type").eq("id", id).maybeSingle();
  if (!invoice) return NextResponse.json({ error: await uiT("Invoice not found.") }, { status: 404 });
  if (invoice.doc_type === "estimate") return NextResponse.json({ error: await uiT("Turn the estimate into an invoice first.") }, { status: 409 });

  const { laborHourlyCents } = await loadJobCosts(supabase, id);
  const values = resolveExpense(body.data, laborHourlyCents);
  const { data, error } = await supabase
    .from("job_expenses")
    .insert({ ...values, user_id: user.id, invoice_id: id })
    .select("id")
    .single();
  if (error || !data) return NextResponse.json({ error: await uiT("Couldn't save. Try again.") }, { status: 500 });
  return NextResponse.json({ id: data.id });
}

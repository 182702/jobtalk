import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { expenseBody, loadJobCosts, resolveExpense, type Row } from "@/lib/job-costs-api";
import { uiT } from "@/lib/ui-server";

type Ctx = { params: Promise<{ id: string; expenseId: string }> };

export async function PUT(request: Request, { params }: Ctx) {
  const { id, expenseId } = await params;
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: await uiT("Please sign in.") }, { status: 401 });
  const body = expenseBody.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: await uiT("Check the expense and try again.") }, { status: 400 });

  const { data: existing } = await supabase.from("job_expenses").select("*").eq("id", expenseId).eq("invoice_id", id).maybeSingle();
  if (!existing) return NextResponse.json({ error: await uiT("Expense not found.") }, { status: 404 });
  const { laborHourlyCents } = await loadJobCosts(supabase, id);
  const values = resolveExpense(body.data, laborHourlyCents, existing as Row);
  const { error } = await supabase
    .from("job_expenses")
    .update({ ...values, updated_at: new Date().toISOString() })
    .eq("id", expenseId)
    .eq("invoice_id", id);
  if (error) return NextResponse.json({ error: await uiT("Couldn't save. Try again.") }, { status: 500 });
  return NextResponse.json({ ok: true });
}

/** Deleting an expense keeps its receipts (they are unlinked, not deleted). */
export async function DELETE(_request: Request, { params }: Ctx) {
  const { id, expenseId } = await params;
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: await uiT("Please sign in.") }, { status: 401 });
  const { data, error } = await supabase.from("job_expenses").delete().eq("id", expenseId).eq("invoice_id", id).select("id");
  if (error || !data?.length) return NextResponse.json({ error: await uiT("Couldn't delete. Try again.") }, { status: 404 });
  return NextResponse.json({ ok: true });
}

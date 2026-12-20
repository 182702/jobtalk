import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { uiT } from "@/lib/ui-server";

type Ctx = { params: Promise<{ id: string; receiptId: string }> };

/** Show a receipt photo to its owner only. Never cached by shared caches. */
export async function GET(_request: Request, { params }: Ctx) {
  const { id, receiptId } = await params;
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: await uiT("Please sign in.") }, { status: 401 });
  const { data: row } = await supabase.from("job_receipts").select("storage_path, mime").eq("id", receiptId).eq("invoice_id", id).maybeSingle();
  if (!row) return NextResponse.json({ error: await uiT("Receipt not found.") }, { status: 404 });
  const { data, error } = await supabase.storage.from("receipts").download(row.storage_path);
  if (error || !data) return NextResponse.json({ error: await uiT("Couldn't load the photo.") }, { status: 404 });
  return new Response(await data.arrayBuffer(), {
    headers: { "Content-Type": row.mime, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/** Explicit receipt deletion. The photo file is removed too. */
export async function DELETE(_request: Request, { params }: Ctx) {
  const { id, receiptId } = await params;
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: await uiT("Please sign in.") }, { status: 401 });
  const { data: row } = await supabase.from("job_receipts").select("storage_path").eq("id", receiptId).eq("invoice_id", id).maybeSingle();
  if (!row) return NextResponse.json({ error: await uiT("Receipt not found.") }, { status: 404 });
  const { error } = await supabase.from("job_receipts").delete().eq("id", receiptId).eq("invoice_id", id);
  if (error) return NextResponse.json({ error: await uiT("Couldn't delete. Try again.") }, { status: 500 });
  await supabase.storage.from("receipts").remove([row.storage_path]);
  return NextResponse.json({ ok: true });
}

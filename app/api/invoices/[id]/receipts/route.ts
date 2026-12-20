import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { MAX_RECEIPT_BYTES, RECEIPT_MIME } from "@/lib/job-costs-api";
import { uiT } from "@/lib/ui-server";

type Ctx = { params: Promise<{ id: string }> };

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Upload a receipt photo (already compressed on the phone to 2 MB or less). Stored privately under the owner's folder. */
export async function POST(request: Request, { params }: Ctx) {
  const { id } = await params;
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: await uiT("Please sign in.") }, { status: 401 });

  const { data: invoice } = await supabase.from("invoices").select("id, doc_type").eq("id", id).maybeSingle();
  if (!invoice) return NextResponse.json({ error: await uiT("Invoice not found.") }, { status: 404 });
  if (invoice.doc_type === "estimate") return NextResponse.json({ error: await uiT("Turn the estimate into an invoice first.") }, { status: 409 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const expenseId = form?.get("expense_id");
  if (!(file instanceof File)) return NextResponse.json({ error: await uiT("Choose a photo.") }, { status: 400 });
  if (!(RECEIPT_MIME as readonly string[]).includes(file.type)) return NextResponse.json({ error: await uiT("Use a JPG, PNG or WebP photo.") }, { status: 400 });
  if (file.size < 1 || file.size > MAX_RECEIPT_BYTES) return NextResponse.json({ error: await uiT("Photo is too large. It must be 2 MB or less.") }, { status: 413 });

  if (typeof expenseId === "string" && expenseId) {
    const { data: exp } = await supabase.from("job_expenses").select("id").eq("id", expenseId).eq("invoice_id", id).maybeSingle();
    if (!exp) return NextResponse.json({ error: await uiT("Expense not found.") }, { status: 404 });
  }

  const path = `${user.id}/${id}/${crypto.randomUUID()}.${EXT[file.type]}`;
  const bytes = Buffer.from(await file.arrayBuffer());
  const up = await supabase.storage.from("receipts").upload(path, bytes, { contentType: file.type, upsert: false });
  if (up.error) return NextResponse.json({ error: await uiT("Couldn't upload the photo. Try again.") }, { status: 500 });

  const { data, error } = await supabase
    .from("job_receipts")
    .insert({
      user_id: user.id,
      invoice_id: id,
      expense_id: typeof expenseId === "string" && expenseId ? expenseId : null,
      storage_path: path,
      bytes: bytes.length,
      mime: file.type,
    })
    .select("id")
    .single();
  if (error || !data) {
    await supabase.storage.from("receipts").remove([path]);
    return NextResponse.json({ error: await uiT("Couldn't save the photo. Try again.") }, { status: 500 });
  }
  return NextResponse.json({ id: data.id });
}

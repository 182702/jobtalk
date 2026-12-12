import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * The customer's browser calls this after the invoice link has been open for a moment.
 * Link scanners and chat previews don't run the page, so they never count as a view.
 * The contractor opening their own link doesn't count either.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[a-f0-9]{32,80}$/.test(token)) return new NextResponse(null, { status: 204 });
  const {
    data: { user },
  } = await (await createClient()).auth.getUser();
  const { error } = await createAdminClient().rpc("mark_invoice_viewed", { p_token: token, p_viewer: user?.id ?? null });
  if (error) console.error("view: not recorded", error.message); // e.g. the 0014 migration hasn't run
  return new NextResponse(null, { status: 204 });
}

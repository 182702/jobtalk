import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Used by offline sync and the offline screen. Tells the phone which account is signed in
 * right now, so it uploads only that account's waiting invoices. It does not look at any
 * invoices: duplicates are prevented by the request key in create_invoice (migration 0015).
 */
export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ userId: user.id });
}

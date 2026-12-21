import { NextResponse } from "next/server";
import { sessionState } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

/**
 * Used by offline sync and the offline screen. Tells the phone which account is signed in
 * right now, so it uploads only that account's waiting invoices. It does not look at any
 * invoices: duplicates are prevented by the request key in create_invoice (migration 0015).
 *
 * 200 = signed in. 401 = signed out (no session, or the auth server rejected it).
 * 503 = could not check (network or server failure). The phone keeps its cache and tries later.
 */
export async function POST() {
  const supabase = await createClient();
  const state = await sessionState(supabase);
  if (state.status === "ok") return NextResponse.json({ userId: state.userId });
  if (state.status === "signed-out") return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ error: "Could not check sign-in" }, { status: 503 });
}

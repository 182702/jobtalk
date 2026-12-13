import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

/**
 * Used by offline sync. Tells the phone who is signed in, and whether an invoice
 * with the same note, date and customer already exists (so a retry after a lost
 * response does not create a second invoice). Only the signed-in account's own
 * invoices are checked.
 */
const Body = z.object({
  note: z.string().max(1200).optional(),
  issued_on: z.string().max(10).optional(),
  customer_name: z.string().max(200).optional(),
  // Milliseconds the phone measured between its first attempt and now. Only a duration is
  // sent, so a wrong phone clock does not affect the check.
  elapsed_ms: z.number().int().min(0).max(7 * 24 * 3600 * 1000).optional(),
});

// Extra margin for the time it took the request to reach the server.
const CLOCK_SLACK_MS = 2 * 60 * 1000;

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const { note, issued_on, customer_name, elapsed_ms } = parsed.data;
  if (!note) return NextResponse.json({ userId: user.id });

  let query = supabase.from("invoices").select("id").eq("user_id", user.id).eq("original_note", note).eq("customer_name", customer_name ?? "");
  if (issued_on) query = query.eq("issued_on", issued_on);
  if (elapsed_ms !== undefined) {
    // The server's own clock: now, minus the phone-measured time since the first attempt.
    query = query.gte("created_at", new Date(Date.now() - elapsed_ms - CLOCK_SLACK_MS).toISOString());
  }
  const { data, error } = await query.order("created_at", { ascending: false }).limit(1);
  if (error) return NextResponse.json({ error: "Check failed" }, { status: 500 });
  return NextResponse.json({ userId: user.id, exists: !!data?.length, id: data?.[0]?.id ?? null });
}

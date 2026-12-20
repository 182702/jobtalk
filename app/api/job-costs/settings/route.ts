import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { settingsBody } from "@/lib/job-costs-api";
import { uiT } from "@/lib/ui-server";

/** Save the contractor's private hourly labor cost. Never shown to customers. Changing it does not change saved jobs. */
export async function PUT(request: Request) {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: await uiT("Please sign in.") }, { status: 401 });
  const body = settingsBody.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: await uiT("Check the amount and try again.") }, { status: 400 });
  const { error } = await supabase
    .from("contractor_cost_settings")
    .upsert({ user_id: user.id, labor_hourly_cost_cents: body.data.labor_hourly_cost_cents, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) return NextResponse.json({ error: await uiT("Couldn't save. Try again.") }, { status: 500 });
  return NextResponse.json({ ok: true });
}

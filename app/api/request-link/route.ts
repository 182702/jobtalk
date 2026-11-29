import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { slugify } from "@/lib/job-request";
import { createAdminClient } from "@/lib/supabase/admin";
import { uiT } from "@/lib/ui-server";

/** Turn on the job request link: picks a free address from the business name. */
export async function POST() {
  const { supabase, user } = await getUser();
  if (!user) return NextResponse.json({ error: await uiT("Please sign in.") }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("business_name, request_slug").eq("id", user.id).single();
  if (profile?.request_slug) return NextResponse.json({ slug: profile.request_slug });
  const base = slugify(profile?.business_name ?? "");
  if (!base) return NextResponse.json({ error: await uiT("Add your business name in Settings first.") }, { status: 400 });

  const admin = createAdminClient();
  for (let n = 1; n <= 20; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const { error } = await admin.from("profiles").update({ request_slug: slug }).eq("id", user.id);
    if (!error) return NextResponse.json({ slug });
    if (error.code !== "23505") {
      console.error("request link: save failed", error.message); // e.g. the 0013 migration hasn't run
      return NextResponse.json({ error: await uiT("Something went wrong. Try again.") }, { status: 500 });
    }
  }
  return NextResponse.json({ error: await uiT("Something went wrong. Try again.") }, { status: 500 });
}

/** Turn the link off. The address is freed; leads already received stay. */
export async function DELETE() {
  const { user } = await getUser();
  if (!user) return NextResponse.json({ error: await uiT("Please sign in.") }, { status: 401 });
  const { error } = await createAdminClient().from("profiles").update({ request_slug: null }).eq("id", user.id);
  if (error) return NextResponse.json({ error: await uiT("Something went wrong. Try again.") }, { status: 500 });
  return NextResponse.json({ ok: true });
}

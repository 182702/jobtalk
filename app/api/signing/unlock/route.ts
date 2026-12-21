import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Leaves signing mode. The contractor must re-enter their password for this same account.
 * A different account's password is refused, so a customer cannot unlock the phone.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { password?: unknown };
  const password = typeof body.password === "string" ? body.password : "";
  if (!password) return NextResponse.json({ error: "Enter your password." }, { status: 400 });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !user.email) return NextResponse.json({ error: "Sign in first." }, { status: 401 });

  const { data, error } = await supabase.auth.signInWithPassword({ email: user.email, password });
  if (error || !data.user || data.user.id !== user.id) {
    return NextResponse.json({ error: "That password is not right." }, { status: 403 });
  }

  // Only this route removes a lock: the owner's session has no delete right on signing_locks (migration 0019),
  // so the lock can't be cleared without the password checked above. Scoped to this account's own row.
  const { error: delError } = await createAdminClient().from("signing_locks").delete().eq("user_id", user.id);
  if (delError) return NextResponse.json({ error: "Couldn't leave signing mode. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true });
}

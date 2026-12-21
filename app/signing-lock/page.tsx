import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { SigningLockForm } from "@/components/SigningLockForm";
import { createClient } from "@/lib/supabase/server";
import { getUiLang } from "@/lib/ui-server";

export const metadata = { title: "Signing mode" };

/**
 * Shown while signing mode is on. It shows no invoice, customer or cost data: only the
 * password form that returns the phone to the contractor.
 */
export default async function SigningLockPage({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: lock, error } = await supabase.from("signing_locks").select("invoice_id").maybeSingle();
  // No lock: nothing to re-enter. A lookup error keeps this page up (the proxy fails closed).
  if (!error && !lock) redirect("/invoices");
  const lang = await getUiLang();
  const theme = (await cookies()).get("vb_theme")?.value === "light" ? "light" : "dark";
  const saved = sp.saved === "approve" || sp.saved === "complete" ? sp.saved : null;
  return (
    <div lang={lang} data-theme={theme} className="appShell authed">
      <main className="lockPage">
        <SigningLockForm lang={lang} saved={saved} failed={!!error} />
      </main>
    </div>
  );
}

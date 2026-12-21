import Link from "next/link";
import { AppNav } from "@/components/AppNav";
import { FeedbackButton } from "@/components/FeedbackButton";
import { OfflineSync } from "@/components/OfflineSync";
import { SignOutForm } from "@/components/SignOutForm";
import { Icon } from "@/components/Icon";
import { LangSwitch } from "@/components/LangSwitch";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { translator } from "@/lib/ui";
import { getUiLang } from "@/lib/ui-server";

/** Top bar, navigation and feedback button for the app pages (everything except the home page). */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const lang = await getUiLang();
  const T = translator(lang);
  const theme = (await cookies()).get("vb_theme")?.value === "light" ? "light" : "dark";
  // Settings the offline voice screen needs (saved on the phone). Signed-out visitors skip this.
  // While signing mode is on, the app's links and menus are not rendered at all: no links to
  // private pages on the customer's screen, and nothing for the browser to prefetch.
  const { data: lockRow } = user ? await supabase.from("signing_locks").select("invoice_id").maybeSingle() : { data: null };
  const locked = !!lockRow;
  const { data: prof } = user ? await supabase.from("profiles").select("business_name, hourly_rate_cents, tax_rate_bps").eq("id", user.id).maybeSingle() : { data: null };

  return (
    <div lang={lang} data-theme={theme} className={user ? "appShell authed" : "appShell"}>
      <header className="topbar">
        <div className={user ? "in authed" : "in"}>
          <Link className="logo" href={user ? "/invoices" : "/"}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/icon.png" alt="" width={32} height={32} />
            <span className="logoText">
              VoiceBill <span>Pro</span>
            </span>
          </Link>
          {user && !locked && <AppNav lang={lang} />}
          <div className="topActions">
            {user ? (
              <>
                {!locked && <FeedbackButton lang={lang} placement="top" />}
                <LangSwitch lang={lang} />
                {!locked && (
                  <SignOutForm lang={lang} userId={user.id} className="navOut">
                    <button type="submit" className="iconBtn" aria-label={T("Log out")} title={T("Log out")}>
                      <Icon name="logout" size={20} />
                    </button>
                  </SignOutForm>
                )}
              </>
            ) : (
              <>
                <LangSwitch lang={lang} />
                <Link className="topLink" href="/login">
                  {T("Log in")}
                </Link>
                <Link className="btn small" href="/signup">
                  {T("Sign up")}
                </Link>
              </>
            )}
          </div>
        </div>
      </header>
      {children}
      {user && !locked && <FeedbackButton lang={lang} placement="float" />}
      {user && prof && !locked && (
        <OfflineSync userId={user.id} hourlyRateCents={prof.hourly_rate_cents ?? 0} taxRateBps={prof.tax_rate_bps ?? 0} />
      )}
    </div>
  );
}

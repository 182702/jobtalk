import Link from "next/link";
import { AppNav } from "@/components/AppNav";
import { FeedbackButton } from "@/components/FeedbackButton";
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
          {user && <AppNav lang={lang} />}
          <div className="topActions">
            {user ? (
              <>
                <LangSwitch lang={lang} />
                <form action="/auth/signout" method="post" className="navOut">
                  <button type="submit" className="iconBtn" aria-label={T("Log out")} title={T("Log out")}>
                    <Icon name="logout" size={20} />
                  </button>
                </form>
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
      {user && <FeedbackButton lang={lang} />}
    </div>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/Icon";
import { translator, type UiLang } from "@/lib/ui";

const TABS: { href: string; label: string; icon: IconName; match: string[] }[] = [
  { href: "/invoices", label: "Home", icon: "home", match: ["/invoices"] },
  { href: "/leads", label: "Leads", icon: "leads", match: ["/leads"] },
  { href: "/customers", label: "Customers", icon: "customers", match: ["/customers"] },
  { href: "/settings", label: "Settings", icon: "settings", match: ["/settings", "/billing"] },
];

/** Bottom tab bar on phones (side links on wide screens), with the big orange voice button in the middle. */
export function AppNav({ lang }: { lang: UiLang }) {
  const T = translator(lang);
  const path = usePathname() ?? "";
  const on = (m: string[]) => m.some((p) => path === p || path.startsWith(p + "/"));
  const tab = (t: (typeof TABS)[number]) => (
    <Link key={t.href} href={t.href} className={`tabItem${on(t.match) ? " on" : ""}`} aria-current={on(t.match) ? "page" : undefined}>
      <Icon name={t.icon} />
      <span>{T(t.label)}</span>
    </Link>
  );
  return (
    <nav className="tabbar" aria-label={T("Main menu")}>
      {tab(TABS[0])}
      {tab(TABS[1])}
      <Link href="/new" className={`tabMic${path === "/new" ? " on" : ""}`} aria-label={T("New invoice")}>
        <span className="tabMicBtn">
          <Icon name="mic" size={26} strokeWidth={2.2} />
        </span>
        <span>{T("New")}</span>
      </Link>
      {tab(TABS[2])}
      {tab(TABS[3])}
    </nav>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/Icon";
import { translator, type UiLang } from "@/lib/ui";

const TABS: { href: string; label: string; icon: IconName; match: string[] }[] = [
  { href: "/invoices", label: "Invoices", icon: "invoice", match: ["/invoices"] },
  { href: "/customers", label: "Customers", icon: "customers", match: ["/customers"] },
  { href: "/leads", label: "Leads", icon: "leads", match: ["/leads"] },
  { href: "/settings", label: "Settings", icon: "settings", match: ["/settings", "/billing"] },
];

/**
 * Bottom tab bar on phones: Invoices | Customers | Speak | Leads | Settings.
 * The five equal columns put the orange voice button at the exact horizontal center.
 * On wide screens the same links sit in the top bar.
 */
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
  const speakOn = path === "/new";
  return (
    <nav className="tabbar" aria-label={T("Main menu")}>
      {tab(TABS[0])}
      {tab(TABS[1])}
      <Link href="/new" className={`tabMic${speakOn ? " on" : ""}`} aria-label={T("New invoice")} aria-current={speakOn ? "page" : undefined}>
        <span className="tabMicBtn">
          <Icon name="mic" size={30} strokeWidth={2.2} />
        </span>
        <span>{T("Speak")}</span>
      </Link>
      {tab(TABS[2])}
      {tab(TABS[3])}
    </nav>
  );
}

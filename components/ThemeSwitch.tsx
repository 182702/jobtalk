"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { translator, type UiLang } from "@/lib/ui";

export const THEME_COOKIE = "vb_theme";

/** Dark (default) or light for outdoor use. Saved on this device, applied on the next page. */
export function ThemeSwitch({ theme, lang }: { theme: "dark" | "light"; lang: UiLang }) {
  const T = translator(lang);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  function choose(t: "dark" | "light") {
    if (t === theme) return;
    setBusy(true);
    document.cookie = `${THEME_COOKIE}=${t}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  }
  return (
    <div className="card">
      <h2>{T("Screen mode")}</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        {T("Light mode is easier to read in direct sun. Dark mode is easier at night.")}
      </p>
      <div className="seg big" role="group" aria-label={T("Screen mode")}>
        <button type="button" className={theme === "dark" ? "on" : ""} aria-pressed={theme === "dark"} disabled={busy} onClick={() => choose("dark")}>
          {T("Dark")}
        </button>
        <button type="button" className={theme === "light" ? "on" : ""} aria-pressed={theme === "light"} disabled={busy} onClick={() => choose("light")}>
          {T("Light (outdoors)")}
        </button>
      </div>
    </div>
  );
}

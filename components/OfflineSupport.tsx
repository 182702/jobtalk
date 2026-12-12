"use client";

import { useEffect } from "react";
import { useOnline } from "@/lib/offline/use-online";
import { translator, type UiLang } from "@/lib/ui";

/** Small Online / Offline pill for the top bar. */
export function ConnectionBadge({ lang }: { lang: UiLang }) {
  const T = translator(lang);
  const online = useOnline();
  return (
    <span className={`netBadge ${online ? "on" : "off"}`} title={online ? T("Online") : T("Offline")}>
      <i aria-hidden="true" />
      {online ? T("Online") : T("Offline")}
    </span>
  );
}

/**
 * Installs the service worker for signed-in contractors (production only) and shows a notice under
 * the top bar while the device is offline.
 */
export function OfflineSupport({ lang }: { lang: UiLang }) {
  const T = translator(lang);
  const online = useOnline();

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {});
  }, []);

  if (online) return null;
  return (
    <div className="offlineBar" role="status">
      {T("You're offline. Features that need the internet, like emailing invoices and card payments, will not work until you reconnect.")}
    </div>
  );
}

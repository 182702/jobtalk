"use client";

import { useEffect } from "react";

/** Tells the contractor the customer opened the invoice: once per browser tab, after it has been visible for a moment. */
export function ViewPing({ token }: { token: string }) {
  useEffect(() => {
    const key = `vb-viewed-${token}`;
    try {
      if (sessionStorage.getItem(key)) return;
    } catch {}
    const timer = setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      try {
        sessionStorage.setItem(key, "1");
      } catch {}
      fetch(`/api/view/${token}`, { method: "POST", keepalive: true }).catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  }, [token]);
  return null;
}

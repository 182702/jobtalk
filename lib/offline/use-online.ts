"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/**
 * Whether the device reports a network connection. Always "online" on the server and during the
 * first render, so there is no hydration mismatch. This is the device's own report: it can say
 * "online" on Wi-Fi with no internet, so saving and syncing must still handle failed requests.
 */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

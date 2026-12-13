import type { OfflineLang } from "@/lib/offline/rule-parse";

/**
 * How voice input will work on this phone. Only "on-device" can work with no signal, and
 * even then it is verified only after a recording succeeds while offline (see OfflineVoice).
 */
export type VoiceMode = "keyboard" | "on-device-ready" | "on-device-download" | "on-device-unavailable" | "needs-internet";

export const SPEECH_LANG: Record<OfflineLang, string> = { en: "en-US", es: "es-US" };

type AvailableCtor = { available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string> };

/** Asks the browser whether on-device speech is installed for this language. */
export async function detectVoiceMode(lang: OfflineLang, SR: AvailableCtor | null): Promise<VoiceMode> {
  if (!SR) return "keyboard";
  if (typeof SR.available !== "function") return "needs-internet";
  try {
    // A browser that never answers must not leave the mic button stuck.
    const timeout = new Promise<string>((resolve) => setTimeout(() => resolve("unknown"), 4000));
    const state = await Promise.race([SR.available({ langs: [SPEECH_LANG[lang]], processLocally: true }), timeout]);
    if (state === "available") return "on-device-ready";
    if (state === "downloadable" || state === "downloading") return "on-device-download";
    if (state === "unavailable") return "on-device-unavailable";
    return "needs-internet";
  } catch {
    return "needs-internet";
  }
}

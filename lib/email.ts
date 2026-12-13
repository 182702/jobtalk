import "server-only";
import { Resend } from "resend";
import { requireEnv } from "@/lib/env";
import { previewEmailsDisabled } from "@/lib/preview-flags";

/**
 * Preview safety switch: with PREVIEW_DISABLE_EMAIL=1 nothing is sent to anyone.
 * Emails are logged instead, so previews and tests can never reach real customers.
 */
export function emailsDisabled(): boolean {
  return previewEmailsDisabled(process.env);
}

type SendResult = { data: { id: string } | null; error: null };
const blocked = {
  emails: {
    send: async (payload: { to?: unknown; subject?: unknown }): Promise<SendResult> => {
      console.log("[preview] email blocked:", JSON.stringify({ to: payload.to, subject: payload.subject }));
      return { data: { id: "preview-blocked" }, error: null };
    },
  },
} as unknown as Resend;

let client: Resend | null = null;
export function resend(): Resend {
  if (emailsDisabled()) return blocked;
  client ??= new Resend(requireEnv("RESEND_API_KEY"));
  return client;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

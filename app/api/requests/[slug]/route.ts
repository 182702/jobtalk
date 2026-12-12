import { createHash } from "node:crypto";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { emailsDisabled, escapeHtml, resend } from "@/lib/email";
import { appUrl } from "@/lib/env";
import { REQUEST_STRINGS, safeFirstName, SLUG_RE } from "@/lib/job-request";
import { ymd } from "@/lib/leads";
import { createAdminClient } from "@/lib/supabase/admin";

const PER_DEVICE_PER_DAY = 5;
const PER_CONTRACTOR_PER_DAY = 50;

const body = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(7).max(40),
  email: z.union([z.literal(""), z.string().trim().email().max(200)]).default(""),
  job: z.string().trim().min(1).max(1000),
  address: z.string().trim().max(200).default(""),
  lang: z.enum(["en", "es"]).default("en"),
  website: z.string().max(200).default(""), // honeypot: people never see this field
});

function deviceKey(request: Request): string {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  return createHash("sha256").update(`voicebill-request:${ip}`).digest("hex").slice(0, 32);
}

type Ctx = { params: Promise<{ slug: string }> };

/** A customer sends a job request from a contractor's public page. It becomes a lead. */
export async function POST(request: Request, { params }: Ctx) {
  const { slug } = await params;
  const json = await request.json().catch(() => null);
  const S = REQUEST_STRINGS[(json as { lang?: string } | null)?.lang === "es" ? "es" : "en"];
  if (!SLUG_RE.test(slug)) return NextResponse.json({ error: S.off }, { status: 404 });
  const input = body.safeParse(json);
  if (!input.success) return NextResponse.json({ error: S.error }, { status: 400 });
  const d = input.data;
  if (d.website) return NextResponse.json({ ok: true }); // a bot filled the hidden field: pretend it worked

  const admin = createAdminClient();
  const { data: owner } = await admin.from("profiles").select("id, email, business_name").eq("request_slug", slug).maybeSingle();
  if (!owner) return NextResponse.json({ error: S.off }, { status: 404 });

  const { data: allowed, error: limitError } = await admin.rpc("check_request_limit", {
    p_ip: deviceKey(request),
    p_owner: owner.id,
    p_per_ip_day: PER_DEVICE_PER_DAY,
    p_per_owner_day: PER_CONTRACTOR_PER_DAY,
  });
  if (limitError) {
    console.error("request: limit check failed", limitError.message);
    return NextResponse.json({ error: S.error }, { status: 503 });
  }
  if (!allowed) return NextResponse.json({ error: S.limit }, { status: 429 });

  const job = d.job.length > 300 ? d.job.slice(0, 297) + "…" : d.job;
  const { data: lead, error } = await admin
    .from("leads")
    .insert({
      user_id: owner.id,
      name: d.name,
      phone: d.phone,
      email: d.email,
      address: d.address,
      job,
      source: "Request link",
      stage: "new",
      follow_up_on: ymd(), // shows in "Follow up today" right away
      follow_up_note: d.lang === "es" ? "Nueva solicitud: responder" : "New request: reply",
      notes: d.job.length > 300 ? d.job : "",
    })
    .select("id")
    .single();
  if (error || !lead) {
    console.error("request: lead insert failed", error?.message);
    return NextResponse.json({ error: S.error }, { status: 500 });
  }

  const business = owner.business_name || "the business";
  const from = process.env.EMAIL_FROM;
  const simulated = emailsDisabled();
  const sentConfirmation = !!(d.email && from && process.env.RESEND_API_KEY) && !simulated;
  if (from && process.env.RESEND_API_KEY) {
    after(async () => {
      const mail = resend();
      try {
        const rows: [string, string][] = [
          ["Name", d.name],
          ["Phone", d.phone],
          ["Email", d.email],
          ["Address", d.address],
          ["Job", d.job],
        ];
        const url = `${appUrl()}/leads/${lead.id}`;
        await mail.emails.send({
          from,
          to: owner.email,
          replyTo: d.email || undefined,
          subject: `📋 New job request: ${d.name}`,
          text: `New job request from your VoiceBill Pro link.\n\n${rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nOpen it in Lead Tracker: ${url}`,
          html: `<div style="font:16px/1.5 system-ui,sans-serif;color:#1c1c1a"><p>📋 <b>New job request</b> from your VoiceBill Pro link.</p><table style="border-collapse:collapse">${rows
            .filter(([, v]) => v)
            .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b6a64;vertical-align:top">${k}</td><td style="padding:4px 0;white-space:pre-wrap">${escapeHtml(v)}</td></tr>`)
            .join("")}</table><p><a href="${url}" style="display:inline-block;background:#ff7900;color:#101114;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600">Open in Lead Tracker</a></p></div>`,
        });
      } catch (err) {
        console.error("request: contractor email failed", err);
      }
      if (!d.email) return;
      try {
        // Only the business name and a letters-only first name go into this email, so the form can't be used to send other text.
        const text = S.mailBody(safeFirstName(d.name), business);
        await mail.emails.send({
          from,
          to: d.email,
          replyTo: owner.email,
          subject: S.mailSubject(business),
          text,
          html: `<div style="font:16px/1.5 system-ui,sans-serif;color:#1c1c1a;white-space:pre-wrap">${escapeHtml(text)}</div>`,
        });
      } catch (err) {
        console.error("request: confirmation email failed", err);
      }
    });
  }
  return NextResponse.json({ ok: true, emailed: sentConfirmation, simulated: simulated && !!d.email });
}

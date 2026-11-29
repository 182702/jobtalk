import type { Metadata } from "next";
import { headers } from "next/headers";
import { RequestForm } from "@/components/RequestForm";
import { REQUEST_STRINGS, SLUG_RE, type RequestLang } from "@/lib/job-request";
import { createAdminClient } from "@/lib/supabase/admin";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ lang?: string }> };

async function business(slug: string): Promise<string | null> {
  if (!SLUG_RE.test(slug)) return null;
  const { data } = await createAdminClient().from("profiles").select("business_name").eq("request_slug", slug).maybeSingle();
  return data ? data.business_name || "" : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const name = await business((await params).slug);
  return { title: name ? `Request a job · ${name}` : "Request a job", robots: { index: false } };
}

/** Public page where a contractor's customers send a job request. No account needed. */
export default async function RequestPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { lang: q } = await searchParams;
  const accept = (await headers()).get("accept-language") ?? "";
  const lang: RequestLang = q === "es" || q === "en" ? q : accept.trim().toLowerCase().startsWith("es") ? "es" : "en";
  const name = await business(slug);
  const S = REQUEST_STRINGS[lang];

  return (
    <main className="reqPage" lang={lang}>
      {name === null ? (
        <div className="card">
          <p style={{ margin: 0 }}>{S.off}</p>
        </div>
      ) : (
        <RequestForm slug={slug} business={name || "VoiceBill Pro"} lang={lang} />
      )}
      <p className="reqPowered">
        <a href="https://www.voicebillpro.com">{S.powered}</a>
      </p>
    </main>
  );
}

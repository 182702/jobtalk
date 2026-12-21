import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { authCookieOptions } from "@/lib/supabase/cookies";
import { LOCK_API_STATUS, lockAllows } from "@/lib/signing-lock";

// Pages that need a signed-in user.
const PROTECTED = ["/start", "/new", "/invoices", "/leads", "/customers", "/settings", "/billing", "/admin"];

// Signed-in visitors skip the log-in and sign-up pages.
const GUEST_ONLY = ["/login", "/signup"];

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, { ...options, ...authCookieOptions(request.nextUrl.hostname) }));
        },
      },
    },
  );

  // Refreshes the session cookie if needed.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;

  // Signing mode: while an invoice is handed to a customer, only its signing screen and a few
  // non-private routes are reachable. A failed lookup also locks (fails closed); the lock page
  // is the one place still reachable then, so the lock can never redirect into itself.
  if (user) {
    const { data: lock, error: lockError } = await supabase.from("signing_locks").select("invoice_id").maybeSingle();
    const allowed = lockError
      ? path === "/signing-lock"
      : !lock || lockAllows(request.method, path, lock.invoice_id);
    if (!allowed) {
      if (path.startsWith("/api/")) {
        return NextResponse.json({ error: "Signing mode is on. Sign in again on this phone to continue." }, { status: LOCK_API_STATUS });
      }
      const url = request.nextUrl.clone();
      url.pathname = "/signing-lock";
      url.search = "";
      return NextResponse.redirect(url);
    }
  }
  if (!user && PROTECTED.some((p) => path === p || path.startsWith(p + "/"))) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(path)}`;
    return NextResponse.redirect(url);
  }
  if (user && GUEST_ONLY.includes(path) && !request.nextUrl.searchParams.has("error")) {
    const url = request.nextUrl.clone();
    // Honor a safe ?next= (e.g. the home page's Lead Tracker button), else go to invoices.
    const next = request.nextUrl.searchParams.get("next") ?? "";
    url.pathname = next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next.split("?")[0] : "/invoices";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  // Skip static files, the Stripe webhook (raw body), public invoice links, and public job request pages.
  // The home page ("/") is static and needs no session check, so it's skipped too.
  matcher: ["/((?!$|_next/static|_next/image|favicon.ico|icon|manifest|robots.txt|sitemap.xml|brand/|api/stripe/webhook|api/stripe/connect-webhook|api/requests/|i/|r/).*)"],
};

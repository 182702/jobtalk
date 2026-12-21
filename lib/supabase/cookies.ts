/**
 * Session cookie flags. The Secure attribute is on for every real host (HTTPS in production).
 * It is off only for the local sandbox hosts, because browsers drop Secure cookies sent over
 * plain http except on localhost. The lifetime is NOT set here: the Supabase library keeps its
 * existing 400-day default, so changing the flags does not shorten sessions.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export function secureCookieFor(hostname: string): boolean {
  const host = hostname.split(":")[0].toLowerCase();
  return !LOCAL_HOSTS.has(host) && !LOCAL_HOSTS.has(hostname.toLowerCase());
}

export function authCookieOptions(hostname: string): { secure: boolean } {
  return { secure: secureCookieFor(hostname) };
}

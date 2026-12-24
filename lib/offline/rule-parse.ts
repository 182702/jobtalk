import type { LineItem } from "@/lib/types";

/**
 * Offline job-note parser. No AI and no network: it reads hours, hourly rate,
 * prices, a customer name and an email from the note with simple rules.
 * It never invents a price: an item with no price in the note is $0 and the
 * contractor fixes it in the review screen. Used only when the phone is offline.
 */

export type OfflineLang = "en" | "es";
export type OfflineParse = { customer_name: string; customer_email: string; items: LineItem[]; notes: string };

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12,
};
const NUM = `\\d+(?:\\.\\d+)?|${Object.keys(NUMBER_WORDS).join("|")}`;
// "3 hours", "two and a half hours", "dos horas y media", "2.5 hrs", "3 horas"
const HOURS_RE = new RegExp(`\\b(${NUM})(\\s+and a half|\\s+and half)?\\s*(?:hours?|hrs?|horas?)\\b(\\s+y media)?`, "i");
const MONEY_RE = /\$\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)(?:\s*(?:dollars|dólares|dolares|bucks)\b)?|\b(\d+(?:,\d{3})*(?:\.\d{1,2})?)\s*(?:dollars|dólares|dolares|bucks)\b/i;
const SUMMARY = "(?:(?:grand |invoice )?total(?: is)?|sub\\s*total|total general|total de la factura)";
const RATE_SUFFIX_RE = /^\s*(?:\/\s*(?:hr|h|hour)|(?:per|an)\s+hour|por\s+hora)\b/i;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const NAME_RE = /\b(?:[Ff]or|[Pp]ara)\s+((?:[A-ZÁÉÍÓÚÑ][\p{L}'-]+)(?:\s+[A-ZÁÉÍÓÚÑ][\p{L}'-]+){0,2})/u;

function toNumber(s: string): number {
  const w = s.toLowerCase();
  if (w in NUMBER_WORDS) return NUMBER_WORDS[w];
  return parseFloat(w);
}

/** Hours in a clause, or null. "two and a half hours" and "dos horas y media" add a half. */
export function findHours(clause: string): number | null {
  const m = clause.match(HOURS_RE);
  if (!m) return null;
  const n = toNumber(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const half = !!(m[2] || m[3]);
  return n + (half ? 0.5 : 0);
}

/** Dollars in a clause as cents, or null. */
export function findMoneyCents(clause: string): number | null {
  const m = clause.match(MONEY_RE);
  if (!m) return null;
  const dollars = parseFloat((m[1] ?? m[2]).replace(/,/g, ""));
  return Number.isFinite(dollars) ? Math.round(dollars * 100) : null;
}

function cleanDescription(clause: string): string {
  let s = clause
    .replace(EMAIL_RE, " ")
    .replace(new RegExp(MONEY_RE.source, "gi"), " ")
    .replace(/\b(?:[Ff]or|[Pp]ara)\s+(?:[A-ZÁÉÍÓÚÑ][\p{L}'-]+)(?:\s+[A-ZÁÉÍÓÚÑ][\p{L}'-]+){0,2}/gu, " ");
  s = s.replace(/\s+/g, " ").trim();
  // Drop connecting words left at the start or end ("at", "de", "a", "por").
  s = s.replace(/^(?:at|a|de|del|por|the|el|la|un|una|for)\s+/i, "");
  s = s.replace(/\s+(?:at|a|de|por|for|the|el|la)$/i, "");
  s = s.replace(/^[\s:–—-]+|[\s:–—-]+$/g, "");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * A speech transcript may have no punctuation. Separate each explicit price
 * rather than silently discarding every amount after the first. Support both
 * description-before-price and price-before-description (e.g. "$40 disposal").
 */
function splitPrices(clause: string): string[] {
  const parts: string[] = [];
  let rest = clause.trim();
  while (rest) {
    const prices = rest.matchAll(new RegExp(MONEY_RE.source, "gi"));
    const first = prices.next().value;
    const second = prices.next().value;
    if (!first || !second) {
      parts.push(rest);
      break;
    }
    const priceEnd = first.index + first[0].length;
    const rateSuffix = rest.slice(priceEnd).match(RATE_SUFFIX_RE);
    let end = priceEnd + (rateSuffix?.[0].length ?? 0);
    // A rate can precede the duration: "$85/hr for 2 hours".
    if (rateSuffix && findHours(rest.slice(0, end)) === null) {
      const after = rest.slice(end, second.index);
      const duration = after.match(HOURS_RE);
      if (duration && /^(?:\s*(?:for|por))?\s*$/i.test(after.slice(0, duration.index))) {
        end += (duration.index ?? 0) + duration[0].length;
      } else if (first.index === 0) end = second.index;
    } else if (first.index === 0 && !rateSuffix) {
      // A leading price belongs to the description that follows it.
      const between = rest.slice(priceEnd, second.index);
      const summary = between.match(new RegExp(`\\b${SUMMARY}\\s*$`, "i"));
      end = summary ? priceEnd + (summary.index ?? 0) : second.index;
    }
    parts.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  return parts;
}

/** Split explicit separators without breaking a spoken fractional hour or thousands separator. */
function clauses(note: string): string[] {
  return note
    .split(/(?<!\d),|,(?!\d{3}(?:\D|$))|[;\n]+|\.(?=\s|$)/)
    .flatMap((p) => p.split(/\s+(?:and(?!\s+(?:a\s+)?half\b)|y(?!\s+media\b))\s+(?=[^]*\$|[^]*\d+\s*(?:dollars|dólares|dolares|bucks))/i))
    .flatMap(splitPrices)
    .map((c) => c.trim())
    .filter(Boolean);
}

export function parseOffline(note: string, lang: OfflineLang, defaultHourlyRateCents: number): OfflineParse {
  const text = note.trim();
  const nameMatch = text.match(NAME_RE);
  const emailMatch = text.match(EMAIL_RE);
  const items: LineItem[] = [];
  const laborName = lang === "es" ? "Mano de obra" : "Labor";

  const parts = clauses(text);
  parts.forEach((c, index) => {
    const hours = findHours(c);
    if (hours !== null) {
      const rate = findMoneyCents(c) ?? Math.max(0, defaultHourlyRateCents);
      items.push({ description: laborName, quantity: Math.round(hours * 100) / 100, rate_cents: rate });
      return;
    }
    const cents = findMoneyCents(c);
    if (cents !== null) {
      const desc = cleanDescription(c) || (lang === "es" ? "Cargo" : "Item");
      // Explicit invoice summaries are not additional charges. The editor
      // computes the total from the individual items instead.
      if (new RegExp(`^${SUMMARY}$`, "i").test(desc)) return;
      items.push({ description: desc.slice(0, 500), quantity: 1, rate_cents: cents });
      return;
    }
    // No price: kept as a $0 line so it shows in red for the contractor to fill in.
    // The opening sentence that only names the job and customer is not a line.
    if (index === 0 && nameMatch) return;
    const desc = cleanDescription(c);
    if (desc.length >= 3) items.push({ description: desc.slice(0, 500), quantity: 1, rate_cents: 0 });
  });

  return {
    customer_name: nameMatch ? nameMatch[1].trim().slice(0, 200) : "",
    customer_email: emailMatch ? emailMatch[0].slice(0, 200) : "",
    items,
    notes: "",
  };
}

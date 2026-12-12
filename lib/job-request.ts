// Job request link: a public page where customers ask for a job. Pure helpers (server and client).

export type RequestLang = "en" | "es";

/** "Lanzo Plumbing, LLC" -> "lanzo-plumbing-llc". Accents are dropped; result fits the 0013 check. */
export function slugify(name: string): string {
  const s = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 34)
    .replace(/-+$/g, "");
  return s.length >= 3 ? s : "";
}

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/** A first name that is safe to put in an email we send for someone else: letters only, short. */
export function safeFirstName(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return /^[\p{L}'-]{1,30}$/u.test(first) ? first : "";
}

/** The text a contractor sets as their phone's auto-reply while they're busy. */
export function busyText(business: string, link: string, lang: RequestLang): string {
  return lang === "es"
    ? `Hola, le escribe ${business}. Estoy en un trabajo ahora y le regreso la llamada pronto. Para agendar más rápido, mande los detalles aquí: ${link}`
    : `Hi, this is ${business}. I'm on a job right now and will get back to you soon. To get on my schedule faster, send your job details here: ${link}`;
}

export const REQUEST_STRINGS = {
  en: {
    title: (b: string) => `Request a job from ${b}`,
    sub: "Tell us what you need. We'll get back to you soon.",
    name: "Your name",
    phone: "Phone",
    email: "Email (optional)",
    emailHint: "Add it to get a confirmation.",
    job: "What do you need done?",
    jobPh: "e.g. Water heater is leaking in the garage",
    address: "Address (optional)",
    send: "Send request",
    sending: "Sending…",
    needName: "Add your name.",
    needPhone: "Add a phone number so they can reach you.",
    needJob: "Tell them what you need done.",
    badEmail: "Check the email address.",
    limit: "Too many requests from this device today. Please call or text instead.",
    error: "Couldn't send. Please try again.",
    off: "This request page isn't available.",
    thanks: "Request sent!",
    thanksBody: (b: string) => `${b} got your request and will reach out soon.`,
    thanksEmail: "We also sent a confirmation to your email.",
    simulatedEmail: "Preview only: the confirmation email was simulated and not sent.",
    powered: "Sent with VoiceBill Pro",
    // Confirmation email to the customer
    mailSubject: (b: string) => `We got your request: ${b}`,
    mailBody: (first: string, b: string) =>
      `${first ? `Hi ${first},` : "Hi,"}\n\nThanks for reaching out to ${b}. We got your request and will get back to you soon.\n\nIf it's urgent, just reply to this email.\n\n${b}`,
  },
  es: {
    title: (b: string) => `Pida un trabajo a ${b}`,
    sub: "Díganos qué necesita. Le respondemos pronto.",
    name: "Su nombre",
    phone: "Teléfono",
    email: "Correo (opcional)",
    emailHint: "Agréguelo para recibir una confirmación.",
    job: "¿Qué necesita?",
    jobPh: "ej. El calentador de agua gotea en la cochera",
    address: "Dirección (opcional)",
    send: "Mandar solicitud",
    sending: "Mandando…",
    needName: "Agregue su nombre.",
    needPhone: "Agregue un teléfono para que le puedan contactar.",
    needJob: "Díganos qué necesita.",
    badEmail: "Revise el correo.",
    limit: "Demasiadas solicitudes desde este equipo hoy. Por favor llame o mande un mensaje.",
    error: "No se pudo mandar. Intente de nuevo.",
    off: "Esta página de solicitudes no está disponible.",
    thanks: "¡Solicitud enviada!",
    thanksBody: (b: string) => `${b} recibió su solicitud y le contactará pronto.`,
    thanksEmail: "También le mandamos una confirmación a su correo.",
    simulatedEmail: "Solo vista previa: el correo de confirmación fue simulado y no se mandó.",
    powered: "Enviado con VoiceBill Pro",
    mailSubject: (b: string) => `Recibimos su solicitud: ${b}`,
    mailBody: (first: string, b: string) =>
      `${first ? `Hola ${first},` : "Hola,"}\n\nGracias por contactar a ${b}. Recibimos su solicitud y le respondemos pronto.\n\nSi es urgente, responda a este correo.\n\n${b}`,
  },
} as const;

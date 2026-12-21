"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { InvoiceEditor } from "@/components/InvoiceEditor";
import { SyncStatus } from "@/components/SyncStatus";
import { emailFor } from "@/lib/customers";
import { notifyOfflineChanged, offlineRepo } from "@/lib/offline/idb";
import { syncNow } from "@/lib/offline/run";
import { keepOnlyAccount, recordConfirmation, signedInAccount } from "@/lib/offline/sync";
import { customerAccess, hasSessionCookie, type CustomerAccess } from "@/lib/offline/access";
import { type Confirmation } from "@/lib/offline/trust";
import { parseOffline, type OfflineLang } from "@/lib/offline/rule-parse";
import type { QueueItem, Settings } from "@/lib/offline/repo";
import { detectVoiceMode, SPEECH_LANG, type VoiceMode } from "@/lib/offline/voice";
import type { Draft } from "@/lib/types";
import { translator, type UiLang } from "@/lib/ui";

// Minimal typing for the browser speech API (not in lib.dom).
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
};
type RecognitionCtor = (new () => Recognition) & { available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string> };

function getRecognition(): RecognitionCtor | null {
  try {
    const w = window as unknown as Record<string, unknown>;
    const ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    return typeof ctor === "function" ? (ctor as RecognitionCtor) : null;
  } catch {
    return null;
  }
}

function stopQuietly(r: Recognition | null) {
  try {
    r?.stop();
  } catch {
    // Already stopped or never started: nothing to do.
  }
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const STATUS_TEXT: Record<QueueItem["status"], "pending" | "sending" | "failed"> = { pending: "pending", sending: "sending", failed: "failed", invalid: "failed" };

/**
 * The offline voice screen. Reads the job note on the phone with simple rules and
 * saves the reviewed invoice on the phone. Waiting invoices upload when online.
 */
export function OfflineVoice({ uiLang }: { uiLang: UiLang }) {
  const T = translator(uiLang);
  const [settings, setSettings] = useState<Settings | null | undefined>(undefined);
  const [lang, setLang] = useState<OfflineLang>(uiLang);
  const [note, setNote] = useState("");
  const [interim, setInterim] = useState("");
  const [recording, setRecording] = useState(false);
  // Voice support is checked only when the contractor taps Speak (see toggleMic), never on page load.
  const [voiceMode, setVoiceMode] = useState<VoiceMode | "unchecked">("unchecked");
  const [verifiedAt, setVerifiedAt] = useState<string | null>(null);
  // Checked after the page loads (the server has no window).
  const [micSupported, setMicSupported] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  // Waiting invoices whose names this screen may show: only the account signed in now.
  // null means the names are hidden (signed out, or another account).
  const [names, setNames] = useState<QueueItem[] | null>(null);
  const [waiting, setWaiting] = useState(0);
  // False when customer names, emails and the customer list may not be used on this phone right now.
  const [trusted, setTrusted] = useState(false);
  // Why: "no-session" (nobody signed in on this phone) or "expired" (sign-in check too old).
  const [accessReason, setAccessReason] = useState<CustomerAccess["reason"] | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const rec = useRef<Recognition | null>(null);

  // What this phone may use right now. Offline it relies on the session cookie and the last online sign-in check.
  async function accessNow(): Promise<CustomerAccess> {
    const repo = offlineRepo();
    const s = await repo.getSettings();
    const confirmed = (await repo.getStatus<Confirmation>("confirmed")) ?? null;
    return customerAccess({ confirmed, settingsUserId: s?.userId ?? null, hasSession: hasSessionCookie(document.cookie), now: Date.now() });
  }

  async function refresh() {
    const repo = offlineRepo();
    // Asks the server who is signed in. Rates and customers from any other account are removed here.
    const account = await signedInAccount(fetch, () => navigator.onLine);
    await keepOnlyAccount(repo, account);
    // Online, the server has just confirmed the account. Offline, the last confirmation is used.
    await recordConfirmation(repo, account, Date.now());
    const access = await accessNow();
    // Customer names and emails are removed from the phone as soon as they can no longer be used.
    if (!access.canUseCustomers) await repo.purgeCustomers();
    setSettings(await repo.getSettings());
    setTrusted(access.canUseCustomers);
    setAccessReason(access.reason);
    setNames(access.draftOwner && access.canUseCustomers ? await repo.listQueue(access.draftOwner) : null);
    setWaiting(await repo.pendingCount());
  }

  useEffect(() => {
    setMicSupported(!!getRecognition());
    refresh();
    offlineRepo()
      .getStatus<{ at: string }>(`voice:${lang}`)
      .then((v) => setVerifiedAt(v?.at ?? null))
      .catch(() => {});
    const onChange = () => refresh();
    // Uploads waiting invoices now, and again whenever the connection comes back.
    const uploadWhenOnline = () => syncNow().then(() => refresh());
    window.addEventListener("vbp:offline-changed", onChange);
    window.addEventListener("online", uploadWhenOnline);
    uploadWhenOnline();
    return () => {
      window.removeEventListener("vbp:offline-changed", onChange);
      window.removeEventListener("online", uploadWhenOnline);
      stopQuietly(rec.current);
    };
    // Loads once for this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function toggleMic() {
    setError("");
    setMsg("");
    // Every step below is guarded: a browser without working speech must show a message, never crash the page.
    try {
      if (recording) return stopQuietly(rec.current);
      const SR = getRecognition();
      if (!SR) return setError(T("The mic isn't available here. Type the note instead."));
      const mode = await detectVoiceMode(lang, SR);
      setVoiceMode(mode);
      const offlineAtStart = !navigator.onLine;
      const r = new SR();
      r.lang = SPEECH_LANG[lang];
      r.continuous = true;
      r.interimResults = true;
      // Asks the browser to recognize on the phone. Only this can work with no signal.
      r.processLocally = true;
      let heardFinal = false;
      r.onresult = (e) => {
        let finalText = "";
        let pending = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          if (res.isFinal) finalText += res[0].transcript + " ";
          else pending += res[0].transcript;
        }
        if (finalText) {
          heardFinal = true;
          setNote((n) => (n + " " + finalText).trim());
        }
        setInterim(pending);
      };
      r.onend = () => {
        setRecording(false);
        setInterim("");
        // A result heard while the phone had no connection is the only proof that offline voice works here.
        if (offlineAtStart && heardFinal && !navigator.onLine) {
          offlineRepo()
            .setStatus(`voice:${lang}`, { at: new Date().toISOString() })
            .then(() => setVerifiedAt(new Date().toISOString()));
        }
      };
      r.onerror = (e) => {
        setRecording(false);
        if (e.error === "aborted" || e.error === "no-speech") return;
        setError(
          offlineAtStart
            ? T("Voice didn't work with no signal on this phone. Type the note, or use your keyboard's mic.")
            : T("The mic isn't available here. Type the note instead."),
        );
      };
      r.start();
      rec.current = r;
      setRecording(true);
    } catch {
      setRecording(false);
      setError(T("The mic isn't available here. Type the note instead."));
    }
  }

  async function makeDraft() {
    setError("");
    setMsg("");
    stopQuietly(rec.current);
    const text = (interim ? `${note} ${interim}` : note).trim();
    if (!text) return setError(T("Add a job note first."));
    if (!settings) return setError(T("Open VoiceBill Pro once while online first, so it can save your rates on this phone."));
    const access = await accessNow();
    // A draft is only ever assigned to the account whose session is on this phone.
    if (!access.draftOwner) return setError(T("Sign in on this phone before saving invoices offline."));
    const parsed = parseOffline(text, lang, settings.hourlyRateCents);
    setDraft({
      customer_name: parsed.customer_name,
      customer_email: parsed.customer_email || (access.canUseCustomers ? emailFor(settings.customers, parsed.customer_name) : ""),
      issued_on: today(),
      notes: parsed.notes,
      original_note: text,
      tax_rate_bps: settings.taxRateBps,
      language: lang,
      items: parsed.items,
    });
  }

  async function saveOnPhone(d: Draft): Promise<string | void> {
    if (!settings) return T("Open VoiceBill Pro once while online first.");
    const access = await accessNow();
    if (!access.draftOwner) return T("Sign in on this phone before saving invoices offline.");
    const ok = await offlineRepo()
      .enqueue(access.draftOwner, d)
      .then(() => true)
      .catch(() => false);
    if (!ok) return T("This phone can't store the invoice. Connect to the internet and try again.");
    setDraft(null);
    setNote("");
    setMsg(T("Saved on this phone. It uploads automatically when you're back online."));
    notifyOfflineChanged();
    await refresh();
  }

  async function uploadNow() {
    setError("");
    const r = await syncNow();
    if (!r) return setError(T("Couldn't reach the server. Check your connection and try again."));
    if (r.outcome === "signed-out") return setError(T("Sign in to this account to upload these invoices."));
    if (r.outcome === "offline") return setMsg(T("Still offline. Your drafts stay on this phone."));
    if (r.synced > 0) setMsg(T("{n} saved invoice(s) uploaded.", { n: r.synced }));
    if (r.failed) setError(T("{n} draft(s) couldn't be saved. Open New invoice to fix them.", { n: r.failed }));
    await refresh();
  }

  if (draft) {
    return (
      <InvoiceEditor
        initial={draft}
        saveLabel={T("Save on this phone")}
        onSave={saveOnPhone}
        onCancel={() => setDraft(null)}
        uiLang={uiLang}
        allowEstimate={false}
        customers={trusted ? settings?.customers ?? [] : []}
      />
    );
  }

  const voiceText: Record<VoiceMode | "unchecked", string> = {
    keyboard: T("Voice isn't available here. Type the note, or use your keyboard's mic button."),
    unchecked: T("Tap Speak to check voice on this phone."),
    "on-device-ready": T("On-device voice is installed for this language."),
    "on-device-download": T("On-device voice needs a one-time download. Open this page once while online to start it."),
    "on-device-unavailable": T("On-device voice isn't available for this language on this phone. Type the note, or use your keyboard's mic."),
    "needs-internet": T("Voice on this phone needs internet. With no signal, type the note or use your keyboard's mic."),
  };
  const canRecord = micSupported;

  return (
    <div className="card">
      <SyncStatus lang={uiLang} userId={settings?.userId} />

      {settings === null && (
        <div className="err" style={{ marginTop: 10 }}>
          {T("Sign in and open VoiceBill Pro once while online, so this phone can save your rates. Invoices waiting here upload after you sign in.")}
        </div>
      )}

      <div className="langRow" style={{ marginTop: 12 }}>
        <label htmlFor="offlineNote" style={{ margin: 0 }}>{T("Job note")}</label>
        <div className="seg" role="group" aria-label={T("Language you will talk in")}>
          <button type="button" className={lang === "en" ? "on" : ""} aria-pressed={lang === "en"} onClick={() => setLang("en")}>English</button>
          <button type="button" className={lang === "es" ? "on" : ""} aria-pressed={lang === "es"} onClick={() => setLang("es")}>Español</button>
        </div>
      </div>
      <textarea
        id="offlineNote"
        value={interim ? `${note} ${interim}`.trim() : note}
        onChange={(e) => setNote(e.target.value)}
        readOnly={recording}
        maxLength={1200}
        placeholder={lang === "es" ? "Calentador de agua para Dana Smith. 3 horas a $85, calentador $450, $40 de desecho." : "Water heater for Dana Smith. 3 hours at $85, heater $450, $40 disposal fee."}
      />
      <div className="btns">
        {canRecord && (
          <button type="button" className={recording ? "rec micBig" : "micBig"} onClick={toggleMic} aria-pressed={recording}>
            {recording ? T("■ Stop") : T("🎙 Speak")}
          </button>
        )}
        <button type="button" className="alt micBig" onClick={makeDraft} disabled={recording}>
          {T("Make invoice")}
        </button>
      </div>

      <div className="voiceInfo small" style={{ marginTop: 10 }}>
        <b>{T("Voice")}:</b> {voiceText[voiceMode]}
        <div style={{ marginTop: 4 }}>
          {verifiedAt ? (
            <span>{T("Offline voice verified on this phone.")} <span className="muted">{new Date(verifiedAt).toLocaleDateString()}</span></span>
          ) : (
            <span className="muted">{T("Offline voice is not verified yet. Typing always works. Keyboard mic support depends on your phone and is not verified by this app.")}</span>
          )}
        </div>
      </div>

      <p className="muted small">{T("Offline, prices come only from your note and your saved hourly rate. Check every line before you save.")}</p>
      {msg && <p className="small" role="status">{msg}</p>}
      {error && <div className="err" role="alert">{error}</div>}

      <div style={{ marginTop: 14 }}>
        {settings && !trusted && accessReason === "expired" && (
          <p className="small" style={{ margin: "0 0 6px" }}>
            {T("This phone hasn't checked your sign-in for a while. Customer names are hidden until you're online again. Your invoices are safe.")}
          </p>
        )}
        {!trusted && accessReason === "no-session" && (
          <p className="small" style={{ margin: "0 0 6px" }}>
            {T("Nobody is signed in on this phone. Sign in to see customers and save invoices offline. Your waiting invoices are safe.")}
          </p>
        )}
        {names === null && waiting > 0 && (
          <p className="small" style={{ margin: "0 0 6px" }}>
            {T("{n} invoice(s) waiting on this phone. Sign in to see them and upload them.", { n: waiting })}
          </p>
        )}
        <b>{T("Waiting to upload")}: {names === null ? waiting : names.length}</b>
        {names !== null && waiting > names.length && (
          <p className="small" style={{ margin: "4px 0 0" }}>
            {T("{n} invoice(s) from another account wait on this phone. Sign in to that account to upload them.", { n: waiting - names.length })}
          </p>
        )}
        {names !== null && names.length > 0 && (
          <>
            <ul className="small" style={{ paddingLeft: 18 }}>
              {names.map((q) => (
                <li key={q.id}>
                  {q.draft.customer_name || T("No customer named")} · {q.draft.issued_on} · <span className={`qs ${STATUS_TEXT[q.status]}`}>{q.status === "invalid" ? T("Needs a fix") : q.status === "failed" ? T("Sync failed") : q.status === "sending" ? T("Sending…") : T("Pending sync")}</span>
                  {q.status === "invalid" && (
                    <> {" "}<Link href={`/offline/fix/${q.id}`} className="btn alt small">{T("Fix and resubmit")}</Link></>
                  )}
                </li>
              ))}
            </ul>
            <button type="button" className="btn alt small" onClick={uploadNow}>{T("Upload now")}</button>
          </>
        )}
      </div>
      <p style={{ marginTop: 14 }}>
        <Link href="/new">{T("Go to New invoice")}</Link>
      </p>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { InvoiceEditor } from "@/components/InvoiceEditor";
import { emailFor } from "@/lib/customers";
import { parseOffline, type OfflineLang } from "@/lib/offline/rule-parse";
import { enqueueDraft, getSnapshot, listQueue, type QueuedDraft, type Snapshot } from "@/lib/offline/store";
import { syncQueue } from "@/lib/offline/sync";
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

const SPEECH_LANG: Record<OfflineLang, string> = { en: "en-US", es: "es-US" };

function getRecognition(): RecognitionCtor | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as RecognitionCtor | null;
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * The offline voice screen. No network needed: the note is read by simple rules,
 * reviewed, and saved on the phone. Drafts upload when the phone is back online.
 */
export function OfflineVoice({ uiLang }: { uiLang: UiLang }) {
  const T = translator(uiLang);
  const [snap, setSnap] = useState<Snapshot | null | undefined>(undefined);
  const [lang, setLang] = useState<OfflineLang>(uiLang);
  const [note, setNote] = useState("");
  const [interim, setInterim] = useState("");
  const [recording, setRecording] = useState(false);
  const [micSupported, setMicSupported] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [queue, setQueue] = useState<QueuedDraft[]>([]);
  const [online, setOnline] = useState(true);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const rec = useRef<Recognition | null>(null);

  async function refreshQueue(userId?: string) {
    const all = await listQueue();
    setQueue(userId ? all.filter((q) => q.userId === userId) : all);
  }

  useEffect(() => {
    setOnline(navigator.onLine);
    setMicSupported(!!getRecognition());
    (async () => {
      const s = await getSnapshot();
      setSnap(s);
      await refreshQueue(s?.userId);
      if (s && navigator.onLine) {
        const r = await syncQueue(s.userId);
        if (r.sent) setMsg(T("{n} saved invoice(s) uploaded.", { n: r.sent }));
        await refreshQueue(s.userId);
      }
    })();
    const up = async () => {
      setOnline(true);
      const s = await getSnapshot();
      if (!s) return;
      const r = await syncQueue(s.userId);
      if (r.sent) setMsg(T("{n} saved invoice(s) uploaded.", { n: r.sent }));
      await refreshQueue(s.userId);
    };
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      rec.current?.stop();
    };
    // Load once on mount; the translator is stable for this page's language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleMic() {
    setError("");
    if (recording) return rec.current?.stop();
    const SR = getRecognition();
    if (!SR) return;
    try {
      const r = new SR();
      r.lang = SPEECH_LANG[lang];
      r.continuous = true;
      r.interimResults = true;
      // On-device recognition works without a connection once the language is installed.
      r.processLocally = true;
      r.onresult = (e) => {
        let finalText = "";
        let pending = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          if (res.isFinal) finalText += res[0].transcript + " ";
          else pending += res[0].transcript;
        }
        if (finalText) setNote((n) => (n + " " + finalText).trim());
        setInterim(pending);
      };
      r.onend = () => {
        setRecording(false);
        setInterim("");
      };
      r.onerror = (e) => {
        setRecording(false);
        if (e.error !== "aborted" && e.error !== "no-speech") setError(T("Voice isn't available offline on this phone. Type the note, or use your keyboard's mic."));
      };
      r.start();
      rec.current = r;
      setRecording(true);
    } catch {
      setError(T("Voice isn't available offline on this phone. Type the note, or use your keyboard's mic."));
    }
  }

  function makeDraft() {
    setError("");
    setMsg("");
    rec.current?.stop();
    const text = (interim ? `${note} ${interim}` : note).trim();
    if (!text) return setError(T("Add a job note first."));
    if (!snap) return setError(T("Open VoiceBill Pro once while online first, so it can save your rates on this phone."));
    const parsed = parseOffline(text, lang, snap.hourlyRateCents);
    setDraft({
      customer_name: parsed.customer_name,
      customer_email: parsed.customer_email || emailFor(snap.customers, parsed.customer_name),
      issued_on: today(),
      notes: parsed.notes,
      original_note: text,
      tax_rate_bps: snap.taxRateBps,
      language: lang,
      items: parsed.items,
    });
  }

  async function saveOnPhone(d: Draft): Promise<string | void> {
    if (!snap) return T("Open VoiceBill Pro once while online first.");
    const ok = await enqueueDraft(snap.userId, d);
    if (!ok) return T("This phone can't store the invoice. Connect to the internet and save it from New invoice.");
    setDraft(null);
    setNote("");
    setMsg(T("Saved on this phone. It uploads automatically when you're back online."));
    await refreshQueue(snap.userId);
  }

  async function uploadNow() {
    if (!snap) return;
    setError("");
    const r = await syncQueue(snap.userId);
    setMsg(r.sent ? T("{n} saved invoice(s) uploaded.", { n: r.sent }) : online ? T("Nothing uploaded yet. Check your connection and try again.") : T("Still offline. Your drafts stay on this phone."));
    if (r.failed) setError(T("{n} draft(s) couldn't be saved. Open New invoice to fix them.", { n: r.failed }));
    await refreshQueue(snap.userId);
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
        customers={snap?.customers ?? []}
      />
    );
  }

  const speechNote = micSupported ? null : T("Voice isn't supported in this browser. Type the note, or use your keyboard's mic button.");

  return (
    <div className="card">
      <p className="muted small" style={{ margin: "0 0 10px" }}>
        {online ? T("You're online. Drafts upload right away.") : T("You're offline. Your invoice is saved on this phone and uploads when you're back online.")}
      </p>
      {snap === null && <div className="err">{T("Open VoiceBill Pro once while online first, so it can save your rates on this phone.")}</div>}

      <div className="langRow">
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
        {micSupported && (
          <button type="button" className={recording ? "rec micBig" : "micBig"} onClick={toggleMic} aria-pressed={recording}>
            {recording ? T("■ Stop") : T("🎙 Speak")}
          </button>
        )}
        <button type="button" className="alt micBig" onClick={makeDraft} disabled={recording}>
          {T("Make invoice")}
        </button>
      </div>
      {speechNote && <p className="muted small">{speechNote}</p>}
      <p className="muted small">{T("Offline, prices come only from your note and your saved hourly rate. Check every line before you save.")}</p>
      {error && <div className="err" role="alert">{error}</div>}
      {msg && <p className="small" role="status">{msg}</p>}

      <div style={{ marginTop: 14 }}>
        <b>{T("Waiting to upload")}: {queue.length}</b>
        {queue.length > 0 && (
          <>
            <ul className="small" style={{ paddingLeft: 18 }}>
              {queue.map((q) => (
                <li key={q.id}>{q.draft.customer_name || T("No customer named")} · {q.draft.issued_on}</li>
              ))}
            </ul>
            <button type="button" className="btn alt small" onClick={uploadNow} disabled={!online}>{T("Upload now")}</button>
          </>
        )}
      </div>
      <p style={{ marginTop: 14 }}>
        <Link href="/new">{T("Go to New invoice")}</Link>
      </p>
    </div>
  );
}

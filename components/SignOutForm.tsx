"use client";

import { type FormEvent, type ReactNode } from "react";
import { offlineRepo } from "@/lib/offline/idb";
import { translator, type UiLang } from "@/lib/ui";

/**
 * Sign-out form. If invoices haven't uploaded yet, it asks first. Signing out removes
 * rates and customers from this phone, but never removes waiting invoices.
 */
export function SignOutForm({ lang, userId, className, children }: { lang: UiLang; userId: string; className?: string; children: ReactNode }) {
  const T = translator(lang);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const repo = offlineRepo();
    let pending = 0;
    try {
      pending = await repo.pendingCount(userId);
    } catch {}
    if (pending > 0 && !window.confirm(T("{n} invoice(s) haven't uploaded yet. They stay on this phone and upload when you sign in to this account again. Sign out anyway?", { n: pending }))) {
      return;
    }
    try {
      await repo.clearSettings();
    } catch {}
    form.submit();
  }

  return (
    <form action="/auth/signout" method="post" className={className} onSubmit={onSubmit}>
      {children}
    </form>
  );
}

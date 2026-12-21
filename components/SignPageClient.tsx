"use client";

import { useRouter } from "next/navigation";
import { SignSheet } from "@/components/SignSheet";
import type { InvoiceWithItems, SignatureKind } from "@/lib/types";
import type { UiLang } from "@/lib/ui";

/** Signing on its own page. Both outcomes return to the lock page; leaving still needs the password. */
export function SignPageClient({ invoice, kind, uiLang }: { invoice: InvoiceWithItems; kind: SignatureKind; uiLang: UiLang }) {
  const router = useRouter();
  return (
    <SignSheet
      inline
      invoice={invoice}
      kind={kind}
      uiLang={uiLang}
      onDone={() => router.replace(`/signing-lock?saved=${kind}`)}
      onCancel={() => router.replace("/signing-lock")}
    />
  );
}

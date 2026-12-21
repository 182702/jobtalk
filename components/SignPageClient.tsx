"use client";

import { useRouter } from "next/navigation";
import { SignSheet, type SignSheetInvoice } from "@/components/SignSheet";
import type { SignatureKind } from "@/lib/types";
import type { UiLang } from "@/lib/ui";

/** Signing on its own page. Both outcomes return to the lock page; leaving still needs the password. */
export function SignPageClient({ invoice, kind, uiLang }: { invoice: SignSheetInvoice; kind: SignatureKind; uiLang: UiLang }) {
  const router = useRouter();
  return (
    <SignSheet
      invoice={invoice}
      kind={kind}
      uiLang={uiLang}
      onDone={() => router.replace(`/signing-lock?saved=${kind}`)}
      onCancel={() => router.replace("/signing-lock")}
    />
  );
}

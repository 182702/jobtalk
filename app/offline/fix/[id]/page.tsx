import { FixInvoice } from "@/components/FixInvoice";
import { getUiLang } from "@/lib/ui-server";
import { translator } from "@/lib/ui";

export const metadata = { title: "Fix offline invoice" };

export default async function FixOfflinePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const lang = await getUiLang();
  const T = translator(lang);
  return (
    <main>
      <h1>{T("Fix and resubmit")}</h1>
      <FixInvoice id={id} uiLang={lang} />
    </main>
  );
}

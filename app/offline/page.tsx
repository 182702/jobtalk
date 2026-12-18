import { OfflineVoice } from "@/components/OfflineVoice";
import { getUiLang } from "@/lib/ui-server";
import { translator } from "@/lib/ui";

export const metadata = { title: "Offline invoice" };

export default async function OfflinePage() {
  const lang = await getUiLang();
  const T = translator(lang);
  return (
    <main>
      <h1>{T("Invoice without internet")}</h1>
      <p className="sub">{T("Speak or type the job. It's saved on this phone until you're back online.")}</p>
      <OfflineVoice uiLang={lang} />
    </main>
  );
}

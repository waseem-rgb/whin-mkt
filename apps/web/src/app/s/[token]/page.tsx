import "../../f/forms-public.css";
import "../../(app)/surveys/surveys.css";
import { Card, EmptyState } from "@whinora/whin-ui";
import type { Metadata } from "next";
import { SurveyAnswer } from "@/components/surveys/survey-answer";
import { WhinUiProviders } from "@/components/whin-ui-providers";
import { MESSAGES } from "@/i18n/catalogue";
import { I18nProvider } from "@/i18n/i18n-provider";
import { directionOf, isLocale, type Locale } from "@/i18n/locale-basics";
import { translator } from "@/i18n/translate";
import { loadPublicSurvey } from "@/lib/public-form-server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * The survey page (M16): /s/<token>, no sign-in, never indexed. A personal invite token or the
 * survey's public key (hosted link and embed: ?embed=1). It names the brand, never the person.
 */
export default async function SurveyPublicPage(props: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string; score?: string; embed?: string }>;
}) {
  const [{ token }, { lang, score, embed }] = await Promise.all([
    props.params,
    props.searchParams,
  ]);
  const page = await loadPublicSurvey(token, lang);
  const shown: Locale = page?.language ?? (isLocale(lang) ? lang : "en");
  const t = translator(MESSAGES[shown]);
  const initial =
    typeof score === "string" && /^\d{1,2}$/.test(score) ? Number(score) : null;
  return (
    <main
      className={`form-page${embed === "1" ? " survey-embed" : ""}`}
      lang={shown}
      dir={directionOf(shown)}
    >
      <div className="form-sheet">
        {page ? (
          <I18nProvider locale={shown} messages={MESSAGES[shown]}>
            <WhinUiProviders>
              <p className="form-brand">{page.brand}</p>
              <Card>
                <SurveyAnswer
                  token={token}
                  page={page}
                  initialScore={initial}
                  embed={embed === "1"}
                />
              </Card>
            </WhinUiProviders>
          </I18nProvider>
        ) : (
          <Card>
            <EmptyState icon="warning" title={t("surveys.public.unknown")} />
          </Card>
        )}
      </div>
    </main>
  );
}

"use client";

import { Card, StatusChip } from "@whinora/whin-ui";
import Link from "next/link";
import type { MessageKey } from "@/i18n/catalogue";
import { formatDate } from "@/i18n/dates";
import { useI18n } from "@/i18n/i18n-provider";
import { CATEGORY_TONE, type ContactSurveys } from "@/lib/surveys";

/** M16-01: the contact's survey answers (the latest score and category first). */
export function ContactSurveysCard(props: {
  data: ContactSurveys;
  timeZone: string;
}) {
  const { t } = useI18n();
  const { latest, items } = props.data;
  if (!items.length) return null;
  return (
    <Card title={t("surveys.contact.title")} titleAs="h2">
      {latest && (
        <p className="surveys-inline">
          <strong>{t("surveys.contact.latest")}</strong>
          <bdi>
            {latest.kind === "csat"
              ? `${latest.score} / 5`
              : `${latest.score} / 10`}
          </bdi>
          {latest.category && (
            <StatusChip tone={CATEGORY_TONE[latest.category]}>
              {t(`surveys.category.${latest.category}` as MessageKey)}
            </StatusChip>
          )}
        </p>
      )}
      <ul className="surveys-contact-list">
        {items.slice(0, 5).map((item) => (
          <li key={item.id}>
            <Link href={`/surveys/${item.survey.id}`}>{item.survey.name}</Link>{" "}
            · {item.score === null ? "—" : <bdi>{item.score}</bdi>} ·{" "}
            {formatDate(t, item.at, props.timeZone)}
          </li>
        ))}
      </ul>
    </Card>
  );
}

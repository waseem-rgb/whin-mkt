"use client";

import {
  Button,
  Card,
  DataGrid,
  EmptyState,
  KpiCard,
  KpiStrip,
  PageHeader,
  SelectField,
  StatusChip,
  useToast,
} from "@whinora/whin-ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MessageKey } from "@/i18n/catalogue";
import { useI18n } from "@/i18n/i18n-provider";
import { api } from "@/lib/api-client";
import { STATUS_TONE, type SurveysOverview } from "@/lib/surveys";

const keyOf = (value: string) => value.replaceAll("_", "-");

/**
 * Surveys (M16): the company's NPS over 90 days, the surveys with their figures, new surveys from
 * the NPS / CSAT templates or blank, and the feedback segments. What a person may do comes from the API.
 */
export function SurveysHome(props: { overview: SurveysOverview }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { overview } = props;
  const [brandId, setBrandId] = useState(overview.brands[0]?.id ?? "");
  const [busy, setBusy] = useState<string | null>(null);

  async function create(template: "nps" | "csat" | "custom") {
    setBusy(template);
    const result = await api<{ id: string }>("/v1/surveys", {
      method: "POST",
      body: { template, brandId },
    });
    setBusy(null);
    if (!result.ok)
      return toast.show({ tone: "error", message: result.problem.message });
    router.push(`/surveys/${result.data.id}`);
  }

  async function segments() {
    setBusy("segments");
    const result = await api<{ items: { created: boolean }[] }>(
      "/v1/surveys/segments",
      { method: "POST", body: {} },
    );
    setBusy(null);
    if (!result.ok)
      return toast.show({ tone: "error", message: result.problem.message });
    toast.show({
      tone: "success",
      message: t("surveys.segments.done", {
        count: result.data.items.filter((item) => item.created).length,
      }),
    });
  }

  const kpis = overview.kpis;
  return (
    <div className="surveys-page">
      <PageHeader
        title={t("surveys.title")}
        subtitle={t("surveys.subtitle")}
        actions={
          overview.can.segments && (
            <Button
              icon="customers"
              loading={busy === "segments"}
              onClick={() => void segments()}
            >
              {t("surveys.segments.make")}
            </Button>
          )
        }
      />
      <KpiStrip label={t("surveys.kpi.label")}>
        <KpiCard
          label={t("surveys.kpi.nps")}
          value={kpis.nps === null ? "—" : <bdi>{kpis.nps}</bdi>}
          unit={t("surveys.kpi.last90")}
          icon="mkt-surveys"
        />
        <KpiCard
          label={t("surveys.kpi.responses")}
          value={<bdi>{kpis.responses}</bdi>}
          icon="comment"
        />
        <KpiCard
          label={t("surveys.kpi.promoters")}
          value={<bdi>{kpis.promoters}</bdi>}
          icon="star"
        />
        <KpiCard
          label={t("surveys.kpi.detractors")}
          value={<bdi>{kpis.detractors}</bdi>}
          unit={t("surveys.kpi.tasks", { count: kpis.tasks })}
          icon="warning"
        />
      </KpiStrip>
      {overview.can.edit && overview.brands.length > 0 && (
        <Card title={t("surveys.new.title")} titleAs="h2">
          <div className="surveys-inline">
            {overview.brands.length > 1 && (
              <SelectField
                label={t("surveys.new.brand")}
                value={brandId}
                options={overview.brands.map((brand) => ({
                  value: brand.id,
                  label: brand.name,
                }))}
                onChange={(event) => setBrandId(event.target.value)}
              />
            )}
            <Button
              variant="primary"
              icon="add"
              loading={busy === "nps"}
              onClick={() => void create("nps")}
            >
              {t("surveys.new.nps")}
            </Button>
            <Button
              icon="add"
              loading={busy === "csat"}
              onClick={() => void create("csat")}
            >
              {t("surveys.new.csat")}
            </Button>
            <Button
              icon="add"
              loading={busy === "custom"}
              onClick={() => void create("custom")}
            >
              {t("surveys.new.custom")}
            </Button>
          </div>
          <p className="muted small">{t("surveys.new.help")}</p>
        </Card>
      )}
      <Card>
        {overview.items.length === 0 ? (
          <EmptyState
            icon="mkt-surveys"
            title={t("surveys.empty.title")}
            text={t("surveys.empty.text")}
          />
        ) : (
          <DataGrid
            label={t("surveys.title")}
            rows={overview.items}
            rowKey={(row) => row.id}
            onRowOpen={(row) => router.push(`/surveys/${row.id}`)}
            columns={[
              {
                id: "name",
                header: t("surveys.col.name"),
                value: (row) => row.name,
                render: (row) => (
                  <Link href={`/surveys/${row.id}`}>{row.name}</Link>
                ),
                mobile: "title",
                sortable: true,
              },
              {
                id: "kind",
                header: t("surveys.col.kind"),
                value: (row) => row.kind,
                render: (row) => t(`surveys.kind.${row.kind}` as MessageKey),
                mobile: "subtitle",
              },
              {
                id: "status",
                header: t("surveys.col.status"),
                value: (row) => row.status,
                render: (row) => (
                  <StatusChip tone={STATUS_TONE[row.status]}>
                    {t(`surveys.status.${row.status}` as MessageKey)}
                  </StatusChip>
                ),
                mobile: true,
              },
              {
                id: "trigger",
                header: t("surveys.col.trigger"),
                value: (row) => row.trigger,
                render: (row) =>
                  t(`surveys.trigger.${keyOf(row.trigger)}` as MessageKey),
                desktopOnly: true,
              },
              {
                id: "brand",
                header: t("surveys.col.brand"),
                value: (row) => row.brand.name,
                desktopOnly: true,
                sortable: true,
              },
              {
                id: "responses",
                header: t("surveys.col.responses"),
                value: (row) => row.responses,
                render: (row) => <bdi>{row.responses}</bdi>,
                align: "end",
                sortable: true,
                mobile: true,
              },
              {
                id: "score",
                header: t("surveys.col.score"),
                value: (row) => row.nps ?? Number(row.csat ?? -999),
                render: (row) =>
                  row.kind === "csat" ? (
                    row.csat ? (
                      <bdi>{row.csat} / 5</bdi>
                    ) : (
                      "—"
                    )
                  ) : row.nps === null ? (
                    "—"
                  ) : (
                    <bdi>{row.nps}</bdi>
                  ),
                align: "end",
                sortable: true,
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}

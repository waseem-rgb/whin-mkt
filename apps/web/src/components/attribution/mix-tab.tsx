"use client";

import {
  Button,
  Card,
  DataGrid,
  EmptyState,
  type GridColumn,
  KpiCard,
  KpiStrip,
  LineChart,
  SegmentedControl,
  SelectField,
  StatusChip,
  useToast,
} from "@whinora/whin-ui";
import { useCallback, useEffect, useState } from "react";
import type { MessageKey } from "@/i18n/catalogue";
import { formatDateTime } from "@/i18n/dates";
import { useI18n } from "@/i18n/i18n-provider";
import { api } from "@/lib/api-client";
import type { MmmChannel, MmmOverview, MmmRun } from "@/lib/attribution";
import type { MeasureProps } from "./measure-home";
import {
  levelOf,
  moneyText,
  ratioText,
  shareText,
  useBandText,
  useChannelName,
} from "./measure-bits";

const STATUS_TONES = {
  queued: "neutral",
  running: "info",
  done: "success",
  failed: "error",
  not_enough_data: "warning",
} as const;

/**
 * M28-02: the marketing mix model. Runs as a background job; the page shows the latest finished run
 * of the company's data (or the practice data) with every estimate's 90% interval, and refreshes
 * itself while a run waits or runs.
 */
export function MixTab(props: MeasureProps) {
  const { t } = useI18n();
  const toast = useToast();
  const band = useBandText();
  const channelName = useChannelName();
  const [data, setData] = useState<MmmOverview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [source, setSource] = useState<"company" | "practice">("company");
  const [busy, setBusy] = useState(false);
  const [curveKey, setCurveKey] = useState("");
  const allowed = props.canMoney && props.allBrands;

  const load = useCallback(async () => {
    const result = await api<MmmOverview>("/v1/attribution/mmm");
    if (!result.ok) return setFailed(result.problem.message);
    setFailed(null);
    setData(result.data);
  }, []);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const waiting =
    data?.runs.some(
      (run) => run.status === "queued" || run.status === "running",
    ) ?? false;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [waiting, load]);

  if (!allowed)
    return (
      <EmptyState
        title={t("attribution.mix.noAccess")}
        text={t("attribution.mix.noAccessHelp")}
      />
    );

  async function run(which: "company" | "practice") {
    setBusy(true);
    const result = await api<MmmRun>("/v1/attribution/mmm/runs", {
      method: "POST",
      body: { source: which },
    });
    setBusy(false);
    if (!result.ok)
      return toast.show({ tone: "error", message: result.problem.message });
    toast.show({ tone: "success", message: t("attribution.mix.queued") });
    setSource(which);
    await load();
  }

  const latest = data?.latest[source] ?? null;
  const currency = latest?.currency ?? data?.currency ?? "";
  const money = (value: number) => moneyText(value, currency, props.grouping);
  const statusLabel = (run: MmmRun) =>
    t(
      `attribution.mix.status.${run.status === "not_enough_data" ? "notEnough" : run.status}` as MessageKey,
    );
  const result = latest?.status === "done" ? latest.result : null;
  const curveChannel =
    result?.channels.find((channel) => channel.key === curveKey) ??
    result?.channels[0] ??
    null;

  const columns: GridColumn<MmmChannel>[] = [
    {
      id: "channel",
      header: t("attribution.mix.col.channel"),
      value: (row) => channelName(row.key),
      mobile: "title",
      pinned: true,
    },
    {
      id: "spend",
      header: t("attribution.mix.col.spend"),
      value: (row) => row.spend,
      render: (row) => <bdi className="ltr">{money(row.spend)}</bdi>,
      align: "end",
    },
    {
      id: "contribution",
      header: t("attribution.mix.col.contribution"),
      value: (row) => row.contribution.mean,
      render: (row) => (
        <bdi className="ltr">{band(row.contribution, money)}</bdi>
      ),
      align: "end",
      mobile: true,
    },
    {
      id: "roi",
      header: t("attribution.mix.col.roi"),
      value: (row) => row.roi?.mean ?? -1,
      render: (row) => <bdi className="ltr">{band(row.roi, ratioText)}</bdi>,
      align: "end",
      mobile: "subtitle",
    },
    {
      id: "share",
      header: t("attribution.mix.col.share"),
      value: (row) => row.share,
      render: (row) => <span className="ltr">{shareText(row.share)}</span>,
      align: "end",
    },
    {
      id: "decay",
      header: t("attribution.mix.col.decay"),
      value: (row) => row.decay,
      render: (row) => <span className="ltr">{shareText(row.decay)}</span>,
      align: "end",
      desktopOnly: true,
    },
    {
      id: "half",
      header: t("attribution.mix.col.half"),
      value: (row) => row.half,
      render: (row) => <bdi className="ltr">{money(row.half)}</bdi>,
      align: "end",
      desktopOnly: true,
    },
  ];
  const maxActual = result
    ? Math.max(1, ...result.actual, ...result.fitted)
    : 1;

  return (
    <div className="analytics-page">
      <Card
        title={t("attribution.mix.title")}
        titleAs="h2"
        actions={
          data?.canRun && (
            <>
              <Button
                variant="primary"
                loading={busy}
                onClick={() => void run("company")}
              >
                {t("attribution.mix.runCompany")}
              </Button>
              <Button
                variant="outline"
                loading={busy}
                onClick={() => void run("practice")}
              >
                {t("attribution.mix.runPractice")}
              </Button>
            </>
          )
        }
      >
        <p className="muted">{t("attribution.mix.help")}</p>
        <SegmentedControl
          label={t("attribution.mix.source")}
          value={source}
          options={[
            { value: "company", label: t("attribution.mix.source.company") },
            { value: "practice", label: t("attribution.mix.source.practice") },
          ]}
          onChange={setSource}
        />
        {source === "practice" && (
          <p className="muted">{t("attribution.mix.practiceHelp")}</p>
        )}
        {failed && (
          <p className="field-error" role="alert">
            {failed}
          </p>
        )}
        {waiting && (
          <p className="muted" role="status" aria-live="polite">
            {t("attribution.mix.waiting")}
          </p>
        )}
      </Card>

      {!latest ? (
        <EmptyState
          title={t("attribution.mix.none")}
          text={t("attribution.mix.noneHelp")}
        />
      ) : latest.status === "not_enough_data" ? (
        <Card title={t("attribution.mix.notEnough")} titleAs="h2">
          <ul>
            {latest.missing.map((item) => (
              <li key={item.what}>
                {t(
                  `attribution.mix.missing.${item.what === "varying_channel" ? "varying" : "weeks"}` as MessageKey,
                  { have: item.have, need: item.need },
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : result ? (
        <>
          <p className="muted">
            {t("attribution.mix.runOf", {
              from: result.from,
              to: result.to,
              weeks: result.weeks,
              at: formatDateTime(
                t,
                latest.finishedAt ?? latest.createdAt,
                props.timeZone,
              ),
            })}
          </p>
          <KpiStrip label={t("attribution.mix.summary")}>
            <KpiCard
              label={t("attribution.mix.revenue")}
              value={<bdi className="ltr">{money(result.revenue)}</bdi>}
            />
            <KpiCard
              label={t("attribution.mix.baseline")}
              value={<bdi className="ltr">{money(result.baseline.mean)}</bdi>}
              unit={band(result.baseline, money)}
            />
            <KpiCard
              label={t("attribution.mix.r2")}
              value={<span className="ltr">{shareText(result.fit.r2)}</span>}
              unit={t("attribution.mix.r2Help")}
            />
            <KpiCard
              label={t("attribution.mix.holdout")}
              value={
                <span className="ltr">{shareText(result.fit.holdoutMape)}</span>
              }
              unit={t("attribution.mix.holdoutHelp")}
            />
          </KpiStrip>
          <Card title={t("attribution.mix.channels")} titleAs="h2">
            <p className="muted">{t("attribution.mix.channelsHelp")}</p>
            <p className="muted">{t("attribution.mix.intervalLimits")}</p>
            <DataGrid
              label={t("attribution.mix.channels")}
              columns={columns}
              rows={result.channels}
              rowKey={(row) => row.key}
            />
          </Card>
          <Card title={t("attribution.mix.fitTitle")} titleAs="h2">
            <LineChart
              label={t("attribution.mix.fitLabel", { currency })}
              tableLabel={t("attribution.mix.week")}
              categories={result.actual.map((_, i) => ({
                id: String(i),
                label: t("attribution.mix.weekN", { n: i + 1 }),
              }))}
              series={[
                {
                  id: "actual",
                  label: t("attribution.mix.actual"),
                  tone: "brand",
                  points: result.actual.map((value) => ({
                    level: levelOf(value, maxActual),
                    valueText: money(value),
                  })),
                },
                {
                  id: "fitted",
                  label: t("attribution.mix.fitted"),
                  tone: "accent",
                  points: result.fitted.map((value) => ({
                    level: levelOf(value, maxActual),
                    valueText: money(value),
                  })),
                },
              ]}
              highText={money(maxActual)}
              lowText={money(0)}
            />
          </Card>
          {curveChannel && (
            <Card title={t("attribution.mix.curveTitle")} titleAs="h2">
              <SelectField
                label={t("attribution.mix.col.channel")}
                value={curveChannel.key}
                options={result.channels.map((channel) => ({
                  value: channel.key,
                  label: channelName(channel.key),
                }))}
                onChange={(event) => setCurveKey(event.target.value)}
              />
              <p className="muted">
                {t("attribution.mix.curveHelp", {
                  most: money(curveChannel.weeklyMax),
                })}
              </p>
              <div className="analytics-scroll">
                <table className="analytics-table">
                  <caption className="sr-only">
                    {t("attribution.mix.curveTitle")}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{t("attribution.mix.weeklySpend")}</th>
                      <th scope="col">{t("attribution.mix.weeklyRevenue")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {curveChannel.curve.map((point) => (
                      <tr key={point.spend}>
                        <th scope="row">
                          <bdi className="ltr">{money(point.spend)}</bdi>
                        </th>
                        <td>
                          <bdi className="ltr">{band(point, money)}</bdi>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      ) : null}

      {data && data.runs.length > 0 && (
        <Card title={t("attribution.mix.runs")} titleAs="h2">
          <ul className="analytics-models">
            {data.runs.map((item) => (
              <li key={item.id}>
                <strong>
                  {t(`attribution.mix.source.${item.source}` as MessageKey)}
                </strong>{" "}
                <StatusChip tone={STATUS_TONES[item.status]}>
                  {statusLabel(item)}
                </StatusChip>{" "}
                <span className="muted">
                  {formatDateTime(t, item.createdAt, props.timeZone)} ·{" "}
                  {item.trigger === "weekly"
                    ? t("attribution.mix.weekly")
                    : (item.requestedBy ?? "")}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

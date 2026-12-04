"use client";

import {
  Button,
  Chip,
  DataGrid,
  DateField,
  EmptyState,
  FactList,
  FilterSelect,
  type GridColumn,
  IconButton,
  NoResults,
  SideSheet,
  StatusChip,
  useToast,
} from "@whinora/whin-ui";
import { useMemo, useState } from "react";
import type { MessageKey } from "@/i18n/catalogue";
import { formatDateTime } from "@/i18n/dates";
import { useI18n } from "@/i18n/i18n-provider";
import { api } from "@/lib/api-client";
import { ROLE_KEYS, roleLabelKey, type RoleKey } from "@/lib/session";

export type AuditEntry = {
  id: string;
  occurredAt: string;
  actor: {
    type: "user" | "agent" | "system";
    id: string | null;
    name: string | null;
    agentName: string | null;
  };
  action: string;
  record: { type: string; id: string | null; label: string | null };
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  requestId: string | null;
  clientAddress: string | null;
};
export type AuditPage = {
  items: AuditEntry[];
  nextCursor: string | null;
  timeZone: string;
};
export type AuditActor = { id: string; name: string };

/** The filters, as the API takes them (GET /v1/audit and /v1/audit/export.csv). */
export type AuditFilters = {
  actorId: string;
  action: string;
  recordType: string;
  recordId: string;
  from: string;
  to: string;
};
const NO_FILTERS: AuditFilters = {
  actorId: "",
  action: "",
  recordType: "",
  recordId: "",
  from: "",
  to: "",
};

/** The codes the log uses so far, with their names (a code without one shows as itself). */
const ACTIONS = [
  "create",
  "update",
  "delete",
  "send",
  "archive",
  "restore",
  "cancel",
  "accept",
  "approve",
  "export",
  "sign_in",
  "sign_in_failed",
  "sign_out",
  "test",
  "sync",
  "rotate",
  "receive",
  "reject",
  "send_back",
  "resubmit",
  "withdraw",
  "activate",
  "pause",
  "resume",
  "stop",
  "draft",
];
const RECORD_TYPES = [
  "company",
  "brand",
  "invitation",
  "membership",
  "user",
  "approval_limit",
  "audit_log",
  "integration",
  "approval_request",
  "journey",
  "journey_enrolment",
  "journey_settings",
  "dashboard",
  "analyst_report",
  "analyst_report_settings",
  "analyst_subscription",
  "site_tracking",
  "consent_banner",
  "utm_rules",
  "tracked_link",
  "page_analytics",
  "seo_check",
  "social_account",
  "social_post",
  "social_item",
  "social_keyword",
  "social_listening",
  "ad_account",
  "ad_campaign",
  "ad_audience",
  "ad_conversions",
  "ads_pacing",
  "ad_budget_change",
  "event",
  "event_registration",
  "event_staff",
];

function camel(code: string): string {
  return code.replace(/_(\w)/g, (_match, letter: string) =>
    letter.toUpperCase(),
  );
}

/** The text for a key, or the code itself when there is none (a code a later story added). */
function textOr(
  t: (key: MessageKey) => string,
  key: string,
  code: string,
): string {
  const text = t(key as MessageKey);
  return text === key ? code : text;
}

/** Query string of the filters that are set. */
export function auditQuery(
  filters: AuditFilters,
  extra: Record<string, string> = {},
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, ...extra }))
    if (value) params.set(key, value);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/**
 * A field's value for the before/after table: a known code in words (statuses, roles), other text
 * as it is, anything else as JSON.
 */
function shown(
  t: (key: MessageKey, values?: Record<string, string | number>) => string,
  field: string,
  value: unknown,
): string {
  if (value === undefined || value === null) return "";
  if (field === "brandIds" && Array.isArray(value))
    return t("audit.value.brandCount", { count: value.length });
  if (typeof value !== "string") return JSON.stringify(value);
  if (field === "role" && (ROLE_KEYS as readonly string[]).includes(value))
    return t(roleLabelKey(value as RoleKey));
  return textOr(t, `audit.value.${camel(value)}`, value);
}

/**
 * Settings → Audit log (M00-09): who did what and when, in the company's time zone, with agent
 * actions marked; filters by who, action, record and dates; a side sheet with the before/after
 * differences; Export CSV with the same filters.
 */
export function AuditLog(props: { initial: AuditPage; actors: AuditActor[] }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [filters, setFilters] = useState<AuditFilters>(NO_FILTERS);
  const [page, setPage] = useState<AuditPage>(props.initial);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<AuditEntry | null>(null);
  const timeZone = page.timeZone;
  const time = { format: (value: Date) => formatDateTime(t, value, timeZone) };

  const label = (group: "action" | "type", code: string): string =>
    textOr(t, `audit.${group}.${camel(code)}`, code);

  async function load(next: AuditFilters, cursor?: string) {
    setLoading(true);
    const result = await api<AuditPage>(
      `/v1/audit${auditQuery(next, cursor ? { cursor } : {})}`,
    );
    setLoading(false);
    if (!result.ok) {
      toast.show({
        tone: "error",
        message: result.problem.message || t("audit.loadFailed"),
      });
      return;
    }
    setPage((current) =>
      cursor
        ? { ...result.data, items: [...current.items, ...result.data.items] }
        : result.data,
    );
  }

  function change(patch: Partial<AuditFilters>) {
    const next = { ...filters, ...patch };
    if (next.from && next.to && next.from > next.to) {
      toast.show({ tone: "error", message: t("audit.dateOrder") });
      return;
    }
    setFilters(next);
    void load(next);
  }

  /**
   * Downloads the CSV (headers in the person's own app language, chosen by the API). Fetched
   * rather than followed as a link, so a file cut at the row limit can say so.
   */
  async function exportCsv() {
    try {
      const response = await fetch(
        `/api/v1/audit/export.csv${auditQuery(filters)}`,
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error(String(response.status));
      const name =
        /filename="([^"]+)"/.exec(
          response.headers.get("content-disposition") ?? "",
        )?.[1] ?? "audit-log.csv";
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (response.headers.get("x-audit-truncated") === "true")
        toast.show({ tone: "warning", message: t("audit.exportTruncated") });
    } catch {
      toast.show({ tone: "error", message: t("audit.exportFailed") });
    }
  }

  /** A failed sign-in is by someone unknown (the person whose account was tried is the record). */
  const who = (entry: AuditEntry) =>
    entry.actor.type !== "system"
      ? (entry.actor.name ?? "")
      : entry.action === "sign_in_failed"
        ? t("audit.unknownVisitor")
        : t("audit.system");

  /** The record's name; an approval limit's is its role key, shown as the role's name. */
  const recordLabel = (entry: AuditEntry) =>
    entry.record.type === "approval_limit" &&
    entry.record.label &&
    (ROLE_KEYS as readonly string[]).includes(entry.record.label)
      ? t(roleLabelKey(entry.record.label as RoleKey))
      : (entry.record.label ?? "");

  const columns: GridColumn<AuditEntry>[] = [
    {
      id: "time",
      header: t("audit.time"),
      value: (entry) => entry.occurredAt,
      render: (entry) => (
        <span className="num">{time.format(new Date(entry.occurredAt))}</span>
      ),
      mobile: "subtitle",
    },
    {
      id: "who",
      header: t("audit.who"),
      value: who,
      render: (entry) => (
        <span className="audit-who">
          {who(entry)}
          {entry.actor.type === "agent" && (
            <StatusChip tone="info" icon="ai">
              {t("audit.agentChip", { agent: entry.actor.agentName ?? "" })}
            </StatusChip>
          )}
        </span>
      ),
      mobile: true,
    },
    {
      id: "action",
      header: t("audit.action"),
      value: (entry) => label("action", entry.action),
      mobile: "title",
    },
    {
      id: "record",
      header: t("audit.record"),
      value: recordLabel,
      render: (entry) => (
        <span className="audit-record">
          <span className="muted">{label("type", entry.record.type)}</span>{" "}
          <bdi>{recordLabel(entry)}</bdi>
        </span>
      ),
      mobile: true,
    },
  ];

  const filtered = Object.values(filters).some(Boolean);
  const actionOptions = ACTIONS.map((code) => ({
    value: code,
    label: label("action", code),
  }));
  const typeOptions = RECORD_TYPES.map((code) => ({
    value: code,
    label: label("type", code),
  }));

  return (
    <div className="settings-stack">
      <p className="muted settings-note">
        {t("audit.intro", { zone: timeZone })}
      </p>
      {filters.recordId && (
        <div className="audit-record-filter">
          <Chip icon="filter">
            {t("audit.oneRecord", {
              type: label("type", filters.recordType),
              id: filters.recordId,
            })}
          </Chip>
          <IconButton
            icon="close"
            label={t("audit.clearRecord")}
            onClick={() => change({ recordId: "", recordType: "" })}
          />
        </div>
      )}
      {/* R3 #5: on phones the whole card opens the entry (see .audit-grid in settings.css). */}
      <div className="audit-grid">
        <DataGrid
          label={t("audit.title")}
          columns={columns}
          rows={page.items}
          rowKey={(entry) => entry.id}
          rowLabel={(entry) =>
            `${label("action", entry.action)} ${entry.record.label ?? ""}`
          }
          onRowOpen={setOpen}
          loading={loading}
          exportCsv={() => void exportCsv()}
          filters={
            <>
              <FilterSelect
                label={t("audit.who")}
                placeholder={t("audit.anyone")}
                value={filters.actorId}
                options={props.actors.map((actor) => ({
                  value: actor.id,
                  label: actor.name,
                }))}
                onChange={(event) => change({ actorId: event.target.value })}
              />
              <FilterSelect
                label={t("audit.action")}
                placeholder={t("audit.anyAction")}
                value={filters.action}
                options={actionOptions}
                onChange={(event) => change({ action: event.target.value })}
              />
              <FilterSelect
                label={t("audit.recordType")}
                placeholder={t("audit.anyRecord")}
                value={filters.recordId ? "" : filters.recordType}
                disabled={Boolean(filters.recordId)}
                options={typeOptions}
                onChange={(event) =>
                  change({ recordType: event.target.value, recordId: "" })
                }
              />
            </>
          }
          moreFilters={
            <div className="audit-dates">
              <DateField
                label={t("audit.from")}
                value={filters.from}
                onChange={(event) => change({ from: event.target.value })}
              />
              <DateField
                label={t("audit.to")}
                value={filters.to}
                onChange={(event) => change({ to: event.target.value })}
              />
            </div>
          }
          moreFiltersActive={(filters.from ? 1 : 0) + (filters.to ? 1 : 0)}
          empty={
            <EmptyState
              icon="recent"
              title={t("audit.emptyTitle")}
              text={t("audit.emptyText")}
            />
          }
          noResults={
            filtered ? (
              <NoResults
                title={t("audit.noResultsTitle")}
                text={t("audit.noResultsText")}
                clearLabel={t("audit.clearFilters")}
                onClear={() => change(NO_FILTERS)}
              />
            ) : undefined
          }
        />
      </div>
      {page.nextCursor && (
        <div className="audit-more">
          <Button
            variant="tertiary"
            icon="down"
            loading={loading}
            onClick={() => void load(filters, page.nextCursor ?? undefined)}
          >
            {t("audit.showMore")}
          </Button>
        </div>
      )}
      {open && (
        <EntrySheet
          entry={open}
          when={time.format(new Date(open.occurredAt))}
          who={who(open)}
          actionLabel={label("action", open.action)}
          typeLabel={label("type", open.record.type)}
          recordLabel={recordLabel(open)}
          onClose={() => setOpen(null)}
          onRecordHistory={() => {
            setOpen(null);
            change({
              recordType: open.record.type,
              recordId: open.record.id ?? "",
            });
          }}
        />
      )}
    </div>
  );
}

/** One entry: who, when, from where, and the fields that changed (before → after). */
function EntrySheet(props: {
  entry: AuditEntry;
  when: string;
  who: string;
  actionLabel: string;
  typeLabel: string;
  recordLabel: string;
  onClose: () => void;
  onRecordHistory: () => void;
}) {
  const { t } = useI18n();
  const { entry } = props;
  const fields = [
    ...new Set([
      ...Object.keys(entry.before ?? {}),
      ...Object.keys(entry.after ?? {}),
    ]),
  ];
  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={t("audit.sheetTitle", {
        action: props.actionLabel,
        type: props.typeLabel,
      })}
      description={props.recordLabel || undefined}
      footer={
        <>
          <Button onClick={props.onClose}>{t("audit.close")}</Button>
          {entry.record.id && (
            <Button
              variant="primary"
              icon="recent"
              onClick={props.onRecordHistory}
            >
              {t("audit.recordHistory")}
            </Button>
          )}
        </>
      }
    >
      <div className="settings-sheet-form">
        <FactList
          facts={[
            { id: "time", label: t("audit.time"), value: props.when },
            {
              id: "who",
              label: t("audit.who"),
              value:
                entry.actor.type === "agent"
                  ? t("audit.agentFor", {
                      agent: entry.actor.agentName ?? "",
                      person: props.who,
                    })
                  : props.who,
            },
            {
              id: "record",
              label: t("audit.recordId"),
              value: entry.record.id ?? "",
              ltr: true,
            },
            {
              id: "request",
              label: t("audit.requestId"),
              value: entry.requestId ?? "",
              ltr: true,
            },
            {
              id: "address",
              label: t("audit.clientAddress"),
              value: entry.clientAddress ?? "",
              ltr: true,
            },
          ]}
        />
        <h3 className="audit-changes-title">{t("audit.changes")}</h3>
        {fields.length === 0 ? (
          <p className="muted">{t("audit.noChanges")}</p>
        ) : (
          <table className="audit-diff">
            <thead>
              <tr>
                <th scope="col">{t("audit.field")}</th>
                <th scope="col">{t("audit.before")}</th>
                <th scope="col">{t("audit.after")}</th>
              </tr>
            </thead>
            <tbody>
              {fields.map((field) => (
                <tr key={field}>
                  <th scope="row">
                    <bdi>{textOr(t, `audit.field.${field}`, field)}</bdi>
                  </th>
                  <td className="audit-before">
                    <bdi>{shown(t, field, entry.before?.[field]) || "—"}</bdi>
                  </td>
                  <td className="audit-after">
                    <bdi>{shown(t, field, entry.after?.[field]) || "—"}</bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </SideSheet>
  );
}

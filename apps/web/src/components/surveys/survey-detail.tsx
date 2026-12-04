"use client";

import {
  Button,
  buttonClass,
  Card,
  CheckboxField,
  DataGrid,
  EmptyState,
  FilterSelect,
  IconButton,
  KpiCard,
  KpiStrip,
  PageHeader,
  SelectField,
  StatusChip,
  SupportBanner,
  TabPanel,
  Tabs,
  TextAreaField,
  TextField,
  useToast,
} from "@whinora/whin-ui";
import { AiChip } from "@whinora/whin-ui/mkt";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MessageKey } from "@/i18n/catalogue";
import { formatDateTime } from "@/i18n/dates";
import { useI18n } from "@/i18n/i18n-provider";
import { api } from "@/lib/api-client";
import {
  CATEGORY_TONE,
  type Lang,
  LANGS,
  type Question,
  QUESTION_TYPES,
  type ResponseRow,
  type RunCounts,
  showIfValues,
  STATUS_TONE,
  type SurveyDetail,
  type Texts,
  type Themes,
  textIn,
} from "@/lib/surveys";

const LANGUAGE_NAMES: Record<Lang, string> = {
  en: "English",
  ar: "العربية",
  hi: "हिन्दी",
};
const keyOf = (value: string) => value.replaceAll("_", "-");

type Can = { edit: boolean; send: boolean; export: boolean; ai: boolean };

/** One survey (M16): Results (with the AI themes), Questions (the builder), Sending and Share. */
export function SurveyDetailView(props: {
  detail: SurveyDetail;
  responses: ResponseRow[];
  can: Can;
  timeZone: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { survey, stats } = props.detail;
  const [tab, setTab] = useState("results");
  const [busy, setBusy] = useState<string | null>(null);

  async function status(next: "active" | "closed" | "archived") {
    setBusy(next);
    const result = await api(`/v1/surveys/${survey.id}/status`, {
      method: "POST",
      body: { status: next },
    });
    setBusy(null);
    if (!result.ok)
      return toast.show({ tone: "error", message: result.problem.message });
    toast.show({
      tone: "success",
      message: t(`surveys.status.done.${next}` as MessageKey),
    });
    router.refresh();
  }

  async function sendNow() {
    setBusy("send");
    const result = await api<RunCounts>(`/v1/surveys/${survey.id}/send`, {
      method: "POST",
      body: {},
    });
    setBusy(null);
    if (!result.ok)
      return toast.show({ tone: "error", message: result.problem.message });
    toast.show({
      tone: "success",
      message: t("surveys.send.done", { ...result.data }),
    });
    router.refresh();
  }

  const tabs = [
    { id: "results", label: t("surveys.tab.results"), count: stats.responses },
    {
      id: "questions",
      label: t("surveys.tab.questions"),
      count: survey.questions.length,
    },
    { id: "sending", label: t("surveys.tab.sending") },
    { id: "share", label: t("surveys.tab.share") },
  ];

  return (
    <div className="surveys-page">
      <PageHeader
        title={survey.name}
        breadcrumbs={[{ label: t("surveys.title"), href: "/surveys" }]}
        linkAs={Link}
        subtitle={
          <span className="surveys-inline">
            <StatusChip tone={STATUS_TONE[survey.status]}>
              {t(`surveys.status.${survey.status}` as MessageKey)}
            </StatusChip>
            <span>{t(`surveys.kind.${survey.kind}` as MessageKey)}</span>
            <span>{survey.brand.name}</span>
            {survey.anonymous && (
              <StatusChip tone="info">{t("surveys.anonymous")}</StatusChip>
            )}
          </span>
        }
        actions={
          <span className="surveys-inline">
            {props.can.send && survey.status === "active" && (
              <Button
                icon="mail"
                loading={busy === "send"}
                onClick={() => void sendNow()}
              >
                {t("surveys.send.now")}
              </Button>
            )}
            {props.can.edit &&
              (survey.status === "draft" || survey.status === "closed") && (
                <Button
                  variant="primary"
                  icon="submit"
                  loading={busy === "active"}
                  onClick={() => void status("active")}
                >
                  {t("surveys.status.open")}
                </Button>
              )}
            {props.can.edit && survey.status === "active" && (
              <Button
                loading={busy === "closed"}
                onClick={() => void status("closed")}
              >
                {t("surveys.status.close")}
              </Button>
            )}
            {props.can.edit &&
              (survey.status === "draft" || survey.status === "closed") && (
                <Button
                  loading={busy === "archived"}
                  onClick={() => void status("archived")}
                >
                  {t("surveys.status.archive")}
                </Button>
              )}
          </span>
        }
      />
      <Tabs
        id="survey"
        label={t("surveys.tab.label")}
        items={tabs}
        selected={tab}
        onSelect={setTab}
      />
      <TabPanel tabsId="survey" id="results" selected={tab === "results"}>
        <Results
          detail={props.detail}
          responses={props.responses}
          can={props.can}
          timeZone={props.timeZone}
        />
      </TabPanel>
      <TabPanel tabsId="survey" id="questions" selected={tab === "questions"}>
        <Builder
          detail={props.detail}
          canEdit={props.can.edit && survey.status !== "archived"}
          locked={stats.responses > 0}
        />
      </TabPanel>
      <TabPanel tabsId="survey" id="sending" selected={tab === "sending"}>
        <Sending
          detail={props.detail}
          canEdit={props.can.edit && survey.status !== "archived"}
        />
      </TabPanel>
      <TabPanel tabsId="survey" id="share" selected={tab === "share"}>
        <Share
          detail={props.detail}
          canEdit={props.can.edit && survey.status !== "archived"}
        />
      </TabPanel>
    </div>
  );
}

// ------------------------------------------------------------------ results

function Results(props: {
  detail: SurveyDetail;
  responses: ResponseRow[];
  can: Can;
  timeZone: string;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { survey, stats } = props.detail;
  const [filter, setFilter] = useState("");
  const [themes, setThemes] = useState<Themes | null>(
    props.detail.themes[locale as Lang] ?? null,
  );
  const [busy, setBusy] = useState(false);
  const shown = props.responses.filter(
    (row) => !filter || row.category === filter,
  );

  async function summarise(refresh: boolean) {
    setBusy(true);
    const result = await api<Themes>(`/v1/surveys/${survey.id}/themes`, {
      method: "POST",
      body: { language: locale, refresh },
    });
    setBusy(false);
    if (!result.ok)
      return toast.show({ tone: "error", message: result.problem.message });
    setThemes(result.data);
  }

  const total =
    stats.categories.promoter +
    stats.categories.passive +
    stats.categories.detractor;
  const percent = (n: number) => (total ? Math.round((n * 100) / total) : 0);
  return (
    <div className="surveys-stack">
      <KpiStrip label={t("surveys.kpi.label")}>
        {survey.kind === "csat" ? (
          <KpiCard
            label={t("surveys.kpi.csat")}
            value={stats.csat ? <bdi>{stats.csat} / 5</bdi> : "—"}
            icon="star"
          />
        ) : (
          <KpiCard
            label={t("surveys.kpi.npsSurvey")}
            value={stats.nps === null ? "—" : <bdi>{stats.nps}</bdi>}
            icon="mkt-surveys"
          />
        )}
        <KpiCard
          label={t("surveys.kpi.responses")}
          value={<bdi>{stats.responses}</bdi>}
          unit={
            stats.responseRate === null
              ? undefined
              : t("surveys.kpi.rate", { rate: stats.responseRate })
          }
          icon="comment"
        />
        <KpiCard
          label={t("surveys.kpi.sent")}
          value={<bdi>{stats.invites.sent}</bdi>}
          unit={t("surveys.kpi.skipped", {
            throttled: stats.invites.throttled,
            blocked: stats.invites.blocked,
          })}
          icon="mail"
        />
      </KpiStrip>
      {total > 0 && (
        <Card title={t("surveys.results.breakdown")} titleAs="h2">
          <div className="surveys-bars" role="list">
            {(["promoter", "passive", "detractor"] as const).map((category) => (
              <div key={category} className="surveys-bar-row" role="listitem">
                <StatusChip tone={CATEGORY_TONE[category]}>
                  {t(`surveys.category.${category}` as MessageKey)}
                </StatusChip>
                <div className="surveys-bar" aria-hidden="true">
                  <span
                    className={`surveys-bar-fill ${category}`}
                    style={{
                      inlineSize: `${percent(stats.categories[category])}%`,
                    }}
                  />
                </div>
                <bdi className="surveys-bar-value">
                  {stats.categories[category]} ·{" "}
                  {percent(stats.categories[category])}%
                </bdi>
              </div>
            ))}
          </div>
        </Card>
      )}
      {props.can.ai && (
        <Card
          title={t("surveys.themes.title")}
          titleAs="h2"
          actions={
            <Button
              size="sm"
              icon="ai"
              loading={busy}
              onClick={() => void summarise(!!themes)}
            >
              {themes ? t("surveys.themes.refresh") : t("surveys.themes.make")}
            </Button>
          }
        >
          {themes ? (
            <AiChip
              title={themes.summary}
              confidence={themes.confidence}
              reasons={themes.themes.map(
                (theme) =>
                  `${theme.label}: ${t("surveys.themes.count", { count: theme.count })} · ${t(`surveys.themes.sentiment.${theme.sentiment}` as MessageKey)}`,
              )}
              reasonsOpen
              labels={{
                level: {
                  high: t("copilot.chip.level.high"),
                  medium: t("copilot.chip.level.medium"),
                  low: t("copilot.chip.level.low"),
                },
                why: t("copilot.chip.why"),
              }}
            >
              <p className="muted small">
                {t("surveys.themes.basis", {
                  count: themes.comments,
                  at: formatDateTime(t, themes.at, props.timeZone),
                })}
              </p>
            </AiChip>
          ) : (
            <p className="muted">{t("surveys.themes.help")}</p>
          )}
        </Card>
      )}
      <Card
        title={t("surveys.results.answers")}
        titleAs="h2"
        actions={
          <span className="surveys-inline">
            <FilterSelect
              label={t("surveys.results.filter")}
              value={filter}
              placeholder={t("surveys.results.all")}
              options={(["promoter", "passive", "detractor"] as const).map(
                (category) => ({
                  value: category,
                  label: t(`surveys.category.${category}` as MessageKey),
                }),
              )}
              onChange={(event) => setFilter(event.target.value)}
            />
            <a
              className={buttonClass("outline", "sm")}
              href={`/api/v1/surveys/${survey.id}/export`}
              download
            >
              {t("surveys.results.export")}
            </a>
          </span>
        }
      >
        {!props.can.export && (
          <p className="muted small">{t("surveys.results.exportNoNames")}</p>
        )}
        {shown.length === 0 ? (
          <EmptyState
            icon="comment"
            title={t("surveys.results.emptyTitle")}
            text={t("surveys.results.emptyText")}
          />
        ) : (
          <DataGrid
            label={t("surveys.results.answers")}
            rows={shown}
            rowKey={(row) => row.id}
            columns={[
              {
                id: "who",
                header: t("surveys.results.who"),
                value: (row) => row.contact?.name ?? "",
                render: (row) =>
                  row.contact ? (
                    <Link href={`/audience/${row.contact.id}`}>
                      {row.contact.name}
                    </Link>
                  ) : (
                    <span className="muted">
                      {t(
                        row.anonymous
                          ? "surveys.results.anonymous"
                          : "surveys.results.hidden",
                      )}
                    </span>
                  ),
                mobile: "title",
              },
              {
                id: "score",
                header: t("surveys.results.score"),
                value: (row) => row.score ?? -1,
                render: (row) =>
                  row.score === null ? "—" : <bdi>{row.score}</bdi>,
                align: "end",
                sortable: true,
                mobile: true,
              },
              {
                id: "category",
                header: t("surveys.results.category"),
                value: (row) => row.category ?? "",
                render: (row) =>
                  row.category ? (
                    <StatusChip tone={CATEGORY_TONE[row.category]}>
                      {t(`surveys.category.${row.category}` as MessageKey)}
                    </StatusChip>
                  ) : (
                    "—"
                  ),
                mobile: "subtitle",
              },
              {
                id: "comment",
                header: t("surveys.results.comment"),
                value: (row) => row.comment ?? "",
                render: (row) => row.comment ?? "—",
              },
              {
                id: "follow",
                header: t("surveys.results.followUp"),
                value: (row) => row.followUp ?? row.referral ?? "",
                render: (row) =>
                  row.task
                    ? t(
                        row.task.system === "crm"
                          ? "surveys.results.taskCrm"
                          : "surveys.results.task",
                      )
                    : row.referral
                      ? t(
                          `surveys.referral.${keyOf(row.referral)}` as MessageKey,
                        )
                      : "—",
                desktopOnly: true,
              },
              {
                id: "via",
                header: t("surveys.results.via"),
                value: (row) => row.via,
                render: (row) => t(`surveys.via.${row.via}` as MessageKey),
                desktopOnly: true,
              },
              {
                id: "at",
                header: t("surveys.results.at"),
                value: (row) => row.submittedAt,
                render: (row) =>
                  formatDateTime(t, row.submittedAt, props.timeZone),
                sortable: true,
                desktopOnly: true,
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ the builder (M16-02)

function TextsField(props: {
  label: string;
  languages: Lang[];
  value: Texts;
  disabled: boolean;
  multiline?: boolean;
  onChange: (next: Texts) => void;
}) {
  return (
    <div className="surveys-texts">
      {props.languages.map((language) => {
        const common = {
          label: `${props.label} · ${LANGUAGE_NAMES[language]}`,
          dir: language === "ar" ? "rtl" : "ltr",
          lang: language,
          value: props.value[language] ?? "",
          disabled: props.disabled,
        };
        return props.multiline ? (
          <TextAreaField
            key={language}
            {...common}
            rows={2}
            onChange={(event) =>
              props.onChange({ ...props.value, [language]: event.target.value })
            }
          />
        ) : (
          <TextField
            key={language}
            {...common}
            onChange={(event) =>
              props.onChange({ ...props.value, [language]: event.target.value })
            }
          />
        );
      })}
    </div>
  );
}

function Builder(props: {
  detail: SurveyDetail;
  canEdit: boolean;
  locked: boolean;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const { survey } = props.detail;
  const [languages, setLanguages] = useState<Lang[]>(survey.languages);
  const [title, setTitle] = useState<Texts>(survey.title);
  const [intro, setIntro] = useState<Texts>(survey.intro);
  const [thanks, setThanks] = useState<Texts>(survey.thanks);
  const [questions, setQuestions] = useState<Question[]>(survey.questions);
  const [anonymous, setAnonymous] = useState(survey.anonymous);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const disabled = !props.canEdit;
  const questionsLocked = disabled || props.locked;

  const change = (index: number, next: Partial<Question>) =>
    setQuestions(
      questions.map((question, n) =>
        n === index ? { ...question, ...next } : question,
      ),
    );
  const move = (index: number, by: number) => {
    const next = [...questions];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    setQuestions(next);
  };
  const add = () => {
    let n = questions.length + 1;
    while (questions.some((question) => question.key === `q${n}`)) n += 1;
    setQuestions([
      ...questions,
      { key: `q${n}`, type: "text", label: {}, required: false },
    ]);
  };

  async function save() {
    setBusy(true);
    setProblems({});
    const result = await api(`/v1/surveys/${survey.id}`, {
      method: "PUT",
      body: {
        languages,
        title,
        intro,
        thanks,
        anonymous,
        ...(props.locked ? {} : { questions }),
      },
    });
    setBusy(false);
    if (!result.ok) {
      setProblems(
        Object.fromEntries(
          (result.problem.fields ?? []).map((field) => [
            field.field,
            field.message,
          ]),
        ),
      );
      return toast.show({ tone: "error", message: result.problem.message });
    }
    toast.show({ tone: "success", message: t("surveys.saved") });
    router.refresh();
  }

  return (
    <div className="surveys-stack">
      {props.locked && (
        <SupportBanner
          title={t("surveys.builder.lockedTitle")}
          text={t("surveys.builder.lockedText")}
        />
      )}
      <Card title={t("surveys.builder.words")} titleAs="h2">
        <fieldset className="surveys-langs" disabled={disabled}>
          <legend>{t("surveys.builder.languages")}</legend>
          {LANGS.map((language) => (
            <CheckboxField
              key={language}
              label={LANGUAGE_NAMES[language]}
              checked={languages.includes(language)}
              onChange={(event) =>
                setLanguages(
                  event.target.checked
                    ? [...languages, language]
                    : languages.length > 1
                      ? languages.filter((one) => one !== language)
                      : languages,
                )
              }
            />
          ))}
        </fieldset>
        <TextsField
          label={t("surveys.builder.surveyTitle")}
          languages={languages}
          value={title}
          disabled={disabled}
          onChange={setTitle}
        />
        <TextsField
          label={t("surveys.builder.intro")}
          languages={languages}
          value={intro}
          disabled={disabled}
          multiline
          onChange={setIntro}
        />
        <TextsField
          label={t("surveys.builder.thanks")}
          languages={languages}
          value={thanks}
          disabled={disabled}
          onChange={setThanks}
        />
        <CheckboxField
          label={t("surveys.builder.anonymous")}
          checked={anonymous}
          disabled={disabled}
          onChange={(event) => setAnonymous(event.target.checked)}
        />
        <p className="muted small">{t("surveys.builder.anonymousHelp")}</p>
        <p className="muted small">{t("surveys.builder.brandHint")}</p>
      </Card>
      {questions.map((question, index) => {
        const earlier = questions
          .slice(0, index)
          .filter((one) => one.type !== "text");
        const parent = earlier.find(
          (one) => one.key === question.showIf?.question,
        );
        const problem = Object.entries(problems).find(([field]) =>
          field.startsWith(`questions.${index}`),
        )?.[1];
        return (
          <Card
            key={index}
            title={t("surveys.builder.question", { n: index + 1 })}
            titleAs="h3"
            actions={
              !questionsLocked && (
                <span className="surveys-inline">
                  <IconButton
                    icon="up"
                    label={t("surveys.builder.up")}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  />
                  <IconButton
                    icon="down"
                    label={t("surveys.builder.down")}
                    disabled={index === questions.length - 1}
                    onClick={() => move(index, 1)}
                  />
                  <IconButton
                    icon="delete"
                    label={t("surveys.builder.remove")}
                    disabled={questions.length === 1}
                    onClick={() =>
                      setQuestions(questions.filter((_, n) => n !== index))
                    }
                  />
                </span>
              )
            }
          >
            {problem && (
              <p role="alert" className="surveys-problem">
                {problem}
              </p>
            )}
            <div className="surveys-form">
              <SelectField
                label={t("surveys.builder.type")}
                value={question.type}
                disabled={questionsLocked}
                options={QUESTION_TYPES.map((type) => ({
                  value: type,
                  label: t(`surveys.qtype.${type}` as MessageKey),
                }))}
                onChange={(event) => {
                  const type = event.target.value as Question["type"];
                  change(index, {
                    type,
                    options:
                      type === "single" || type === "multi"
                        ? (question.options ?? [
                            { key: "o1", label: {} },
                            { key: "o2", label: {} },
                          ])
                        : undefined,
                  });
                }}
              />
              <TextField
                label={t("surveys.builder.key")}
                dir="ltr"
                value={question.key}
                disabled={questionsLocked}
                onChange={(event) =>
                  change(index, {
                    key: event.target.value
                      .toLowerCase()
                      .replace(/[^a-z0-9_]/g, "_")
                      .slice(0, 40),
                  })
                }
              />
            </div>
            <TextsField
              label={t("surveys.builder.label")}
              languages={languages}
              value={question.label}
              disabled={questionsLocked}
              onChange={(label) => change(index, { label })}
            />
            {(question.type === "single" || question.type === "multi") && (
              <div className="surveys-options">
                {(question.options ?? []).map((option, n) => (
                  <div key={n} className="surveys-option-row">
                    <TextsField
                      label={t("surveys.builder.option", { n: n + 1 })}
                      languages={languages}
                      value={option.label}
                      disabled={questionsLocked}
                      onChange={(label) =>
                        change(index, {
                          options: question.options!.map((one, m) =>
                            m === n ? { ...one, label } : one,
                          ),
                        })
                      }
                    />
                    {!questionsLocked &&
                      (question.options ?? []).length > 2 && (
                        <IconButton
                          icon="close"
                          label={t("surveys.builder.removeOption")}
                          onClick={() =>
                            change(index, {
                              options: question.options!.filter(
                                (_, m) => m !== n,
                              ),
                            })
                          }
                        />
                      )}
                  </div>
                ))}
                {!questionsLocked && (
                  <div>
                    <Button
                      size="sm"
                      icon="add"
                      onClick={() => {
                        let k = (question.options ?? []).length + 1;
                        while (
                          (question.options ?? []).some(
                            (one) => one.key === `o${k}`,
                          )
                        )
                          k += 1;
                        change(index, {
                          options: [
                            ...(question.options ?? []),
                            { key: `o${k}`, label: {} },
                          ],
                        });
                      }}
                    >
                      {t("surveys.builder.addOption")}
                    </Button>
                  </div>
                )}
              </div>
            )}
            <div className="surveys-form">
              <CheckboxField
                label={t("surveys.builder.required")}
                checked={question.required}
                disabled={questionsLocked}
                onChange={(event) =>
                  change(index, { required: event.target.checked })
                }
              />
              {earlier.length > 0 && (
                <SelectField
                  label={t("surveys.builder.showIf")}
                  value={question.showIf?.question ?? ""}
                  placeholder={t("surveys.builder.always")}
                  disabled={questionsLocked}
                  options={earlier.map((one) => ({
                    value: one.key,
                    label: textIn(one.label, locale) || one.key,
                  }))}
                  onChange={(event) =>
                    change(index, {
                      showIf: event.target.value
                        ? { question: event.target.value, in: [] }
                        : undefined,
                    })
                  }
                />
              )}
            </div>
            {parent && question.showIf && (
              <fieldset className="surveys-langs" disabled={questionsLocked}>
                <legend>{t("surveys.builder.showIfValues")}</legend>
                {showIfValues(parent).map((value) => (
                  <CheckboxField
                    key={value}
                    label={
                      [
                        "promoter",
                        "passive",
                        "detractor",
                        "yes",
                        "no",
                      ].includes(value)
                        ? t(`surveys.value.${value}` as MessageKey)
                        : parent.options?.find((one) => one.key === value)
                          ? textIn(
                              parent.options.find((one) => one.key === value)!
                                .label,
                              locale,
                            ) || value
                          : value
                    }
                    checked={question.showIf!.in.includes(value)}
                    onChange={(event) =>
                      change(index, {
                        showIf: {
                          question: parent.key,
                          in: event.target.checked
                            ? [...question.showIf!.in, value]
                            : question.showIf!.in.filter(
                                (one) => one !== value,
                              ),
                        },
                      })
                    }
                  />
                ))}
              </fieldset>
            )}
          </Card>
        );
      })}
      {props.canEdit && (
        <div className="surveys-inline">
          {!questionsLocked && (
            <Button icon="add" onClick={add}>
              {t("surveys.builder.add")}
            </Button>
          )}
          <Button
            variant="primary"
            icon="save"
            loading={busy}
            onClick={() => void save()}
          >
            {t("surveys.save")}
          </Button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ sending (M16-01, M16-03)

function Sending(props: { detail: SurveyDetail; canEdit: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const { survey } = props.detail;
  const [values, setValues] = useState({
    channels: survey.channels,
    whatsappTemplate: survey.whatsappTemplate ?? "",
    trigger: survey.trigger,
    delayDays: String(survey.delayDays),
    segmentId: survey.segmentId ?? "",
    throttleDays: String(survey.throttleDays),
    detractorTask: survey.detractorTask,
    taskDueDays: String(survey.taskDueDays),
    promoterReferral: survey.promoterReferral,
  });
  const [busy, setBusy] = useState(false);
  const disabled = !props.canEdit;
  const toggle = (channel: "email" | "whatsapp", on: boolean) =>
    setValues({
      ...values,
      channels: on
        ? [...new Set([...values.channels, channel])]
        : values.channels.filter((one) => one !== channel),
    });

  async function save() {
    setBusy(true);
    const result = await api(`/v1/surveys/${survey.id}`, {
      method: "PUT",
      body: {
        channels: values.channels,
        whatsappTemplate: values.whatsappTemplate || null,
        trigger: values.trigger,
        delayDays: Number(values.delayDays),
        segmentId: values.segmentId || null,
        throttleDays: Number(values.throttleDays),
        detractorTask: values.detractorTask,
        taskDueDays: Number(values.taskDueDays),
        promoterReferral: values.promoterReferral,
      },
    });
    setBusy(false);
    if (!result.ok)
      return toast.show({ tone: "error", message: result.problem.message });
    toast.show({ tone: "success", message: t("surveys.saved") });
    router.refresh();
  }

  return (
    <div className="surveys-stack">
      <SupportBanner
        title={t("surveys.sending.marketingTitle")}
        text={t("surveys.sending.marketingText")}
      />
      <Card title={t("surveys.sending.channels")} titleAs="h2">
        <CheckboxField
          label={t("surveys.channel.email")}
          checked={values.channels.includes("email")}
          disabled={disabled}
          onChange={(event) => toggle("email", event.target.checked)}
        />
        <CheckboxField
          label={t("surveys.channel.whatsapp")}
          checked={values.channels.includes("whatsapp")}
          disabled={disabled}
          onChange={(event) => toggle("whatsapp", event.target.checked)}
        />
        {values.channels.includes("whatsapp") && (
          <>
            <SelectField
              label={t("surveys.sending.template")}
              value={values.whatsappTemplate}
              placeholder={t("surveys.sending.templatePick")}
              disabled={disabled}
              options={[
                ...new Set(
                  props.detail.whatsappTemplates.map((one) => one.name),
                ),
              ].map((name) => ({ value: name, label: name }))}
              onChange={(event) =>
                setValues({ ...values, whatsappTemplate: event.target.value })
              }
            />
            <p className="muted small">{t("surveys.sending.templateHelp")}</p>
          </>
        )}
      </Card>
      <Card title={t("surveys.sending.when")} titleAs="h2">
        <div className="surveys-form">
          <SelectField
            label={t("surveys.sending.trigger")}
            value={values.trigger}
            disabled={disabled}
            options={(["manual", "after_delivery", "quarterly"] as const).map(
              (trigger) => ({
                value: trigger,
                label: t(`surveys.trigger.${keyOf(trigger)}` as MessageKey),
              }),
            )}
            onChange={(event) =>
              setValues({
                ...values,
                trigger: event.target.value as typeof values.trigger,
              })
            }
          />
          {values.trigger === "after_delivery" && (
            <TextField
              label={t("surveys.sending.delay")}
              type="number"
              min={0}
              max={60}
              inputMode="numeric"
              value={values.delayDays}
              disabled={disabled}
              onChange={(event) =>
                setValues({ ...values, delayDays: event.target.value })
              }
            />
          )}
          {values.trigger !== "after_delivery" && (
            <SelectField
              label={t("surveys.sending.segment")}
              value={values.segmentId}
              placeholder={t("surveys.sending.everyone")}
              disabled={disabled}
              options={props.detail.segments.map((segment) => ({
                value: segment.id,
                label: segment.name,
              }))}
              onChange={(event) =>
                setValues({ ...values, segmentId: event.target.value })
              }
            />
          )}
          <TextField
            label={t("surveys.sending.throttle")}
            type="number"
            min={1}
            max={365}
            inputMode="numeric"
            value={values.throttleDays}
            disabled={disabled}
            onChange={(event) =>
              setValues({ ...values, throttleDays: event.target.value })
            }
          />
        </div>
        <p className="muted small">
          {t(`surveys.trigger.help.${keyOf(values.trigger)}` as MessageKey)}
        </p>
        <p className="muted small">{t("surveys.sending.throttleHelp")}</p>
      </Card>
      <Card title={t("surveys.sending.followUps")} titleAs="h2">
        <CheckboxField
          label={t("surveys.sending.detractorTask")}
          checked={values.detractorTask}
          disabled={disabled}
          onChange={(event) =>
            setValues({ ...values, detractorTask: event.target.checked })
          }
        />
        {values.detractorTask && (
          <TextField
            label={t("surveys.sending.taskDue")}
            type="number"
            min={0}
            max={30}
            inputMode="numeric"
            value={values.taskDueDays}
            disabled={disabled}
            onChange={(event) =>
              setValues({ ...values, taskDueDays: event.target.value })
            }
          />
        )}
        <p className="muted small">{t("surveys.sending.taskHelp")}</p>
        <CheckboxField
          label={t("surveys.sending.promoterReferral")}
          checked={values.promoterReferral}
          disabled={disabled}
          onChange={(event) =>
            setValues({ ...values, promoterReferral: event.target.checked })
          }
        />
        <p className="muted small">{t("surveys.sending.referralHelp")}</p>
      </Card>
      {props.canEdit && (
        <div>
          <Button
            variant="primary"
            icon="save"
            loading={busy}
            onClick={() => void save()}
          >
            {t("surveys.save")}
          </Button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ share (M16-02)

function Share(props: { detail: SurveyDetail; canEdit: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const { survey } = props.detail;
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.show({ tone: "success", message: t("surveys.share.copied") });
    } catch {
      toast.show({ tone: "error", message: t("surveys.share.copyFailed") });
    }
  }
  async function enable(on: boolean) {
    const result = await api(`/v1/surveys/${survey.id}`, {
      method: "PUT",
      body: { linkEnabled: on },
    });
    if (!result.ok)
      return toast.show({ tone: "error", message: result.problem.message });
    router.refresh();
  }
  return (
    <div className="surveys-stack">
      {survey.status !== "active" && (
        <SupportBanner
          title={t("surveys.share.notOpenTitle")}
          text={t("surveys.share.notOpenText")}
        />
      )}
      <Card title={t("surveys.share.hosted")} titleAs="h2">
        <p className="muted">{t("surveys.share.hostedHelp")}</p>
        <div className="surveys-copy">
          <TextField
            label={t("surveys.share.link")}
            readOnly
            dir="ltr"
            value={survey.links.hosted}
          />
          <Button
            size="sm"
            icon="copy"
            onClick={() => void copy(survey.links.hosted)}
          >
            {t("surveys.share.copy")}
          </Button>
        </div>
        <CheckboxField
          label={t("surveys.share.enabled")}
          checked={survey.linkEnabled}
          disabled={!props.canEdit}
          onChange={(event) => void enable(event.target.checked)}
        />
      </Card>
      <Card title={t("surveys.share.embed")} titleAs="h2">
        <p className="muted">{t("surveys.share.embedHelp")}</p>
        <div className="surveys-copy">
          <TextAreaField
            label={t("surveys.share.iframe")}
            readOnly
            dir="ltr"
            rows={3}
            value={survey.links.iframe}
          />
          <Button
            size="sm"
            icon="copy"
            onClick={() => void copy(survey.links.iframe)}
          >
            {t("surveys.share.copy")}
          </Button>
        </div>
      </Card>
    </div>
  );
}

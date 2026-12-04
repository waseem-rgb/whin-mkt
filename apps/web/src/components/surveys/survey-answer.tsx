"use client";

import {
  Button,
  CheckboxField,
  EmptyState,
  TextAreaField,
} from "@whinora/whin-ui";
import { useState } from "react";
import { useI18n } from "@/i18n/i18n-provider";
import { isShown, type PublicQuestion, type PublicSurvey } from "@/lib/surveys";

type Value = string | number | string[];
type Problem = { message: string; fields: Record<string, string> };

/** A row of score buttons (NPS 0–10, CSAT / rating 1–5), left to right in every language. */
function Scale(props: {
  question: PublicQuestion;
  value: Value | undefined;
  onChange: (value: number) => void;
  low: string;
  high: string;
}) {
  const max = props.question.type === "nps" ? 10 : 5;
  const min = props.question.type === "nps" ? 0 : 1;
  return (
    <div className="survey-scale-wrap">
      <div
        className="survey-scale"
        role="radiogroup"
        aria-label={props.question.label}
        dir="ltr"
      >
        {Array.from({ length: max - min + 1 }, (_, n) => n + min).map(
          (score) => (
            <button
              key={score}
              type="button"
              role="radio"
              aria-checked={props.value === score}
              className={props.value === score ? "selected" : undefined}
              onClick={() => props.onChange(score)}
            >
              {score}
            </button>
          ),
        )}
      </div>
      <div className="survey-scale-ends muted small" dir="ltr">
        <span>{props.low}</span>
        <span>{props.high}</span>
      </div>
    </div>
  );
}

/** The public survey (M16): only the questions shown for the answers so far; one answer per link. */
export function SurveyAnswer(props: {
  token: string;
  page: PublicSurvey;
  initialScore: number | null;
  embed: boolean;
}) {
  const { t } = useI18n();
  const first = props.page.questions[0];
  const [answers, setAnswers] = useState<Record<string, Value>>(() =>
    first &&
    props.initialScore !== null &&
    (first.type === "nps" || first.type === "csat" || first.type === "rating")
      ? { [first.key]: props.initialScore }
      : {},
  );
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ referralUrl: string | null } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const set = (key: string, value: Value) =>
    setAnswers({ ...answers, [key]: value });

  async function send() {
    setBusy(true);
    setProblem(null);
    const shown = Object.fromEntries(
      Object.entries(answers).filter(([key]) =>
        isShown(props.page.questions, key, answers),
      ),
    );
    try {
      const response = await fetch(
        `/api/v1/public/surveys/${encodeURIComponent(props.token)}/answer`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Accept-Language": props.page.language,
          },
          body: JSON.stringify({
            answers: shown,
            language: props.page.language,
            embed: props.embed,
            website,
          }),
          cache: "no-store",
        },
      );
      const body = (await response.json().catch(() => ({}))) as {
        referralUrl?: string | null;
        error?: {
          message?: string;
          fields?: { field: string; message: string }[];
        };
      };
      if (response.ok) setDone({ referralUrl: body.referralUrl ?? null });
      else
        setProblem({
          message: body.error?.message ?? t("surveys.public.failed"),
          fields: Object.fromEntries(
            (body.error?.fields ?? []).map((field) => [
              field.field.replace(/^answers\./, ""),
              field.message,
            ]),
          ),
        });
    } catch {
      setProblem({ message: t("surveys.public.failed"), fields: {} });
    }
    setBusy(false);
  }

  if (props.page.state === "answered")
    return <EmptyState icon="success" title={t("surveys.public.answered")} />;
  if (props.page.state === "expired")
    return <EmptyState icon="warning" title={t("surveys.public.expired")} />;
  if (done) {
    return (
      <div className="survey-done">
        <EmptyState
          icon="success"
          title={props.page.thanks || t("surveys.public.thanks")}
        />
        {done.referralUrl && (
          <div className="survey-referral">
            <p>{t("surveys.public.referral")}</p>
            <a href={done.referralUrl} dir="ltr">
              {done.referralUrl}
            </a>
          </div>
        )}
      </div>
    );
  }
  return (
    <form
      className="public-form survey-form"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <h1>{props.page.title}</h1>
      {props.page.intro && <p>{props.page.intro}</p>}
      {props.page.questions
        .filter((question) =>
          isShown(props.page.questions, question.key, answers),
        )
        .map((question) => {
          const value = answers[question.key];
          const error = problem?.fields[question.key];
          const label = `${question.label}${question.required ? " *" : ""}`;
          return (
            <fieldset
              key={question.key}
              className="survey-question"
              aria-invalid={error ? true : undefined}
            >
              <legend>{label}</legend>
              {(question.type === "nps" ||
                question.type === "csat" ||
                question.type === "rating") && (
                <Scale
                  question={question}
                  value={value}
                  onChange={(score) => set(question.key, score)}
                  low={t(
                    question.type === "nps"
                      ? "surveys.public.npsLow"
                      : "surveys.public.csatLow",
                  )}
                  high={t(
                    question.type === "nps"
                      ? "surveys.public.npsHigh"
                      : "surveys.public.csatHigh",
                  )}
                />
              )}
              {question.type === "yesno" && (
                <div
                  className="survey-choices"
                  role="radiogroup"
                  aria-label={question.label}
                >
                  {(["yes", "no"] as const).map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      role="radio"
                      aria-checked={value === choice}
                      className={value === choice ? "selected" : undefined}
                      onClick={() => set(question.key, choice)}
                    >
                      {t(`surveys.value.${choice}`)}
                    </button>
                  ))}
                </div>
              )}
              {question.type === "single" && (
                <div
                  className="survey-choices"
                  role="radiogroup"
                  aria-label={question.label}
                >
                  {(question.options ?? []).map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      role="radio"
                      aria-checked={value === option.key}
                      className={value === option.key ? "selected" : undefined}
                      onClick={() => set(question.key, option.key)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
              {question.type === "multi" &&
                (question.options ?? []).map((option) => {
                  const list = Array.isArray(value) ? value : [];
                  return (
                    <CheckboxField
                      key={option.key}
                      label={option.label}
                      checked={list.includes(option.key)}
                      onChange={(event) =>
                        set(
                          question.key,
                          event.target.checked
                            ? [...list, option.key]
                            : list.filter((one) => one !== option.key),
                        )
                      }
                    />
                  );
                })}
              {question.type === "text" && (
                <TextAreaField
                  label={t("surveys.public.yourAnswer")}
                  rows={3}
                  maxLength={2000}
                  value={typeof value === "string" ? value : ""}
                  onChange={(event) => set(question.key, event.target.value)}
                />
              )}
              {error && (
                <p role="alert" className="public-form-notice">
                  {error}
                </p>
              )}
            </fieldset>
          );
        })}
      {/* The honeypot: hidden from people, filled in by bots. */}
      <div className="public-form-trap" aria-hidden="true">
        <label>
          {t("forms.public.trap")}
          <input
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(event) => setWebsite(event.target.value)}
          />
        </label>
      </div>
      {props.page.anonymous && (
        <p className="muted small">{t("surveys.public.anonymous")}</p>
      )}
      {problem && !Object.keys(problem.fields).length && (
        <p role="alert" className="public-form-notice">
          {problem.message}
        </p>
      )}
      <Button type="submit" variant="primary" loading={busy}>
        {t("surveys.public.send")}
      </Button>
    </form>
  );
}

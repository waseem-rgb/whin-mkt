'use client';

import { Button, CheckboxField, SelectField, SupportBanner, TextAreaField, TextField } from '@whinora/whin-ui';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { type PublicField, type PublicForm, type SubmitAnswer, solveProofOfWork, trackingFrom } from '@/lib/forms';

type Values = Record<string, string | string[] | boolean>;
type ExtraBody = Record<string, unknown>;

/** Tells the embedding page (embed.js) how tall the form is, so its frame fits without a scroll bar. */
function reportHeight(key: string) {
  if (window.parent === window) return;
  window.parent.postMessage({ whinForm: key, height: document.documentElement.scrollHeight }, '*');
}

/**
 * The public form (M08-01): the brand's fields in the form's language (Arabic right to left), one
 * unticked box per consent purpose with the country pack's words and the privacy notice link, a
 * hidden honeypot, the start token and (when the form asks for it) a proof of work found by this
 * browser. Answers go to the lead intake; errors come back in the form's language.
 */
export function PublicFormView(props: {
  form: PublicForm;
  preview?: boolean;
  /** M14-01: another public endpoint takes the answers (an event's registration); default: the form's own. */
  submitUrl?: string;
  /** M14-01: what to show once sent (the answer is that endpoint's); null keeps the form's own thank-you. */
  renderDone?: (answer: unknown) => ReactNode | null;
  /** M14-02: more fields for that endpoint (the chosen ticket, a promo code, the idempotency key). */
  extraBody?: () => ExtraBody;
  /** M14-02: problems with those fields (their names), shown next to them by the caller. */
  onFieldErrors?: (errors: Record<string, string>) => void;
  /** M14-02: shown before the form's fields (the ticket choice). */
  beforeFields?: ReactNode;
}) {
  const { t } = useI18n();
  const form = props.form;
  const [values, setValues] = useState<Values>({});
  const [ticked, setTicked] = useState<string[]>([]);
  const [trap, setTrap] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [done, setDone] = useState<SubmitAnswer | null>(null);
  const [customDone, setCustomDone] = useState<ReactNode | null>(null);
  const nonce = useRef<Promise<string> | null>(null);

  useEffect(() => {
    if (props.preview) return;
    // The proof of work starts while the person types: by the time they press Send it is ready.
    if (form.challenge.kind === 'proof_of_work') nonce.current = solveProofOfWork(form.token, form.challenge.bits);
    reportHeight(form.key);
    const observer = new ResizeObserver(() => reportHeight(form.key));
    observer.observe(document.body);
    return () => observer.disconnect();
  }, [form, props.preview]);

  const set = (key: string, value: string | string[] | boolean) => setValues((current) => ({ ...current, [key]: value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    // The builder's preview never sends.
    if (props.preview) return;
    setBusy(true);
    setProblem('');
    setErrors({});
    const search = new URLSearchParams(window.location.search);
    const body = {
      token: form.token,
      nonce: nonce.current ? await nonce.current : undefined,
      website: trap,
      language: form.language,
      answers: values,
      consents: ticked,
      tracking: trackingFrom(search, window.location.href, document.referrer),
      ...(props.extraBody ? props.extraBody() : {}),
    };
    try {
      const response = await fetch(props.submitUrl ?? `/api/v1/public/forms/${encodeURIComponent(form.key)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept-Language': form.language },
        body: JSON.stringify(body),
        cache: 'no-store',
      });
      const answer = (await response.json().catch(() => null)) as (SubmitAnswer & { error?: { code: string; message: string; fields?: { field: string; message: string }[] } }) | null;
      if (!response.ok) {
        const fields = answer?.error?.fields ?? [];
        const byField = Object.fromEntries(fields.map((field) => [field.field.replace(/^answers\./, ''), field.message]));
        setErrors(byField);
        props.onFieldErrors?.(byField);
        setProblem(answer?.error?.message || t('forms.public.failed'));
        return;
      }
      if (props.renderDone) {
        const shown = props.renderDone(answer);
        if (shown !== null) {
          setCustomDone(shown);
          return;
        }
      }
      // M08-03: a pop-up (or landing page) around this frame learns the form was sent.
      // M11-01: with the receipt of a linked answer, the brand's site script may name the visitor (with consent).
      if (window.parent !== window) window.parent.postMessage({ whinForm: form.key, submitted: true, ...(answer?.receipt ? { receipt: answer.receipt } : {}) }, '*');
      if (answer?.thankYou?.kind === 'redirect') {
        (window.top ?? window).location.href = answer.thankYou.url;
        return;
      }
      setDone(answer);
    } catch {
      setProblem(t('forms.public.failed'));
    } finally {
      setBusy(false);
    }
  }

  if (form.closed) return <SupportBanner title={t('forms.public.closedTitle')} text={t('forms.public.closedText')} />;
  if (customDone !== null) return <>{customDone}</>;
  if (done) {
    return (
      <div className="public-form-done" role="status">
        <p className="public-form-thanks">{done.thankYou?.kind === 'message' ? done.thankYou.message || t('forms.public.thanks') : t('forms.public.thanks')}</p>
        {done.confirmByEmail && <p className="muted">{t('forms.public.checkEmail')}</p>}
      </div>
    );
  }

  return (
    <form className="public-form" onSubmit={(event) => void submit(event)} noValidate>
      {form.title && <h1>{form.title}</h1>}
      {form.intro && <p className="muted">{form.intro}</p>}
      {props.beforeFields}
      {form.fields.map((field) => (
        <FieldInput key={field.key} field={field} value={values[field.key]} error={errors[field.key]} onChange={(value) => set(field.key, value)} />
      ))}
      {/* The honeypot: people never see it; a bot that fills every box gives itself away. */}
      <div className="public-form-trap" aria-hidden="true">
        <label>
          {t('forms.public.trap')}
          <input name="website" tabIndex={-1} autoComplete="off" value={trap} onChange={(event) => setTrap(event.target.value)} />
        </label>
      </div>
      {form.consents.length > 0 && (
        <fieldset className="public-form-consents">
          <legend>{t('forms.public.consentTitle')}</legend>
          {form.consents.map((consent) => (
            <CheckboxField
              key={consent.purpose}
              label={consent.text}
              checked={ticked.includes(consent.purpose)}
              onChange={(event) => setTicked((current) => (event.target.checked ? [...current, consent.purpose] : current.filter((purpose) => purpose !== consent.purpose)))}
            />
          ))}
          {errors.consents && <p className="field-error">{errors.consents}</p>}
        </fieldset>
      )}
      {form.notice.url && (
        <p className="public-form-notice">
          <a href={form.notice.url} target="_blank" rel="noopener">
            {form.notice.text}
          </a>
        </p>
      )}
      {problem && <SupportBanner title={t('forms.public.problem')} text={problem} />}
      <Button type="submit" variant="primary" loading={busy} disabled={props.preview}>
        {form.submitLabel}
      </Button>
    </form>
  );
}

function FieldInput(props: { field: PublicField; value: string | string[] | boolean | undefined; error?: string; onChange: (value: string | string[] | boolean) => void }) {
  const { t } = useI18n();
  const { field } = props;
  const text = typeof props.value === 'string' ? props.value : '';
  const common = { label: field.label, help: field.help || undefined, required: field.required, error: props.error, name: field.key };
  switch (field.type) {
    case 'textarea':
      return <TextAreaField {...common} value={text} maxLength={field.maxLength ?? 2000} onChange={(event) => props.onChange(event.target.value)} />;
    case 'select':
      return <SelectField {...common} value={text} options={[{ value: '', label: t('forms.public.choose') }, ...field.options]} onChange={(event) => props.onChange(event.target.value)} />;
    case 'multi_select': {
      const chosen = Array.isArray(props.value) ? props.value : [];
      return (
        <fieldset className="public-form-multi">
          <legend>
            {field.label}
            {field.required && <span aria-hidden="true"> *</span>}
          </legend>
          {field.options.map((option) => (
            <CheckboxField
              key={option.value}
              label={option.label}
              checked={chosen.includes(option.value)}
              onChange={(event) => props.onChange(event.target.checked ? [...chosen, option.value] : chosen.filter((value) => value !== option.value))}
            />
          ))}
          {props.error && <p className="field-error">{props.error}</p>}
        </fieldset>
      );
    }
    case 'checkbox':
      return (
        <div>
          <CheckboxField label={field.label} checked={props.value === true} onChange={(event) => props.onChange(event.target.checked)} />
          {props.error && <p className="field-error">{props.error}</p>}
        </div>
      );
    case 'email':
      return <TextField {...common} type="email" dir="ltr" autoComplete="email" value={text} onChange={(event) => props.onChange(event.target.value)} />;
    case 'phone':
      return <TextField {...common} type="tel" dir="ltr" autoComplete="tel" value={text} onChange={(event) => props.onChange(event.target.value)} />;
    case 'number':
      return <TextField {...common} type="number" dir="ltr" inputMode="decimal" min={field.min ?? undefined} max={field.max ?? undefined} value={text} onChange={(event) => props.onChange(event.target.value)} />;
    case 'date':
      return <TextField {...common} type="date" dir="ltr" value={text} onChange={(event) => props.onChange(event.target.value)} />;
    default:
      return <TextField {...common} value={text} maxLength={field.maxLength ?? 500} onChange={(event) => props.onChange(event.target.value)} />;
  }
}

/** The double opt-in page's button: opening the link changes nothing (mail scanners open links). */
export function FormConfirmButton(props: { token: string; language: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<'ready' | 'busy' | 'done' | 'failed'>('ready');
  const [message, setMessage] = useState('');

  async function confirm() {
    setState('busy');
    try {
      const response = await fetch(`/api/v1/public/form-confirm/${encodeURIComponent(props.token)}`, { method: 'POST', headers: { 'Accept-Language': props.language }, cache: 'no-store' });
      if (response.ok) {
        setState('done');
        return;
      }
      const answer = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      setMessage(answer?.error?.message ?? '');
      setState('failed');
    } catch {
      setState('failed');
    }
  }

  if (state === 'done') return <p role="status">{t('forms.confirm.done')}</p>;
  return (
    <>
      {state === 'failed' && <SupportBanner title={t('forms.public.problem')} text={message || t('forms.public.failed')} />}
      <Button variant="primary" loading={state === 'busy'} onClick={() => void confirm()}>
        {t('forms.confirm.button')}
      </Button>
    </>
  );
}

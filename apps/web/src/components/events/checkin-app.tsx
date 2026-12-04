'use client';

import { Button, CheckboxField, Modal, SelectField, StatusChip, SupportBanner, TextField } from '@whinora/whin-ui';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import {
  type Attendance,
  type AttendanceCounts,
  applySync,
  type CheckInState,
  type CheckInStore,
  deviceName,
  FORGET_ROSTER_STATUSES,
  hashTicket,
  indexedDbStore,
  type LocalScan,
  type QueuedScan,
  localCounts,
  memoryStore,
  nextBatch,
  type Roster,
  readTicketText,
  rosterExpired,
  type SyncResult,
  scanTicket,
  stateFromRoster,
  keyOf,
} from '@/lib/events';

const DEVICE_KEY = 'whin-checkin-device';
const POLL_MS = 10_000;

type Shown = (LocalScan & { invalid?: false }) | { invalid: true };

type Detector = { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> };
type DetectorClass = new (options: { formats: string[] }) => Detector;

function storeFor(): CheckInStore {
  try {
    return typeof indexedDB === 'undefined' ? memoryStore() : indexedDbStore();
  } catch {
    return memoryStore();
  }
}

function deviceOf(): string {
  try {
    const kept = window.localStorage.getItem(DEVICE_KEY);
    if (kept) return kept;
    const made = deviceName(() => crypto.randomUUID());
    window.localStorage.setItem(DEVICE_KEY, made);
    return made;
  } catch {
    return deviceName(() => crypto.randomUUID());
  }
}

/** The check-in app (M14-03): scan or type a ticket, see the answer at once, online or not. */
export function CheckInApp(props: { eventId: string }) {
  const { t } = useI18n();
  const store = useRef<CheckInStore | null>(null);
  const device = useRef('');
  const syncing = useRef(false);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [state, setState] = useState<CheckInState>({ tickets: {}, queue: [], conflicts: [] });
  const stateRef = useRef(state);
  const [counts, setCounts] = useState<AttendanceCounts | null>(null);
  const [online, setOnline] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [code, setCode] = useState('');
  const [camera, setCamera] = useState(false);
  const [walkIn, setWalkIn] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const update = useCallback(async (next: CheckInState) => {
    stateRef.current = next;
    setState(next);
    await store.current?.saveQueue(props.eventId, next.queue).catch(() => undefined);
  }, [props.eventId]);

  // Sends the waiting scans (oldest first, in batches); the server's answer wins (WD-193).
  const sync = useCallback(async () => {
    if (syncing.current || !navigator.onLine) return;
    syncing.current = true;
    try {
      for (;;) {
        const batch = nextBatch(stateRef.current);
        if (batch.length === 0) break;
        const result = await api<{ results: SyncResult[]; counts: AttendanceCounts }>(`/v1/events/${props.eventId}/checkin/sync`, { method: 'POST', body: { device: device.current, ops: batch } });
        if (!result.ok) {
          if (result.problem.status !== 0) setProblem(result.problem.message);
          break;
        }
        await update(applySync(stateRef.current, batch, result.data.results, device.current));
        setCounts(result.data.counts);
      }
    } finally {
      syncing.current = false;
    }
  }, [props.eventId, update]);

  const loadRoster = useCallback(async () => {
    const result = await api<Roster>(`/v1/events/${props.eventId}/checkin/roster`);
    if (!result.ok) {
      if (result.problem.status !== 0) setProblem(result.problem.message);
      // CW1: no longer staff, signed out or the event is gone: this device forgets its guest list.
      if (FORGET_ROSTER_STATUSES.includes(result.problem.status)) {
        await store.current?.clear(props.eventId).catch(() => undefined);
        setRoster(null);
        setCounts(null);
        stateRef.current = { tickets: {}, queue: [], conflicts: [] };
        setState(stateRef.current);
      }
      return;
    }
    setProblem(null);
    setRoster(result.data);
    setCounts(result.data.counts);
    await store.current?.saveRoster(props.eventId, result.data).catch(() => undefined);
    await update(stateFromRoster(result.data, stateRef.current.queue, stateRef.current.conflicts));
  }, [props.eventId, update]);

  // Start: what this device kept, then the server's roster; the service worker for offline use.
  useEffect(() => {
    store.current = storeFor();
    device.current = deviceOf();
    setOnline(navigator.onLine);
    void (async () => {
      let kept = await store.current!.load(props.eventId).catch(() => ({ roster: null, queue: [] as QueuedScan[] }));
      // CW1: a day after the event ended, the kept guest list is forgotten.
      if (kept.roster && rosterExpired(kept.roster, new Date())) {
        await store.current!.clear(props.eventId).catch(() => undefined);
        kept = { roster: null, queue: [] };
      }
      if (kept.roster) {
        setRoster(kept.roster);
        setCounts(kept.roster.counts);
        await update(stateFromRoster(kept.roster, kept.queue));
      } else if (kept.queue.length) await update({ ...stateRef.current, queue: kept.queue });
      setLoaded(true);
      if (navigator.onLine) {
        await loadRoster();
        await sync();
      }
    })();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/checkin/sw.js', { scope: '/checkin/' })
        .then(() => navigator.serviceWorker.ready)
        .then((registration) => {
          const files = performance.getEntriesByType('resource').map((entry) => entry.name).filter((name) => name.includes('/_next/static/'));
          registration.active?.postMessage({ keep: [window.location.pathname, ...files] });
        })
        .catch(() => undefined);
    }
    const goOnline = () => {
      setOnline(true);
      void sync();
    };
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, [props.eventId, loadRoster, sync, update]);

  // Live counts: every few seconds while the screen is on (and the queue is sent again).
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden' || !navigator.onLine) return;
      void sync();
      void api<Attendance>(`/v1/events/${props.eventId}/attendance`).then((result) => {
        if (result.ok) setCounts(result.data.counts);
      });
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [props.eventId, sync]);

  const scan = useCallback(
    async (text: string) => {
      const ticket = readTicketText(text);
      if (!ticket) {
        setShown({ invalid: true });
        return;
      }
      const hash = await hashTicket(ticket);
      const { state: next, result } = scanTicket(stateRef.current, hash, new Date(), () => crypto.randomUUID());
      setShown(result);
      if (navigator.vibrate) navigator.vibrate(result.outcome === 'checked_in' ? 80 : [60, 60, 60]);
      if (result.queued) {
        await update(next);
        void sync();
      }
    },
    [sync, update],
  );

  function typed(event: FormEvent) {
    event.preventDefault();
    void scan(code);
    setCode('');
  }

  const local = localCounts(state);
  const expected = counts ? (roster?.event.type === 'online' ? counts.confirmed : counts.inPerson) : local.expected;
  const arrived = counts ? (roster?.event.type === 'online' ? counts.checkedIn : counts.inPersonCheckedIn) : local.checkedIn;
  const zone = roster?.event.timeZone ?? 'UTC';

  return (
    <main className="checkin" id="main">
      <header className="checkin-head">
        <div>
          <p className="checkin-brand">{roster?.event.brand ?? t('events.checkin.appName')}</p>
          <h1>{roster?.event.title ?? (loaded ? t('events.checkin.noRoster') : t('events.loading'))}</h1>
        </div>
        <StatusChip tone={online ? 'success' : 'warning'}>{t(online ? 'events.checkin.online' : 'events.checkin.offline')}</StatusChip>
      </header>
      {problem && <SupportBanner title={t('events.checkin.problem')} text={problem} />}
      {!online && <SupportBanner title={t('events.checkin.offlineTitle')} text={t('events.checkin.offlineText')} />}
      <section className="checkin-counts" aria-label={t('events.checkin.counts')}>
        <div>
          <span className="checkin-number ltr">{arrived}</span>
          <span>{t('events.checkin.arrived', { expected })}</span>
        </div>
        {counts && counts.walkIns > 0 && (
          <div>
            <span className="checkin-number ltr">{counts.walkIns}</span>
            <span>{t('events.live.walkIns')}</span>
          </div>
        )}
        <div>
          <span className="checkin-number ltr">{state.queue.length}</span>
          <span>{t('events.checkin.waiting')}</span>
        </div>
      </section>
      {shown && <ScanAnswer shown={shown} timeZone={zone} />}
      {camera ? <Camera onCode={(text) => void scan(text)} onClose={() => setCamera(false)} /> : null}
      <form className="checkin-scan" onSubmit={typed}>
        <TextField label={t('events.checkin.code')} help={t('events.checkin.codeHelp')} dir="ltr" autoComplete="off" autoCapitalize="off" spellCheck={false} value={code} onChange={(event) => setCode(event.target.value)} />
        <div className="checkin-buttons">
          <Button type="submit" variant="primary" disabled={!roster || code.trim() === ''}>
            {t('events.checkin.check')}
          </Button>
          {!camera && (
            <Button icon="view" disabled={!roster} onClick={() => setCamera(true)}>
              {t('events.checkin.camera')}
            </Button>
          )}
          <Button icon="add" disabled={!roster?.can.walkIn || !online} onClick={() => setWalkIn(true)}>
            {t('events.checkin.walkIn')}
          </Button>
          <Button icon="refresh" disabled={!online} onClick={() => void loadRoster().then(sync)}>
            {t('events.checkin.refresh')}
          </Button>
        </div>
      </form>
      {state.conflicts.length > 0 && (
        <section className="checkin-conflicts" aria-label={t('events.checkin.conflicts')}>
          <h2>{t('events.checkin.conflicts')}</h2>
          <ul>
            {state.conflicts
              .slice()
              .reverse()
              .map((conflict) => (
                <li key={conflict.id}>
                  {conflict.at
                    ? t('events.checkin.conflictText', { name: conflict.name ?? t('events.live.guest'), time: formatDateTime(t, conflict.at, zone), device: conflict.device ?? '—' })
                    : t('events.checkin.conflictRemoved', { name: conflict.name ?? t('events.live.guest') })}
                </li>
              ))}
          </ul>
        </section>
      )}
      {roster && <p className="checkin-note muted">{t('events.checkin.privacy', { count: Object.keys(state.tickets).length })}</p>}
      {roster && walkIn && <WalkInForm eventId={props.eventId} roster={roster} onClose={() => setWalkIn(false)} onDone={(next) => setCounts(next)} />}
    </main>
  );
}

function ScanAnswer(props: { shown: Shown; timeZone: string }) {
  const { t } = useI18n();
  const shown = props.shown;
  if (shown.invalid) return <AnswerBox tone="error" title={t('events.checkin.invalid')} text={t('events.checkin.invalidText')} />;
  const name = shown.name ?? '';
  switch (shown.outcome) {
    case 'checked_in':
      return <AnswerBox tone="success" title={t('events.checkin.welcome', { name })} text={t(`events.mode.${keyOf(shown.mode ?? 'in_person')}` as MessageKey)} />;
    case 'already':
      return <AnswerBox tone="warning" title={t('events.checkin.already', { name })} text={shown.at ? t('events.checkin.alreadyAt', { time: formatDateTime(t, shown.at, props.timeZone) }) : ''} />;
    case 'not_confirmed':
      return <AnswerBox tone="warning" title={t('events.checkin.notConfirmed', { name })} text={t('events.checkin.notConfirmedText')} />;
    default:
      return <AnswerBox tone="error" title={t('events.checkin.unknown')} text={t('events.checkin.unknownText')} />;
  }
}

function AnswerBox(props: { tone: 'success' | 'warning' | 'error'; title: string; text: string }) {
  return (
    <div className={`checkin-answer is-${props.tone}`} role="status" aria-live="assertive">
      <p className="checkin-answer-title">{props.title}</p>
      {props.text && <p>{props.text}</p>}
    </div>
  );
}

/** The camera (where the browser can read QR codes itself); otherwise the typed code. */
function Camera(props: { onCode: (text: string) => void; onClose: () => void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const [unsupported, setUnsupported] = useState(false);
  const onCode = useRef(props.onCode);
  onCode.current = props.onCode;

  useEffect(() => {
    const Barcode = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
    if (!Barcode || !navigator.mediaDevices?.getUserMedia) {
      setUnsupported(true);
      return;
    }
    let stream: MediaStream | null = null;
    let timer = 0;
    let last = '';
    let lastAt = 0;
    const detector = new Barcode({ formats: ['qr_code'] });
    void navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((media) => {
        stream = media;
        if (!video.current) return;
        video.current.srcObject = media;
        void video.current.play();
        timer = window.setInterval(() => {
          if (!video.current || video.current.readyState < 2) return;
          void detector.detect(video.current).then((codes) => {
            const text = codes[0]?.rawValue;
            // The same code held in front of the camera counts once every few seconds.
            if (!text || (text === last && Date.now() - lastAt < 4000)) return;
            last = text;
            lastAt = Date.now();
            onCode.current(text);
          });
        }, 350);
      })
      .catch(() => setUnsupported(true));
    return () => {
      window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return (
    <section className="checkin-camera" aria-label={t('events.checkin.camera')}>
      {unsupported ? <SupportBanner title={t('events.checkin.noCamera')} text={t('events.checkin.noCameraText')} /> : <video ref={video} muted playsInline aria-label={t('events.checkin.cameraView')} />}
      <Button onClick={props.onClose}>{t('events.checkin.closeCamera')}</Button>
    </section>
  );
}

/** A walk-in (online only): a few details, consent boxes with the recorded words, the capacity check. */
function WalkInForm(props: { eventId: string; roster: Roster; onClose: () => void; onDone: (counts: AttendanceCounts) => void }) {
  const { t } = useI18n();
  const event = props.roster.event;
  const [values, setValues] = useState({ firstName: '', lastName: '', email: '', phone: '', mode: 'in_person' });
  const [consents, setConsents] = useState<string[]>([]);
  const [overbook, setOverbook] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const errors = fieldErrors(problem);
  const set = (key: keyof typeof values, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const full = problem?.code === 'event_walk_in_full';

  async function save() {
    setBusy(true);
    setProblem(null);
    const result = await api<{ id: string; name: string; overbooked: boolean; counts: AttendanceCounts }>(`/v1/events/${props.eventId}/walk-ins`, {
      method: 'POST',
      body: { ...values, lastName: values.lastName || undefined, email: values.email || undefined, phone: values.phone || undefined, consents, overbook: overbook || undefined },
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    props.onDone(result.data.counts);
    setDone(result.data.name);
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('events.checkin.walkIn')}
      footer={
        done ? (
          <Button variant="primary" onClick={props.onClose}>
            {t('events.checkin.done')}
          </Button>
        ) : (
          <>
            <Button onClick={props.onClose}>{t('events.cancel')}</Button>
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              {t('events.checkin.walkInSave')}
            </Button>
          </>
        )
      }
    >
      {done ? (
        <AnswerBox tone="success" title={t('events.checkin.welcome', { name: done })} text={t('events.checkin.walkInDone')} />
      ) : (
        <div className="events-stack">
          <TextField label={t('events.checkin.firstName')} required value={values.firstName} error={errors.firstName} onChange={(e) => set('firstName', e.target.value)} />
          <TextField label={t('events.checkin.lastName')} value={values.lastName} error={errors.lastName} onChange={(e) => set('lastName', e.target.value)} />
          <TextField label={t('events.checkin.email')} type="email" dir="ltr" value={values.email} error={errors.email} onChange={(e) => set('email', e.target.value)} />
          <TextField label={t('events.checkin.phone')} type="tel" dir="ltr" value={values.phone} error={errors.phone} onChange={(e) => set('phone', e.target.value)} />
          {event.type === 'hybrid' && (
            <SelectField
              label={t('events.registrations.mode')}
              value={values.mode}
              options={(['in_person', 'online'] as const).map((mode) => ({ value: mode, label: t(`events.mode.${keyOf(mode)}` as MessageKey) }))}
              onChange={(e) => set('mode', e.target.value)}
            />
          )}
          {event.consents.length > 0 && (
            <fieldset className="events-staff">
              <legend>{t('events.checkin.consents')}</legend>
              {event.consents.map((purpose) => (
                <CheckboxField
                  key={purpose}
                  label={event.consentTexts[purpose] ?? purpose}
                  checked={consents.includes(purpose)}
                  onChange={(e) => setConsents((current) => (e.target.checked ? [...current, purpose] : current.filter((item) => item !== purpose)))}
                />
              ))}
              {errors.consents && <p className="field-error">{errors.consents}</p>}
            </fieldset>
          )}
          {problem && problem.fields.length === 0 && <SupportBanner title={t('events.checkin.problem')} text={problem.message} />}
          {(full || overbook) && props.roster.can.overbook && <CheckboxField label={t('events.checkin.overbook')} checked={overbook} onChange={(e) => setOverbook(e.target.checked)} />}
        </div>
      )}
    </Modal>
  );
}

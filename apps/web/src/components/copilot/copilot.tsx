'use client';

import { Button, buttonClass, ConfirmDialog, Icon, IconButton, SideSheet, StatusChip, TextAreaField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, type FormEvent, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import './copilot.css';

/**
 * M02-02: the WHIN AI copilot. Opens from the header's Ask button, from the Menu search ("Ask WHIN
 * AI: …") and with the "/" key (not while typing in a field). A side sheet with the person's own
 * conversation (saved on the server), suggested questions for the page, and answers as cards with
 * buttons that open screens with values filled in: the person makes any change there.
 */

export type CopilotPage = 'home' | 'contacts' | 'segments' | 'inbox' | 'settings' | 'other';

export function copilotPageOf(pathname: string): CopilotPage {
  if (pathname === '/') return 'home';
  if (pathname.startsWith('/audience/segments') || pathname.startsWith('/audience/lists')) return 'segments';
  if (pathname.startsWith('/audience')) return 'contacts';
  if (pathname.startsWith('/inbox')) return 'inbox';
  if (pathname.startsWith('/settings')) return 'settings';
  return 'other';
}

type AppLink = { page: string; href: string };
type Card =
  | { type: 'text'; text: string }
  | { type: 'metric'; label: string; value: string }
  | { type: 'contacts'; query: string; total: number; items: { id: string; displayName: string; city: string | null }[] }
  | { type: 'segment'; count: number; excluded: number; marketableFor: string[]; sample: { displayName: string; city: string | null }[]; link: AppLink | null }
  | { type: 'suggestion'; title: string; text: string; confidence: number; reasons: string[] };
export type CopilotMessage = { id: string; role: 'user' | 'assistant'; text: string; cards: Card[]; actions: AppLink[]; error: { code: string; message: string } | null };
type Conversation = { id: string; title: string; updatedAt: string };

type CopilotApi = { open: (question?: string) => void; enabled: boolean };
const CopilotContext = createContext<CopilotApi>({ open: () => undefined, enabled: false });

export function useCopilot(): CopilotApi {
  return useContext(CopilotContext);
}

/** Whether a key press happened while typing somewhere ("/" must then type a slash). */
export function typingIn(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element || typeof element.closest !== 'function') return false;
  return Boolean(element.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="dialog"]'));
}

export function CopilotProvider(props: { enabled: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState<string | undefined>();
  const [turn, setTurn] = useState(0);
  const show = useCallback((text?: string) => {
    setQuestion(text);
    setTurn((value) => value + 1);
    setOpen(true);
  }, []);

  useEffect(() => {
    if (!props.enabled) return undefined;
    function onKey(event: KeyboardEvent) {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || typingIn(event.target)) return;
      event.preventDefault();
      show();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.enabled, show]);

  return (
    <CopilotContext.Provider value={{ open: show, enabled: props.enabled }}>
      {props.children}
      {props.enabled && <CopilotPanel open={open} question={question} turn={turn} onClose={() => setOpen(false)} />}
    </CopilotContext.Provider>
  );
}

/** The question as shown while the answer is on its way. */
function pendingQuestion(question: string): CopilotMessage {
  return { id: `pending-${Date.now()}`, role: 'user', text: question, cards: [], actions: [], error: null };
}

const PROMPT_PAGES: Exclude<CopilotPage, 'other'>[] = ['home', 'contacts', 'segments', 'inbox', 'settings'];

function CopilotPanel(props: { open: boolean; question?: string; turn: number; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const pathname = usePathname() ?? '/';
  const page = copilotPageOf(pathname);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [recent, setRecent] = useState<Conversation[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const loadRecent = useCallback(async () => {
    const result = await api<{ items: Conversation[] }>('/v1/ai/copilot/conversations');
    if (result.ok) setRecent(result.data.items);
  }, []);

  const ask = useCallback(
    async (text: string) => {
      const question = text.trim();
      if (!question || busy) return;
      setBusy(true);
      setProblem(null);
      setDraft('');
      setMessages((list) => list.concat(pendingQuestion(question)));
      const result = await api<{ conversation: { id: string }; messages: CopilotMessage[] }>('/v1/ai/copilot/ask', {
        method: 'POST',
        body: { question, page, ...(conversationId && { conversationId }) },
      });
      setBusy(false);
      if (!result.ok) {
        setMessages((list) => list.filter((message) => !message.id.startsWith('pending-')));
        setDraft(question);
        setProblem(result.problem.message || t('copilot.failed'));
        return;
      }
      setConversationId(result.data.conversation.id);
      setMessages((list) => [...list.filter((message) => !message.id.startsWith('pending-')), ...result.data.messages]);
      void loadRecent();
    },
    [busy, conversationId, loadRecent, page, t],
  );

  // Every opening: the recent list; a question from the search is asked in a new conversation.
  useEffect(() => {
    if (!props.open) return;
    void loadRecent();
    if (props.question) {
      setConversationId(null);
      setMessages([]);
      void ask(props.question);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open, props.turn]);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [messages, busy]);

  async function openConversation(id: string) {
    const result = await api<{ conversation: { id: string }; messages: CopilotMessage[] }>(`/v1/ai/copilot/conversations/${id}`);
    if (!result.ok) {
      setProblem(result.problem.message || t('copilot.failed'));
      return;
    }
    setProblem(null);
    setConversationId(id);
    setMessages(result.data.messages);
  }

  async function remove(conversation: Conversation) {
    const result = await api(`/v1/ai/copilot/conversations/${conversation.id}`, { method: 'DELETE' });
    setDeleting(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('copilot.failed') });
      return;
    }
    toast.show({ tone: 'success', message: t('copilot.deleted') });
    if (conversation.id === conversationId) {
      setConversationId(null);
      setMessages([]);
    }
    void loadRecent();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(draft);
  }

  const prompts = PROMPT_PAGES.includes(page as never) ? (page as Exclude<CopilotPage, 'other'>) : 'home';

  return (
    <>
      <SideSheet
        open={props.open}
        onClose={props.onClose}
        title={t('copilot.panelTitle')}
        description={t('copilot.panelText')}
        icon="assistant"
        footer={
          <form className="copilot-form" onSubmit={submit}>
            <TextAreaField
              label={t('copilot.question')}
              placeholder={t('copilot.placeholder')}
              rows={2}
              maxLength={1000}
              value={draft}
              error={problem ?? undefined}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void ask(draft);
                }
              }}
            />
            <Button type="submit" variant="primary" icon="assistant" loading={busy} disabled={!draft.trim()}>
              {t('copilot.send')}
            </Button>
          </form>
        }
      >
        <div className="copilot-body">
          <div className="copilot-top">
            <Button
              size="sm"
              icon="add"
              disabled={busy}
              onClick={() => {
                setConversationId(null);
                setMessages([]);
                setProblem(null);
              }}
            >
              {t('copilot.newConversation')}
            </Button>
          </div>
          {messages.length === 0 ? (
            <>
              <section className="copilot-section" aria-label={t('copilot.suggested')}>
                <h3 className="copilot-heading">{t('copilot.suggested')}</h3>
                <ul className="copilot-prompts">
                  {[1, 2, 3].map((index) => {
                    const text = t(`copilot.prompts.${prompts}.${index}` as MessageKey);
                    return (
                      <li key={index}>
                        <button type="button" className="copilot-prompt" onClick={() => void ask(text)} disabled={busy}>
                          <Icon name="ai" size={16} />
                          <span>{text}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
              <section className="copilot-section" aria-label={t('copilot.recent')}>
                <h3 className="copilot-heading">{t('copilot.recent')}</h3>
                {recent.length === 0 ? (
                  <p className="muted">{t('copilot.noRecent')}</p>
                ) : (
                  <ul className="copilot-recent">
                    {recent.map((conversation) => (
                      <li key={conversation.id}>
                        <button type="button" className="copilot-recent-open" onClick={() => void openConversation(conversation.id)}>
                          <bdi>{conversation.title}</bdi>
                        </button>
                        <IconButton icon="delete" tone="plain" label={`${t('copilot.delete')}: ${conversation.title}`} onClick={() => setDeleting(conversation)} />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          ) : (
            <ol className="copilot-messages" aria-live="polite">
              {messages.map((message) => (
                <li key={message.id} className={`copilot-message copilot-${message.role}`}>
                  <span className="copilot-who">{message.role === 'user' ? t('copilot.you') : t('copilot.ai')}</span>
                  {message.role === 'user' ? <p className="copilot-bubble">{message.text}</p> : <Answer message={message} onNavigate={props.onClose} />}
                </li>
              ))}
              {busy && (
                <li className="copilot-message copilot-assistant" role="status">
                  <span className="copilot-who">{t('copilot.ai')}</span>
                  <p className="muted">{t('copilot.thinking')}</p>
                </li>
              )}
            </ol>
          )}
          <div ref={end} />
        </div>
      </SideSheet>
      <ConfirmDialog
        open={deleting !== null}
        title={t('copilot.deleteTitle')}
        description={t('copilot.deleteText')}
        confirmLabel={t('copilot.delete')}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && void remove(deleting)}
      />
    </>
  );
}

function Answer(props: { message: CopilotMessage; onNavigate: () => void }) {
  const { t } = useI18n();
  const { message } = props;
  if (message.error)
    return (
      <p className="copilot-error" role="alert">
        <Icon name="warning" size={16} /> {message.error.message}
      </p>
    );
  const action = (link: AppLink, variant: 'primary' | 'outline' = 'outline') => (
    <Link key={link.href} href={link.href} className={buttonClass(variant, 'sm')} onClick={props.onNavigate}>
      {t(`copilot.action.${link.page}` as MessageKey)}
    </Link>
  );
  return (
    <div className="copilot-answer">
      {message.text && <p className="copilot-bubble">{message.text}</p>}
      {message.cards.map((card, index) => (
        <AnswerCard key={index} card={card} action={action} onNavigate={props.onNavigate} />
      ))}
      {message.actions.length > 0 && <div className="copilot-actions">{message.actions.map((link, index) => action(link, index === 0 ? 'primary' : 'outline'))}</div>}
    </div>
  );
}

function AnswerCard(props: { card: Card; action: (link: AppLink) => ReactNode; onNavigate: () => void }) {
  const { t } = useI18n();
  const { card } = props;
  switch (card.type) {
    case 'text':
      return <p className="copilot-card copilot-text">{card.text}</p>;
    case 'metric':
      return (
        <div className="copilot-card copilot-metric">
          <span className="copilot-metric-label">{card.label}</span>
          <span className="copilot-metric-value num">{card.value}</span>
        </div>
      );
    case 'contacts':
      return (
        <div className="copilot-card">
          <h4 className="copilot-card-title">
            <Icon name="person" size={16} /> {t('copilot.card.contacts', { total: String(card.total) })}
          </h4>
          {card.items.length === 0 ? (
            <p className="muted">{t('copilot.card.noContacts')}</p>
          ) : (
            <ul className="copilot-list">
              {card.items.map((item) => (
                <li key={item.id}>
                  <Link href={`/audience/${item.id}`} onClick={props.onNavigate}>
                    <bdi>{item.displayName}</bdi>
                  </Link>
                  {item.city && <span className="muted"> · {item.city}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    case 'segment':
      return (
        <div className="copilot-card">
          <h4 className="copilot-card-title">
            <Icon name="filter" size={16} /> {t('copilot.card.segment')}
          </h4>
          <div className="copilot-metric">
            <span className="copilot-metric-label">{t('copilot.card.segmentCount', { count: String(card.count) })}</span>
            {card.excluded > 0 && <StatusChip tone="warning">{t('copilot.card.segmentExcluded', { count: String(card.excluded) })}</StatusChip>}
          </div>
          {card.sample.length > 0 && (
            <ul className="copilot-list">
              {card.sample.map((item, index) => (
                <li key={index}>
                  <bdi>{item.displayName}</bdi>
                  {item.city && <span className="muted"> · {item.city}</span>}
                </li>
              ))}
            </ul>
          )}
          {card.link && <div className="copilot-actions">{props.action(card.link)}</div>}
        </div>
      );
    case 'suggestion':
      return (
        <AiChip
          title={card.title || t('copilot.card.suggestion')}
          confidence={card.confidence}
          reasons={card.reasons}
          labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why') }}
        >
          {card.text}
        </AiChip>
      );
    default:
      return null;
  }
}

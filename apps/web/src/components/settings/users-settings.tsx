'use client';

import {
  Button,
  Card,
  ConfirmDialog,
  DataGrid,
  EmptyState,
  type GridColumn,
  type MenuItem,
  SelectField,
  SideSheet,
  StatusChip,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import { type FormEvent, useMemo, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { ROLE_KEYS, roleLabelKey, type RoleKey } from '@/lib/session';

export type Member = { userId: string; name: string; email: string; role: RoleKey; joinedAt: string };
export type Invitation = { id: string; email: string; role: RoleKey; expiresAt: string; expired: boolean; invitedBy: string | null; createdAt: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const roleKey = roleLabelKey;

/**
 * The company's people (M00-04): members with their role; owners also invite by email and manage
 * pending invitations (resend, cancel). Roles are stored now; what each may do comes with M00-05.
 */
export function UsersSettings(props: { members: Member[]; invitations: Invitation[] | null; canEdit: boolean; currentUserId: string }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [invitations, setInvitations] = useState(props.invitations ?? []);
  const [inviting, setInviting] = useState(false);
  const [cancelling, setCancelling] = useState<Invitation | null>(null);
  const [busy, setBusy] = useState(false);
  const date = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', numberingSystem: 'latn' }), [locale]);

  const memberColumns: GridColumn<Member>[] = [
    {
      id: 'name',
      header: t('settings.users.name'),
      value: (member) => member.name,
      render: (member) => (member.userId === props.currentUserId ? t('settings.users.you', { name: member.name }) : member.name),
      mobile: 'title',
      sortable: true,
    },
    { id: 'email', header: t('settings.users.email'), value: (member) => member.email, render: (member) => <span dir="ltr">{member.email}</span>, mobile: 'subtitle' },
    { id: 'role', header: t('settings.users.role'), value: (member) => t(roleKey(member.role)), mobile: true, sortable: true },
    { id: 'joined', header: t('settings.users.joined'), value: (member) => member.joinedAt, render: (member) => date.format(new Date(member.joinedAt)), mobile: true },
  ];

  const invitationColumns: GridColumn<Invitation>[] = [
    { id: 'email', header: t('settings.users.email'), value: (item) => item.email, render: (item) => <span dir="ltr">{item.email}</span>, mobile: 'title' },
    { id: 'role', header: t('settings.users.role'), value: (item) => t(roleKey(item.role)), mobile: true },
    {
      id: 'status',
      header: t('settings.users.status'),
      value: (item) => (item.expired ? 'expired' : 'pending'),
      render: (item) =>
        item.expired ? (
          <StatusChip tone="error">{t('settings.status.expired')}</StatusChip>
        ) : (
          <StatusChip tone="warning">{t('settings.status.pending')}</StatusChip>
        ),
      mobile: 'subtitle',
    },
    { id: 'expires', header: t('settings.users.expires'), value: (item) => item.expiresAt, render: (item) => date.format(new Date(item.expiresAt)), mobile: true },
  ];

  async function resend(invitation: Invitation) {
    const result = await api<Invitation>(`/v1/invitations/${invitation.id}/resend`, { method: 'POST' });
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    setInvitations((list) => list.map((item) => (item.id === invitation.id ? result.data : item)));
    toast.show({ tone: 'success', message: t('settings.users.resentToast', { email: invitation.email }) });
  }

  async function cancel(invitation: Invitation) {
    setBusy(true);
    const result = await api(`/v1/invitations/${invitation.id}`, { method: 'DELETE' });
    setBusy(false);
    setCancelling(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    setInvitations((list) => list.filter((item) => item.id !== invitation.id));
    toast.show({ tone: 'success', message: t('settings.users.cancelledToast', { email: invitation.email }) });
  }

  const invitationActions = (invitation: Invitation): MenuItem[] => [
    { id: 'resend', label: t('settings.users.resend'), icon: 'forward', onSelect: () => void resend(invitation) },
    { id: 'cancel', label: t('settings.users.cancelInvite'), icon: 'close', danger: true, onSelect: () => setCancelling(invitation) },
  ];

  return (
    <div className="settings-stack">
      <Card
        title={t('settings.users.membersTitle')}
        icon="users-roles"
        actions={
          props.canEdit && (
            <Button icon="add" variant="primary" onClick={() => setInviting(true)}>
              {t('settings.users.invite')}
            </Button>
          )
        }
      >
        <p className="muted settings-note">{props.canEdit ? t('settings.users.intro') : t('settings.ownerOnly')}</p>
        <DataGrid label={t('settings.users.membersTitle')} columns={memberColumns} rows={props.members} rowKey={(member) => member.userId} rowLabel={(member) => member.name} />
      </Card>
      {props.canEdit && (
        <Card title={t('settings.users.pendingTitle')} icon="mail">
          {invitations.length === 0 ? (
            <EmptyState icon="mail" title={t('settings.users.noPendingTitle')} text={t('settings.users.noPendingText')} />
          ) : (
            <DataGrid
              label={t('settings.users.pendingTitle')}
              columns={invitationColumns}
              rows={invitations}
              rowKey={(item) => item.id}
              rowLabel={(item) => item.email}
              rowActions={invitationActions}
            />
          )}
        </Card>
      )}
      {inviting && (
        <InviteSheet
          onClose={() => setInviting(false)}
          onInvited={(invitation) => {
            setInvitations((list) => [invitation, ...list]);
            setInviting(false);
            toast.show({ tone: 'success', message: t('settings.users.invitedToast', { email: invitation.email }) });
          }}
        />
      )}
      <ConfirmDialog
        open={cancelling !== null}
        title={t('settings.users.cancelTitle', { email: cancelling?.email ?? '' })}
        description={t('settings.users.cancelText')}
        confirmLabel={t('settings.users.cancelInvite')}
        busy={busy}
        onCancel={() => setCancelling(null)}
        onConfirm={() => cancelling && void cancel(cancelling)}
      />
    </div>
  );
}

/** Invite by email with a role: the person gets a link that works for 7 days. */
export function InviteSheet(props: { onClose: () => void; onInvited: (invitation: Invitation) => void }) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<RoleKey | ''>('');
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const found = {
      email: !email.trim() ? t('settings.error.required') : EMAIL.test(email.trim()) ? undefined : t('settings.error.email'),
      role: role ? undefined : t('settings.error.chooseRole'),
    };
    setErrors(found);
    if (found.email || found.role) return;
    setBusy(true);
    const result = await api<Invitation>('/v1/invitations', { method: 'POST', body: { email: email.trim(), role } });
    setBusy(false);
    if (!result.ok) {
      setErrors(result.problem.fields.length ? fieldErrors(result.problem) : { email: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    props.onInvited(result.data);
  }

  return (
    <SideSheet
      open
      dirty={Boolean(email || role)}
      onClose={props.onClose}
      title={t('settings.users.inviteTitle')}
      description={t('settings.users.inviteText')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" icon="mail" loading={busy} onClick={() => void submit()}>
            {t('settings.users.send')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        <TextField
          label={t('settings.users.email')}
          type="email"
          inputMode="email"
          dir="ltr"
          required
          value={email}
          error={errors.email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <SelectField
          label={t('settings.users.role')}
          required
          placeholder={t('settings.users.chooseRole')}
          value={role}
          error={errors.role}
          options={ROLE_KEYS.map((value) => ({ value, label: t(roleKey(value)) }))}
          onChange={(event) => setRole(event.target.value as RoleKey)}
        />
        <p className="muted settings-note">{t('settings.users.rolesLater')}</p>
      </form>
    </SideSheet>
  );
}

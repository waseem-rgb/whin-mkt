'use client';

import {
  Button,
  Card,
  CheckboxField,
  ConfirmDialog,
  DataGrid,
  EmptyState,
  Fieldset,
  type GridColumn,
  type MenuItem,
  SelectField,
  SideSheet,
  StatusChip,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import { formatDate } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { ROLE_KEYS, roleLabelKey, type RoleKey } from '@/lib/session';

export type Member = { userId: string; name: string; email: string; role: RoleKey; brandIds: string[]; joinedAt: string };
export type Invitation = {
  id: string;
  email: string;
  role: RoleKey;
  brandIds: string[];
  expiresAt: string;
  expired: boolean;
  invitedBy: string | null;
  createdAt: string;
};
/** The brands a person can be assigned to (active brands of the company). */
export type BrandChoice = { id: string; name: string };

/** What the signed-in person may do on this page (M00-05). */
export type UsersAccess = { canInvite: boolean; canManage: boolean; canInviteOwner: boolean };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const roleKey = roleLabelKey;

/**
 * The company's people (M00-04): members with their role; who may invite does so by email and
 * manages pending invitations (resend, cancel). M00-05: an Owner changes a member's role and an
 * Agency member's brands, and removes members (never themselves; the last owner always stays).
 */
export function UsersSettings(props: {
  members: Member[];
  invitations: Invitation[] | null;
  access: UsersAccess;
  brands: BrandChoice[];
  companyName: string;
  currentUserId: string;
  /** The company's time zone: dates are shown in it. */
  timeZone: string;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { canInvite, canManage } = props.access;
  const [members, setMembers] = useState(props.members);
  const [invitations, setInvitations] = useState(props.invitations ?? []);
  const [inviting, setInviting] = useState(false);
  const [cancelling, setCancelling] = useState<Invitation | null>(null);
  const [changing, setChanging] = useState<Member | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false);
  const brandNames = (ids: string[]) =>
    ids
      .map((id) => props.brands.find((brand) => brand.id === id)?.name)
      .filter(Boolean)
      .join(', ');
  const brandsOf = (item: { role: RoleKey; brandIds: string[] }) => (item.role === 'agency' ? brandNames(item.brandIds) : t('roles.users.allBrands'));
  const date = { format: (value: Date) => formatDate(t, value, props.timeZone) };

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
    { id: 'brands', header: t('roles.users.brands'), value: brandsOf, mobile: true },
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

  async function remove(member: Member) {
    setBusy(true);
    const result = await api(`/v1/members/${member.userId}`, { method: 'DELETE' });
    setBusy(false);
    setRemoving(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    setMembers((list) => list.filter((item) => item.userId !== member.userId));
    toast.show({ tone: 'success', message: t('roles.users.removedToast', { name: member.name }) });
  }

  // Your own row has no actions: nobody changes their own role or removes themselves.
  const memberActions = (member: Member): MenuItem[] =>
    member.userId === props.currentUserId
      ? []
      : [
          { id: 'change', label: t('roles.users.change'), icon: 'edit', onSelect: () => setChanging(member) },
          { id: 'remove', label: t('roles.users.remove'), icon: 'delete', danger: true, onSelect: () => setRemoving(member) },
        ];

  // QA-12: one resend at a time per invitation (each one emails and makes the earlier link stop working).
  const resending = useRef(new Set<string>());
  async function resend(invitation: Invitation) {
    if (resending.current.has(invitation.id)) return;
    resending.current.add(invitation.id);
    const result = await api<Invitation>(`/v1/invitations/${invitation.id}/resend`, { method: 'POST' }).finally(() => resending.current.delete(invitation.id));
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
          canInvite && (
            <Button icon="add" variant="primary" onClick={() => setInviting(true)}>
              {t('settings.users.invite')}
            </Button>
          )
        }
      >
        <p className="muted settings-note">{canInvite ? t('settings.users.intro') : t('settings.ownerOnly')}</p>
        <DataGrid
          label={t('settings.users.membersTitle')}
          columns={memberColumns}
          rows={members}
          rowKey={(member) => member.userId}
          rowLabel={(member) => member.name}
          rowActions={canManage ? memberActions : undefined}
        />
        <p className="muted settings-note roles-foot">{t('roles.users.rolesHelp')}</p>
      </Card>
      {canInvite && (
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
          brands={props.brands}
          canInviteOwner={props.access.canInviteOwner}
          onClose={() => setInviting(false)}
          onInvited={(invitation) => {
            setInvitations((list) => [invitation, ...list]);
            setInviting(false);
            toast.show({ tone: 'success', message: t('settings.users.invitedToast', { email: invitation.email }) });
          }}
        />
      )}
      {changing && (
        <MemberSheet
          member={changing}
          brands={props.brands}
          onClose={() => setChanging(null)}
          onSaved={(member) => {
            setMembers((list) => list.map((item) => (item.userId === member.userId ? member : item)));
            setChanging(null);
            toast.show({ tone: 'success', message: t('roles.users.changedToast', { name: member.name, role: t(roleKey(member.role)) }) });
          }}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        title={t('roles.users.removeTitle', { name: removing?.name ?? '' })}
        description={t('roles.users.removeText', { company: props.companyName })}
        confirmLabel={t('roles.users.remove')}
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && void remove(removing)}
      />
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
export function InviteSheet(props: {
  brands: BrandChoice[];
  canInviteOwner: boolean;
  onClose: () => void;
  onInvited: (invitation: Invitation) => void;
}) {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<RoleKey | ''>('');
  const [brandIds, setBrandIds] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const found = {
      email: !email.trim() ? t('settings.error.required') : EMAIL.test(email.trim()) ? undefined : t('settings.error.email'),
      role: role ? undefined : t('settings.error.chooseRole'),
      brandIds: role === 'agency' && brandIds.length === 0 ? t('roles.users.brandsRequired') : undefined,
    };
    setErrors(found);
    if (found.email || found.role || found.brandIds) return;
    setBusy(true);
    const result = await api<Invitation>('/v1/invitations', {
      method: 'POST',
      body: { email: email.trim(), role, ...(role === 'agency' ? { brandIds } : {}) },
    });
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
          options={ROLE_KEYS.filter((value) => value !== 'owner' || props.canInviteOwner).map((value) => ({ value, label: t(roleKey(value)) }))}
          onChange={(event) => setRole(event.target.value as RoleKey)}
        />
        {role === 'agency' && <BrandPicker brands={props.brands} value={brandIds} error={errors.brandIds} onChange={setBrandIds} />}
        <p className="muted settings-note">{props.canInviteOwner ? t('roles.users.rolesHelp') : t('roles.users.ownerInviteNote')}</p>
      </form>
    </SideSheet>
  );
}

/** M00-05: the brands an Agency member works on (at least one). */
function BrandPicker(props: { brands: BrandChoice[]; value: string[]; error?: string; onChange: (ids: string[]) => void }) {
  const { t } = useI18n();
  return (
    <Fieldset legend={t('roles.users.brandsLegend')} columns={1}>
      <p className="muted settings-note">{t('roles.users.brandsHelp')}</p>
      {props.brands.map((brand) => (
        <CheckboxField
          key={brand.id}
          label={brand.name}
          checked={props.value.includes(brand.id)}
          onChange={(event) =>
            props.onChange(event.target.checked ? [...props.value, brand.id] : props.value.filter((id) => id !== brand.id))
          }
        />
      ))}
      {props.error && (
        <p className="settings-problem" role="alert">
          {props.error}
        </p>
      )}
    </Fieldset>
  );
}

/** M00-05: an Owner changes a member's role and, for Agency, their brands. */
export function MemberSheet(props: { member: Member; brands: BrandChoice[]; onClose: () => void; onSaved: (member: Member) => void }) {
  const { t } = useI18n();
  const [role, setRole] = useState<RoleKey>(props.member.role);
  const [brandIds, setBrandIds] = useState<string[]>(props.member.brandIds);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const dirty = role !== props.member.role || brandIds.join() !== props.member.brandIds.join();

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const found = { brandIds: role === 'agency' && brandIds.length === 0 ? t('roles.users.brandsRequired') : undefined };
    setErrors(found);
    if (found.brandIds) return;
    setBusy(true);
    const result = await api<Member>(`/v1/members/${props.member.userId}`, {
      method: 'PATCH',
      body: { role, ...(role === 'agency' ? { brandIds } : {}) },
    });
    setBusy(false);
    if (!result.ok) {
      setErrors(result.problem.fields.length ? fieldErrors(result.problem) : { role: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    props.onSaved(result.data);
  }

  return (
    <SideSheet
      open
      dirty={dirty}
      onClose={props.onClose}
      title={t('roles.users.changeTitle', { name: props.member.name })}
      description={t('roles.users.changeText')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('settings.cancel')}</Button>
          <Button variant="primary" icon="check" loading={busy} onClick={() => void submit()}>
            {t('settings.save')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        <SelectField
          label={t('settings.users.role')}
          required
          value={role}
          error={errors.role}
          options={ROLE_KEYS.map((value) => ({ value, label: t(roleKey(value)) }))}
          onChange={(event) => setRole(event.target.value as RoleKey)}
        />
        {role === 'agency' && <BrandPicker brands={props.brands} value={brandIds} error={errors.brandIds} onChange={setBrandIds} />}
      </form>
    </SideSheet>
  );
}

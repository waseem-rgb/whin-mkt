'use client';

import { Breadcrumbs, Button, Card, ConfirmDialog, FactList, FilterSelect, IconButton, PageHeader, SearchField, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type AccountDetail, COMMITTEE_ROLES, type CommitteeRole, REASON_KEYS, ROLE_KEYS, SIZE_KEYS } from '@/lib/accounts';
import { api } from '@/lib/api-client';
import { eventKey } from '@/lib/contacts';
import { AccountSheet } from './accounts-list';

/**
 * One account (M21-05): the facts, the score with what it is made of, the buying committee with
 * the missing roles, the people (role per person, add and remove) and their recent activity.
 */
export function AccountDetailView(props: { account: AccountDetail; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [account, setAccount] = useState(props.account);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ id: string; displayName: string; email: string | null }[] | null>(null);
  const canEdit = account.canEdit;

  const fail = (message?: string) => toast.show({ tone: 'error', message: message || t('accounts.saveFailed') });

  async function setRole(contactId: string, role: CommitteeRole) {
    const result = await api<AccountDetail>(`/v1/accounts/${account.id}/members/${contactId}`, { method: 'PATCH', body: { role } });
    if (!result.ok) return fail(result.problem.message);
    setAccount(result.data);
  }

  async function removeMember(contactId: string) {
    const result = await api<AccountDetail>(`/v1/accounts/${account.id}/members/${contactId}`, { method: 'DELETE' });
    if (!result.ok) return fail(result.problem.message);
    setAccount(result.data);
  }

  async function find() {
    const term = search.trim();
    if (!term) return;
    const result = await api<{ items: { id: string; displayName: string; email: string | null }[] }>(`/v1/contacts?q=${encodeURIComponent(term)}&limit=10`);
    if (!result.ok) return fail(result.problem.message);
    const members = new Set(account.members.map((member) => member.contactId));
    setFound(result.data.items.filter((item) => !members.has(item.id)));
  }

  async function addMember(contactId: string) {
    const result = await api<AccountDetail>(`/v1/accounts/${account.id}/members`, { method: 'POST', body: { contactId } });
    if (!result.ok) return fail(result.problem.fields[0]?.message || result.problem.message);
    setAccount(result.data);
    setFound(null);
    setSearch('');
  }

  async function remove() {
    setBusy(true);
    const result = await api<{ ok: true }>(`/v1/accounts/${account.id}`, { method: 'DELETE' });
    setBusy(false);
    setDeleting(false);
    if (!result.ok) return fail(result.problem.message);
    toast.show({ tone: 'success', message: t('accounts.deleted') });
    router.push('/audience/accounts');
  }

  const roleNames = (roles: CommitteeRole[]) => roles.map((role) => t(ROLE_KEYS[role])).join(', ');

  return (
    <>
      <Breadcrumbs linkAs={Link} items={[{ label: t('accounts.back'), href: '/audience/accounts' }, { label: account.name }]} />
      <PageHeader
        title={account.name}
        subtitle={account.domain ? <bdi dir="ltr">{account.domain}</bdi> : undefined}
        actions={
          canEdit ? (
            <>
              <Button variant="outline" onClick={() => setEditing(true)}>
                {t('accounts.edit')}
              </Button>
              <Button variant="danger" onClick={() => setDeleting(true)}>
                {t('accounts.delete')}
              </Button>
            </>
          ) : undefined
        }
      />
      <div className="account-grid">
        <Card title={t('accounts.score')} titleAs="h2">
          <p className="contact-score-number">
            <strong>{account.score}</strong> <span className="muted">{t('accounts.scoreOf', { score: account.score })}</span>
          </p>
          <FactList
            facts={[
              { id: 'industry', label: t('accounts.field.industry'), value: account.industry ?? undefined },
              { id: 'size', label: t('accounts.field.size'), value: account.sizeBand ? t(SIZE_KEYS[account.sizeBand]) : undefined },
              { id: 'country', label: t('accounts.facts.country'), value: account.country ?? undefined, ltr: true },
              { id: 'owner', label: t('accounts.facts.owner'), value: account.owner?.name },
            ]}
          />
          <h3 className="identity-why">{t('accounts.reasons')}</h3>
          <ul className="identity-signals">
            {account.reasons.map((reason) => (
              <li key={reason.code}>
                <span>{t(REASON_KEYS[reason.code], { value: reason.value })}</span>
                <strong>{t('accounts.reasonPoints', { points: reason.points, max: reason.max })}</strong>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={t('accounts.committee')} titleAs="h2">
          <ul className="account-committee">
            {account.committee.map((item) => (
              <li key={item.role}>
                <span>{t(ROLE_KEYS[item.role])}</span>
                <StatusChip tone={item.count ? 'success' : 'neutral'}>{item.count}</StatusChip>
              </li>
            ))}
          </ul>
          <p className={account.missingRoles.length ? 'account-missing' : 'muted'}>{account.missingRoles.length ? t('accounts.missing', { roles: roleNames(account.missingRoles) }) : t('accounts.complete')}</p>
        </Card>
      </div>
      <Card title={t('accounts.members')} titleAs="h2">
        <ul className="identity-identifiers">
          {account.members.map((member) => (
            <li key={member.contactId} className="account-member">
              <Link href={`/audience/${member.contactId}`}>
                <bdi>{member.displayName}</bdi>
              </Link>
              {member.email && (
                <span className="muted small" dir="ltr">
                  {member.email}
                </span>
              )}
              <FilterSelect
                label={t('accounts.memberRole', { name: member.displayName })}
                value={member.role}
                disabled={!canEdit}
                options={COMMITTEE_ROLES.map((role) => ({ value: role, label: t(ROLE_KEYS[role]) }))}
                onChange={(event) => void setRole(member.contactId, event.target.value as CommitteeRole)}
              />
              <span className="muted small">
                {member.linkedVia === 'domain' ? t('accounts.linkedDomain') : t('accounts.linkedHand')}
                {member.leadScore !== null && ` · ${t('accounts.leadScore', { score: member.leadScore })}`}
                {' · '}
                {member.lastActivityAt ? t('accounts.lastActive', { date: formatDateTime(t, member.lastActivityAt, props.timeZone) }) : t('accounts.neverActive')}
              </span>
              {canEdit && <IconButton icon="close" label={t('accounts.removeMember')} onClick={() => void removeMember(member.contactId)} />}
            </li>
          ))}
        </ul>
        {account.hiddenMembers > 0 && <p className="muted small">{t('accounts.hiddenMembers', { count: account.hiddenMembers })}</p>}
        {canEdit && (
          <div className="account-add">
            <form
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                void find();
              }}
            >
              <SearchField label={t('accounts.findPerson')} value={search} onChange={(event) => setSearch(event.target.value)} />
            </form>
            {found && found.length === 0 && <p className="muted">{t('accounts.noPeopleFound')}</p>}
            {found && found.length > 0 && (
              <ul className="identity-identifiers">
                {found.map((item) => (
                  <li key={item.id}>
                    <bdi>{item.displayName}</bdi>
                    {item.email && (
                      <span className="muted small" dir="ltr">
                        {item.email}
                      </span>
                    )}
                    <Button size="sm" variant="outline" onClick={() => void addMember(item.id)}>
                      {t('accounts.addThis')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>
      <Card title={t('accounts.activity')} titleAs="h2">
        {account.activity.length === 0 ? (
          <p className="muted">{t('accounts.noActivity')}</p>
        ) : (
          <ul className="identity-identifiers">
            {account.activity.map((item, index) => (
              <li key={`${item.contactId}-${item.occurredAt}-${index}`}>
                <bdi>{item.displayName}</bdi>
                <span>{t(eventKey(item.type))}</span>
                {Object.values(item.summary)[0] && (
                  <bdi dir="ltr" className="muted small">
                    {Object.values(item.summary)[0]}
                  </bdi>
                )}
                <span className="muted small">{formatDateTime(t, item.occurredAt, props.timeZone)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing && (
        <AccountSheet
          accountId={account.id}
          initial={{ name: account.name, domain: account.domain ?? '', industry: account.industry ?? '', sizeBand: account.sizeBand ?? '', country: account.country ?? '' }}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            setEditing(false);
            setAccount(next);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting}
        title={t('accounts.deleteTitle', { name: account.name })}
        description={t('accounts.deleteText')}
        confirmLabel={t('accounts.delete')}
        busy={busy}
        onCancel={() => setDeleting(false)}
        onConfirm={() => void remove()}
      />
    </>
  );
}

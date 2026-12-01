'use client';

import {
  Amount,
  Button,
  Card,
  CheckboxField,
  DataGrid,
  type GridColumn,
  Icon,
  type MenuItem,
  SelectField,
  SideSheet,
  TextField,
  useToast,
} from '@whinora/whin-ui';
import { type FormEvent, useState } from 'react';
import { amountDigits, formatNumber, type NumberFormat } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import {
  MATRIX_ROLES,
  type MatrixRole,
  matrixRoleKey,
  type Permission,
  permissionAreaKey,
  permissionLabelKey,
  PERMISSIONS,
} from '@/lib/permissions';

export type RoleLimits = { role: MatrixRole; maxAudience: number | null; maxSpend: string | null; currency: string; editable: boolean; isDefault: boolean };
export type RoleView = { key: MatrixRole; permissions: Permission[]; limits: RoleLimits; brandScoped: boolean };
export type RolesAnswer = { permissions: Permission[]; items: RoleView[] };

const WHOLE = /^\d{1,10}$/;
const AMOUNT = /^\d{1,14}(\.\d{1,2})?$/;

/** The permissions in their areas, in the matrix's order. */
function areas(): { area: string; permissions: Permission[] }[] {
  const result: { area: string; permissions: Permission[] }[] = [];
  for (const permission of PERMISSIONS) {
    const area = permission.split(':')[0]!;
    const last = result.at(-1);
    if (last?.area === area) last.permissions.push(permission);
    else result.push({ area, permissions: [permission] });
  }
  return result;
}

/**
 * Settings → Roles & limits (M00-05): each role's approval limits (an Owner edits them) and what
 * each built-in role may do (read only). Wide screens show the whole matrix; phones pick a role.
 */
export function RolesSettings(props: { roles: RolesAnswer; canEdit: boolean; numberFormat: NumberFormat }) {
  const { t } = useI18n();
  const toast = useToast();
  const [roles, setRoles] = useState(props.roles.items);
  const [editing, setEditing] = useState<RoleView | null>(null);
  const [phoneRole, setPhoneRole] = useState<MatrixRole>('marketer');
  const byKey = (key: MatrixRole) => roles.find((role) => role.key === key)!;
  const allowed = (role: MatrixRole, permission: Permission) => byKey(role).permissions.includes(permission);

  const spend = (limits: RoleLimits) => {
    if (limits.maxSpend === null) return t('roles.page.noLimit');
    let digits = limits.maxSpend;
    try {
      digits = amountDigits(limits.maxSpend, limits.currency, props.numberFormat);
    } catch {
      // More decimals than the currency shows: the exact value as stored.
    }
    return <Amount value={digits} currency={limits.currency} />;
  };

  const limitColumns: GridColumn<RoleView>[] = [
    { id: 'role', header: t('roles.page.role'), value: (role) => t(matrixRoleKey(role.key)), mobile: 'title' },
    {
      id: 'audience',
      header: t('roles.page.maxAudience'),
      value: (role) => role.limits.maxAudience ?? -1,
      render: (role) => (role.limits.maxAudience === null ? t('roles.page.noLimit') : formatNumber(role.limits.maxAudience, props.numberFormat)),
      align: 'end',
      mobile: true,
    },
    { id: 'spend', header: t('roles.page.maxSpend'), value: (role) => role.limits.maxSpend ?? '', render: (role) => spend(role.limits), align: 'end', mobile: true },
    {
      id: 'source',
      header: t('roles.page.source'),
      value: (role) => (role.key === 'owner' ? t('roles.page.fixed') : role.limits.isDefault ? t('roles.page.default') : t('roles.page.changed')),
      mobile: 'subtitle',
    },
  ];

  const tick = (yes: boolean) =>
    yes ? (
      <span className="roles-tick" title={t('roles.page.allowed')}>
        <Icon name="check" size={16} />
        <span className="sr-only">{t('roles.page.allowed')}</span>
      </span>
    ) : (
      <span className="roles-dash" title={t('roles.page.notAllowed')}>
        <span aria-hidden="true">–</span>
        <span className="sr-only">{t('roles.page.notAllowed')}</span>
      </span>
    );

  const matrixColumns: GridColumn<Permission>[] = [
    { id: 'permission', header: t('roles.page.permission'), value: (permission) => t(permissionLabelKey(permission)), pinned: true, mobile: 'title' },
    ...MATRIX_ROLES.map(
      (role): GridColumn<Permission> => ({
        id: role,
        header: t(matrixRoleKey(role)),
        value: (permission) => (allowed(role, permission) ? 1 : 0),
        render: (permission) => tick(allowed(role, permission)),
      }),
    ),
  ];

  return (
    <div className="settings-stack">
      <Card title={t('roles.page.limitsTitle')} icon="expenses">
        <p className="muted settings-note">{t('roles.page.limitsIntro')}</p>
        <DataGrid
          label={t('roles.page.limitsTitle')}
          columns={limitColumns}
          rows={roles}
          rowKey={(role) => role.key}
          rowLabel={(role) => t(matrixRoleKey(role.key))}
          rowActions={
            props.canEdit
              ? (role): MenuItem[] =>
                  role.limits.editable ? [{ id: 'edit', label: t('roles.page.edit'), icon: 'edit', onSelect: () => setEditing(role) }] : []
              : undefined
          }
        />
        <p className="muted settings-note roles-foot">{props.canEdit ? t('roles.page.ownerNote') : t('roles.page.readOnly')}</p>
      </Card>

      <Card title={t('roles.page.matrixTitle')} icon="users-roles">
        <p className="muted settings-note">{t('roles.page.matrixIntro')}</p>
        <div className="roles-matrix-wide">
          <DataGrid
            label={t('roles.page.matrixTitle')}
            columns={matrixColumns}
            rows={PERMISSIONS as unknown as Permission[]}
            groups={areas().map((group) => ({ id: group.area, label: t(permissionAreaKey(group.permissions[0]!)), rows: group.permissions }))}
            rowKey={(permission) => permission}
          />
        </div>
        <div className="roles-matrix-narrow">
          <SelectField
            label={t('roles.page.showRole')}
            value={phoneRole}
            options={MATRIX_ROLES.map((role) => ({ value: role, label: t(matrixRoleKey(role)) }))}
            onChange={(event) => setPhoneRole(event.target.value as MatrixRole)}
          />
          {areas().map((group) => (
            <section key={group.area} className="roles-area">
              <h3 className="roles-area-title">{t(permissionAreaKey(group.permissions[0]!))}</h3>
              <ul className="roles-list">
                {group.permissions.map((permission) => (
                  <li key={permission} className="roles-item">
                    {tick(allowed(phoneRole, permission))}
                    <span>{t(permissionLabelKey(permission))}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <p className="muted settings-note roles-foot">{t('roles.page.agentNote')}</p>
      </Card>

      {editing && (
        <LimitsSheet
          role={editing}
          onClose={() => setEditing(null)}
          onSaved={(answer) => {
            setRoles(answer.items);
            setEditing(null);
            toast.show({ tone: 'success', message: t('roles.page.savedToast', { role: t(matrixRoleKey(editing.key)) }) });
          }}
        />
      )}
    </div>
  );
}

/** An Owner sets one role's two limits; "No limit" empties a limit. */
export function LimitsSheet(props: { role: RoleView; onClose: () => void; onSaved: (answer: RolesAnswer) => void }) {
  const { t } = useI18n();
  const limits = props.role.limits;
  const [audience, setAudience] = useState(limits.maxAudience === null ? '' : String(limits.maxAudience));
  const [noAudience, setNoAudience] = useState(limits.maxAudience === null);
  const [spend, setSpend] = useState(limits.maxSpend ?? '');
  const [noSpend, setNoSpend] = useState(limits.maxSpend === null);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const dirty =
    noAudience !== (limits.maxAudience === null) ||
    noSpend !== (limits.maxSpend === null) ||
    audience !== (limits.maxAudience === null ? '' : String(limits.maxAudience)) ||
    spend !== (limits.maxSpend ?? '');

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const found = {
      maxAudience: noAudience || WHOLE.test(audience.trim()) ? undefined : t('roles.page.error.number'),
      maxSpend: noSpend || AMOUNT.test(spend.trim()) ? undefined : t('roles.page.error.amount'),
    };
    setErrors(found);
    if (found.maxAudience || found.maxSpend) return;
    setBusy(true);
    const result = await api<RolesAnswer>(`/v1/roles/${props.role.key}/limits`, {
      method: 'PUT',
      body: { maxAudience: noAudience ? null : Number(audience.trim()), maxSpend: noSpend ? null : spend.trim() },
    });
    setBusy(false);
    if (!result.ok) {
      setErrors(result.problem.fields.length ? fieldErrors(result.problem) : { maxAudience: result.problem.message || t('settings.error.saveFailed') });
      return;
    }
    props.onSaved(result.data);
  }

  return (
    <SideSheet
      open
      dirty={dirty}
      onClose={props.onClose}
      title={t('roles.page.editTitle', { role: t(matrixRoleKey(props.role.key)) })}
      description={t('roles.page.editText')}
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
        <TextField
          label={t('roles.page.maxAudience')}
          inputMode="numeric"
          dir="ltr"
          disabled={noAudience}
          value={noAudience ? '' : audience}
          error={errors.maxAudience}
          help={t('roles.page.audienceHelp')}
          onChange={(event) => setAudience(event.target.value)}
        />
        <CheckboxField label={t('roles.page.noAudienceLimit')} checked={noAudience} onChange={(event) => setNoAudience(event.target.checked)} />
        <TextField
          label={t('roles.page.maxSpendIn', { currency: limits.currency })}
          inputMode="decimal"
          dir="ltr"
          disabled={noSpend}
          value={noSpend ? '' : spend}
          error={errors.maxSpend}
          help={t('roles.page.spendHelp')}
          onChange={(event) => setSpend(event.target.value)}
        />
        <CheckboxField label={t('roles.page.noSpendLimit')} checked={noSpend} onChange={(event) => setNoSpend(event.target.checked)} />
      </form>
    </SideSheet>
  );
}

'use client';

import { Button, Card, Chip, DataGrid, EmptyState, ErrorState, FilterSelect, type GridColumn, type MenuItem, NoResults, PageHeader, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { LANGUAGE_NAMES } from '@/i18n/locale-basics';
import { formatDate } from '@/i18n/dates';
import { api } from '@/lib/api-client';
import { CONSENT_STATES, CONSENT_TONES, type Contact, type ContactPage, type ContactQuery, consentKey, contactsApiPath, contactsHref, PURPOSES, purposeKey } from '@/lib/contacts';
import { AudienceTabs } from '../segments/segments-list';
import { AddContactSheet, type FormContext } from './contact-form';

/** The column set a person picked, kept on this device. */
const COLUMNS_KEY = 'whinmkt-contacts-columns';
const OPTIONAL_COLUMNS = ['email', 'phone', 'consent', 'tags', 'city', 'source', 'owner', 'language', 'updated'] as const;
const DEFAULT_HIDDEN = ['source', 'owner', 'language', 'updated'];

function readHidden(): string[] {
  try {
    const saved = window.localStorage.getItem(COLUMNS_KEY);
    const parsed: unknown = saved ? JSON.parse(saved) : null;
    return Array.isArray(parsed) && parsed.every((item) => typeof item === 'string') ? parsed : DEFAULT_HIDDEN;
  } catch {
    return DEFAULT_HIDDEN;
  }
}

/** One chip per purpose that has a status (given / withdrawn / objected). */
export function ConsentChips(props: { contact: Pick<Contact, 'consents'>; showNone?: boolean }) {
  const { t } = useI18n();
  return (
    <span className="consent-chips">
      {PURPOSES.filter((purpose) => props.showNone || props.contact.consents[purpose]).map((purpose) => {
        const state = props.contact.consents[purpose];
        return (
          <StatusChip key={purpose} tone={CONSENT_TONES[state ?? 'none']}>
            {t('contacts.consentChip', { purpose: t(purposeKey(purpose)), status: t(consentKey(state)) })}
          </StatusChip>
        );
      })}
    </span>
  );
}

/**
 * Contacts (M01-01): search, filters (tag, brand, source, consent status per purpose), sort, a
 * saved column set, phone cards, paging, and "Add contact" with a live duplicate warning.
 */
export function ContactsList(props: {
  query: ContactQuery;
  page: ContactPage | null;
  tags: string[];
  context: FormContext;
  companyCountry: string;
  timeZone: string;
  canEdit: boolean;
  /** M01-06: "View members" of this list or segment. */
  segmentName?: string | null;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [rows, setRows] = useState<Contact[]>(props.page?.items ?? []);
  const [cursor, setCursor] = useState(props.page?.nextCursor ?? null);
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState(props.query.q);
  const [hidden, setHidden] = useState<string[]>(DEFAULT_HIDDEN);
  useEffect(() => setHidden(readHidden()), []);
  const { query } = props;
  const go = (next: Partial<ContactQuery>) => router.push(contactsHref({ ...query, ...next }));
  const filtered = Boolean(query.q || query.tag || query.brand || query.source || query.consentState || query.segment);

  useEffect(() => {
    if (search === query.q) return;
    const timer = window.setTimeout(() => go({ q: search.trim() }), 350);
    return () => window.clearTimeout(timer);
    // Only the typed text starts a new search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function toggleColumn(id: string) {
    const next = hidden.includes(id) ? hidden.filter((item) => item !== id) : [...hidden, id];
    setHidden(next);
    try {
      window.localStorage.setItem(COLUMNS_KEY, JSON.stringify(next));
    } catch {
      // Private window: the choice lasts for this page only.
    }
  }

  async function showMore() {
    if (!cursor) return;
    setLoading(true);
    const result = await api<ContactPage>(contactsApiPath(query, cursor).replace(/^\/v1/, '/v1'));
    setLoading(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('contacts.loadFailed') });
      return;
    }
    setRows((before) => [...before, ...result.data.items]);
    setCursor(result.data.nextCursor);
  }

  const brandName = (id: string) => props.context.brands.find((brand) => brand.id === id)?.name ?? '';
  const all: GridColumn<Contact>[] = [
    {
      id: 'name',
      header: t('contacts.col.name'),
      value: (row) => row.displayName,
      render: (row) => (
        <span className="contact-name-cell">
          <Link href={`/audience/${row.id}`}>
            <bdi>{row.displayName}</bdi>
          </Link>
          {row.sample && <Chip>{t('contacts.sample')}</Chip>}
        </span>
      ),
      mobile: 'title',
      pinned: true,
    },
    { id: 'email', header: t('contacts.col.email'), value: (row) => row.email, render: (row) => <span dir="ltr">{row.email}</span>, mobile: 'subtitle' },
    { id: 'phone', header: t('contacts.col.phone'), value: (row) => row.phone ?? row.whatsapp, render: (row) => <span dir="ltr">{row.phone ?? row.whatsapp}</span>, mobile: true },
    {
      id: 'consent',
      header: t('contacts.col.consent'),
      value: (row) => PURPOSES.map((purpose) => `${purpose}:${row.consents[purpose] ?? 'none'}`).join(' '),
      render: (row) => <ConsentChips contact={row} />,
      mobile: true,
    },
    { id: 'tags', header: t('contacts.col.tags'), value: (row) => row.tags.join(', '), desktopOnly: true },
    { id: 'city', header: t('contacts.col.city'), value: (row) => row.city, mobile: true },
    { id: 'source', header: t('contacts.col.source'), value: (row) => row.source, desktopOnly: true },
    { id: 'owner', header: t('contacts.col.owner'), value: (row) => row.owner?.name, desktopOnly: true },
    { id: 'language', header: t('contacts.col.language'), value: (row) => LANGUAGE_NAMES[row.language], desktopOnly: true },
    { id: 'updated', header: t('contacts.col.updated'), value: (row) => formatDate(t, row.updatedAt, props.timeZone), desktopOnly: true },
  ];
  const columns = all.filter((column) => !hidden.includes(column.id));
  const columnMenu: MenuItem[] = OPTIONAL_COLUMNS.map((id) => ({
    id,
    label: all.find((column) => column.id === id)!.header,
    icon: hidden.includes(id) ? undefined : 'check',
    onSelect: () => toggleColumn(id),
  }));

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('contacts.title')}
        count={props.page?.total}
        subtitle={t('contacts.subtitle')}
        actions={
          <>
            <Link className="btn btn-outline" href="/audience/duplicates">
              {t('contacts.duplicatesLink')}
            </Link>
            {/* M21-03: the identity graph's possible matches. */}
            <Link className="btn btn-outline" href="/audience/matches">
              {t('identity.matches.link')}
            </Link>
            {props.canEdit && (
              <Link className="btn btn-outline" href="/audience/import">
                {t('imports.link')}
              </Link>
            )}
            {props.canEdit && (
              <Button variant="primary" icon="add" onClick={() => setAdding(true)}>
                {t('contacts.add')}
              </Button>
            )}
          </>
        }
      />
      <AudienceTabs selected="contacts" />
      {query.segment && (
        <div className="segment-filter">
          <StatusChip tone="info">{t('segments.filteredBy', { name: props.segmentName ?? '' })}</StatusChip>
          <Link href={contactsHref({ ...query, segment: '' })}>{t('segments.clearSegment')}</Link>
        </div>
      )}
      <Card className="contacts-card">
        {props.page === null ? (
          <ErrorState title={t('contacts.loadFailed')} />
        ) : !filtered && rows.length === 0 ? (
          <EmptyState icon="customers" title={t('contacts.emptyTitle')} text={t('contacts.emptyText')} />
        ) : (
          <DataGrid
            label={t('contacts.title')}
            columns={columns}
            rows={rows}
            rowKey={(row) => row.id}
            rowLabel={(row) => row.displayName}
            onRowOpen={(row) => router.push(`/audience/${row.id}`)}
            search={{ value: search, onChange: setSearch, placeholder: t('contacts.searchPlaceholder') }}
            filters={
              <>
                <FilterSelect
                  label={t('contacts.filterConsentPurpose')}
                  value={query.consentPurpose}
                  options={PURPOSES.map((purpose) => ({ value: purpose, label: t(purposeKey(purpose)) }))}
                  onChange={(e) => go({ consentPurpose: e.target.value as ContactQuery['consentPurpose'] })}
                />
                <FilterSelect
                  label={t('contacts.filterConsentState')}
                  placeholder={t('contacts.anyConsent')}
                  value={query.consentState}
                  options={[...CONSENT_STATES, 'none' as const].map((state) => ({ value: state, label: t(consentKey(state === 'none' ? null : state)) }))}
                  onChange={(e) => go({ consentState: e.target.value })}
                />
              </>
            }
            moreFilters={
              <>
                <FilterSelect
                  label={t('contacts.filterTag')}
                  placeholder={t('contacts.anyTag')}
                  value={query.tag}
                  options={props.tags.map((tag) => ({ value: tag, label: tag }))}
                  onChange={(e) => go({ tag: e.target.value })}
                />
                {props.context.brands.length > 1 && (
                  <FilterSelect
                    label={t('contacts.filterBrand')}
                    placeholder={t('contacts.anyBrand')}
                    value={query.brand}
                    options={props.context.brands.map((brand) => ({ value: brand.id, label: brandName(brand.id) }))}
                    onChange={(e) => go({ brand: e.target.value })}
                  />
                )}
                <FilterSelect
                  label={t('contacts.sort')}
                  value={query.sort}
                  options={[
                    { value: 'name', label: t('contacts.sortName') },
                    { value: 'created', label: t('contacts.sortCreated') },
                    { value: 'updated', label: t('contacts.sortUpdated') },
                  ]}
                  onChange={(e) => go({ sort: e.target.value })}
                />
              </>
            }
            moreFiltersActive={[query.tag, query.brand, query.sort !== 'name' ? query.sort : ''].filter(Boolean).length}
            columnMenu={columnMenu}
            total={props.page.total}
            onShowMore={cursor ? () => void showMore() : undefined}
            loading={loading}
          />
        )}
        {props.page !== null && filtered && rows.length === 0 && (
          <NoResults
            title={t('contacts.noResultsTitle')}
            text={t('contacts.noResultsText')}
            clearLabel={t('contacts.clearFilters')}
            onClear={() => {
              setSearch('');
              router.push('/audience');
            }}
          />
        )}
      </Card>
      {adding && (
        <AddContactSheet
          context={props.context}
          companyCountry={props.companyCountry}
          onClose={() => setAdding(false)}
          onSaved={(contact) => {
            setAdding(false);
            toast.show({ tone: 'success', message: t('contacts.addedToast', { name: contact.displayName }) });
            router.push(`/audience/${contact.id}`);
          }}
        />
      )}
    </>
  );
}

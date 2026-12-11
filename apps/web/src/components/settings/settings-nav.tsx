'use client';

import { NavStrip } from '@whinora/whin-ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useI18n } from '@/i18n/i18n-provider';
import { can, type Permission } from '@/lib/permissions';

/** Company · Brands · Users · Roles & limits: the settings pages (M00-04, M00-05), per permission. */
export function SettingsNav(props: { permissions: readonly string[] }) {
  const { t } = useI18n();
  const pathname = usePathname() ?? '';
  const pages: { id: string; label: string; href: string; permission?: Permission }[] = [
    { id: 'company', label: t('settings.nav.company'), href: '/settings/company' },
    { id: 'brands', label: t('settings.nav.brands'), href: '/settings/brands' },
    // M19-07: where the company's data is kept and where each provider handles it.
    { id: 'data-region', label: t('settings.nav.dataRegion'), href: '/settings/data-region' },
    { id: 'users', label: t('settings.nav.users'), href: '/settings/users', permission: 'users:view' },
    { id: 'roles', label: t('roles.nav.roles'), href: '/settings/roles', permission: 'users:view' },
    { id: 'audit', label: t('audit.nav'), href: '/settings/audit', permission: 'audit:view' },
    // M00-10: links to WHIN-Finance and WHIN-CRM.
    { id: 'integrations', label: t('integrations.nav'), href: '/settings/integrations', permission: 'integrations:view' },
    // M22-01: the integrations hub (connectors).
    { id: 'connectors', label: t('hub.nav'), href: '/settings/connectors', permission: 'integrations:view' },
    // M22-09: public API keys.
    { id: 'api-keys', label: t('hub.api.nav'), href: '/settings/api-keys', permission: 'integrations:manage' },
    // M22-10: connectors and partner apps.
    { id: 'marketplace', label: t('hub.market.nav'), href: '/settings/marketplace', permission: 'integrations:view' },
    { id: 'channels', label: t('channels.nav'), href: '/settings/channels', permission: 'channels:view' },
    // M20: live sending, the Send Governor's rules, fallback and deliverability.
    { id: 'sending', label: t('sending.nav'), href: '/settings/sending', permission: 'channels:view' },
    // M00 system test (R3 #7): the country packs and "Check a message".
    { id: 'country-packs', label: t('countryPacks.nav'), href: '/settings/country-packs', permission: 'country-packs:view' },
    // M01-01, M01-04: the company's contact fields and privacy notices.
    { id: 'contact-fields', label: t('contacts.fields.nav'), href: '/settings/contact-fields', permission: 'contacts:view' },
    { id: 'privacy-notices', label: t('notices.nav'), href: '/settings/privacy-notices', permission: 'contacts:view' },
    // M01-05: data-subject rights requests.
    { id: 'privacy-requests', label: t('privacy.nav'), href: '/settings/privacy-requests', permission: 'privacy:manage' },
    // M21-01: the Events API's sources and write keys.
    { id: 'data-sources', label: t('cdp.sources.nav'), href: '/settings/data-sources', permission: 'integrations:view' },
    // M02-05: AI & agents (everyone reads; Owners change).
    { id: 'ai', label: t('ai.nav'), href: '/settings/ai' },
    // M17-04: a person's assistant tokens (MCP).
    { id: 'assistants', label: t('assistants.nav'), href: '/settings/assistants', permission: 'assistants:use' },
    // M02-06: brand voice and knowledge (content:view reads; brand:voice changes).
    { id: 'brand-voice', label: t('voice.nav'), href: '/settings/brand-voice', permission: 'content:view' },
    // M08-04: lead scoring (campaigns:view reads; company:edit changes).
    { id: 'lead-scoring', label: t('scoring.nav'), href: '/settings/lead-scoring', permission: 'campaigns:view' },
    // M08-05 / M08-09: owner rules, SLA hours, auto-replies and lead sources (campaigns:view reads; company:edit changes).
    { id: 'lead-pipeline', label: t('leads.settings.nav'), href: '/settings/lead-pipeline', permission: 'campaigns:view' },
    // M08-06 / M08-08: ad lead form connections and missed-call numbers (campaigns:view reads; company:edit changes).
    { id: 'ad-leads', label: t('adleads.nav'), href: '/settings/ad-leads', permission: 'campaigns:view' },
    { id: 'lead-sites', label: t('sites.nav'), href: '/settings/lead-sites', permission: 'campaigns:view' },
    // M11-01 / M11-02: the website script, its install check and the cookie banner (content:view reads).
    { id: 'website-tracking', label: t('tracking.settings.nav'), href: '/settings/website-tracking', permission: 'content:view' },
  ];
  const items = pages
    .filter((page) => can(props, page.permission))
    .map(({ permission: _permission, ...item }) => ({ ...item, current: pathname.startsWith(item.href) }));
  return <NavStrip linkAs={Link} label={t('settings.nav.label')} items={items} />;
}

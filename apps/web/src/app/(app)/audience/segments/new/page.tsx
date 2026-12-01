import '../../contacts.css';
import '../../segments.css';
import { ErrorState } from '@whinora/whin-ui';
import { NoAccess } from '@/components/no-access';
import { SegmentBuilder } from '@/components/segments/segment-builder';
import { getI18n } from '@/i18n/server';
import { can } from '@/lib/permissions';
import { loadSession } from '@/lib/request-context';
import { loadBuilderContext } from '@/lib/segments-server';
import type { RuleDocument } from '@/lib/segments';

export const dynamic = 'force-dynamic';

/** A new segment (M01-06). */
export default async function NewSegmentPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const params = (await props.searchParams) ?? {};
  const [{ t }, result] = await Promise.all([getI18n(), loadSession()]);
  if (result.status !== 'signed-in') return <ErrorState title={t('segments.loadFailed')} />;
  const session = result.session;
  if (!can(session, 'segments:edit')) return <NoAccess session={session} />;
  return (
    <SegmentBuilder
      segment={null}
      context={await loadBuilderContext(session)}
      canEdit
      canIncludeNonConsented={can(session, 'segments:include-non-consented')}
      canViewContacts={can(session, 'contacts:view')}
      brandRequired={session.brandIds !== null}
      grouping={session.company?.numberFormat ?? 'international'}
      prefill={prefillOf(params)}
      canDraft={can(session, 'agents:use')}
    />
  );
}

/**
 * M02-02: "Open this segment in the builder" from WHIN AI: ?rules=<base64url JSON>&name=…. Only a
 * rule document's shape is taken; the builder's preview and the API check it like any other.
 */
function prefillOf(params: Record<string, string | string[] | undefined>): { rules?: RuleDocument; name?: string; describe?: string } | undefined {
  const name = typeof params.name === 'string' ? params.name.slice(0, 120) : undefined;
  // M01-07: "Make a segment of…" from WHIN AI: the words go into "Describe your audience".
  const describe = typeof params.describe === 'string' ? params.describe.slice(0, 500) : undefined;
  let rules: RuleDocument | undefined;
  if (typeof params.rules === 'string' && params.rules.length <= 4000) {
    try {
      const value = JSON.parse(Buffer.from(params.rules, 'base64url').toString('utf8')) as RuleDocument;
      if (value && value.version === 1 && value.root && Array.isArray(value.root.rules)) rules = value;
    } catch {
      rules = undefined;
    }
  }
  return rules || name || describe ? { rules, name, describe } : undefined;
}

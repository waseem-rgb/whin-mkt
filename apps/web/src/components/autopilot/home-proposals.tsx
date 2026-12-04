'use client';

import { Card, EmptyState } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import type { AutopilotView, Proposal } from '@/lib/autopilot';
import { ProposalCards } from './proposal-cards';

/** M17-01: Home in Autopilot mode — this week's agent proposals as approve / edit / skip cards. */
export function HomeProposals(props: { view: AutopilotView; timeZone: string }) {
  const { t } = useI18n();
  const [proposals, setProposals] = useState<Proposal[]>(props.view.plan?.proposals ?? []);
  const open = proposals.filter((proposal) => proposal.status === 'proposed');
  const decided = proposals.filter((proposal) => proposal.status === 'approved' && proposal.undoUntil && new Date(proposal.undoUntil).getTime() > Date.now());
  return (
    <Card title={t('autopilot.home.title')} titleAs="h2" icon="ai" actions={<Link href="/agents">{t('autopilot.home.all')}</Link>}>
      {props.view.settings.paused && <p className="muted">{t('autopilot.home.paused')}</p>}
      {open.length + decided.length > 0 ? (
        <ProposalCards
          compact
          proposals={[...open, ...decided]}
          canDecide={props.view.can.decide && !props.view.settings.paused}
          timeZone={props.timeZone}
          onChanged={(proposal) => setProposals((current) => current.map((one) => (one.id === proposal.id ? proposal : one)))}
        />
      ) : (
        <EmptyState title={t('autopilot.home.none')} text={t('autopilot.home.noneHint')} />
      )}
    </Card>
  );
}

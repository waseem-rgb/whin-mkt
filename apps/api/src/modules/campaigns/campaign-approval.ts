// M04-04: "Submit" raises a campaign.approval request in the Inbox when the company's rules or the
// submitter's limits say so. The decider needs approvals:decide + campaigns:approve, and their own
// limits must cover the audience and budget (the Inbox checks it; nobody approves their own).
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { InboxService } from '../inbox/inbox.service.js';
import { CAMPAIGN_APPROVAL } from './campaign-rules.js';
import { CampaignsService } from './campaigns.service.js';

@Injectable()
export class CampaignApprovalType implements OnModuleInit {
  constructor(
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(CAMPAIGN_APPROVAL, {
      permission: 'campaigns:approve',
      // CW1: a sent-back campaign is changed and submitted again from the campaign itself.
      resubmitFromRecord: true,
      describe: {
        name: { en: 'Campaign approval', ar: 'اعتماد الحملة', hi: 'कैंपेन की मंज़ूरी' },
        fields: {
          audience: { en: 'Audience (can be reached)', ar: 'الجمهور (يمكن الوصول إليه)', hi: 'ऑडियंस (जिन तक पहुँच सकते हैं)' },
          leftOut: { en: 'Left out (no consent)', ar: 'مستبعدون (بلا موافقة)', hi: 'छोड़े गए (सहमति नहीं)' },
          budget: { en: 'Budget', ar: 'الميزانية', hi: 'बजट' },
          slotRemaining: { en: 'Left on the budget line', ar: 'المتبقي في بند الميزانية', hi: 'बजट लाइन में बाक़ी' },
          channels: { en: 'Channels', ar: 'القنوات', hi: 'चैनल' },
          dates: { en: 'Dates', ar: 'التواريخ', hi: 'तारीख़ें' },
          message: { en: 'Message brief', ar: 'ملخص الرسالة', hi: 'संदेश का सार' },
          segments: { en: 'Lists and segments', ar: 'القوائم والشرائح', hi: 'सूचियाँ और सेगमेंट' },
          // M04 system test (MF2): the plan and budget line the money comes from.
          budgetLine: { en: 'Budget line', ar: 'بند الميزانية', hi: 'बजट लाइन' },
          // M04-05: the A/B tests' variants (message content).
          abTests: { en: 'A/B tests', ar: 'اختبارات A/B', hi: 'A/B टेस्ट' },
        },
        reasons: {
          campaign_rule_always: {
            en: 'Company rule: every campaign needs approval.',
            ar: 'قاعدة الشركة: كل حملة تحتاج إلى اعتماد.',
            hi: 'कंपनी का नियम: हर कैंपेन को मंज़ूरी चाहिए।',
          },
          campaign_audience_over_rule: {
            en: 'Reaches {audience} people: over the company rule of {limit}.',
            ar: 'يصل إلى {audience} شخص: أكثر من قاعدة الشركة ({limit}).',
            hi: '{audience} लोगों तक पहुँचता है: कंपनी के नियम {limit} से ज़्यादा।',
          },
          campaign_budget_over_rule: {
            en: 'Budget {budget}: over the company rule of {limit}.',
            ar: 'الميزانية {budget}: أكثر من قاعدة الشركة ({limit}).',
            hi: 'बजट {budget}: कंपनी के नियम {limit} से ज़्यादा।',
          },
          campaign_over_slot: {
            en: 'Budget {budget} is more than the {remaining} left on its budget line.',
            ar: 'الميزانية {budget} أكثر من المتبقي في بند الميزانية ({remaining}).',
            hi: 'बजट {budget} उसकी बजट लाइन में बचे {remaining} से ज़्यादा है।',
          },
          campaign_change: {
            en: 'A change to an approved campaign (version {version}): audience, budget, budget line, dates, channels, message or A/B tests changed.',
            ar: 'تعديل على حملة معتمدة (النسخة {version}): تغيّر الجمهور أو الميزانية أو بند الميزانية أو التواريخ أو القنوات أو الرسالة أو اختبارات A/B.',
            hi: 'मंज़ूर कैंपेन में बदलाव (संस्करण {version}): ऑडियंस, बजट, बजट लाइन, तारीख़ें, चैनल, संदेश या A/B टेस्ट बदले हैं।',
          },
        },
      },
      onApproved: (client, request, decider) => this.campaigns.onApproved(client, request, decider),
      onSentBack: (client, request, decider) => this.campaigns.onReturned(client, request, decider, 'sent_back'),
      onRejected: (client, request, decider) => this.campaigns.onReturned(client, request, decider, 'rejected'),
      onWithdrawn: (client, request, decider) => this.campaigns.onReturned(client, request, decider, 'withdrawn'),
    });
  }
}

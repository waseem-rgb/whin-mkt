// M00-08: the one built-in request type, so the Inbox can be used and tested before any business
// module exists: an AI agent's proposal (sample data from `pnpm db:seed`, shown with a "Sample"
// chip). Approving it only marks it applied: nothing is sent, spent or changed anywhere.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { RequestTypeDefinition } from './inbox-types.js';
import { InboxService } from './inbox.service.js';

export const SAMPLE_AGENT_PROPOSAL = 'sample.agent-proposal';

export const SAMPLE_AGENT_PROPOSAL_TYPE: RequestTypeDefinition = {
  permission: 'campaigns:approve',
  describe: {
    name: { en: 'AI agent proposal', ar: 'اقتراح وكيل ذكاء اصطناعي', hi: 'AI एजेंट का प्रस्ताव' },
    fields: {
      sendTime: { en: 'Send time', ar: 'وقت الإرسال', hi: 'भेजने का समय' },
      subject: { en: 'Subject', ar: 'الموضوع', hi: 'विषय' },
      caption: { en: 'Caption', ar: 'النص المرافق', hi: 'कैप्शन' },
      headline: { en: 'Headline', ar: 'العنوان', hi: 'शीर्षक' },
      channel: { en: 'Channel', ar: 'القناة', hi: 'चैनल' },
      audience: { en: 'Audience', ar: 'الجمهور', hi: 'ऑडियंस' },
      dailyBudget: { en: 'Daily budget', ar: 'الميزانية اليومية', hi: 'दैनिक बजट' },
      campaign: { en: 'Campaign', ar: 'الحملة', hi: 'कैंपेन' },
      startDate: { en: 'Start date', ar: 'تاريخ البدء', hi: 'शुरू होने की तारीख़' },
      metaBudget: { en: 'Meta budget', ar: 'ميزانية Meta', hi: 'Meta बजट' },
      googleBudget: { en: 'Google Ads budget', ar: 'ميزانية Google Ads', hi: 'Google Ads बजट' },
    },
    reasons: {
      sample_better_open_rate: {
        en: 'Emails sent on {day} mornings were opened {percent}% more often in the last 8 weeks.',
        ar: 'الرسائل المرسلة صباح يوم {day} فُتحت أكثر بنسبة {percent}% خلال الأسابيع الثمانية الماضية.',
        hi: 'पिछले 8 हफ़्तों में {day} की सुबह भेजे गए ईमेल {percent}% ज़्यादा खोले गए।',
      },
      sample_brand_voice: {
        en: 'Matches the brand kit’s tone: warm, short and without jargon.',
        ar: 'يطابق أسلوب هوية العلامة: دافئ وقصير وبلا مصطلحات معقّدة.',
        hi: 'ब्रांड किट की शैली से मेल खाता है: अपनापन भरा, छोटा और बिना कठिन शब्दों के।',
      },
      sample_lower_cost: {
        en: 'Leads from Google search cost {percent}% less than leads from Meta last month.',
        ar: 'كلفة العملاء المحتملين من بحث Google كانت أقل بنسبة {percent}% من Meta في الشهر الماضي.',
        hi: 'पिछले महीने Google सर्च से मिले लीड Meta के लीड से {percent}% सस्ते थे।',
      },
      sample_festival: {
        en: '{festival} starts in {days} days; customers start searching about two weeks before.',
        ar: 'يبدأ {festival} بعد {days} يومًا؛ ويبدأ العملاء البحث قبله بنحو أسبوعين.',
        hi: '{festival} {days} दिन में शुरू हो रहा है; ग्राहक लगभग दो हफ़्ते पहले से खोज शुरू कर देते हैं।',
      },
    },
  },
  // Sample only: approving marks it applied. A real type does its change here, in this transaction.
  onApproved: async (client, request) => {
    await client.query('UPDATE inbox.requests SET applied_at = now() WHERE id = $1', [request.id]);
  },
};

@Injectable()
export class SampleAgentProposalType implements OnModuleInit {
  constructor(@Inject(InboxService) private readonly inbox: InboxService) {}

  onModuleInit(): void {
    this.inbox.registerType(SAMPLE_AGENT_PROPOSAL, SAMPLE_AGENT_PROPOSAL_TYPE);
  }
}

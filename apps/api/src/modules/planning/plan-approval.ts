// M03-01, M03-02: "Submit for approval" raises a plan.approval request in the Inbox. The decider
// needs approvals:decide + budget:approve, and their own spend limit must cover the plan total
// (the Inbox checks it; nobody approves their own request). Approving makes the version current
// and locks the plan; send back / reject / withdraw leave an approved version untouched.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { InboxService } from '../inbox/inbox.service.js';
import { PLAN_APPROVAL, PlansService } from './plans.service.js';

@Injectable()
export class PlanApprovalType implements OnModuleInit {
  constructor(
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(PlansService) private readonly plans: PlansService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(PLAN_APPROVAL, {
      permission: 'budget:approve',
      describe: {
        name: { en: 'Marketing plan approval', ar: 'اعتماد خطة التسويق', hi: 'मार्केटिंग प्लान की मंज़ूरी' },
        fields: {
          total: { en: 'Total budget', ar: 'إجمالي الميزانية', hi: 'कुल बजट' },
          period: { en: 'Period', ar: 'الفترة', hi: 'अवधि' },
          byQuarter: { en: 'Per quarter', ar: 'حسب الربع', hi: 'तिमाही के अनुसार' },
          byChannel: { en: 'Per channel', ar: 'حسب القناة', hi: 'चैनल के अनुसार' },
          goals: { en: 'Goals', ar: 'الأهداف', hi: 'लक्ष्य' },
          taxNote: { en: 'Tax note', ar: 'ملاحظة الضريبة', hi: 'टैक्स नोट' },
        },
        reasons: {
          plan_new: {
            en: 'A new marketing plan with a budget of {total} needs approval before it is locked.',
            ar: 'خطة تسويق جديدة بميزانية {total} تحتاج إلى اعتماد قبل قفلها.',
            hi: '{total} के बजट वाले नए मार्केटिंग प्लान को लॉक होने से पहले मंज़ूरी चाहिए।',
          },
          plan_change: {
            en: 'A change to an approved plan (new total {total}). Until it is approved the approved version stays in force.',
            ar: 'تعديل على خطة معتمدة (الإجمالي الجديد {total}). تبقى النسخة المعتمدة سارية حتى يُعتمد التعديل.',
            hi: 'मंज़ूर प्लान में बदलाव (नया कुल {total})। मंज़ूरी मिलने तक मंज़ूर संस्करण ही लागू रहेगा।',
          },
        },
      },
      onApproved: (client, request, decider) => this.plans.onApproved(client, request, decider),
      onSentBack: (client, request, decider) => this.plans.onReturned(client, request, decider, 'sent_back'),
      onRejected: (client, request, decider) => this.plans.onReturned(client, request, decider, 'rejected'),
      onWithdrawn: (client, request, decider) => this.plans.onReturned(client, request, decider, 'withdrawn'),
    });
  }
}

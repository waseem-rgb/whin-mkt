// An example partner connector, built with the SDK: "Formbird", a (made-up) form builder whose
// respondents come into WHIN-MKT as people and whose "form submitted" webhooks are signed with the
// timestamped scheme. A real connector would call the partner's API in pull; this one pages over
// sample data so it runs anywhere (the same way WHIN-MKT's own mocks do).
import { defineConnector, pageOf, verifyTimestamped } from '../src/index.ts';

type Respondent = { id: string; email: string; name: string; city: string; consentedAt: string };

export const SAMPLE_RESPONDENTS: Respondent[] = Array.from({ length: 7 }, (_, index) => ({
  id: `resp_${index + 1}`,
  email: `formbird.respondent${index + 1}@example.test`,
  name: `Respondent ${index + 1}`,
  city: ['Pune', 'Dubai', 'Kochi'][index % 3]!,
  consentedAt: new Date(Date.UTC(2026, 10, index + 1)).toISOString(),
}));

export const formbird = defineConnector({
  id: 'formbird',
  name: 'Formbird',
  category: 'analytics',
  auth: 'keys',
  credentials: [
    { key: 'workspace', secret: false, required: true },
    { key: 'apiKey', secret: true, required: true },
  ],
  objects: [{ key: 'respondents', kind: 'person', direction: 'in' }],
  defaultMapping: { respondents: { email: 'email', name: 'full_name', city: 'city', consentedAt: null } },
  location: 'eu',
  async pull({ object, cursor, limit, credentials }) {
    if (!credentials.apiKey) throw new Error('Formbird needs an API key');
    if (object !== 'respondents') return { records: [], cursor: null };
    return pageOf(SAMPLE_RESPONDENTS, cursor, limit, (respondent) => ({ email: respondent.email, name: respondent.name, city: respondent.city, consentedAt: respondent.consentedAt }));
  },
  verifyWebhook({ body, headers, secret, now }) {
    return verifyTimestamped(secret, body, headers['formbird-signature'], now);
  },
});

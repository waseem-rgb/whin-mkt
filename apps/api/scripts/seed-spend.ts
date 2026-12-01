// M03-04: sample spend (`pnpm db:seed`). Lotus Retail: built-in entries against its approved
// FY 2026-27 plan (some tagged, 2 untagged, one with a sample receipt), about 3.6 lakh of 12 lakh;
// and the mock WHIN-Finance's sample documents, some carrying the plan lines' cost centre codes so
// they match when Finance is linked. Desert Bloom: none. Fixed ids: seeding again adds nothing.
import type pg from 'pg';
import { financeSamples } from '../src/modules/integrations/mock/sample-data.ts';

const PLAN = '91a00000-0000-4000-8000-110000000000';
const line = (n: number) => `91a00000-0000-4000-8000-41${String(n).padStart(10, '0')}`;
const entryId = (n: number) => `91b00000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** As spend-rules.ts costCentreCode() (not imported: the seed runs without the API's build). */
const short = (id: string) => id.replaceAll('-', '').slice(-8).toLowerCase();
const costCentreCode = (planId: string, slotId: string) => `mkt-${short(planId)}-${short(slotId)}`;
const RECEIPT = '91b00000-0000-4000-8001-000000000001';

/** A one-page PDF saying "Sample receipt" (placeholder, no real document). */
const SAMPLE_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 120]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 52>>stream\nBT /F1 14 Tf 20 60 Td (Sample receipt - Google Ads) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  'latin1',
);

type Person = { id: string; name: string };

export async function seedSpendSamples(client: pg.Client, country: 'IN' | 'AE', owner: Person): Promise<void> {
  if (country !== 'IN') return;
  const plan = await client.query('SELECT 1 FROM planning.plans WHERE id = $1', [PLAN]);
  if (!plan.rowCount) return;
  const exists = await client.query('SELECT 1 FROM spend.entries WHERE id = $1', [entryId(1)]);
  if (!exists.rowCount) {
    await client.query(`INSERT INTO spend.receipts (id, file_name, content_type, size_bytes, data, created_by) VALUES ($1, 'google-ads-oct-2026.pdf', 'application/pdf', $2, $3, $4)`, [
      RECEIPT,
      SAMPLE_PDF.length,
      SAMPLE_PDF,
      owner.id,
    ]);
    // [date, amount, vendor, description, channel, line slot (null = untagged), status, receipt]
    const entries: [string, string, string, string, string, number | null, 'actual' | 'committed', string | null][] = [
      ['2026-10-05', '42480.00', 'Mumbai Print House', 'Diwali offer flyers for the email list', 'email', 0, 'actual', null],
      ['2026-10-12', '118000.00', 'Google Ads', 'Diwali search campaign, October', 'ads', 2, 'actual', RECEIPT],
      ['2026-10-20', '36250.50', 'Meta (WhatsApp Business)', 'Diwali WhatsApp broadcast conversations', 'whatsapp', 1, 'actual', null],
      ['2026-11-02', '95000.00', 'Bengaluru Digital Media', 'Diwali display ads (purchase order)', 'ads', 2, 'committed', null],
      ['2026-11-15', '12999.00', 'Canva', 'Design subscription, yearly', 'content', null, 'actual', null],
      ['2026-11-25', '60000.00', 'Delhi Events Co', 'Store event deposit (not yet in the plan)', 'events', null, 'committed', null],
    ];
    for (const [index, [date, amount, vendor, description, channel, slot, status, receipt]] of entries.entries()) {
      await client.query(
        `INSERT INTO spend.entries (id, entry_date, amount, currency, vendor, description, channel, plan_id, slot_id, status, receipt_id, sample, created_by, created_by_name, updated_by)
         VALUES ($1, $2, $3, 'INR', $4, $5, $6, $7, $8, $9, $10, true, $11, $12, $11)`,
        [entryId(index + 1), date, amount, vendor, description, channel, slot === null ? null : PLAN, slot === null ? null : line(slot), status, receipt, owner.id, owner.name],
      );
    }
  }
  // M03-06: pacing samples. WhatsApp (Diwali offer, Q3) is clearly over pace (a big late broadcast:
  // the forecast passes its INR 2,00,000); email (Diwali offer, Q3) sits at 85 % used with a
  // committed print run (forecast still under budget).
  const pacing = await client.query('SELECT 1 FROM spend.entries WHERE id = $1', [entryId(7)]);
  if (!pacing.rowCount) {
    const extra: [string, string, string, string, string, number, 'actual' | 'committed'][] = [
      ['2026-11-28', '115000.00', 'Meta (WhatsApp Business)', 'Diwali WhatsApp follow-up broadcast', 'whatsapp', 1, 'actual'],
      ['2026-11-20', '85020.00', 'Mumbai Print House', 'Diwali catalogue print run (purchase order)', 'email', 0, 'committed'],
    ];
    for (const [index, [date, amount, vendor, description, channel, slot, status]] of extra.entries()) {
      await client.query(
        `INSERT INTO spend.entries (id, entry_date, amount, currency, vendor, description, channel, plan_id, slot_id, status, sample, created_by, created_by_name, updated_by)
         VALUES ($1, $2, $3, 'INR', $4, $5, $6, $7, $8, $9, true, $10, $11, $10)`,
        [entryId(index + 7), date, amount, vendor, description, channel, PLAN, line(slot), status, owner.id, owner.name],
      );
    }
  }
  // The mock WHIN-Finance's documents, with some tagged to the plan's lines (by cost centre code).
  const mock = await client.query(`SELECT 1 FROM integrations.mock_records WHERE system = 'finance' LIMIT 1`);
  if (mock.rowCount) return;
  const tags: Record<string, number> = { 'po-1': 2, 'bill-1': 2, 'bill-2': 0, 'card-1': 2, 'card-2': 1 };
  for (const sample of financeSamples('IN', 'INR', 'GST')) {
    const slot = tags[sample.externalId];
    const data = slot === undefined ? sample.data : { ...sample.data, costCentreCode: costCentreCode(PLAN, line(slot)) };
    await client.query(`INSERT INTO integrations.mock_records (system, kind, external_id, data) VALUES ('finance', $1, $2, $3) ON CONFLICT DO NOTHING`, [
      sample.kind,
      sample.externalId,
      JSON.stringify(data),
    ]);
  }
}

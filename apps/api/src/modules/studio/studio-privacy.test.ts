// M23 review fix (issue 5): personal data in the studio — image prompts and names, variant masters
// and set names are stored masked (emails, phone numbers, known contact names) and the image
// provider gets the prompt without emails and phone numbers; an erasure blanks the person's email,
// numbers and full name that may still sit in studio text (kits, variant sets, media).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LOTUS_ID } from '../../../test/sample-data.js';
import { ok, type StudioWorld, studioWorld } from '../../../test/studio-fixture.js';
import { asAdmin } from '../../../test/test-app.js';
import { type ImageEditRequest, type ImageRequest, PracticeImageProvider } from './image-providers.js';
import { erasureNeedles } from './studio-erasure.js';
import { StudioMediaService } from './studio-media.service.js';

class RecordingImageProvider extends PracticeImageProvider {
  readonly prompts: string[] = [];
  override async generate(request: ImageRequest): Promise<Buffer> {
    this.prompts.push(request.prompt);
    return super.generate(request);
  }
  override async edit(request: ImageEditRequest): Promise<Buffer> {
    this.prompts.push(request.instruction);
    return super.edit(request);
  }
}

describe('M23 studio personal data (unit)', () => {
  it('the erasure needles: email, numbers as stored and as digits, a full name only', () => {
    expect(erasureNeedles({ email: 'meera@example.in', phone: '+919876543210', whatsapp: null, displayName: 'Meera  Krishnan' })).toEqual(['meera@example.in', '+919876543210', '919876543210', 'Meera Krishnan']);
    expect(erasureNeedles({ email: null, phone: '123', whatsapp: null, displayName: 'Meera' })).toEqual([]);
  });
});

describe('M23 studio personal data through the API', () => {
  let w: StudioWorld;
  let home: string;
  let media: StudioMediaService;
  let provider: RecordingImageProvider;
  const tag = Date.now().toString(36);
  const email = `meera.${tag}@example.in`;
  const phone = `+9198${String(Date.now()).slice(-8)}`;
  const fullName = `Meera Zq${tag}`;
  let contactId: string;

  beforeAll(async () => {
    w = await studioWorld();
    home = w.brand('Lotus Home');
    media = w.app.get(StudioMediaService);
    contactId = (await w.owner.post('/v1/contacts').send({ firstName: 'Meera', lastName: `Zq${tag}`, email, phone }).expect(201)).body.id;
  });
  afterAll(async () => {
    media.useImageProvider(new PracticeImageProvider());
    await w.app.close();
  });
  beforeEach(async () => {
    await w.reset();
    provider = new RecordingImageProvider();
    media.useImageProvider(provider);
  });

  it('image prompts, edit instructions and names are masked before the provider and in storage', async () => {
    const image = ok(await w.marketer.post('/v1/studio/media/images').send({ brandId: home, prompt: `A thank-you card for ${fullName} (${email}, ${phone})`, aspect: 'square' }));
    const edited = ok(await w.marketer.post(`/v1/studio/media/${image.id}/edit`).send({ instruction: `write ${email} on the card`, name: `For ${fullName}` }));
    const stored = await asAdmin(async (client) => (await client.query(`SELECT name, spec::text AS spec, alt::text AS alt FROM studio.media WHERE id = ANY($1::uuid[])`, [[image.id, edited.id]])).rows);
    // The provider never gets an email or a phone number; storage holds no known contact name either.
    for (const text of provider.prompts) {
      expect(text).not.toContain(email);
      expect(text).not.toContain(phone.slice(3));
    }
    for (const text of stored.map((row) => `${row.name} ${row.spec} ${row.alt}`)) {
      expect(text).not.toContain(email);
      expect(text).not.toContain(phone.slice(3));
      expect(text).not.toContain(fullName);
    }
    expect(provider.prompts).toHaveLength(2);
    expect(image.spec.prompt).toContain('A thank-you card for');
  });

  it('a variant master and set name are stored masked', async () => {
    const set = ok(await w.marketer.post('/v1/studio/variants').send({ brandId: home, master: `Hello ${fullName}, write to ${email} for 20% off.`, language: 'en', channels: ['email'], name: `For ${fullName}` }));
    const row = await asAdmin(async (client) => (await client.query(`SELECT name, master, facts::text AS facts FROM studio.variant_sets WHERE id = $1`, [set.id])).rows[0]);
    expect(`${row.name} ${row.master} ${row.facts}`).not.toContain(email);
    expect(`${row.name} ${row.master}`).not.toContain(fullName);
    expect(row.master).toContain('20% off');
  });

  it('an erasure blanks the person in studio text that masking could not know', async () => {
    // Text stored before the fix (or written differently): put the person's details back by hand.
    const image = ok(await w.marketer.post('/v1/studio/media/images').send({ brandId: home, prompt: 'A linen cushion', aspect: 'square' }));
    const set = ok(await w.marketer.post('/v1/studio/variants').send({ brandId: home, master: 'Our new linen is here: 20% off.', language: 'en', channels: ['email'] }));
    const kitId = await asAdmin(async (client) => {
      await client.query(`UPDATE studio.media SET name = $2, spec = jsonb_set(spec, '{prompt}', to_jsonb($3::text)) WHERE id = $1`, [image.id, `Card for ${fullName}`, `A card for ${fullName.toUpperCase()}, ${email}, ${phone}`]);
      await client.query(`UPDATE studio.variant_sets SET master = $2, name = $3 WHERE id = $1`, [set.id, `Hello ${fullName}, call ${phone}`, `For ${email}`]);
      return (
        await client.query(
          `INSERT INTO studio.kits (tenant_id, brand_id, name, language, brief, status) VALUES ($1, $2, $3, 'en', $4, 'ready') RETURNING id`,
          [LOTUS_ID, home, `Kit for ${fullName}`, JSON.stringify({ goal: `Win back ${email}`, audience: phone, offer: '', keyPoints: '' })],
        )
      ).rows[0].id as string;
    });
    const request = (await w.owner.post('/v1/privacy/requests').send({ contactId, type: 'erasure', receivedVia: 'email' }).expect(201)).body;
    await w.owner.post(`/v1/privacy/requests/${request.id}/erase`).send({ confirm: 'ERASE' }).expect(200);
    const after = await asAdmin(async (client) => [
      ...(await client.query(`SELECT name || spec::text AS t FROM studio.media WHERE id = $1`, [image.id])).rows,
      ...(await client.query(`SELECT name || master AS t FROM studio.variant_sets WHERE id = $1`, [set.id])).rows,
      ...(await client.query(`SELECT name || brief::text AS t FROM studio.kits WHERE id = $1`, [kitId])).rows,
    ]);
    expect(after).toHaveLength(3);
    for (const { t } of after) {
      expect(t).toContain('[erased]');
      expect(t).not.toContain(email);
      expect(t).not.toContain(phone);
      expect(t.toLowerCase()).not.toContain(fullName.toLowerCase());
    }
  });
});

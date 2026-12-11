// A Node server sending events with the WHIN-MKT CDP SDK (M21-02).
// Run against your local API:  WHIN_CDP_KEY=whcdp_… node --experimental-strip-types examples/server.ts
// Make the key in Settings → Data sources (platform "Server", with a brand for new people).
import { createServerClient } from '../src/core.ts';

const writeKey = process.env.WHIN_CDP_KEY;
if (!writeKey) throw new Error('Set WHIN_CDP_KEY to a server write key.');

const client = createServerClient({
  writeKey,
  endpoint: process.env.WHIN_CDP_ENDPOINT ?? 'http://localhost:4200/v1/public/cdp/batch',
  keyInHeader: true,
  onError: (error) => console.error('whin-cdp', error),
});

// A server speaks about many people: say whose event it is and the consent they gave in your app.
// Leave consent out to let WHIN-MKT use the person's own consent records.
const asha = { userId: 'u-2001', consent: { analytics: true, marketing: true } };
await client.identify('u-2001', { email: 'asha.example@example.com', firstName: 'Asha' }, asha);
await client.track('Order Placed', { total: 2499, currency: 'INR', items: 3 }, asha);

await client.shutdown(); // sends whatever is waiting
console.log('Sent. Open the person in Audience → Contacts to see the events.');

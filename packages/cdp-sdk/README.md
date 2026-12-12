# @whin-mkt/cdp-sdk — send events to WHIN-MKT (M21-02)

One small TypeScript core (`src/core.ts`, no dependencies) used by the website, Node servers and
React Native, plus thin native wrappers for iOS (Swift), Android (Kotlin) and Flutter (Dart) that
follow the same rules. Every SDK queues events, sends them in batches (at most 100 events / 500 KB a
request), retries network errors, 429 and 5xx with back-off (1 s, 2 s, 4 s … up to 60 s), drops other
4xx answers, and never keeps ids before the person consents.

Make a write key in **Settings → Data sources**. Server keys are secret; website and app keys are
public (anyone can read them), so they can never name a person by email or phone (WD-247).

## Consent (WD-249)

| Person's choice | What the SDK sends |
| --- | --- |
| Nothing yet | Events with a one-off id (`once-…`) and no stored id: WHIN-MKT only counts them (India, UAE). |
| `consent({ analytics: true })` | An anonymous id is made and kept on the device; events are kept anonymously. |
| `consent({ analytics: true, marketing: true })` | User ids and traits (`identify`) are sent; events join the person's timeline. |
| `consent({ analytics: false })` | The stored ids and the waiting events that carry them are forgotten. |

Servers send no consent flags unless you pass them per call; WHIN-MKT then uses the person's consent
records. Browsers that send Global Privacy Control drop events.

## Website (JavaScript)

The web app serves the browser file at `/sdk/whin-cdp.js` (generated from `src/core.ts` with
`pnpm --filter @whin-mkt/cdp-sdk build:browser`; a test checks it is current). Settings → Data
sources shows the snippet with your key:

```html
<script type="module">
  import { createBrowserClient } from 'https://mkt.example.com/sdk/whin-cdp.js';
  const whin = createBrowserClient({ writeKey: 'whcdp_…', endpoint: 'https://mkt.example.com/api/v1/public/cdp/batch' });
  // From your consent banner:
  whin.consent({ analytics: true, marketing: false });
  whin.page();
  whin.track('Added To Cart', { sku: 'A-1' });
</script>
```

The key goes in a `text/plain` body, so the browser makes no CORS preflight.

## Node server

```ts
import { createServerClient } from '@whin-mkt/cdp-sdk';
const whin = createServerClient({ writeKey: process.env.WHIN_CDP_KEY!, endpoint: 'https://mkt.example.com/api/v1/public/cdp/batch', keyInHeader: true });
await whin.identify('u-1', { email: 'asha@example.com' }, { userId: 'u-1', consent: { analytics: true, marketing: true } });
await whin.track('Order Placed', { total: 2499 }, { userId: 'u-1' });
await whin.shutdown();
```

See `examples/server.ts`.

## React Native

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { createReactNativeClient } from '@whin-mkt/cdp-sdk/react-native';
const whin = createReactNativeClient({ writeKey: 'whcdp_…', endpoint: 'https://…/api/v1/public/cdp/batch', asyncStorage: AsyncStorage, appState: AppState, app: { name: 'Lotus', version: '2.1.0' } });
whin.screen('Home');
```

It flushes when the app goes to the background.

## iOS (Swift package, `native/ios`)

```swift
import WhinCdp
let whin = WhinCdp(config: WhinConfig(writeKey: "whcdp_…", endpoint: URL(string: "https://…/api/v1/public/cdp/batch")!))
await whin.consent(analytics: true, marketing: true)
await whin.track("Added To Cart", properties: ["sku": "A-1", "qty": 2])
await whin.flush()
```

Checked here with `cd native/ios && swift run WhinCdpChecks` (macOS Command Line Tools; no XCTest).

## Android (Kotlin, `native/android/whin-cdp`)

```kotlin
val whin = WhinCdp(WhinConfig(writeKey = "whcdp_…", endpoint = "https://…/api/v1/public/cdp/batch"), storage = MyPrefsStorage(context))
whin.consent(analytics = true)
whin.screen("Home")
```

## Flutter (Dart, `native/flutter`)

```dart
final whin = WhinCdp(writeKey: 'whcdp_…', endpoint: Uri.parse('https://…/api/v1/public/cdp/batch'));
await whin.consent(analytics: true);
await whin.track('Added To Cart', properties: {'sku': 'A-1'});
```

**Not built or run here** (WD-250): the Android and Flutter wrappers have no toolchain on this
machine, and publishing to Maven Central / pub.dev / CocoaPods and the sample apps need the owner's
Apple and Google developer accounts and real devices. The TypeScript core is the reference: its
tests (`pnpm --filter @whin-mkt/cdp-sdk test`) and the API end-to-end test
(`apps/api/test/cdp-sdk.e2e.test.ts`) run in `pnpm test`.

## App push tokens (M20-04)

After the person allowed notifications, send the device's push token; WHIN-MKT keeps it only for a person a server has identified, with push consent, one token per device.

```ts
// TypeScript core (website, Node, React Native)
await whin.registerPushToken(fcmOrApnsToken, Platform.OS === 'ios' ? 'ios' : 'android', { language: 'ar' });
// when the app is opened from a push: the push's data carries whin_delivery
await whin.pushOpened(notification.data.whin_delivery);
```

- **Swift (iOS):** in `application(_:didRegisterForRemoteNotificationsWithDeviceToken:)`, turn the token into hex (`deviceToken.map { String(format: "%02x", $0) }.joined()`) and POST `{ token, platform: "ios", userId, deviceId, consent: { push: true } }` to `…/v1/public/cdp/push-token` with the write key (the same call the wrapper's `send` makes).
- **Kotlin (Android):** in `FirebaseMessagingService.onNewToken(token)`, POST `{ token, platform: "android", userId, deviceId, consent: { push: true } }` to the same address.
- **Flutter:** `FirebaseMessaging.instance.getToken()` (Android) or `getAPNSToken()` (iOS), then the same POST.

Server keys send the key in `Authorization: Bearer`; app and website keys send it in the body.

## In-app messages (M20-06)

```js
const messages = await whin.inAppMessages({ language: 'ar' }); // after consent({ analytics: true }) in a browser
for (const message of messages) {
  // message.placement: 'banner' | 'modal'; message.dir: 'rtl' for Arabic
  showIt(message);
  await whin.inAppEvent(message.deliveryId, 'shown');
}
// later: whin.inAppEvent(id, 'clicked') or whin.inAppEvent(id, 'dismissed')
```

A server (Node) passes the user id: `whin.inAppMessages({ userId: 'u-42' })`. Each message is given to a person once, only if they are in its audience and pass the Send Governor and the compliance check; shown, clicked and dismissed are each counted once.

## Personalisation (M26-04)

`personalise(page, { products?, language?, userId? })` asks WHIN-MKT what this person should see on a
page: the banners' content (in their language, `dir` "rtl" for Arabic), the page's products
re-ordered for them (pass the names in your site's order; the same order comes back for the control
group, without consent or on any error) and at most one pop-up, which has already passed WHIN-MKT's
compliance checks and frequency limits. A browser asks only after analytics consent; a server passes
the user id. Website and app keys find the person only from their own visitor or device id.

```js
const page = await whin.personalise('/shop', { products: ['Steel pan', 'Garden hose'], language: 'ar' });
page.banners.forEach((banner) => showBanner(banner.title, banner.text, banner.dir));
renderProducts(page.products);
if (page.popup) showPopup(page.popup); // the same call works in React Native apps
```

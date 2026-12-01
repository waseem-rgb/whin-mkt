# Unsubscribe headers and inbound keywords (M01-08) — contract for M06 and M07

Both live in `apps/api/src/modules/privacy` (`PrivacyModule` exports the services).

## Email: List-Unsubscribe (M06)

```ts
const headers = await preferences.headersFor(tenantId, contactId, brandId);
// {
//   'List-Unsubscribe': '<https://app.example/u/<token>>',
//   'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
//   preferencesUrl: 'https://app.example/preferences/<token>'
// }
```

- Put both headers on every marketing email (RFC 2369 + RFC 8058); put `preferencesUrl` in the footer
  ("Manage your preferences"). The address is `WEB_ORIGIN`; the web app's `/u/<token>` answers
  `GET` (a person clicking → confirmation page) and `POST` (one-click, any body → email consent
  withdrawn at once, answer 200 with no body).
- One link per contact and brand, made on first use and reused; revoked links (staff action or
  erasure) answer 404 and a new one is made on the next call. The link holds no personal data.
- Throws 404 when the contact is erased or not in that brand: do not send.

## WhatsApp / SMS: STOP and START (M07)

```ts
const outcome = await keywords.handle({ tenantId, channel: 'whatsapp' | 'sms', from: '+9198…', text, brandId });
// { keyword: 'stop' | 'start' | null, result: 'opted_out' | 'opted_in' | 'already' | 'refused' | 'unknown_sender' | 'none', contacts, reply }
```

- Call it for **every** inbound message before anything else. `keyword: null` means an ordinary
  message: handle it normally.
- When `reply` is not null, send exactly that text back on the same channel (it is the only message
  allowed after an opt-out). It comes from the country pack (`privacy.keywordReplies`) in the
  contact's language with `{brand}` filled in.
- Keywords are pack data (`privacy.optOutKeywords.stop|start`); the message must be only the keyword
  (case, punctuation and spaces ignored). Rules: WD-23.
- The owner's test form (Settings → Privacy requests → Try a STOP message, `POST /v1/privacy/inbound-test`)
  calls the same service.

## Rights requests from other systems

`RightsRequestsService.createIn(client, { contactId, type, receivedVia, details, recordedBy })` records
a request inside the caller's company transaction; the due date comes from the pack
(`privacy.rightsResponseDays`).

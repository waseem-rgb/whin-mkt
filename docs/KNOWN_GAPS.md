# Known gaps

Can-wait items from reviews: not wrong today, to be done in the story named. Remove a line when it is done.

| From | Gap | Do it in |
| --- | --- | --- |
| M00-02 review | The `/api` proxy passes on the browser's own `X-Forwarded-For`, so a visitor could claim another address | M00-04 (before sign-in limits rely on it) |
| M00-06 review | The language switch writes the cookie in the browser; it must also save the choice on the signed-in person (server action) | M00-04 |
| M00-06 review | The proxy takes the API language from the device cookie; switch to the person's saved language | M00-04 |
| M00-06 review | A first visit without a cookie is always English (the browser's language is not used for pages) | M00-04 (sign-in page) |
| M00-06 review | Language names in the switch have no `lang` attribute (screen readers, Devanagari font on non-Hindi pages); whin-ui's SegmentedControl has no per-option `lang` | Ask for it in WHIN-Finance's whin-ui, then sync |
| M00-06 review | Number grouping is chosen by country (IN = lakh); switch to the company's number-format setting | M00-04 (company settings) |
| M00-07 build | The country-pack API (`GET /v1/country-packs`, `GET /v1/country-packs/:code`, `POST /v1/country-packs/check`) has no sign-in or permission check yet (marked `// M00-05` in the controller) | M00-04 / M00-05 |

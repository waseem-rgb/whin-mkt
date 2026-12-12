# Template variables (M05-03)

Templates may use only these variables. Anything else in double braces is refused when the template is saved, and nothing in a template is ever run as code. Write `{{first_name}}`, or with a fallback used when the value is empty: `{{first_name|there}}` (the fallback is plain text, at most 40 characters, without braces, `|`, `<` or `>`).

| Variable | What it holds | Sample in previews (EN / AR / HI) | Allowed in |
| --- | --- | --- | --- |
| `{{first_name}}` | The contact's first name | Sam / سارة / अनन्या | email, WhatsApp (header, body), SMS, push |
| `{{last_name}}` | The contact's last name | Taylor / الحمادي / शर्मा | same |
| `{{name}}` | The contact's full name | Sam Taylor / سارة الحمادي / अनन्या शर्मा | same |
| `{{company}}` | The contact's company | Sample Traders / شركة النموذج للتجارة / नमूना ट्रेडर्स | same |
| `{{city}}` | The contact's city | Mumbai / دبي / पुणे | same |
| `{{brand_name}}` | The template's brand | the brand's name | every channel |
| `{{offer_code}}` | The campaign's offer code | FEST20 | every channel |
| `{{offer_end_date}}` | When the offer ends | 15 December / 15 ديسمبر / 15 दिसंबर | every channel |
| `{{store_link}}` | Link to the shop | https://example.com/shop | every channel |
| `{{unsubscribe_link}}` | The contact's own unsubscribe link | https://example.com/u/sample | email, WhatsApp, SMS, push |
| `{{preferences_link}}` | The contact's preferences page | https://example.com/p/sample | email, WhatsApp, SMS, push |

Not allowed: personal variables in social posts and landing pages (public content), any variable in a WhatsApp footer or a button text, more than one variable in a WhatsApp header.

Values are inserted as text: in HTML (email) every value and the template's own text are escaped, so `<script>` shows as text. WhatsApp templates are numbered for Meta (`{{1}}`, `{{2}}`… in order of first use, header and body each from 1) and the mapping to these names is kept with the preview. Previews use the invented sample contact above, never real contact data.

The registry lives in `apps/api/src/modules/content/template-rules.ts` (`VARIABLES`) and `apps/web/src/lib/templates.ts`; change both and this page together.

## In the email builder (M06-02)

Every text, alt text, button label and product name of a block email may use the variables above. A **link** (button, image link, product, `[words](link)` in text) is either an `https://` address or exactly one of the link variables `{{store_link}}`, `{{unsubscribe_link}}` or `{{preferences_link}}` (WD-38). The HTML kept with each saved version leaves the variables as typed for the sender to fill in; previews use the sample contact.

## Personal variables (M26, email only)

The personalisation engine fills these per recipient when the email is sent (after the Compliance guard and the Send Governor have passed it). Each company names its own; the name must exist and be **Live** for the brand, otherwise the fallback (`{{block_hero|Our picks}}`) or nothing is used. Previews and tests show the fallback. Other channels refuse them (`template_variables_not_here`).

They are filled only in **email campaigns** (sends through the email dispatcher). **Journey emails and lead automatic replies are not personalised**: they always use each personal variable's fallback (or nothing when there is none), and `{{live_<key>}}` shows its fallback text instead of a picture. The journey step editor and the automatic-reply settings show a warning when a chosen template uses personal variables (WD-390).

| Variable | Filled with | Story |
| --- | --- | --- |
| `{{block_<key>}}` | The content block version chosen for the person (title, text and the button's link) | M26-01 |
| `{{offer_<slot>}}` | The offer the bandit chose for the person in that slot | M26-02 |
| `{{reco_top}}` | The person's top 3 recommended products | M26-03 |
| `{{discount_<slot>}}` | The discount the ladder chose for the person ("10% off (Code: SAVE10)"; empty for 0%) | M26-05 |
| `{{live_<key>}}` | A picture drawn when the email is opened (countdown, stock, weather) | M26-06 |

# M02 · AI core (gateway, agent runtime, guardrails) — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt`, then `pnpm db:reset` (ends with "Database whinmkt is fresh: …") and `pnpm start:all` (leave the window open). Open **http://localhost:3200**.
2. **Which AI is used.** The app uses the AI provider named in the `.env` file of the repo (`AI_PROVIDER`).
   - `AI_PROVIDER=fake` (the default in `.env.example`): a **test provider** that answers on this Mac with fixed replies. No real AI, no cost, no internet. Sections M02-04 and M02-05 are written for it.
   - The owner's own `.env` in `whin-mkt` holds a real Cerebras key with `AI_PROVIDER=cerebras`. Cerebras processes data **in the United States**. Companies start with "Only in our region", so on this Mac you also need `AI_RESIDENCY_DEV_ALLOW=on` in `.env` to try Cerebras (it is for local development only; a production server refuses to start with it). Restart `pnpm start:all` after changing `.env`.
3. **Signing in.** Password `Whin-Mkt-Local-2026`; the 6-digit code is in the test mailbox http://localhost:8026.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. To change the language: avatar (top right) → **Language**. Phone width: make the window about 390 px wide.
5. Write `Pass` or `Fail` (with what you saw) for each step.

---

## M02-01 · AI gateway

_With `AI_PROVIDER=fake` unless a step says otherwise._

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Sign in as Priya. Open **Settings → AI & agents**. | The page shows **AI settings**, **Usage in 2026-12** (this month), **Agents** and **Run a test agent**. | | |
| 1.2 | Look at **Provider in use** and **Where it processes data**. | "Test provider (no real AI, no cost)" and "On this server", both locked (a lock on the label). Under the region: "Your company's country: IN". | | |
| 1.3 | Look at the privacy fields. | **Where AI may process your data** = "Only in our region"; **Monthly AI budget (USD)** = 25.00; **Hide personal data from the AI** is ticked. | | |
| 1.4 | In **Run a test agent**, type `Find priya@example.com and call +91 98765 43210`, keep **Preview only** ticked, click **Preview**. | A **Done** chip, "Preview: nothing was changed.", and a steps table: 1 AI thinking (Done), 2 segments.preview (Done), 3 AI thinking (Done). A cost line such as "Cost of this run: $0.0004". | | |
| 1.5 | Look at **Usage in 2026-12**. Reload the page. | Audience shows 2 AI calls, some tokens and a small cost; the budget bar shows the cost "of $25.00". | | |
| 1.6 | Set **Monthly AI budget** to `0` and **Save**. | "AI settings saved". | | |
| 1.7 | Run the test agent again (**Preview**). | Instead of a result, the message "This month's AI budget is used up. An Owner can raise it in Settings → AI & agents." | | |
| 1.8 | Open the **Inbox**. | One new request "AI budget used up for 2026-12", from **AI budget** (an AI chip) for Priya, high risk. Run the test again: no second Inbox request this month. Approve it to mark it seen. | | |
| 1.9 | Set the budget back to `25` and **Save**. Run the test again. | It works again. | | |
| 1.10 | Untick **Hide personal data from the AI**, **Save**, reload. | The box stays unticked. Tick it again and **Save**. | | |
| 1.11 | Switch the language to **العربية**, then **हिन्दी**. | The whole page is in Arabic (right to left), then Hindi; amounts and the step table stay readable. | | |
| 1.12 | _(Only with the owner's real key: `AI_PROVIDER=cerebras`, `AI_RESIDENCY_DEV_ALLOW=off`.)_ Restart, open the page and run the test. | **Provider in use** = cerebras, **Where it processes data** = US; the run is refused: "The AI provider processes data outside your company's region, and your AI settings allow in-region processing only." | | |
| 1.13 | _(Real key.)_ Set `AI_RESIDENCY_DEV_ALLOW=on`, restart, run the test with **Preview only**. | The run finishes with a real answer in the summary; usage shows the cost of the Cerebras call. | | |

## M02-04 · Agent runtime and tools

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | As Priya, **Run a test agent**: agent **Audience**, request `Customers in India`, **Preview only** ticked, **Preview**. | Steps: AI thinking → **segments.preview** (Done) → AI thinking. Summary "Fake provider: the run finished. No real model was called." | | |
| 4.2 | Open **Settings → Audit log**. | No new entry for the preview (a preview changes nothing). | | |
| 4.3 | Untick **Preview only** and click **Run**. | Same steps, "Run: actions followed the agent's autonomy." | | |
| 4.4 | Open **Settings → Audit log** again. | A new entry by **Priya Sharma** with an **AI · Audience agent** chip: action "run_tool", record "agent_run", details "segments.preview". | | |
| 4.5 | Open **Segments**. | No new segment was created (the test agent only previews). | | |
| 4.6 | Sign out. Sign in as Arjun (Marketer). Open **Settings → AI & agents**. | The page shows read only: "Only an Owner can change these settings. You can see them." No **Save**, no **Change** on the agents, no **Run a test agent**. | | |
| 4.7 | Sign in as Layla (Desert Bloom). Open **Settings → AI & agents**. | Usage shows **no** calls from Lotus Retail; country "AE"; the agents have their defaults. | | |
| 4.8 | As Layla, **Run a test agent** (Preview). | Done; only Desert Bloom's usage goes up. | | |

_What the automatic tests also prove (no screen yet, M01-07 adds the Audience agent's screen): a tool that is not registered is refused, a person without the permission (or a permission the AI agent role never has, such as exporting contacts) is refused, send and spend limits hold even when the model asks for more, "Act with approval" raises an **Agent action** request in the Inbox whose approval creates the segment, and personal data is masked in the run log._

## M02-05 · Guardrails and autonomy settings

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | As Priya, open **Settings → AI & agents → Agents**. | 9 agents: Strategist, Content, Audience, Journey, Compliance guard, Ads, Lead, Analyst, Social & inbox. Each **On**, **Act with approval**, 20 actions a day, 0 messages, ₹0.00 spend. | | |
| 5.2 | Look at the **Compliance guard** row. | Status **Always on** (lock), autonomy "Checks every send", caps "–", and **no** Change action. The note under the table says it cannot be switched off. | | |
| 5.3 | Open the row menu of **Audience** → **Change**. | A side sheet "Change: Audience" with **Agent is on**, **Autonomy**, **Actions a day**, **Messages a day**, **Spend a day (INR)**. | | |
| 5.4 | Choose **Act within limits**, set Messages a day `500`, Spend a day `1000.50`, **Save**. | "Audience saved"; the row shows Act within limits, 500, ₹1,000.50. | | |
| 5.5 | Change **Spend a day** to `abc` and **Save**. | "Enter an amount such as 500 or 500.00."; nothing saved. Cancel. | | |
| 5.6 | Change **Audience** again: untick **Agent is on**, **Save**. Run the test agent with Audience. | The row shows **Off**; the test run says "This agent is switched off. An Owner can switch it on in Settings → AI & agents." Switch it back on. | | |
| 5.7 | Open **Settings → Audit log**. | Entries "Changed" for record types agent_settings (Audience) and ai_settings, each with before and after values (e.g. autonomy approve → limits, monthlyBudget 25.00 → 0.00). | | |
| 5.8 | Sign in as Kavya (Marketing manager). Open **Settings → AI & agents**. | Read only; no Change on any agent. | | |
| 5.9 | Switch to Arabic at 390 px width. | Cards stack, the agents table becomes cards, text is right to left, nothing is cut off. | | |
| 5.10 | Daily caps: set Audience's **Actions a day** to `0`. | Saved. (The automatic tests prove a write action over today's cap is refused until midnight in the company's time zone.) Set it back to 20. | | |

## M02-02 · WHIN AI copilot panel

_With `AI_PROVIDER=fake`: the test provider always answers with the same segment preview, a suggestion and two buttons. Steps marked **(real)** also work with the owner's Cerebras key and then give real, varying answers._

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | Sign in as Arjun (Marketer). Look at the header. | An **Ask** button with the WHIN AI mark sits left of the Inbox (on a phone only the mark). **(real)** | | |
| 2.2 | Click **Ask**. | A side panel **WHIN AI** opens with "Try asking" (three questions for Home) and "Recent conversations" ("No conversations yet."). **(real)** | | |
| 2.3 | Close it. Open **Audience → Segments**, click on an empty part of the page and press the **/** key. | The panel opens again; the suggested questions are now about segments. Click into any text box on the page and type **/**: a slash is typed, the panel does not open. **(real)** | | |
| 2.4 | In the panel click **Build a segment of UAE customers who can get WhatsApp**. | Your question appears, then "Test answer (no real AI): …", a **Segment preview** card (people in it, a warning chip with those left out without consent, five names), a **Suggested segment** AI chip with **High confidence 86%** and **Why?**, and buttons **Open this segment in the builder** and **Check this message in Country packs**. **(real: the answer and cards differ)** | | |
| 2.5 | Click **Why?** on the chip. | Two reasons: "They are in India or the UAE." and "They agreed to receive email." | | |
| 2.6 | Click **Open this segment in the builder**. | The panel closes; **New segment** opens with the condition Country is one of IN, AE already filled in and the count on the right. Nothing was saved: you name and save it yourself. | | |
| 2.7 | Press **/**, click **New conversation**, then click your earlier question under **Recent conversations**. | The earlier question and answer come back (saved on the server). | | |
| 2.8 | In that conversation type `And in Dubai?` and press **Enter**. Then click **Check this message in Country packs**. | A new answer is added below. **Settings → Country packs** opens with **Check a message** set to Email / promotional for India. | | |
| 2.9 | Click **Menu**, type `who can I email` in the search, click **Ask WHIN AI: "who can I email"**. | The Menu closes, the panel opens and answers that question in a new conversation. **(real)** | | |
| 2.10 | Sign out, sign in as Kavya (Manager), open the panel. | Kavya's **Recent conversations** do not show Arjun's questions. | | |
| 2.11 | As Kavya ask any question; then, in **Recent conversations**, click the bin beside it and confirm **Delete conversation**. | "Conversation deleted"; it is gone from the list. | | |
| 2.12 | Switch the language to **العربية**, open the panel and click a suggested question; then **हिन्दी**. | The panel, questions, cards and the test answer are in Arabic (panel from the left, right to left), then Hindi. **(real: the model answers in the language)** | | |
| 2.13 | As Priya set **Monthly AI budget** to `0` (Settings → AI & agents), ask the copilot anything, then set it back to `25`. | The answer is a warning: "This month's AI budget is used up. …". | | |

## M02-03 · AI suggestion chip

_Decision: the first real target is **contact tags**. The Audience agent suggests up to three tags for a contact from its timeline. With `AI_PROVIDER=fake` the tags follow the purchases on the timeline: two or more → "repeat-buyer, loyal" (high, 91%), one purchase or some opens/clicks → "customer" or "engaged" (medium, 72%), nothing → "new-lead" (low, 52%). With the real model the tags and confidence vary **(real)**._

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | As Arjun open **Audience**, open a contact, scroll to **Suggested tags**. | A button **Suggest tags with AI**. **(real)** | | |
| 3.2 | Click it. | An AI chip: "Suggested tags · Audience", the tags, a confidence chip in words, percent and colour (green High, blue Medium, amber Low), **Why?**, and **Accept**, **Change**, **Dismiss**. **(real)** | | |
| 3.3 | Click **Why?**. | The reasons in words, e.g. "1 purchases in the timeline" or "Little activity so far (0 events)". | | |
| 3.4 | Click **Accept**. | "Accepted" and a button **Undo (30 s)** counting down; the contact's tags now include the suggested ones. | | |
| 3.5 | Within 30 seconds click **Undo**. | "Undone: the tags were removed again."; only the suggested tags are removed; tags the contact had before stay. | | |
| 3.6 | Click **Suggest tags with AI** again, **Accept**, and wait 30 seconds. | The Undo button disappears; the tags stay. | | |
| 3.7 | On another contact: **Suggest tags with AI** → **Change**, type `Bad tag!` and **Save tags**. | "Use 2 to 30 letters, numbers or dashes per tag." | | |
| 3.8 | Type `vip, pune` and **Save tags**. | The chip shows "vip, pune" as accepted with Undo; the contact has those two tags. | | |
| 3.9 | On a third contact: **Suggest tags with AI** → **Dismiss**. | "Suggestion dismissed"; the tags did not change. | | |
| 3.10 | As Priya open **Settings → Audit log**. | Entries for Arjun: **Accepted**, **Undone**, **Changed suggestion**, **Dismissed** on `ai_suggestion`, each with "suggestedBy: Audience agent", and **Changed** on the contacts (tags before/after). | | |
| 3.11 | Open an Inbox request from an agent (e.g. the AI budget notice). | Its proposal uses the same AI chip look; the decision stays with **Approve / Send back / Reject**. | | |
| 3.12 | Switch to **العربية** and repeat 3.2–3.3. | Chip, confidence words, reasons and buttons in Arabic, right to left. | | |

## M02-06 · Brand voice and knowledge

_Each brand (and the company as a whole) has a voice: guide, tone per language, banned words, claim rules and a product catalogue. The Content agent follows it; the checks (banned words, claims, prices, opt-out text) never use AI. Steps marked **(real AI)** only make sense with `AI_PROVIDER=cerebras`; with the test provider the rewrite starts with "(Test rewrite, no real AI)" and simply drops banned words and claims._

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | As Priya open **Settings → Brand voice**. | Tabs **Company default**, **Lotus Home**, **Lotus Kids**; cards Voice guide, Tone per language, Banned words, Claims and prices, Product catalogue (0), Preview the voice. | | |
| 6.2 | On **Company default** write "Warm, plain and honest." under *How the brand sounds*; under Arabic choose **Gulf Arabic**; **Add a word** `cheap` (All languages) and `رخيص` (Arabic); **Save brand voice**. | "Brand voice saved." After reloading the page everything is still there. | | |
| 6.3 | Open the **Lotus Home** tab. | Every section has **Use the company default** ticked and shows the company's values greyed; the banned words note says "The company's apply too: cheap, رخيص". | | |
| 6.4 | On Lotus Home untick *Use the company default* under **Claims and prices**, add "Delivery guaranteed in 2 days" under *Claims you can prove*, add the banned word `crazy deal*`, **Save**. | Saved. Company default is unchanged. | | |
| 6.5 | Make a file `products.csv` with the lines `Name,Price,Currency,Category,URL,Languages` / `Oak sofa,45999,INR,Living,https://lotus.test/sofa,"en,hi"` / `Desk lamp,1299,INR,Lighting,,`. On Lotus Home **Choose a CSV or Excel file** and pick it. | "2 products imported."; the table shows Oak sofa INR 45999.00 (English, Hindi) and Desk lamp INR 1299.00 (All); the card says Product catalogue (2). | | |
| 6.6 | Add a line `Rug,12.999,` to the file and upload it again. | Red "Nothing was imported" with "Row 4: Price is not valid" and "Row 4: Currency is missing"; the table still shows the 2 earlier products. | | |
| 6.7 | In **Preview the voice** paste `The best cheap sofas, guaranteed! Only 45999. Crazy deals all week`, choose English, India, SMS, Promotional, press **Check**. | Under *Your text*: Must fix — Banned word "cheap", Banned word "crazy deal*", Claim without proof "best" and "guaranteed", Promotional SMS must say how to opt out; Check — A price without its currency (INR). | | |
| 6.8 | Press **Rewrite with AI**. **(real AI)** for a real rewrite. | An AI chip "Rewrite · Content agent" with a confidence and **Why?**; below it the checks of the rewrite. With real AI the rewrite has no banned words or claims, shows ₹ or INR and ends with opt-out text such as "Reply STOP to opt out". | | |
| 6.9 | Change *Write in* to Arabic, paste `أفضل أثاث رَخيص في دبي! بسعر 999 فقط`, choose UAE and Email, **Check**. | Banned word "رخيص" is found even with the diacritic; Claim without proof "افضل"; A price without its currency (AED). | | |
| 6.10 | Sign in as Arjun (Marketer) and open **Settings → Brand voice**. | He sees everything read only (no Save, no upload) and can still use Check and Rewrite with AI. | | |
| 6.11 | As Priya open **Settings → Audit log**. | **Created** / **Changed** entries on *Brand voice* (Company default, Lotus Home) with before/after, and **Imported** on *Product catalogue* (products.csv, 2 items). | | |
| 6.12 | Switch to **العربية** and to a phone width (390 px). | The page is right to left, all words in Arabic, nothing overflows sideways. | | |

## M02-07 · AI evaluation suite

_Golden test cases per agent (Audience, Content, WHIN AI copilot) in English, Arabic and Hindi live in `apps/api/eval/golden/`. `pnpm test` runs them with the test provider scripted to the right answers and fails when a check or a threshold breaks. `eval:live` runs the same cases against the real model and writes a report. No GitHub: "CI" is `pnpm test` on this Mac._

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | In Terminal in `whin-mkt`: `pnpm test`. | Ends with "✓ All tests passed."; the API part lists `eval/eval.test.ts` with 5 tests passed. | | |
| 7.2 | Open `docs/reviews/ai-eval-2026-12-01-fake.md`. | Result **Passed**; tables for the audience, content and copilot agents; *checks* 16 / 16, 100 %. | | |
| 7.3 | Open `apps/api/eval/golden/content.json` and change one `"flags": []` (e.g. of `chk-en-clean`) to `"flags": ["banned_word"]`, then `pnpm test api`. | The API tests fail on "every agent passes every threshold" naming `chk-en-clean`. Undo the change; `pnpm test api` passes again. | | |
| 7.4 | `pnpm --filter @whin-mkt/api eval:live` (no `--yes`). | Prints the provider and model (e.g. cerebras, gpt-oss-120b), "28 model cases" and an estimated cost in USD, then "Not run … run again with --yes". No AI is called. | | |
| 7.5 | **(real AI)** Make sure `.env` has `AI_PROVIDER=cerebras`, its key, and `AI_RESIDENCY_DEV_ALLOW=on`, the app's database is seeded (`pnpm db:reset` once), then run `pnpm --filter @whin-mkt/api eval:live --yes`. | Takes a few minutes. Prints each property's score (e.g. `audience.validRules: 11/11 (threshold 90 %)`), the real cost, and "report: …/docs/reviews/ai-eval-<today>-cerebras.md". | | |
| 7.6 | **(real AI)** Open that report. | Provider cerebras and the model; a table per agent with score and threshold; a **Failures** table naming each failed case, its language and why (e.g. "contains best"). | | |
| 7.7 | **(real AI)** If the result is **Failed**: note which agent and property fell below the threshold. | The run exits with an error ("an agent scored below its threshold"); nothing in the app changed. Tell the developer the report's name. | | |
| 7.8 | To try one agent only: `pnpm --filter @whin-mkt/api eval:live --agents content --yes`. **(real AI)** | Only the content cases run (8 model cases, 16 checks); cheaper. | | |
| 7.9 | As Priya open **Settings → AI & agents**. | This month's usage card does **not** include the evaluation's calls (they are tagged "eval"); the copilot panel history has no eval conversations. | | |

## M02 system test fixes

_Fixes from `docs/reviews/M02-system-test/report.md` and the first live evaluation. **Budget note (CW-8):** `eval:live` runs as the sample Owner of Lotus Retail, so its calls count against **Lotus Retail's monthly AI budget** (about USD 0.06 a full run on Cerebras). Its runs and calls are tagged purpose "eval" and are left out of the usage card; it also clears the AI per-person limits (identity.rate_limits keys `ai:…`) of the development database before each case. Raise the budget in Settings → AI & agents if a run is refused with "AI budget used up"._

| # | Do this | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| S.1 | As Priya (Owner) ask the copilot "Who is our best customer?". Then sign in as the Marketer and open **Settings → AI & agents → Recent runs**. | The Marketer does not see Priya's copilot run (opening its address shows "Not found"). Priya still sees it. | | |
| S.2 | As the Agency user open **Recent runs**. | Only the Agency user's own runs are listed. | | |
| S.3 | As Priya open her copilot run's details. | Emails and phone numbers in the stored answer show masked (e.g. `p***@example.com`, `***67`). | | |
| S.4 | As Priya switch the **Audience agent** off. As the Marketer open a contact and press the AI tag chip, then try **Describe your audience** in a new segment. | Both say the agent is switched off; no AI call is made. Switch it back on. | | |
| S.5 | Switch the **Content agent** off; as the Marketer press **Preview** in Settings → Brand voice. | "This agent is switched off." Switch it back on. | | |
| S.6 | As the Marketer press **Describe your audience** eleven times within a minute. | The eleventh says you used this AI feature many times; after a minute it works again. | | |
| S.7 | Brand voice → Preview: text "تخفيضات كبيرة على المصابيح", Arabic, UAE, SMS, promotional. | The rewrite ends with the UAE opt-out line ("للإلغاء أرسل B إلى 7726") even if the AI left it out; then a note says it was added and the confidence is at most 0.60. | | |
| S.8 | Ask the copilot "Can I send a promotional SMS in India at 10 pm?". | The answer has a **Check this message in Country packs** button that opens Country packs with India and SMS filled in. | | |
| S.9 | Ask the copilot "How many customers can I email?". | A short answer with a number (no "step limit" error). | | |
| S.10 | With the screen in English, describe an audience "Hindi speakers we may message on WhatsApp". | The explanation is in English (if the AI answers in Hindi, the app shows its own plain-English description of the rules instead). | | |
| S.11 | Ask the copilot a question with a phone number written in Arabic digits ("٠٥٠١٢٣٤٥٦٧") or as "00971 50 123 4567", then open the run. | The run log shows the number masked (`***67`); the AI never saw it (placeholders). | | |
| S.12 | As Priya set the company's monthly AI budget very low (Settings → AI & agents → 0.01) and use the tag chip. | "AI budget used up": a call whose estimated cost would pass the budget is refused before it is made. Restore the budget. | | |


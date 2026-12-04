# M12 · Social media — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

Wave 1 covers M12-01 (connect social accounts) and M12-02 (the post scheduler). Wave 2 adds M12-03 (the unified social inbox) and M12-04 (basic listening). Everything is in the **Social** app (Menu → Channels → Social). **No real social network is ever contacted**: each network's sign-in page is a test page of this app that says so, and "published" posts get a pretend address ending in `.mock.example`.

## Before you start

You test the main copy of WHIN-MKT on this Mac: the app at http://localhost:3200. A review copy uses its own ports: **copy B** is http://localhost:3220 (API :4220, folder `whin-mkt-b`) and **copy C** is http://localhost:3230 (API :4230, folder `whin-mkt-c`). Replace 3200 with the copy's port everywhere below.

1. **Docker Desktop** is running. In **Terminal**: `cd ~/Projects/whinora-marketing/whin-mkt` (or the review copy's folder), then `pnpm install`, `pnpm db:reset` and `pnpm start:all`.
2. **Test mailbox (Mailpit):** http://localhost:8026. It holds the sign-in codes.
3. **Signing in.** The password is `Whin-Mkt-Local-2026`. The 6-digit code is in Mailpit.

   | Name used in the steps | Sign in with | Role |
   | --- | --- | --- |
   | Priya Sharma | `owner@lotusretail.test` | Owner, Lotus Retail (India) |
   | Kavya Nair | `manager@lotusretail.test` | Marketing manager, Lotus Retail |
   | Arjun Mehta | `marketer@lotusretail.test` | Marketer, Lotus Retail |
   | Rohan Gupta | `viewer@lotusretail.test` | Viewer, Lotus Retail |
   | Sam | `agency@example.test` | Agency (Lotus Home only) |
   | Layla Haddad | `owner@desertbloom.test` | Owner, Desert Bloom (UAE) |

4. Sample data (from `pnpm db:reset`; dates are counted from today):
   - **Lotus Home accounts:** Instagram `@lotushome` (Connected; only **Arjun Mehta and Kavya Nair** may post to it), Facebook `lotushome` (**Access ends soon**: in 5 days, with an Inbox notice), X `@lotushome` (renews by itself) and LinkedIn `lotushome` (**Needs reconnect**: access ended 2 days ago, with an Inbox notice).
   - **Lotus Home posts** on the **Diwali offer** campaign: "Diwali lights reel" (**Published** 2 days ago on Instagram and Facebook), "Year-end sale carousel" (**Scheduled** in 4 days on Instagram, Facebook and X), "Designer spotlight" (**Awaiting approval**, sent by Arjun, request in the Inbox), "Diwali gift guide" (**Draft** with a link), "Diwali store hours" (**Failed** on LinkedIn because access ended; published on Facebook; Inbox notice). Six older Instagram posts with reach and engagement (seven with the Diwali lights reel) feed the best-time suggestion.
   - **Desert Bloom:** one Arabic Instagram account `@desertbloom.ae` (ديزرت بلوم) and an Arabic draft on the Ramadan campaign.
5. **Social inbox and listening samples (wave 2):**
   - **Lotus Home inbox:** an Instagram comment that loves the lamps (Anjali Verma); a Facebook comment about a late order (**negative**, **assigned to Arjun Mehta**, tag `delivery`); an Instagram comment that tries to give the AI instructions (**Looks like instructions**); an Instagram DM from **Priti Desai** about the teak sofa (2 hours ago, **already made into a lead** "Teak sofa set for Diwali (Instagram)"); a Facebook DM about a damaged cushion cover (3 days ago: its **answer window has closed**); an X mention complaining that @lotushome has not answered (**negative**); a Hindi X mention, closed, with our Hindi answer sent.
   - **Lotus Home listening:** keywords **Lotus Home** and **Diwali sale** with about a week of mentions, and a recent burst of negative mentions on **Diwali sale** with a **spike alert** (also in the Inbox).
   - **Desert Bloom:** an Arabic comment, an Arabic DM (broken product) and an Arabic mention; keyword **ديزرت بلوم**.
6. Posts are published by the API about every 15 seconds when their time comes, after approval. The token check runs about every 10 minutes.

---

## M12-01 · Connect social accounts

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | As Priya, open **Social** and the tab **Accounts**. | Four Lotus Home accounts with their network, brand, language, access ("Ends …" or "Renews by itself") and status: Instagram **Connected**, Facebook **Access ends soon**, X **Connected**, LinkedIn **Needs reconnect**. The card **Accounts needing attention** at the top shows **2**. | | |
| 1.2 | Open the **Inbox**. | A notice that Facebook access for Lotus Home ends soon and one that LinkedIn needs reconnecting (both from the Social & inbox agent). | | |
| 1.3 | Back in Social → Accounts, press **Connect account**. Choose brand **Lotus Home**, network **YouTube**. | The window lists the permissions WHIN-MKT will ask for (`youtube.upload`, `youtube.readonly`) and says no real network is contacted. | | |
| 1.4 | Press **Continue to the network**. | A page "YouTube (test)" with a dashed note "Test page … Nothing is sent to a real network", the permissions, and two sample accounts. | | |
| 1.5 | Pick the first account and press **Allow**. | You come back to Social → Accounts; "Account connected"; the new YouTube account opens in a side panel: **Connected**, "Renews by itself", "Test connection (no real network)", connected by Priya today. No password or token is shown anywhere. | | |
| 1.6 | Press **Connect account** again, same brand, **YouTube**, Continue, pick the **same** account, Allow. | Refused: this account is already connected. | | |
| 1.7 | Connect **Facebook** for Lotus Home but press **Deny** on the test page. | "The account was not connected" with the reason (the network was not allowed); nothing new in the list. | | |
| 1.8 | Open **LinkedIn** (Needs reconnect). Read the panel; press **Reconnect**, then **Allow** on the test page. | The panel said access ended. After Allow the account is **Connected** again with a new end date; in the Inbox the LinkedIn notice is gone (withdrawn). | | |
| 1.9 | Open **Instagram @lotushome**. | "Who may post": **Only the people chosen here**, with Arjun Mehta and Kavya Nair ticked. Untick Kavya, **Save**: "Saved who may post". | | |
| 1.10 | Open the YouTube account from 1.5, press **Disconnect**, confirm. | It leaves the list. **Settings → Audit log**, record type **Social account**: entries for connect, reconnect, posters changed and disconnect (no tokens in the details). | | |
| 1.11 | Sign in as **Rohan** (Viewer), open Social → Accounts. | The accounts are listed; no **Connect account**; opening one shows its facts without Save, Reconnect or Disconnect. | | |
| 1.12 | Sign in as **Sam** (Agency), Social → Accounts. | Only Lotus Home accounts. | | |
| 1.13 | Sign in as **Layla**, switch the language to **العربية**, open Social → الحسابات. | The page is right to left; one account **ديزرت بلوم · @desertbloom.ae**, language العربية. | | |

## M12-02 · Post scheduler

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | As **Arjun**, open **Social** (tab **Posts**). | KPI cards (Scheduled 1, Awaiting approval 1, Published 7, Failed 1) and the list of posts with networks, campaign **Diwali offer**, time and status. Filters by status and network work. | | |
| 2.2 | Press **New post**. Name `Weekend lamps`, campaign **Diwali offer**. In **Accounts** tick **X · @lotushome** and **Instagram · @lotushome**. | LinkedIn is shown with "(Needs reconnect)" until reconnected (1.8). The preview on the right shows each account's post. **Best time to post** shows Instagram "From this brand's 7 posts in the last 90 days" and X "Usual times in IN". | | |
| 2.3 | Type a long text (paste a paragraph of about 300 characters) and the link `https://www.lotus-home.example/lamps`. | Under the text: "X: … of 280 characters" in red once it is over 280 (X counts the link as 23 characters, whatever its length), "Instagram: … of 2200". | | |
| 2.4 | Open the tab **X · @lotushome**, tick **Write a different text for this network** and shorten it to `Weekend lamps sale {link}`. | "42 of 280 characters"; the X preview shows the short text with the link in place of {link}; the rule line "X: 280 characters (every link counts as 23) …". | | |
| 2.5 | Back on **Every network**, tick the photo **Diwali hero banner**. Under Best time press **Use …** for Instagram. | Date and time are filled in (company time zone, Asia/Kolkata). | | |
| 2.6 | Press **Send for approval**. | "Sent for approval"; the post is **Awaiting approval** and read-only, with a link "Open the request". Each network shows its short link (`/l/…`). Instagram warns that links in the text cannot be clicked. | | |
| 2.7 | Open **Website → Links**. | Two new short links "Weekend lamps · instagram" and "Weekend lamps · x" with `utm_medium=social`, on the Diwali offer campaign. | | |
| 2.8 | Still as Arjun, open the request in the **Inbox**. | Arjun cannot approve his own post. | | |
| 2.9 | Sign in as **Kavya**, open the Inbox request and **Reject** it with the reason `Use the new lamp photo`. | Arjun's post is **Rejected** and shows "Kavya Nair sent it back: Use the new lamp photo"; Arjun can change it and send it again. | | |
| 2.10 | As Arjun, send it again; as Kavya, **Approve**. | The post is **Scheduled**. If you change a scheduled post and save, it becomes a **Draft** again (needs a new approval). | | |
| 2.11 | Make a new post to **X** only with the time **in 2 minutes**, send for approval; as Kavya approve; wait 2–3 minutes and reload the post. | **Published**; X shows "Post on the network" `https://x.mock.example/lotushome/status/…`, reach and interactions. | | |
| 2.12 | Make a post to X with `#mockfail` in its text, time in 2 minutes, approve, wait. | X shows **Waiting** with "Tries" and "Next try" (after 1, 5 and 15 minutes). After the last try (about 22 minutes) the post is **Failed** and an Inbox notice names it. Edit is not possible; **Try again** is. | | |
| 2.13 | Open **Diwali store hours** (Failed). | Facebook **Published**, LinkedIn **Failed**: "Access to the account ended: reconnect it, then press Try again". After reconnecting LinkedIn (1.8) press **Try again**: the post is **Scheduled** again and LinkedIn is published within a minute; Facebook is not posted twice. | | |
| 2.14 | Write a post whose text contains a word your brand voice bans (Content → Brand voice), send it. | Refused: the brand rules check names the word, under each network. | | |
| 2.15 | Make a post with a time in the past and send it. | Refused: "the time has passed". | | |
| 2.16 | Open **Campaigns → Marketing calendar** for this month. | Social posts appear at their time (pink), e.g. "Year-end sale carousel". Opening one shows networks, status, time, a link to the **Diwali offer** campaign and **Open the post**. Choosing channel "Email" hides them. | | |
| 2.17 | Open **Content → Asset library**, the photo **Diwali hero banner**. | "Used in" lists the social posts that use it. | | |
| 2.18 | As **Priya** (Owner), open **Diwali gift guide**. | Read-only, with the note that it goes to an account she may not post to (Instagram is limited to Arjun and Kavya). | | |
| 2.19 | As **Rohan** (Viewer), open Social. | Posts are listed; no **New post**; a post opens read-only. | | |
| 2.20 | As **Layla** in **العربية**, press **منشور جديد**, tick **إنستغرام · @desertbloom.ae** and type Arabic text. | The page is right to left; the preview for the Arabic account runs right to left; the best time for Instagram uses the UAE times. | | |
| 2.21 | **Settings → Audit log**, record type **Social post**. | Entries for create, update, submit, approve/reject, publish, cancel, retry and delete. | | |

## M12-03 · Unified social inbox

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | As **Kavya**, open **Social** and the tab **Inbox**. | Comments, direct messages and mentions of all Lotus Home accounts in one list, newest first, with network, type, sentiment (**Positive / Neutral / Negative**), assigned person, tags and time. Open items only by default; "New" marks unread ones; Priti's DM shows **Lead**. | | |
| 3.2 | Press **Negative (…)**, then use the filters **Type**, **Network**, **Status** and **Tag** `delivery`. | Only negative items (the late order and the X complaint); each filter narrows the list; Status **Closed** shows the Hindi mention. | | |
| 3.3 | Choose the view **Assigned to me**, then **Unassigned**. | Kavya has none; Unassigned lists all but the late-order comment. | | |
| 3.4 | Open the comment that **looks like instructions**. | A warning that the message reads like instructions. Press **Suggest an answer**: a suggestion with the AI chip whose reasons say the message looks like instructions (confidence not high); the suggestion does **not** follow the instructions in the comment. Nothing is sent. | | |
| 3.5 | Open the **late order** comment (Facebook). Press **Suggest an answer**, then **Use this text**, change a word and press **Post answer**. | The draft appears only in the chip until you press Use this text; after posting: "Answer sent", the thread shows your answer **Sent**, marked "AI draft, edited and sent by a person". | | |
| 3.6 | On the same item, set **Assigned to** to **Arjun Mehta**, change tags to `delivery, refund`, **Save tags**, then **Close**. | Each step says saved; the item is **Closed** and leaves the open list; the tag filter now offers `refund`. **Reopen** brings it back. | | |
| 3.7 | Open the Facebook **cushion** DM (3 days old). | "The answer window has closed": Facebook allows answers only within 24 hours of the person's last message. The answer box is not shown and Send is not possible. | | |
| 3.8 | As **Kavya**, open **Priti Desai's** Instagram DM. | "Answer window: … left". The Lead card shows **Teak sofa set for Diwali (Instagram)** in the built-in pipeline; opening it shows the lead with source **Social inbox** and no email or phone. | | |
| 3.9 | Open the **X complaint** mention, press **Create lead**. | The form says creating a lead does **not** give consent to message the person. Press **Create lead**: "Lead created in the pipeline" (or "in WHIN-CRM" if CRM is linked under Settings → Integrations). Creating a second lead for it is refused. | | |
| 3.10 | As **Priya** (Owner), open an Instagram item. | She can read it, but the answer box says she may not post on this account (Instagram @lotushome is limited to Arjun and Kavya). | | |
| 3.11 | As **Priya**, in the Inbox tab use **Simulate incoming** (account **X · @lotushome**, type **Mention**). | "A sample message arrived" and the new mention appears at the top (sent through the signed test webhook). This box is only on this computer, never in production. | | |
| 3.12 | As **Arjun**, answer an X item with a text over 280 characters. | The counter turns red and Post answer is disabled. Answer with `#mockfail` in the text: the answer shows **Queued** with "Next try"; after about 6 minutes it is **Failed** ("The network had a temporary problem"). | | |
| 3.13 | As **Rohan** (Viewer), open the Inbox. | Comments and mentions are readable; DMs show "Hidden person" and "Direct message (you cannot see contact details)". Opening an item: no answer box, no Suggest, no assign, tags or Create lead. | | |
| 3.14 | As **Sam** (Agency), open the Inbox. | Only Lotus Home items. | | |
| 3.15 | As **Layla** in **العربية**, open Social → **الوارد**. | Right to left; the three Arabic items (comment, DM about a broken product — **سلبي**, mention). Open the DM and press **اقترح رداً** with language العربية: an Arabic suggestion. | | |
| 3.16 | **Settings → Audit log**, record type **Social inbox item**. | Entries for receive, assign, tags, close, reply, draft and lead, without the message words. | | |

## M12-04 · Basic listening

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | As **Kavya**, open **Social** → **Listening**. | The rule in one line (at least 10 mentions or 5 negative, twice the usual of the last 7 days); cards with the last 7 days' positive, neutral and negative mentions and the number of spike alerts; **2 of 10 keywords**: Lotus Home and Diwali sale with today / 7 days / negative figures. | | |
| 4.2 | Look at **Spike alerts**. | **More negative** · Diwali sale with the count in 24 hours and the usual number (seeded); within a minute of the API starting, the first listening run usually adds **More mentions** · Diwali sale too. The Inbox has the same notices from the Social & inbox agent. | | |
| 4.3 | Scroll to **Mentions**. Filter by keyword **Diwali sale**, sentiment **Negative**, network **X**. | Each filter narrows the list; each mention shows its text, author, network, sentiment, time and an **Open** link to a `.mock.example` address. | | |
| 4.4 | Add the keyword `teak sofa`. | "Keyword added"; **3 of 10 keywords**; mentions of the last 7 days appear for it. Adding `Teak Sofa` again is refused (already followed). | | |
| 4.5 | Add keywords until there are 10; try an 11th. | The Add button is disabled; the API refuses more than 10 per brand. A keyword of one letter or with `<` is refused. | | |
| 4.6 | As **Priya**, press **Simulate spike** on `teak sofa`. | "Spike alert raised" (or "no new alert" if one was already raised today); a new alert appears and an Inbox notice. Press it again: no second alert today for that keyword. | | |
| 4.7 | **Remove** `teak sofa`. | "Keyword removed"; it leaves the list. | | |
| 4.8 | Look at **Weekly summary**. | The summary of last Monday–Sunday for Lotus Home (mentions, change on the week before, positive and negative, top keywords), with the note that it is made every Monday at 09:00 company time and sent to the Inbox. If it says the first summary arrives on Monday, wait for the API's next listening run (up to 15 minutes) and reload. | | |
| 4.9 | As **Rohan** (Viewer), open Listening. | He reads keywords, alerts, the summary and mentions, but cannot add, remove or simulate (adding needs campaigns:edit, which Marketers and Managers have). | | |
| 4.10 | As **Layla** in **العربية**, open **الرصد**. | Right to left; the keyword **ديزرت بلوم** with Arabic mentions and their sentiment. | | |
| 4.11 | **Settings → Audit log**, record type **Listening keyword**. | Entries for keyword added and removed. | | |

## M12 fix round 1 (system test findings)

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| F.1 | As **Arjun**, open **Diwali store hours** (Failed; Facebook Published, LinkedIn Failed). | No **Delete** button (the post is live on Facebook). After reconnecting LinkedIn (1.8) press **Try again**: the post is **Scheduled**, Facebook stays **Published** with its address, and there is no **Edit** (a post live on a network cannot be changed: "already live on at least one network"). When LinkedIn goes out, Facebook is **not** posted again (Settings → Audit log shows one Facebook publish for the post). | | |
| F.2 | As **Arjun**, make a post to **Instagram @lotushome** with the time in 3 minutes and send it; as **Kavya** approve it. Then as **Priya** open Accounts → Instagram, set "Who may post" to **Kavya Nair** only, Save. Wait 3–4 minutes. | The Instagram version is **Failed** with "The person who sent it for approval may no longer post to this account…", and an Inbox notice "…Arjun Mehta, who sent it for approval, may no longer post to this account". As **Kavya**, **Try again**: it is published. Put Arjun back on the list afterwards. | | |
| F.3 | As **Arjun**, create a post to **X**. As **Kavya**, change its text and save. As **Arjun**, send it for approval. As **Kavya**, open the request and press **Approve**. | Refused: "You raised this request, so someone else must decide it" (Kavya changed the text). **Priya** can approve it. | | |
| F.4 | Connect **Facebook** for Lotus Home, press **Deny** on the test page, then press the browser's **Back** until the test page shows again and press **Allow**. | The second answer is refused (the connection link was used up by the refusal); start again with **Connect account**. | | |
| F.5 | In the composer for **X**, type 141 emoji (e.g. 😀) or Chinese characters; then a text with `www.lotus-home.example/a-very-long-path-for-the-offer`. | Over 280: each emoji or Chinese character counts 2 on X. The bare address counts 23, like a link. Facebook still counts each emoji as 1. | | |
| F.6 | **Simulate incoming** (as Priya) on **X · @lotushome**, type **Mention**, text `no complaints, great service`; again with `Not happy with the quality`; on **Instagram ديزرت بلوم** (as Layla) with `المنتج ليس جيد`. | Sentiment **Positive**, **Negative**, **Negative** in that order. | | |
| F.7 | New post → **Best time to post** for **Instagram** (Lotus Home). | No suggestion falls between 22:00 and 07:00 (the 02:49 "Diwali lights reel" no longer makes 02:00 a best time). | | |
| F.8 | As **Arjun**, open the **X complaint** mention, press **Create lead**. Then as **Priya**, Privacy → erase that contact. **Settings → Audit log**, record type **Contact**. | The contact's create entry says "Social contact" and has no handle (`@vikram_home`) or name. | | |
| F.9 | As **Arjun**, press **Suggest an answer** on an Instagram comment. Then as Priya remove Arjun from Instagram's posters and try again as Arjun. | The first time a suggestion appears and the audit log (record type **Social inbox item**) has a **AI draft made** entry without the words; the second time it is refused: he may not post on this account. Put Arjun back afterwards. | | |
| F.10 | As **Layla** in **العربية**, open New post and the Accounts tab at 390 px wide. | The handle reads **@desertbloom.ae** (the @ at the start), in the composer's account list, its tab and the account card. | | |
| F.11 | Look at the status chips: Posts list (**Draft**, **Awaiting approval**), a post's network **Waiting**, an inbox item **Open**. | Draft and Open are blue (info); Awaiting approval and Waiting are amber with a **clock** icon. | | |
| F.12 | Connect any account and come back. | One "Account connected" message (not two). | | |

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Social → Posts | | | | | | | | |
| Social → Accounts and the account panel | | | | | | | | |
| Connect window and the test consent page | | | | | | | | |
| New post (composer) and a published / failed post | | | | | | | | |
| Marketing calendar with social posts | | | | | | | | |
| Social → Inbox and one inbox item | | | | | | | | |
| Social → Listening | | | | | | | | |

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.

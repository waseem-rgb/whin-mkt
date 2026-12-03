# M12 · Social media — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail Pvt Ltd), UAE (Desert Bloom Trading LLC) |

Wave 1 covers M12-01 (connect social accounts) and M12-02 (the post scheduler). Everything is in the **Social** app (Menu → Channels → Social). **No real social network is ever contacted**: each network's sign-in page is a test page of this app that says so, and "published" posts get a pretend address ending in `.mock.example`.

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
5. Posts are published by the API about every 15 seconds when their time comes, after approval. The token check runs about every 10 minutes.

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

---

## Matrix checks (UI stories)

| Check | EN | AR | HI | Light | Dark | 1440 | 834 | 390 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Social → Posts | | | | | | | | |
| Social → Accounts and the account panel | | | | | | | | |
| Connect window and the test consent page | | | | | | | | |
| New post (composer) and a published / failed post | | | | | | | | |
| Marketing calendar with social posts | | | | | | | | |

## Sign-off

When every row is `Pass`, change the top line to `Result: Passed`.

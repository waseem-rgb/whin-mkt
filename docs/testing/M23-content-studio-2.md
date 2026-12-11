# M23 · AI Content Studio 2 — hand-testing guide

Result: Pending

| | |
| --- | --- |
| Tester | |
| Date | |
| Commit | `git rev-parse --short HEAD` |
| Browser / device | |
| Companies used | India (Lotus Retail), UAE (Desert Bloom) |

## Before you start

1. `pnpm start:all` and open http://localhost:3200 (web) — the API is on http://localhost:4200.
2. Sign in as the Lotus Retail marketer (`marketer@lotusretail.test`, password from `SEED_USER_PASSWORD` in `.env`, code from the test mailbox http://localhost:8026).
3. Local AI is the **fake provider** (`AI_PROVIDER=fake`): its drafts are fixed sample texts, so the words do not follow your brief — the checks, saving and permissions are what you test. Images, video and voice use the **practice** providers (made on this computer; nothing is sent anywhere, nothing is paid).
4. The Content Studio is under **Content → Studio** (the tab strip at the top of Content).

_Sections for M23-01 … M23-11 are added as each story is built._

---

## M23-01 · Ad copy, blogs, landing pages and video scripts

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 1.1 | Open **Content → Studio**. | The page explains that every draft is checked and nothing is sent or approved by the AI. The **Pieces** tab shows "No pieces yet" (or the list). | | |
| 1.2 | Press **Write with AI**. Choose brand Lotus Home, kind **Ad copy**, language English, goal "Bring back customers for the new season", then **Write draft**. | After a moment the new piece opens: status **Draft**, an **AI draft** chip, the language, "Version 1". The chip "Written by the Content agent" shows its confidence and **Why?** reasons. Fields: 3 headlines, primary text, description, call to action **Shop now**. **Checks** says **Passed**. | | |
| 1.3 | Repeat 1.2 with **Blog post**, **Landing page** and **Video script**. | Blog: title, meta description, 4 sections. Landing page: headline, sub-headline, 3 sections, button text, SEO title and description. Video: title, length 15 s and 3 scenes (what we see, voice-over, on-screen text, 5 s each). | | |
| 1.4 | Repeat 1.2 with language **العربية** and then **हिन्दी**. | The texts are in Arabic (fields right to left) and Hindi. The rest of the screen stays in your own app language. | | |
| 1.5 | In an English ad copy change the description to "The best linen, guaranteed" and press **Save**. | "Saved as a new version." Version 2. **Checks** says **Needs fixing**: "Makes a claim the brand has not proven: best" and "…guaranteed". | | |
| 1.6 | Press **Mark ready**. | Refused: "This piece still has problems that must be fixed…". | | |
| 1.7 | Put the description back to something plain, **Save**, then **Mark ready**. | Version 3, status **Ready**. **Versions** lists 3 (version 1 by the Content agent). | | |
| 1.8 | Press **Keep draft** on the AI chip. | "Draft kept." The chip disappears; the **AI draft** marker stays. | | |
| 1.9 | Write another ad copy and press **Dismiss** on its chip. | "Draft dismissed and archived." Status **Archived**; **Restore** brings it back as a Draft. | | |
| 1.10 | Write with goal "zz7-always-bad season". | Nothing is saved; the sheet says "No draft was saved…" and lists "Makes a claim the brand has not proven: guaranteed". | | |
| 1.11 | As the owner open **Settings → AI & agents** and switch the Content agent off; as the marketer try **Write draft**. | Refused with the agent-off message. Switch it back on. | | |
| 1.12 | Open **Settings → Audit log** (as the owner). | Entries for the studio pieces: created (by the Content agent for the marketer), updated, accepted, archived, restored. | | |
| 1.13 | Sign in as the Lotus **viewer**. | The Studio list is readable; there is no **Write with AI** button; a piece's fields are read only. | | |
| 1.14 | Sign in as the agency user (`agency@example.test`, choose Lotus Retail). | Only the Lotus Home brand can be chosen and only Lotus Home pieces are listed. | | |
| 1.15 | Sign in as the Desert Bloom owner. | None of Lotus's pieces is listed. | | |
| 1.16 | Switch the app to Arabic and to a phone width (390 px), light and dark. | The Studio reads right to left; the list becomes cards; nothing overlaps. | | |

## M23-02 · Product descriptions from the catalogue

Before: as the owner open **Settings → Brand voice**, Lotus Home, and upload a product list (CSV) with at least these rows — `name,description,price,currency,category` / `Linen cushion 45 cm,Sage green pure linen,1299,INR,Cushions` / `Cotton throw,Soft cotton throw,,,Throws` / `zz7-invent lamp,A table lamp,2499,INR,Lighting`.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 2.1 | As the marketer open **Content → Studio → Products**. | The three products are listed with **Product list** as the source, their category and price (the throw says "No price"). A note says "No store connected." with a **Connect a store** link. | | |
| 2.2 | Tick all three products. Leave all four parts ticked, language English. Press **Write descriptions**. | "2 of 3 descriptions written." **This batch** lists the cushion and the throw as **Written** with **Open**, and the lamp as **Not written**: "States a number that is not in the product's facts: 999". | | |
| 2.3 | **Open** the cushion. | A Draft **Product description** with SEO title, short, long and bullet points, the AI chip, and **Written for the product: Linen cushion 45 cm**, source **Product list**. No price or number appears that is not in its facts. | | |
| 2.4 | In the short description add "Now 30% off" and **Save**. | Saved as a new version; **Checks** says **Needs fixing**: "States a number that is not in the product's facts: 30". **Mark ready** is refused until it is removed. | | |
| 2.5 | Back on **Products**, untick **SEO title** and **Long description**, tick only the cushion, **Write descriptions**. | Written again; opening it shows version 3 made by the AI and only the short description and bullet points. | | |
| 2.6 | Press **Export CSV**. | A file `product-descriptions-<date>.csv` downloads with the columns product, source, language, SEO title, short, long, bullets. Open it in a spreadsheet: no cell runs as a formula. | | |
| 2.7 | As the owner open **Settings → Connectors**, connect **Shopify** (practice mode) and run a sync so orders arrive. Back on **Products**. | The note is gone; products from the store's orders appear with the source **Shopify** and their order count, and no price. | | |
| 2.8 | Tick more than 20 products. | "Choose at most 20 products in one batch." and **Write descriptions** is off. | | |
| 2.9 | As the owner open **Settings → AI & agents → Content agent → Runs**. | The batch is one saved action (studio.savePieces) whatever the number of products. | | |
| 2.10 | Sign in as the Lotus **viewer**. | The products are listed but nothing can be ticked or written. | | |
| 2.11 | Switch to Hindi and Arabic, phone width. | Labels translated; the table becomes cards; prices keep their currency. | | |

## M23-03 · Images: generate, edit, resize to every ad format, brand checker

Before: as the owner open **Settings → Brand kit**, Lotus Home, and set a logo and brand colours (any picture from the library). The server uses practice images (`MEDIA_IMAGE_PROVIDER=practice`, the default on this computer).

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 3.1 | As the marketer open **Content → Studio → Images**. | A note says "Practice images: drawn on this server, no account and no real AI." "No images yet" (or the list). | | |
| 3.2 | Press **Generate image**: prompt "A linen cushion on a sofa", style Photo, shape Square, text "New season", position Bottom, logo Bottom start. Press **Generate image**. | The image page opens: a 1080 × 1080 picture in the brand colours with the text, the logo and a dark **AI-generated** mark in the bottom corner. Chips: **AI-generated** and **Pass** or **Warn**. | | |
| 3.3 | Press **Download** on the original. | A PNG downloads (it is not shown in the browser tab); the AI mark is in the file. | | |
| 3.4 | Generate another with text "The best cushion, guaranteed". | **Brand check: Blocked** — "The text makes a claim the brand has not proven: best/guaranteed". There is no **Save to library** button. | | |
| 3.5 | Generate one with text "Soft linen" and set the text colour very close to the picture (or use the edit in 3.6 with a pale background). | When the text is hard to read: "The text is hard to read on the picture (contrast …:1, needs 4.5:1)" and **Blocked**. | | |
| 3.6 | On the first image press **Edit**: crop to Story 9:16, brightness 1.2, press **Make the new image**. | A new image opens (1080 × 1920) with "Made from another image"; the first one is unchanged. | | |
| 3.7 | **Edit** again with the AI edit "make the sofa green". | A new image with the AI mark; Settings → AI & agents → usage shows one more media charge. | | |
| 3.8 | Press **Resize to every ad format**. | "All 12 ad formats are ready." **Files** lists Meta feed square 1080 × 1080, Meta feed portrait 1080 × 1350, Story and reel 1080 × 1920, 300 × 250, 336 × 280, 728 × 90, 300 × 600, 320 × 50, 160 × 600, Landscape 1200 × 628, YouTube thumbnail 1280 × 720, LinkedIn 1200 × 627. Each downloads at exactly that size with the AI mark. | | |
| 3.9 | Press **Save to library**. | "Saved to the asset library, tagged ai-generated." **Content → Assets** shows it with the tag; the button is gone. | | |
| 3.10 | On **Images** press **Edit a library image**, choose a photo you uploaded, **Open for editing**, then crop it. | Your picture opens with **no** AI label; the cropped copy has no AI mark. | | |
| 3.11 | As the owner set the monthly AI budget to 0.01 in **Settings → AI & agents** once something has been spent; as the marketer generate. | Refused: the AI budget is used up. Put the budget back. | | |
| 3.12 | As the owner switch the Content agent off; as the marketer generate. | Refused with the agent-off message. Switch it back on. | | |
| 3.13 | Sign in as the viewer. | Images are listed and open; there is no **Generate image**, **Edit** or **Save to library**. | | |
| 3.14 | Sign in as the Desert Bloom owner and open an image link of Lotus. | Not found. | | |
| 3.15 | Arabic, phone width, dark mode. | The page reads right to left; previews fit the screen; nothing overlaps. | | |

## M23-04 · Short videos: reels, UGC-style ads and animated banners

Before: Lotus Home has a brand kit with a logo (as in M23-03). The server uses practice videos (`MEDIA_VIDEO_PROVIDER=practice`, the default on this computer). The background jobs must be running (`pnpm start:all` runs them). In **Pieces**, write one **Video script** for Lotus (any topic) and mark it ready.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 4.1 | As the marketer open **Content → Studio → Videos**. | A note says "Practice videos: drawn on this server as short animations, no account and no real AI." "No videos yet" (or the list). | | |
| 4.2 | Press **Make video**: format **Reel 9:16**, start from **A video script piece**, choose your script, keep **Show the logo** ticked, press **Make video**. | "Video queued…" and the video page opens with **Queued** or **In progress** and "The video is being made. This page updates by itself." | | |
| 4.3 | Wait (up to about a minute). | Without reloading, the page shows a moving picture in the brand colours: each scene's text, the spoken line as a caption at the bottom, the logo on the first and last scene and the **AI-generated** mark on every frame. **Scenes and captions** lists each scene with its seconds. Chips **AI-generated** and a brand check. | | |
| 4.4 | Back on **Videos**. | The video is listed as **Ready** with its format, length in seconds and **AI-generated**. | | |
| 4.5 | **Make video** with format **Animated banner 300 × 250**, start from **A few lines**: "Diwali sale" / "Shop now", 3 seconds per scene. | A small 300 × 250 animation (no sound) with both lines. | | |
| 4.6 | Make a banner with 6 lines and 5 seconds per scene. | Refused: the video is too long for the format (30 s, at most 15 s). Nothing is charged. | | |
| 4.7 | **Make video** with format **UGC-style ad 9:16**, a few lines, and leave **Photo** empty (or have no studio images). | "Photo for a UGC-style ad" is marked as required. Choose an image made in M23-03: the video uses that picture behind the text. | | |
| 4.8 | Make a video with the line "The best cushion, guaranteed". | The video is made but the brand check says **Blocked** with "makes a claim the brand has not proven"; there is no **Save to library**. | | |
| 4.9 | On a ready, passing video press **Save to library**. | Saved, tagged ai-generated; it appears in **Content → Assets**. | | |
| 4.10 | As the owner open **Settings → AI & agents** usage. | Each video is one media charge at its practice price; nothing for a refused one. | | |
| 4.11 | As the owner switch the Content agent off; as the marketer press **Make video**. | Refused with the agent-off message. Switch it back on. | | |
| 4.12 | Sign in as the viewer. | Videos are listed and play; there is no **Make video**. | | |
| 4.13 | Arabic and Hindi, phone width, dark mode. | Labels translated; the list becomes cards; the video fits the screen. | | |

## M23-05 · Voice-overs in many languages

Before: the server uses practice voices (`MEDIA_VOICE_PROVIDER=practice`, the default on this computer). Have the video script piece from M23-04.

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 5.1 | As the marketer open **Content → Studio → Voice-overs**. | A note says "Practice voices: soft tones made on this server, no account and no real AI voice." "No voice-overs yet" (or the list). | | |
| 5.2 | Press **Make voice-over**, start from **A video script piece**, choose your script, voice **Practice female · Female**, speed **Normal**, press **Make voice-over**. | "Voice-over ready." The page opens with "AI voice: this is a synthetic voice, not a real person.", an audio player, and the **Transcript** (the script's voice-over lines). Press play: you hear soft tones about as long as reading the text aloud. | | |
| 5.3 | Look at the **Voice** list. | Only ready-made voices are offered; the help says copying a real person's voice is not offered. There is nowhere to upload a voice sample. | | |
| 5.4 | Make one from **My own text**: language **हिन्दी**, text "नया मौसम आ गया है।", speed **Slow**. | Made; the list shows the language as हिन्दी. A longer text gives a longer voice-over. | | |
| 5.5 | Make one with language **हिन्दी** and English text "New season". | Refused: "The text is not written in the chosen language's script." Nothing is charged. | | |
| 5.6 | Make one with the text "The best linen, guaranteed." | Refused: the text breaks the brand rules. Nothing is charged. | | |
| 5.7 | Paste more than 3,000 characters. | The counter passes 3000 and the text is refused as too long. | | |
| 5.8 | On a voice-over press **Download** on the original. | A WAV file downloads (not played in the browser tab). There is no **Save to library**. | | |
| 5.9 | As the owner open **Settings → AI & agents** usage. | One media charge per voice-over (a price per character); nothing for the refused ones. **Settings → Audit log** lists each voice-over with its language, voice and character count. | | |
| 5.10 | Sign in as the viewer. | Voice-overs are listed and play; there is no **Make voice-over**. | | |
| 5.11 | Sign in as the Desert Bloom owner and open a Lotus voice-over link. | Not found. | | |
| 5.12 | Arabic, phone width, dark mode. | The page reads right to left; the Arabic transcript reads right to left; the player fits the screen. | | |

## M23-06 · Channel variants from one master message

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 6.1 | As the marketer open **Content → Studio → Channel variants**. | "No variant sets yet" (or the list) and **Make variants**. | | |
| 6.2 | **Make variants**: start from **A master message**, brand Lotus Home, text "Our new linen range is here: 20% off with code LINEN20 this week only.", language English, tick all six channels, name "Linen week", press **Make variants**. | A message says how many channels were drafted. The set opens: the master, "Facts to keep: 20, LINEN20", and one line per channel with **Draft** and **Open template**. | | |
| 6.3 | Look at each channel line. | A channel whose draft lost the 20 % or the code shows ""LINEN20" from the master is missing or changed here. Check the offer." Channels that kept them show no warning. | | |
| 6.4 | **Open template** on WhatsApp, then SMS. | WhatsApp has a **Stop offers** button; SMS has the country's opt-out line and its parts count; both are **Draft** with the AI chip. Nothing was submitted or approved. | | |
| 6.5 | Submit the SMS template for approval (as in M05-04), then come back and open the set again. | SMS now shows **Awaiting approval**; the others stay **Draft**. | | |
| 6.6 | **Make variants** from **A studio piece** (a ready ad copy), channels SMS and Push. | The master is the piece's text (cut at 600 characters with a note when longer); both are drafted. | | |
| 6.7 | As the owner set the Content agent's daily actions to 1; as the marketer make variants for 3 channels. | Refused before anything is written: the daily action cap. Put it back. | | |
| 6.8 | As the owner open **Settings → Audit log**. | One "studio variant set" entry per set listing the channels drafted and not drafted, plus each template's own entry. | | |
| 6.9 | Sign in as the viewer. | The sets are listed and open; there is no **Make variants**. | | |
| 6.10 | Arabic, phone width. | The tab reads right to left; the channel chips wrap; the set opens full width. | | |

## M23-07 · More Indian languages with cultural adaptation

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 7.1 | As the marketer open **Content → Studio → Pieces → Write with AI** and open the **Language** list. | English, العربية, हिन्दी, தமிழ், తెలుగు, বাংলা, मराठी, ગુજરાતી, ಕನ್ನಡ, മലയാളം — each in its own name. The app's menus stay in your app language. | | |
| 7.2 | Write an **Ad copy** in **தமிழ்** (any brief). | A draft in Tamil script opens; the language chip says தமிழ்; **Checks** has no language problem. | | |
| 7.3 | Repeat for മലയാളം and मराठी. | Malayalam script, and Marathi in Devanagari. | | |
| 7.4 | In the Tamil piece replace a headline with English words ("Best price") and **Save**. | **Checks** says the text is not in the piece's language, and "Makes a claim the brand has not proven: best"; **Mark ready** is refused. Undo the change. | | |
| 7.5 | In a Gujarati piece add "Onam offer" to a headline and **Save**. | A warning: "Mentions a festival that does not belong to this language's region: onam". It can still be marked ready. In a Malayalam piece the same word gives no warning. | | |
| 7.6 | Open an English piece and press **Adapt to another language**, choose বাংলা. | A new Bengali piece opens: **Adapted from** links to the English one, and **Adaptation notes** list the greeting, festivals (Durga Puja, Poila Baisakh…), number and date style. The English piece is unchanged. | | |
| 7.7 | **Products**: write descriptions in ગુજરાતી. **Voice-overs**: make one in ಕನ್ನಡ with Kannada text. | Both work in those languages (the voice is practice tones). | | |
| 7.8 | With a screen reader (VoiceOver), read a Tamil piece's fields. | The fields are read in Tamil (each field carries the piece's language and direction). | | |
| 7.9 | Arabic app language, phone width. | The page is right to left; the Tamil piece's fields stay left to right. | | |

## M23-08 · Drafts inspired by our best-performing content

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 8.1 | On a new company with no sends, as the marketer open **Content → Studio → Best content**. | "No sends yet" with a short explanation; writing a piece still works and shows no **Inspired by**. | | |
| 8.2 | On the sample company open **Best content** and press **Refresh now**. | "The content memory is up to date." The list shows each sent email and broadcast with **Sent to**, **Click rate**, and **Best** on the top ones; sends to fewer than 50 people say **Too few people**. Ready pieces are listed without figures. | | |
| 8.3 | Read through the items listed. | Each shows the message's name, brand, channel and figures — never a customer's name, email or phone number (the memory keeps template text only). | | |
| 8.4 | **Pieces → Write with AI**, with key points matching one of the best emails (same words). | The new draft shows an **Inspired by** card naming that email, its channel, recipients and click rate (at most 3 examples). | | |
| 8.5 | On **Best content**, press **Leave out** on that email, then write the same brief again. | The item shows **Left out** and is no longer an example; **Refresh now** keeps it left out. Press **Bring back** to restore it. | | |
| 8.6 | **Channel variants** from a master message like a best email. | Each channel's draft shows its own **Inspired by** when that channel has a similar best performer. | | |
| 8.7 | As the owner open **Settings → Audit log**. | A "studio memory" entry for each leave-out / bring-back. | | |
| 8.8 | Sign in as the viewer. | **Best content** is visible; there is no **Refresh now** or **Leave out**. | | |
| 8.9 | Arabic, phone width, dark mode. | The tab reads right to left; the table scrolls or stacks to fit. | | |

## M23-09 · Predicted performance score before sending

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 9.1 | As the owner open **Content → Studio → Predicted clicks**. | One card each for Email, WhatsApp and SMS. A channel with too few sends says e.g. "Not enough sends to predict: 4 sends to 50 or more people; 30 are needed." | | |
| 9.2 | Press **Retrain**. | "The models were refitted." Each card's **Version** goes up by one. A ready model shows **Sends learned from**, **Newest sends used to check**, the average error of the model and of a plain guess, and **Better than a plain guess** or **No better than a plain guess**. | | |
| 9.3 | Under **Score a message before sending** choose Email, paste "Ready for the new season? Shop the range." and press **Predict clicks**. | A predicted click rate with "(likely between … and …)", "Better than N% of your past sends on this channel", and lists of **What raises it** / **What lowers it** in plain words. Where the model is weak a warning says to treat it as a rough hint. | | |
| 9.4 | Open an approved email template (**Content → Templates**) and press **Predict clicks** on the **Predicted clicks** card. | The saved template is scored. Change the text without saving: a note says the score uses the saved version. | | |
| 9.5 | Open a studio piece, choose **SMS** on its **Predicted clicks** card and predict. | If SMS has too few sends it says what is missing instead of a score. | | |
| 9.6 | As the owner open **Settings → Audit log**. | One "studio score model" entry per channel per fit, with its version and figures or the reason it refused. | | |
| 9.7 | Sign in as the marketer. | Scores can be predicted, but there is no **Retrain** button. | | |
| 9.8 | Arabic, phone width, dark mode. | The tab and cards read right to left; percentages show correctly; the channel cards stack. | | |

## M23-10 · Auto-accessibility: alt text, contrast, readability

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 10.1 | As the marketer open any studio piece. | An **Accessibility** card lists Easy to read, Capital letters, Emoji and Link and button text, each **Pass**, **Warn** or **Fail** with a short reason; the card's chip shows the worst. | | |
| 10.2 | Change a headline to "HUGE SALE TODAY ONLY" and add "click here" to the text; **Save**. | Capital letters **Fail** ("3 words are all in capitals…"); Link and button text **Warn** (""click here" does not say where it leads…"). | | |
| 10.3 | Paste a long, complicated sentence (30+ words) into the main text and **Save**. Press **Shorten sentences**. | Easy to read is **Warn** or **Fail** with the reading ease and the target. After Shorten, a message says the Content agent wrote a new version; the version number goes up and the AI chip asks to review it. | | |
| 10.4 | **Images**: generate an image with overlay text "New season". Open it. | An **Alt text** card shows an AI suggestion ("AI-generated image: … Text on it: "New season".") with **Accept**, **Change**, **Dismiss**; Alt text is **Warn** until reviewed. | | |
| 10.5 | Press **Accept**. Then press **Undo** in the message within 30 seconds. | Accepted, then back to the suggestion. After 30 seconds Undo is no longer possible. | | |
| 10.6 | Press **Change**. | One field per language (English, العربية, हिन्दी, and the content's language when it is another). Save: the card says "Written by a person"; the preview's alt text is yours (check with a screen reader). | | |
| 10.7 | **Dismiss** the alt text. | Alt text **Fail** with **Suggest alt text**; pressing it brings a new suggestion. | | |
| 10.8 | Edit an image and set the overlay colour very close to the background (e.g. pale grey on a light picture). | Text contrast **Fail** "The text contrast is 1.20:1; at least 4.5:1 is needed…" (your figure may differ). Press **Fix contrast**: a new image opens with readable text in a brand colour (or black/white) and contrast **Pass**; the original is unchanged. | | |
| 10.9 | **Videos**: make a video from a video script with spoken lines; when ready open it. | Captions **Warn** "Captions are drawn on the video; add a captions track…". Press **Add captions track**: Captions **Pass**; the files list has a captions (.vtt) file and the player offers captions. | | |
| 10.10 | As the owner open **Settings → Audit log**. | Entries for each alt text decision, undo and fix. | | |
| 10.11 | Sign in as the viewer. | The Accessibility card is visible but has no fix buttons; the alt text has no Accept/Change/Dismiss. | | |
| 10.12 | Arabic, phone width, dark mode. | The cards read right to left; the Arabic alt text field reads right to left; status chips show words, not colour alone. | | |

## M23-11 · One-click multi-channel campaign kit in under 60 seconds

| # | Steps | Expected result | Result | Notes |
| --- | --- | --- | --- | --- |
| 11.1 | As the marketer open **Content → Studio → Campaign kit** and press **Make campaign kit**. Brand Lotus Home, English, Goal "Launch the winter linen range", Offer "20% off this week", Key points "Soft washed linen / Warm winter colours / Free delivery over AED 200" (one per line). Press **Make campaign kit**. | "The campaign kit is being made." A panel opens listing Email, Landing page, WhatsApp, SMS, Push, Hero image, Carousel (4 cards) and Reel, each **Waiting** or **Making**, changing to **Ready** as they finish. | | |
| 11.2 | Wait until it finishes. | "8 of 8 ready" and "Made in N s" with N under 60. Each item shows **Brand check** and **Accessibility** chips; Email, WhatsApp and SMS show a predicted click rate or "No predicted clicks yet…". | | |
| 11.3 | **Open** the email, then the SMS. | Both are **Draft** templates with the AI chip; nothing was submitted, approved or sent. | | |
| 11.4 | **Open** the hero image. | Its files list has 10 ad sizes besides the original. The carousel shows its four captions; the reel opens as a ready video. | | |
| 11.5 | As the owner set the Content agent's daily actions to 2; as the marketer press **Make campaign kit** again. | Refused before anything starts: "The kit cannot start. What is short:" with the daily action cap line (and any other shortage). No new kit appears. Put the cap back. | | |
| 11.6 | (Developer) Stop the image provider (`MEDIA_IMAGE_PROVIDER=off`, restart the API) and make a kit. | Refused up front: "Image generation is off or not set up on this server." | | |
| 11.7 | If an item shows **Failed** or **Timed out**, press **Retry** on it. | The item goes back to **Waiting**/**Making** and then **Ready**; the attempt count goes up. | | |
| 11.8 | As the owner open **Settings → Audit log**. | A "studio kit" entry when it was made (with the estimate) and one when it finished (ready count), one per retry, plus each template's and image's own entries. | | |
| 11.9 | Sign in as the viewer. | Kits are listed and open; no **Make campaign kit** or **Retry**. | | |
| 11.10 | Arabic, phone width, dark mode. | The tab and panel read right to left; chips wrap; status chips show words, not colour alone. | | |

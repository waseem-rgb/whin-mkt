# M23 · AI Content Studio 2 — module review

Result: Pending

| | |
| --- | --- |
| Reviewer | |
| Started | 2026-12-11 |
| Commit | 24a19a8 |
| Hand-test guide | [docs/testing/M23-content-studio-2.md](../../docs/testing/M23-content-studio-2.md) |

## Stories in this module

| Story | Title | Status |
| --- | --- | --- |
| M23-01 | Ad copy, blogs, landing pages and video scripts | Done |
| M23-02 | Product descriptions from the catalogue | Done |
| M23-03 | Images: generate, edit, resize to every ad format, brand checker | Done |
| M23-04 | Short video: reels, UGC-style ads and animated banners | Done |
| M23-05 | Voice-overs in many languages | Done |
| M23-06 | Channel variants from one master message | Done |
| M23-07 | More Indian languages with cultural adaptation | Done |
| M23-08 | Drafts inspired by our best-performing content (retrieval) | Done |
| M23-09 | Predicted performance score before sending | Done |
| M23-10 | Auto-accessibility: alt text, contrast, readability | Done |
| M23-11 | One-click multi-channel campaign kit in under 60 seconds | Done |

Copied into `docs/reviews/<Mxx>-review.md` by `pnpm module review <Mxx>`. Tick each line; write anything that fails in the Issues table.

## A. Requirements
- [ ] Every story's acceptance criteria met (check one by one against `tracker/stories.json`)
- [ ] Functional requirements for the module in `docs/REQUIREMENTS.md` §6 covered
- [ ] Nothing built that was not asked for (or it is recorded as a change)

## B. Flow and usability
- [ ] A new user can complete the module's main task without help, in Guided mode
- [ ] Autopilot and Expert modes behave as described
- [ ] Empty, loading and error states present (handbook §9)
- [ ] One primary action per page; steppers ≤ 4 steps; sentence case; no internal codes on screen

## C. Design handbook
- [ ] Tokens only (no raw colours, sizes, spacing)
- [ ] Light and dark correct
- [ ] English, Arabic (mirrored) and Hindi correct
- [ ] 1440, 834 and 390 widths correct; touch targets ≥ 40/44 px
- [ ] Amounts show currency; India uses lakh/crore grouping

## D. Compliance and data
- [ ] Country-pack rules used (IN and AE both tested)
- [ ] Consent respected wherever contacts are messaged or exported
- [ ] Permissions enforced in the API; approval limits work
- [ ] Audit log entries for create/update/delete/send, including agent actions

## E. AI
- [ ] Every AI suggestion uses the AI chip (confidence, reasons, accept/change/dismiss, undo)
- [ ] Agents act only through tools; limits enforced
- [ ] Output checked in EN/AR/HI

## F. Quality
- [ ] `pnpm test` passes; new logic has unit tests
- [ ] No errors in the browser console or server log during the hand test
- [ ] Accessibility: keyboard only works; focus visible; labels on fields
- [ ] Performance targets for the module met

## G. Hand test
- [ ] Hand-test guide complete for every story and run on localhost with `Result: Passed`

## Issues

| # | Story | Severity (Blocker/Major/Minor) | Issue | Fixed in | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | M23-03 | Major | The AI mark can be removed (WD-323): from-asset ignores the ai-generated tag, so after a crop the image has ai=false, the burned-in mark is cut off and the library tag is lost. (studio-media.service.ts:431-451, :621) | | Open |
| 2 | M23-02/07 | Major | The facts rule is skipped (WD-321): adapt and Shorten call writeOne without fact checks, and adapt drops source.facts. Probe: an HI adaptation with invented '30% off, 499' was marked Ready. (studio-writer.service.ts:143-175, studio-a11y.service.ts:146-170) | | Open |
| 3 | M23-04/01 | Minor | A video from a script with blocking checks fails with a 500 after the budget was reserved, leaving a reserved ai.calls row for ever. (studio-video.service.ts:96-153) | | Open |
| 4 | M23-11 | Minor | Retrying a timed-out kit item while its lane still runs makes and charges it twice. (studio-kits.service.ts:219-246) | | Open |
| 5 | M23-11/06/03 | Minor | Kit brief and name, variant master and image prompts are stored unmasked (unlike pieces, WD-36); prompts go to live image providers without personal-data redaction; not covered by erasure. | | Open |
| 6 | M23-04 | Minor | A render whose process dies on its last try leaves the media stuck in rendering and its reservation unsettled. (studio-video.service.ts:162-185, jobs.service.ts) | | Open |
| 7 | M23-03 | Nit | Studio sharp calls lack limitInputPixels, so live provider output is decoded with no pixel cap. (studio-media.service.ts, image-compose.ts) | | Open |
| 8 | M23-03 | Nit | kitFor() and the aspect lookup run after gate() reserved but outside try/settle. (studio-media.service.ts:415-425) | | Open |
| 9 | M23-01 | Nit | version is optional on PUT /pieces/:id, so updates can silently overwrite. (studio-pieces.service.ts:247,260) | | Open |
| 10 | M23-05 | Nit | A voice-over can be made from an archived script piece. (studio-voice.service.ts:63-70) | | Open |

## Decision

Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.

## Review summary (fresh reviewer, 12 Dec 2026, main 9d1229e)

2 major, 4 minor, 4 nit. Issues 1–4 were reproduced by API probes.

Checked and passed:
- Nothing is auto-approved or sent.
- Brand and claim checks run on image overlays, video scenes and voice.
- The AI mark is on originals, all formats, video frames and posters.
- Voice uses stock voices only.
- Providers are practice-only without keys, off in production, and the region check runs before reserving.
- Media is stored in the database, with a byte-sniffed allowlist, a 10 MB cap and safe download headers.
- The score model uses an honest holdout and refuses with too little data.
- Content memory is per company and respects brand scope.
- The WCAG contrast maths is correct.
- The budget is exact under concurrency (8 parallel requests with room for 3 gave 3 accepted and 5 refused).
- RLS and minimal grants are on every new table; permissions and audit are in place; EN/AR/HI text is complete.

Tests: studio API 63/63, web studio 31/31, gateway and jobs 25/25.

Residual: the screens were not looked at in a browser; live adapters are untested (WD-322); the claim lists for the 7 new languages need native-speaker review.

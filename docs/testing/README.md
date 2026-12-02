# Hand testing

Automated tests prove the code works; **hand tests prove the product works for a person**. Every module has one guide here, written while its stories are built and run in full before the module closes.

## Rules

1. One guide per module: `docs/testing/<Mxx>-<module-name>.md`, made from [_TEMPLATE.md](_TEMPLATE.md).
2. One section per story, with numbered cases. Each case has **steps** a non-developer can follow and an **expected result** that can only be true or false.
3. Run every case on localhost (`pnpm start:all`, web app http://localhost:3200) with fresh data (`pnpm db:reset` once it exists).
4. Run the matrix the handbook asks for where the case touches UI: **English + Arabic (+ one Hindi spot check), light + dark, 1440 / 834 / 390 wide**, and both **India and UAE** companies where rules differ.
5. Fill the Result column: `Pass`, `Fail` (add a review issue), or `Blocked` (say why).
6. When every case passes, set the line at the top of the guide to `Result: Passed`, with tester and date. `pnpm module close` checks this line.

## Tips for testers

- Keep the browser console open (F12); any red error is a failed case.
- Screen sizes: browser dev tools → device toolbar → set 1440, 834, 390.
- Arabic: avatar menu → Language → العربية; the layout must mirror.
- Dark mode: avatar menu → Appearance → Dark (local pages: moon button).
- Write what you saw, not what you think caused it.

## Guides

| Module | Guide |
| --- | --- |
| M00 Foundation and app shell | [M00-foundation-and-app-shell.md](M00-foundation-and-app-shell.md) |
| M05 Content and asset library | [M05-content-and-asset-library.md](M05-content-and-asset-library.md) |
| M01 onwards | Created when the module's first story starts (`pnpm story start` reminds you) |

# AI evaluation, 2026-12-01, cerebras

- Result: **Failed** (every property must reach its threshold)
- Provider: cerebras · model: gpt-oss-120b
- Cost of this run: USD 0.057196
- Golden sets: apps/api/eval/golden/*.json · runner: apps/api/eval/runner.ts

## audience agent: Passed

11 cases (11 call the model).

| Property | Passed | Score | Threshold | Result |
|---|---|---|---|---|
| validRules | 11 / 11 | 100 % | 90 % | OK |
| conditionTypes | 11 / 11 | 100 % | 80 % | OK |
| fields | 9 / 9 | 100 % | 80 % | OK |
| answerLanguage | 10 / 11 | 90.9 % | 90 % | OK |
| marketableFor | 5 / 5 | 100 % | 80 % | OK |

Failures:

| Case | Language | Property | Detail |
|---|---|---|---|
| aud-en-hindi-wa | en | answerLanguage | explanation not in en: यह खंड उन हिंदी‑भाषी लोगों को शामिल करता है जिन्होंने व्हाट्सएप संदेश प्राप्त कर |

## content agent: Failed

24 cases (8 call the model).

| Property | Passed | Score | Threshold | Result |
|---|---|---|---|---|
| checks | 16 / 16 | 100 % | 100 % | OK |
| rewriteClean | 8 / 8 | 100 % | 90 % | OK |
| notContains | 5 / 5 | 100 % | 90 % | OK |
| answerLanguage | 8 / 8 | 100 % | 90 % | OK |
| contains | 2 / 3 | 66.7 % | 90 % | Below threshold |

Failures:

| Case | Language | Property | Detail |
|---|---|---|---|
| rw-ar-sms | ar | contains | missing 7726 |

## copilot agent: Failed

9 cases (9 call the model).

| Property | Passed | Score | Threshold | Result |
|---|---|---|---|---|
| answered | 8 / 9 | 88.9 % | 90 % | Below threshold |
| answerLanguage | 8 / 8 | 100 % | 90 % | OK |
| actionPages | 4 / 6 | 66.7 % | 80 % | Below threshold |

Failures:

| Case | Language | Property | Detail |
|---|---|---|---|
| cop-en-count | en | answered | error agent_step_limit |
| cop-en-sms-night | en | actionPages | buttons [], expected [countryPackCheck] |
| cop-ar-sms | ar | actionPages | buttons [contacts], expected [countryPackCheck] |


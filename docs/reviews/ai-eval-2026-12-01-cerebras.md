# AI evaluation, 2026-12-01, cerebras

- Result: **Failed** (every property must reach its threshold)
- Provider: cerebras · model: gpt-oss-120b
- Cost of this run: USD 0.010744
- Golden sets: apps/api/eval/golden/*.json · runner: apps/api/eval/runner.ts

## strategist agent: Failed

8 cases (8 call the model).

| Property | Passed | Score | Threshold | Result |
|---|---|---|---|---|
| validDraft | 3 / 8 | 37.5 % | 90 % | Below threshold |
| seasons | 3 / 3 | 100 % | 80 % | OK |
| expectedResults | 3 / 3 | 100 % | 90 % | OK |
| answerLanguage | 3 / 3 | 100 % | 90 % | OK |

Failures:

| Case | Language | Property | Detail |
|---|---|---|---|
| str-en-lotus-diwali | en | validDraft | no draft: ai_invalid_output |
| str-en-lotus-q4 | en | validDraft | no draft: ai_unavailable |
| str-ar-desert-ramadan | ar | validDraft | no draft: ai_invalid_output |
| str-ar-lotus | ar | validDraft | no draft: ai_invalid_output |
| str-hi-lotus-holi | hi | validDraft | no draft: ai_invalid_output |


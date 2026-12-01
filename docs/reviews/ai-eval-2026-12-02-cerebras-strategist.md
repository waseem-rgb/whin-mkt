# AI evaluation, 2026-12-02, cerebras

- Result: **Passed** (every property must reach its threshold)
- Provider: cerebras · model: gpt-oss-120b
- Cost of this run: USD 0.041048
- Golden sets: apps/api/eval/golden/*.json · runner: apps/api/eval/runner.ts

## strategist agent: Passed

8 cases (8 call the model).

| Property | Passed | Score | Threshold | Result |
|---|---|---|---|---|
| validDraft | 8 / 8 | 100 % | 90 % | OK |
| seasons | 7 / 8 | 87.5 % | 80 % | OK |
| expectedResults | 8 / 8 | 100 % | 90 % | OK |
| answerLanguage | 8 / 8 | 100 % | 90 % | OK |
| campaignLanguage | 8 / 8 | 100 % | 90 % | OK |

Failures:

| Case | Language | Property | Detail |
|---|---|---|---|
| str-en-desert-showroom | en | seasons | used [ramadan, eid-al-fitr], expected [dsf, ramadan] |


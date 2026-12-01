# AI evaluation, 2026-12-02, cerebras

- Result: **Failed** (every property must reach its threshold)
- Provider: cerebras · model: gpt-oss-120b
- Cost of this run: USD 0.040720
- Golden sets: apps/api/eval/golden/*.json · runner: apps/api/eval/runner.ts

## strategist agent: Failed

8 cases (8 call the model).

| Property | Passed | Score | Threshold | Result |
|---|---|---|---|---|
| validDraft | 8 / 8 | 100 % | 90 % | OK |
| seasons | 7 / 8 | 87.5 % | 80 % | OK |
| expectedResults | 8 / 8 | 100 % | 90 % | OK |
| answerLanguage | 8 / 8 | 100 % | 90 % | OK |
| campaignLanguage | 7 / 8 | 87.5 % | 90 % | Below threshold |

Failures:

| Case | Language | Property | Detail |
|---|---|---|---|
| str-en-desert-showroom | en | seasons | used [ramadan, eid-al-fitr], expected [dsf, ramadan] |
| str-en-lotus-diwali | en | campaignLanguage | campaign names not in en: दीपावली ऑफ़र, क्रिसमस सेल |


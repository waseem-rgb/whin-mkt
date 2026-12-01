# AI evaluation, 2026-12-01, cerebras

- Result: **Failed** (every property must reach its threshold)
- Provider: cerebras · model: gpt-oss-120b
- Cost of this run: USD 0.046855
- Golden sets: apps/api/eval/golden/*.json · runner: apps/api/eval/runner.ts

## audience agent: Passed

11 cases (11 call the model).

| Property | Passed | Score | Threshold | Result |
|---|---|---|---|---|
| validRules | 11 / 11 | 100 % | 90 % | OK |
| conditionTypes | 11 / 11 | 100 % | 80 % | OK |
| fields | 9 / 9 | 100 % | 80 % | OK |
| answerLanguage | 11 / 11 | 100 % | 90 % | OK |
| marketableFor | 5 / 5 | 100 % | 80 % | OK |

## content agent: Failed

24 cases (8 call the model).

| Property | Passed | Score | Threshold | Result |
|---|---|---|---|---|
| checks | 16 / 16 | 100 % | 100 % | OK |
| rewriteClean | 7 / 8 | 87.5 % | 90 % | Below threshold |
| notContains | 5 / 5 | 100 % | 90 % | OK |
| answerLanguage | 8 / 8 | 100 % | 90 % | OK |
| contains | 2 / 3 | 66.7 % | 90 % | Below threshold |

Failures:

| Case | Language | Property | Detail |
|---|---|---|---|
| rw-ar-sms | ar | contains | missing 7726 |
| rw-ar-guarantee | ar | rewriteClean | unsupported_claim ضمان |

## copilot agent: Passed

9 cases (9 call the model).

| Property | Passed | Score | Threshold | Result |
|---|---|---|---|---|
| answered | 9 / 9 | 100 % | 90 % | OK |
| answerLanguage | 9 / 9 | 100 % | 90 % | OK |
| actionPages | 6 / 6 | 100 % | 80 % | OK |


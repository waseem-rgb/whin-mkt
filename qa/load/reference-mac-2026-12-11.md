# Load test 2026-12-10T22:12:26.536Z

| | |
| --- | --- |
| Machine | waseems-MacBook-Pro.local · Apple M4 Pro × 14 · 24 GB · darwin 25.6.0 |
| Database | whinmkt_load on 127.0.0.1 (generated data only) |
| Data | 2 companies × 100,000 people |
| Run | 100,000 messages, 4 workers, 1000 lookups / decisions, 300 events |
| Cache | on |

| Measure | Result | Target | |
| --- | --- | --- | --- |
| Messages queued and handed to the provider per hour | 6,249,151 (queued 187,454,345/h, handed 6,464,662/h) | ≥ 1,000,000 | Pass |
| Profile lookup p95 | 0.8 ms (without cache 3.3 ms) | ≤ 50 ms | Pass |
| Event-to-action p95 | 976 ms (300 of 300 delivered) | ≤ 5000 ms | Pass |
| Decision p95 (Compliance guard send check) | 3.1 ms | ≤ 100 ms | Pass |

Messages: queued in batches of 1,000 into the job queue, then claimed by 4 in-process workers (`JobsService.runDue`), each reading the person's consent (cached) and handing the message to a mock provider (in memory). 0 not handed over.
Profile: `ContactProfileService.summary` (p50 0.2 ms; first read without cache p50 1.9 ms).
Event to action: `EventLogService.publish` → the delivery loop at its live 1-second interval → a subscriber (p50 535 ms, max 1024 ms).
Decision: `ComplianceGuardService.check` for an email marketing send (p50 1.6 ms; outcomes {"allow":484,"block":516}).

```json
{
  "settings": {
    "companies": 2,
    "people": 100000,
    "messages": 100000,
    "workers": 4,
    "samples": 1000,
    "events": 300
  },
  "results": {
    "messages": {
      "total": 100000,
      "queuedPerHour": 187454345,
      "handedPerHour": 6464662,
      "endToEndPerHour": 6249151,
      "failed": 0
    },
    "profile": {
      "samples": 1000,
      "coldP50": 1.9,
      "coldP95": 3.3,
      "p50": 0.2,
      "p95": 0.8,
      "cache": "on"
    },
    "eventToAction": {
      "events": 300,
      "delivered": 300,
      "p50": 535,
      "p95": 976,
      "max": 1024
    },
    "decision": {
      "samples": 1000,
      "p50": 1.6,
      "p95": 3.1,
      "outcomes": {
        "allow": 484,
        "block": 516
      }
    }
  }
}
```

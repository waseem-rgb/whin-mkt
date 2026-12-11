# Load test 2026-12-11T15:29:15.577Z

| | |
| --- | --- |
| Machine | Apple M4 Pro × 14 · 24 GB · darwin 25.6.0 |
| Database | whinmkt_a_load on 127.0.0.1 (generated data only) |
| Data | 2 companies × 100,000 people |
| Run | channels: 200,000 messages over 5 channels, 4 workers (`pnpm load:test --only channels --companies 2 --people 100000 --messages 200000 --workers 4`) |
| Cache | on |

| Measure | Result | Target | |
| --- | --- | --- | --- |
| Messages through the Send Governor, the Compliance guard and the practice providers per hour (email, WhatsApp, SMS, push, RCS) | 62,032,825 (165,937 of 200,000 allowed and handed over: 51,467,705/h) | ≥ 1,000,000 | Pass |
| Send Governor decision p95 (one batch of 100 people) | 21 ms (p50 7.7 ms; 2,000 decisions; the whole guard batch p95 43.9 ms) | ≤ 100 ms | Pass |
| Correctness: people over the cap, duplicates sent, messages handed twice or not matching the ledger | 0 (over the cap 0, duplicates 0, handed twice 0, ledger 165,937 vs handed 165,937) | = 0 | Pass |

Channels: batches of 100 people, one channel and one of seven campaigns (the message key) each, 4 workers at once over 2 companies; every batch through `ComplianceGuardService.checkMany` at stage "send" (the Send Governor admits the allowed ones under per-person locks), then each allowed message handed to its channel's practice provider in memory (email JSON transport, mock WhatsApp and SMS, mock push, practice RCS agent); a message the provider did not take is released. Rules: {"enabled":true,"perDay":3,"perWeek":10,"channelPerDay":{},"quietHours":{"start":"21:00","end":"09:00"},"dedupHours":24}; decided as at noon in India. By channel: {"email":{"asked":40000,"handed":33111},"whatsapp":{"asked":40000,"handed":33294},"sms":{"asked":40000,"handed":33148},"push":{"asked":40000,"handed":33199},"rcs":{"asked":40000,"handed":33185}}. Outcomes: {"whatsapp:allow":33294,"email:allow":33111,"sms:allow":33148,"push:allow":33199,"rcs:allow":33185,"push:governor_duplicate":4969,"rcs:governor_duplicate":5078,"whatsapp:governor_duplicate":4927,"sms:governor_duplicate":5098,"sms:dnd_status_unknown":6,"email:governor_duplicate":5109,"email:governor_cap_day":1780,"rcs:governor_cap_day":1737,"push:governor_cap_day":1832,"sms:governor_cap_day":1748,"whatsapp:governor_cap_day":1779}.

```json
{
  "settings": {
    "companies": 2,
    "people": 100000,
    "messages": 200000,
    "workers": 4,
    "samples": 500,
    "events": 300,
    "rtEvents": 500,
    "rtRate": 50,
    "cdpEvents": 20000
  },
  "results": {
    "channels": {
      "total": 200000,
      "batch": 100,
      "perHour": 62032825,
      "handedPerHour": 51467705,
      "handed": 165937,
      "providerFailed": 0,
      "governorCalls": 2000,
      "governorP50": 7.7,
      "governorP95": 21,
      "batchP95": 43.9,
      "overCap": 0,
      "duplicates": 0,
      "handedTwice": 0,
      "allowedInLedger": 165937,
      "byChannel": {
        "email": {
          "asked": 40000,
          "handed": 33111
        },
        "whatsapp": {
          "asked": 40000,
          "handed": 33294
        },
        "sms": {
          "asked": 40000,
          "handed": 33148
        },
        "push": {
          "asked": 40000,
          "handed": 33199
        },
        "rcs": {
          "asked": 40000,
          "handed": 33185
        }
      },
      "outcomes": {
        "whatsapp:allow": 33294,
        "email:allow": 33111,
        "sms:allow": 33148,
        "push:allow": 33199,
        "rcs:allow": 33185,
        "push:governor_duplicate": 4969,
        "rcs:governor_duplicate": 5078,
        "whatsapp:governor_duplicate": 4927,
        "sms:governor_duplicate": 5098,
        "sms:dnd_status_unknown": 6,
        "email:governor_duplicate": 5109,
        "email:governor_cap_day": 1780,
        "rcs:governor_cap_day": 1737,
        "push:governor_cap_day": 1832,
        "sms:governor_cap_day": 1748,
        "whatsapp:governor_cap_day": 1779
      },
      "rules": {
        "enabled": true,
        "perDay": 3,
        "perWeek": 10,
        "channelPerDay": {},
        "quietHours": {
          "start": "21:00",
          "end": "09:00"
        },
        "dedupHours": 24
      }
    }
  }
}
```

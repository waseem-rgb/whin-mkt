// Checks of the iOS wrapper (M21-02): consent by default, ids after consent, retry, drop, queue cap.
// Runs with `swift run WhinCdpChecks` (exit code 1 on a failed check).
import Foundation
import WhinCdp

var failures = 0
func check(_ ok: Bool, _ what: String) {
    print(ok ? "ok   \(what)" : "FAIL \(what)")
    if !ok { failures += 1 }
}

final class RecordingTransport: WhinTransport, @unchecked Sendable {
    var bodies: [Data] = []
    var answers: [Int]
    init(answers: [Int] = []) { self.answers = answers }
    func send(url: URL, body: Data, headers: [String: String]) async throws -> Int {
        bodies.append(body)
        return answers.isEmpty ? 200 : answers.removeFirst()
    }
    func batch(_ index: Int) -> [[String: Any]] {
        ((try? JSONSerialization.jsonObject(with: bodies[index])) as? [String: Any])?["batch"] as? [[String: Any]] ?? []
    }
}
final class Box: @unchecked Sendable { var time = Date() }
final class Drops: @unchecked Sendable { var items: [WhinDrop] = [] }
let endpoint = URL(string: "http://api.test/v1/public/cdp/batch")!

// Consent by default, then the anonymous id and user id.
do {
    let storage = MemoryStorage()
    let transport = RecordingTransport()
    var config = WhinConfig(writeKey: "whcdp_test", endpoint: endpoint)
    config.flushAt = 100
    let sdk = WhinCdp(config: config, storage: storage, transport: transport)
    await sdk.identify(userId: "u-1", traits: ["email": "asha@example.test"])
    await sdk.track("Viewed")
    check(storage.get("whin_cdp_anonymous_id") == nil, "nothing stored before consent")
    await sdk.consent(analytics: true, marketing: true)
    await sdk.identify(userId: "u-1", traits: ["email": "asha@example.test"])
    await sdk.screen("Cart", properties: ["items": 2])
    await sdk.flush()
    let batch = transport.batch(0)
    check(batch.count == 4, "one batch of four events")
    check(batch[0]["userId"] == nil && batch[0]["traits"] == nil, "no user id or traits before marketing consent")
    check((batch[1]["anonymousId"] as? String)?.hasPrefix("once-") == true, "a one-off id before analytics consent")
    check(batch[2]["userId"] as? String == "u-1", "the user id after marketing consent")
    check(batch[3]["anonymousId"] as? String == storage.get("whin_cdp_anonymous_id"), "the kept anonymous id after analytics consent")
    await sdk.consent(analytics: false)
    check(storage.get("whin_cdp_anonymous_id") == nil && storage.get("whin_cdp_consent") == nil, "withdrawal forgets the ids")
}

// Retry on 5xx, drop on 4xx, queue cap.
do {
    let transport = RecordingTransport(answers: [503, 400])
    let clock = Box()
    let start = clock.time
    let drops = Drops()
    var config = WhinConfig(writeKey: "whcdp_test", endpoint: endpoint)
    config.flushAt = 100
    config.maxQueue = 3
    let sdk = WhinCdp(config: config, storage: MemoryStorage(), transport: transport, clock: { clock.time }, onDrop: { drops.items.append($0) })
    for name in ["A", "B", "C", "D"] { await sdk.track(name) }
    check(drops.items == [.queueFull(1)], "the oldest event goes when the queue is full (reported)")
    await sdk.flush()
    check(await sdk.pending == 3, "kept after a 503")
    clock.time = start.addingTimeInterval(1)
    await sdk.flush()
    check(await sdk.pending == 0 && drops.items == [.queueFull(1), .rejected(400)], "dropped (reported) after a 400")
}

if failures > 0 { exit(1) }
print("All checks passed.")

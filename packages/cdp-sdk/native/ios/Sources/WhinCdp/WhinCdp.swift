// WHIN-MKT CDP SDK for iOS (M21-02). Same calls and rules as the TypeScript core
// (packages/cdp-sdk/src/core.ts): batches of up to 100, retry with back-off on network errors,
// 429 and 5xx, at most 1,000 queued events, and consent by default — nothing identifying is sent
// or stored until consent(analytics: true); a user id and traits need marketing consent too.
import Foundation

public enum WhinValue: Codable, Sendable, Equatable, ExpressibleByStringLiteral, ExpressibleByIntegerLiteral, ExpressibleByFloatLiteral, ExpressibleByBooleanLiteral {
    case string(String), number(Double), bool(Bool), null

    public init(stringLiteral value: String) { self = .string(value) }
    public init(integerLiteral value: Int) { self = .number(Double(value)) }
    public init(floatLiteral value: Double) { self = .number(value) }
    public init(booleanLiteral value: Bool) { self = .bool(value) }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        case .null: try container.encodeNil()
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null }
        else if let value = try? container.decode(Bool.self) { self = .bool(value) }
        else if let value = try? container.decode(Double.self) { self = .number(value) }
        else { self = .string(try container.decode(String.self)) }
    }
}

public struct WhinConsent: Codable, Sendable, Equatable {
    public var analytics: Bool
    public var marketing: Bool
    public init(analytics: Bool = false, marketing: Bool = false) {
        self.analytics = analytics
        self.marketing = analytics && marketing
    }
}

/** Where ids and the consent choice are kept (UserDefaults by default; written only after consent). */
public protocol WhinStorage: Sendable {
    func get(_ key: String) -> String?
    func set(_ key: String, _ value: String)
    func remove(_ key: String)
}

public final class UserDefaultsStorage: WhinStorage, @unchecked Sendable {
    private let defaults: UserDefaults
    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }
    public func get(_ key: String) -> String? { defaults.string(forKey: key) }
    public func set(_ key: String, _ value: String) { defaults.set(value, forKey: key) }
    public func remove(_ key: String) { defaults.removeObject(forKey: key) }
}

public final class MemoryStorage: WhinStorage, @unchecked Sendable {
    private var values: [String: String] = [:]
    private let lock = NSLock()
    public init() {}
    public func get(_ key: String) -> String? { lock.lock(); defer { lock.unlock() }; return values[key] }
    public func set(_ key: String, _ value: String) { lock.lock(); values[key] = value; lock.unlock() }
    public func remove(_ key: String) { lock.lock(); values[key] = nil; lock.unlock() }
}

/** Sends one batch body; answers the HTTP status (throws on a network error). */
public protocol WhinTransport: Sendable {
    func send(url: URL, body: Data, headers: [String: String]) async throws -> Int
}

public struct URLSessionTransport: WhinTransport {
    public init() {}
    public func send(url: URL, body: Data, headers: [String: String]) async throws -> Int {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = body
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        let (_, response) = try await URLSession.shared.data(for: request)
        return (response as? HTTPURLResponse)?.statusCode ?? 0
    }
}

public enum WhinDrop: Equatable, Sendable { case queueFull(Int), tooLarge, rejected(Int), retriesExhausted }

public struct WhinConfig: Sendable {
    public var writeKey: String
    /** The batch address, e.g. https://mkt.example.com/api/v1/public/cdp/batch */
    public var endpoint: URL
    public var flushAt = 20
    public var maxQueue = 1000
    public var maxRetries = 5
    public var appName: String?
    public var appVersion: String?
    public var deviceId: String?
    public init(writeKey: String, endpoint: URL) {
        self.writeKey = writeKey
        self.endpoint = endpoint
    }
}

struct WhinEvent: Codable, Sendable {
    var type: String
    var event: String?
    var name: String?
    var messageId: String
    var timestamp: String
    var anonymousId: String?
    var userId: String?
    var properties: [String: WhinValue]?
    var traits: [String: WhinValue]?
    var context: [String: [String: WhinValue]]
}

public actor WhinCdp {
    public static let version = "1.0.0"
    static let limits = (batchEvents: 100, eventBytes: 32 * 1024)

    private let config: WhinConfig
    private let storage: WhinStorage
    private let transport: WhinTransport
    private let onDrop: @Sendable (WhinDrop) -> Void
    private var queue: [WhinEvent] = []
    private var consentState: WhinConsent
    private var anonymousId: String?
    private var userId: String?
    private var attempt = 0
    private var retryAt = Date.distantPast
    private let clock: @Sendable () -> Date

    public init(config: WhinConfig, storage: WhinStorage = UserDefaultsStorage(), transport: WhinTransport = URLSessionTransport(), clock: @escaping @Sendable () -> Date = { Date() }, onDrop: @escaping @Sendable (WhinDrop) -> Void = { _ in }) {
        self.config = config
        self.storage = storage
        self.transport = transport
        self.clock = clock
        self.onDrop = onDrop
        let saved = storage.get("whin_cdp_consent").flatMap { try? JSONDecoder().decode(WhinConsent.self, from: Data($0.utf8)) } ?? WhinConsent()
        self.consentState = saved
        self.anonymousId = saved.analytics ? storage.get("whin_cdp_anonymous_id") : nil
        self.userId = saved.marketing ? storage.get("whin_cdp_user_id") : nil
    }

    public var pending: Int { queue.count }
    public var currentConsent: WhinConsent { consentState }

    public func consent(analytics: Bool? = nil, marketing: Bool? = nil) {
        let next = WhinConsent(analytics: analytics ?? consentState.analytics, marketing: marketing ?? consentState.marketing)
        consentState = next
        guard next.analytics else {
            anonymousId = nil
            userId = nil
            queue.removeAll { !($0.anonymousId ?? "").hasPrefix("once-") }
            ["whin_cdp_anonymous_id", "whin_cdp_user_id", "whin_cdp_consent"].forEach(storage.remove)
            return
        }
        if anonymousId == nil { anonymousId = storage.get("whin_cdp_anonymous_id") ?? "a-\(UUID().uuidString.lowercased())" }
        storage.set("whin_cdp_anonymous_id", anonymousId!)
        if let data = try? JSONEncoder().encode(next) { storage.set("whin_cdp_consent", String(decoding: data, as: UTF8.self)) }
        if !next.marketing { userId = nil; storage.remove("whin_cdp_user_id") }
    }

    public func identify(userId: String?, traits: [String: WhinValue] = [:]) async {
        if let userId, consentState.marketing {
            self.userId = userId
            storage.set("whin_cdp_user_id", userId)
        }
        await enqueue(type: "identify", traits: consentState.marketing ? traits : nil)
    }

    public func track(_ event: String, properties: [String: WhinValue] = [:]) async {
        await enqueue(type: "track", event: event, properties: properties)
    }

    public func screen(_ name: String, properties: [String: WhinValue] = [:]) async {
        await enqueue(type: "screen", name: name, properties: properties)
    }

    /** Signed out: forget the user id and start a new anonymous id (consent stays). */
    public func reset() {
        userId = nil
        storage.remove("whin_cdp_user_id")
        if consentState.analytics {
            anonymousId = "a-\(UUID().uuidString.lowercased())"
            storage.set("whin_cdp_anonymous_id", anonymousId!)
        }
    }

    private func enqueue(type: String, event: String? = nil, name: String? = nil, properties: [String: WhinValue]? = nil, traits: [String: WhinValue]? = nil) async {
        var context: [String: [String: WhinValue]] = [
            "consent": ["analytics": .bool(consentState.analytics), "marketing": .bool(consentState.marketing)],
            "library": ["name": "whin-cdp-ios", "version": .string(Self.version)],
        ]
        if config.appName != nil || config.appVersion != nil { context["app"] = ["name": config.appName.map(WhinValue.string) ?? .null, "version": config.appVersion.map(WhinValue.string) ?? .null] }
        if consentState.analytics, let device = config.deviceId { context["device"] = ["id": .string(device)] }
        let item = WhinEvent(
            type: type, event: event, name: name, messageId: UUID().uuidString.lowercased(),
            timestamp: ISO8601DateFormatter().string(from: clock()),
            anonymousId: consentState.analytics ? anonymousId : "once-\(UUID().uuidString.lowercased())",
            userId: consentState.marketing ? userId : nil,
            properties: properties, traits: traits, context: context
        )
        if let data = try? JSONEncoder().encode(item), data.count > Self.limits.eventBytes {
            onDrop(.tooLarge)
            return
        }
        queue.append(item)
        if queue.count > config.maxQueue {
            let extra = queue.count - config.maxQueue
            queue.removeFirst(extra)
            onDrop(.queueFull(extra))
        }
        if queue.count >= config.flushAt { await flush() }
    }

    /** Sends everything waiting (stops at a retry that is due later; call again, e.g. on a timer). */
    public func flush() async {
        while !queue.isEmpty {
            if clock() < retryAt { return }
            let batch = Array(queue.prefix(Self.limits.batchEvents))
            struct Body: Encodable { let batch: [WhinEvent] }
            guard let body = try? JSONEncoder().encode(Body(batch: batch)) else { return }
            let headers = ["Content-Type": "application/json", "Authorization": "Bearer \(config.writeKey)"]
            var status: Int? = nil
            do { status = try await transport.send(url: config.endpoint, body: body, headers: headers) } catch { status = nil }
            if let status, (200..<300).contains(status) {
                queue.removeFirst(batch.count)
                attempt = 0
                retryAt = .distantPast
                continue
            }
            if let status, status != 429, status < 500 {
                queue.removeFirst(batch.count)
                onDrop(.rejected(status))
                continue
            }
            attempt += 1
            if attempt > config.maxRetries {
                queue.removeFirst(batch.count)
                onDrop(.retriesExhausted)
                attempt = 0
                retryAt = .distantPast
                continue
            }
            retryAt = clock().addingTimeInterval(min(pow(2, Double(attempt - 1)), 60))
        }
    }
}

// WHIN-MKT CDP SDK for Android (M21-02). Same calls and rules as the TypeScript core
// (packages/cdp-sdk/src/core.ts): batches of up to 100, retry with back-off on network errors,
// 429 and 5xx, at most 1,000 queued events, and consent by default — nothing identifying is sent
// or stored until consent(analytics = true); a user id and traits need marketing consent too.
package com.whinora.cdp

import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.util.UUID
import kotlin.math.min
import kotlin.math.pow

/** Where ids and the consent choice are kept (SharedPreferences in an app; written only after consent). */
interface WhinStorage {
    fun get(key: String): String?
    fun set(key: String, value: String)
    fun remove(key: String)
}

class MemoryStorage : WhinStorage {
    private val values = mutableMapOf<String, String>()
    override fun get(key: String) = synchronized(values) { values[key] }
    override fun set(key: String, value: String) { synchronized(values) { values[key] = value } }
    override fun remove(key: String) { synchronized(values) { values.remove(key) } }
}

/** Sends one batch body; answers the HTTP status (throws on a network error). */
fun interface WhinTransport {
    fun send(url: String, body: String, headers: Map<String, String>): Int
}

object HttpTransport : WhinTransport {
    override fun send(url: String, body: String, headers: Map<String, String>): Int {
        val connection = URL(url).openConnection() as HttpURLConnection
        connection.requestMethod = "POST"
        connection.doOutput = true
        headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
        connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        return connection.responseCode.also { connection.disconnect() }
    }
}

sealed class WhinDrop {
    data class QueueFull(val count: Int) : WhinDrop()
    object TooLarge : WhinDrop()
    data class Rejected(val status: Int) : WhinDrop()
    object RetriesExhausted : WhinDrop()
}

data class WhinConfig(
    val writeKey: String,
    /** The batch address, e.g. https://mkt.example.com/api/v1/public/cdp/batch */
    val endpoint: String,
    val flushAt: Int = 20,
    val maxQueue: Int = 1000,
    val maxRetries: Int = 5,
    val appName: String? = null,
    val appVersion: String? = null,
    val deviceId: String? = null,
)

class WhinCdp(
    private val config: WhinConfig,
    private val storage: WhinStorage = MemoryStorage(),
    private val transport: WhinTransport = HttpTransport,
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val onDrop: (WhinDrop) -> Unit = {},
) {
    companion object {
        const val VERSION = "1.0.0"
        private const val BATCH = 100
        private const val EVENT_BYTES = 32 * 1024
    }

    private val queue = ArrayDeque<Map<String, Any?>>()
    private var analytics = storage.get("whin_cdp_consent")?.contains("\"analytics\":true") == true
    private var marketing = analytics && storage.get("whin_cdp_consent")?.contains("\"marketing\":true") == true
    private var anonymousId: String? = if (analytics) storage.get("whin_cdp_anonymous_id") else null
    private var userId: String? = if (marketing) storage.get("whin_cdp_user_id") else null
    private var attempt = 0
    private var retryAt = 0L

    val pending: Int get() = synchronized(queue) { queue.size }

    @Synchronized
    fun consent(analytics: Boolean? = null, marketing: Boolean? = null) {
        this.analytics = analytics ?: this.analytics
        this.marketing = this.analytics && (marketing ?: this.marketing)
        if (!this.analytics) {
            anonymousId = null
            userId = null
            synchronized(queue) { queue.removeAll { (it["anonymousId"] as? String)?.startsWith("once-") != true } }
            listOf("whin_cdp_anonymous_id", "whin_cdp_user_id", "whin_cdp_consent").forEach(storage::remove)
            return
        }
        val id = anonymousId ?: storage.get("whin_cdp_anonymous_id") ?: "a-${UUID.randomUUID()}"
        anonymousId = id
        storage.set("whin_cdp_anonymous_id", id)
        storage.set("whin_cdp_consent", "{\"analytics\":true,\"marketing\":${this.marketing}}")
        if (!this.marketing) { userId = null; storage.remove("whin_cdp_user_id") }
    }

    fun identify(userId: String?, traits: Map<String, Any?> = emptyMap()) {
        if (userId != null && marketing) {
            this.userId = userId
            storage.set("whin_cdp_user_id", userId)
        }
        enqueue(mapOf("type" to "identify", "traits" to if (marketing) traits else null))
    }

    fun track(event: String, properties: Map<String, Any?> = emptyMap()) = enqueue(mapOf("type" to "track", "event" to event, "properties" to properties))

    fun screen(name: String, properties: Map<String, Any?> = emptyMap()) = enqueue(mapOf("type" to "screen", "name" to name, "properties" to properties))

    /** Signed out: forget the user id and start a new anonymous id (consent stays). */
    @Synchronized
    fun reset() {
        userId = null
        storage.remove("whin_cdp_user_id")
        if (analytics) {
            anonymousId = "a-${UUID.randomUUID()}"
            storage.set("whin_cdp_anonymous_id", anonymousId!!)
        }
    }

    private fun enqueue(call: Map<String, Any?>) {
        val context = mutableMapOf<String, Any?>(
            "consent" to mapOf("analytics" to analytics, "marketing" to marketing),
            "library" to mapOf("name" to "whin-cdp-android", "version" to VERSION),
        )
        if (config.appName != null || config.appVersion != null) context["app"] = mapOf("name" to config.appName, "version" to config.appVersion)
        if (analytics && config.deviceId != null) context["device"] = mapOf("id" to config.deviceId)
        val event = call.filterValues { it != null } + mapOf(
            "messageId" to UUID.randomUUID().toString(),
            "timestamp" to Instant.ofEpochMilli(clock()).toString(),
            "anonymousId" to if (analytics && anonymousId != null) anonymousId else "once-${UUID.randomUUID()}",
            "context" to context,
        ) + (if (marketing && userId != null) mapOf("userId" to userId) else emptyMap())
        if (Json.write(event).toByteArray().size > EVENT_BYTES) { onDrop(WhinDrop.TooLarge); return }
        val size = synchronized(queue) {
            queue.addLast(event)
            val extra = queue.size - config.maxQueue
            if (extra > 0) { repeat(extra) { queue.removeFirst() }; onDrop(WhinDrop.QueueFull(extra)) }
            queue.size
        }
        if (size >= config.flushAt) flush()
    }

    /** Sends everything waiting (stops at a retry that is due later; call again, e.g. from WorkManager). */
    @Synchronized
    fun flush() {
        while (true) {
            if (clock() < retryAt) return
            val batch = synchronized(queue) { queue.take(BATCH) }
            if (batch.isEmpty()) return
            val body = Json.write(mapOf("batch" to batch))
            val status = try {
                transport.send(config.endpoint, body, mapOf("Content-Type" to "application/json", "Authorization" to "Bearer ${config.writeKey}"))
            } catch (error: Exception) {
                null
            }
            if (status != null && status in 200..299) {
                synchronized(queue) { repeat(batch.size) { queue.removeFirst() } }
                attempt = 0; retryAt = 0
                continue
            }
            if (status != null && status != 429 && status < 500) {
                synchronized(queue) { repeat(batch.size) { queue.removeFirst() } }
                onDrop(WhinDrop.Rejected(status))
                continue
            }
            attempt += 1
            if (attempt > config.maxRetries) {
                synchronized(queue) { repeat(batch.size) { queue.removeFirst() } }
                onDrop(WhinDrop.RetriesExhausted)
                attempt = 0; retryAt = 0
                continue
            }
            retryAt = clock() + min(1000.0 * 2.0.pow(attempt - 1), 60_000.0).toLong()
        }
    }
}

/** A small JSON writer (no dependency): maps, lists, strings, numbers, booleans and null. */
internal object Json {
    fun write(value: Any?): String = when (value) {
        null -> "null"
        is String -> "\"" + value.flatMap { char ->
            when (char) {
                '"' -> listOf('\\', '"'); '\\' -> listOf('\\', '\\'); '\n' -> listOf('\\', 'n'); '\r' -> listOf('\\', 'r'); '\t' -> listOf('\\', 't')
                else -> if (char < ' ') "\\u%04x".format(char.code).toList() else listOf(char)
            }
        }.joinToString("") + "\""
        is Boolean, is Int, is Long -> value.toString()
        is Number -> if (value.toDouble().isFinite()) value.toString() else "null"
        is Map<*, *> -> value.entries.joinToString(",", "{", "}") { (key, item) -> write(key.toString()) + ":" + write(item) }
        is Iterable<*> -> value.joinToString(",", "[", "]") { write(it) }
        else -> write(value.toString())
    }
}

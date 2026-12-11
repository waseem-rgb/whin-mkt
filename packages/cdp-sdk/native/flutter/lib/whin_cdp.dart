// WHIN-MKT CDP SDK for Flutter (M21-02). Same calls and rules as the TypeScript core
// (packages/cdp-sdk/src/core.ts): batches of up to 100, retry with back-off on network errors,
// 429 and 5xx, at most 1,000 queued events, and consent by default — nothing identifying is sent
// or stored until consent(analytics: true); a user id and traits need marketing consent too.
library whin_cdp;

import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;

/// Where ids and the consent choice are kept (shared_preferences in an app; written only after consent).
abstract class WhinStorage {
  Future<String?> get(String key);
  Future<void> set(String key, String value);
  Future<void> remove(String key);
}

class MemoryStorage implements WhinStorage {
  final _values = <String, String>{};
  @override
  Future<String?> get(String key) async => _values[key];
  @override
  Future<void> set(String key, String value) async => _values[key] = value;
  @override
  Future<void> remove(String key) async => _values.remove(key);
}

/// Sends one batch body; answers the HTTP status (throws on a network error).
typedef WhinTransport = Future<int> Function(Uri url, String body, Map<String, String> headers);

Future<int> httpTransport(Uri url, String body, Map<String, String> headers) async => (await http.post(url, body: body, headers: headers)).statusCode;

enum WhinDropReason { queueFull, tooLarge, rejected, retriesExhausted }

class WhinCdp {
  static const version = '1.0.0';
  final String writeKey;
  /// The batch address, e.g. https://mkt.example.com/api/v1/public/cdp/batch
  final Uri endpoint;
  final int flushAt;
  final int maxQueue;
  final int maxRetries;
  final String? appName;
  final String? appVersion;
  final String? deviceId;
  final WhinStorage storage;
  final WhinTransport transport;
  final DateTime Function() clock;
  final void Function(WhinDropReason reason, int count)? onDrop;

  final _queue = <Map<String, dynamic>>[];
  final _random = Random.secure();
  bool _analytics = false;
  bool _marketing = false;
  String? _anonymousId;
  String? _userId;
  int _attempt = 0;
  DateTime _retryAt = DateTime.fromMillisecondsSinceEpoch(0);
  late final Future<void> _ready = _restore();

  WhinCdp({
    required this.writeKey,
    required this.endpoint,
    this.flushAt = 20,
    this.maxQueue = 1000,
    this.maxRetries = 5,
    this.appName,
    this.appVersion,
    this.deviceId,
    WhinStorage? storage,
    this.transport = httpTransport,
    DateTime Function()? clock,
    this.onDrop,
  })  : storage = storage ?? MemoryStorage(),
        clock = clock ?? DateTime.now;

  int get pending => _queue.length;

  String _id() => List.generate(16, (_) => _random.nextInt(256).toRadixString(16).padLeft(2, '0')).join();

  Future<void> _restore() async {
    final saved = await storage.get('whin_cdp_consent');
    if (saved != null) {
      final parsed = jsonDecode(saved) as Map<String, dynamic>;
      _analytics = parsed['analytics'] == true;
      _marketing = _analytics && parsed['marketing'] == true;
    }
    if (_analytics) _anonymousId = await storage.get('whin_cdp_anonymous_id');
    if (_marketing) _userId = await storage.get('whin_cdp_user_id');
  }

  Future<void> consent({bool? analytics, bool? marketing}) async {
    await _ready;
    _analytics = analytics ?? _analytics;
    _marketing = _analytics && (marketing ?? _marketing);
    if (!_analytics) {
      _anonymousId = null;
      _userId = null;
      _queue.removeWhere((event) => !(event['anonymousId'] as String? ?? '').startsWith('once-'));
      for (final key in ['whin_cdp_anonymous_id', 'whin_cdp_user_id', 'whin_cdp_consent']) {
        await storage.remove(key);
      }
      return;
    }
    _anonymousId ??= await storage.get('whin_cdp_anonymous_id') ?? 'a-${_id()}';
    await storage.set('whin_cdp_anonymous_id', _anonymousId!);
    await storage.set('whin_cdp_consent', jsonEncode({'analytics': true, 'marketing': _marketing}));
    if (!_marketing) {
      _userId = null;
      await storage.remove('whin_cdp_user_id');
    }
  }

  Future<void> identify(String? userId, {Map<String, Object?> traits = const {}}) async {
    await _ready;
    if (userId != null && _marketing) {
      _userId = userId;
      await storage.set('whin_cdp_user_id', userId);
    }
    await _enqueue({'type': 'identify', if (_marketing) 'traits': traits});
  }

  Future<void> track(String event, {Map<String, Object?> properties = const {}}) => _enqueue({'type': 'track', 'event': event, 'properties': properties});

  Future<void> screen(String name, {Map<String, Object?> properties = const {}}) => _enqueue({'type': 'screen', 'name': name, 'properties': properties});

  /// Signed out: forget the user id and start a new anonymous id (consent stays).
  Future<void> reset() async {
    await _ready;
    _userId = null;
    await storage.remove('whin_cdp_user_id');
    if (_analytics) {
      _anonymousId = 'a-${_id()}';
      await storage.set('whin_cdp_anonymous_id', _anonymousId!);
    }
  }

  Future<void> _enqueue(Map<String, Object?> call) async {
    await _ready;
    final event = <String, dynamic>{
      ...call,
      'messageId': _id(),
      'timestamp': clock().toUtc().toIso8601String(),
      'anonymousId': _analytics && _anonymousId != null ? _anonymousId : 'once-${_id()}',
      if (_marketing && _userId != null) 'userId': _userId,
      'context': {
        'consent': {'analytics': _analytics, 'marketing': _marketing},
        'library': {'name': 'whin-cdp-flutter', 'version': version},
        if (appName != null || appVersion != null) 'app': {'name': appName, 'version': appVersion},
        if (_analytics && deviceId != null) 'device': {'id': deviceId},
      },
    };
    if (utf8.encode(jsonEncode(event)).length > 32 * 1024) {
      onDrop?.call(WhinDropReason.tooLarge, 1);
      return;
    }
    _queue.add(event);
    if (_queue.length > maxQueue) {
      final extra = _queue.length - maxQueue;
      _queue.removeRange(0, extra);
      onDrop?.call(WhinDropReason.queueFull, extra);
    }
    if (_queue.length >= flushAt) await flush();
  }

  /// Sends everything waiting (stops at a retry that is due later; call again, e.g. on a Timer).
  Future<void> flush() async {
    await _ready;
    while (_queue.isNotEmpty) {
      if (clock().isBefore(_retryAt)) return;
      final batch = _queue.take(100).toList();
      int? status;
      try {
        status = await transport(endpoint, jsonEncode({'batch': batch}), {'Content-Type': 'application/json', 'Authorization': 'Bearer $writeKey'});
      } catch (_) {
        status = null;
      }
      if (status != null && status >= 200 && status < 300) {
        _queue.removeRange(0, batch.length);
        _attempt = 0;
        _retryAt = DateTime.fromMillisecondsSinceEpoch(0);
        continue;
      }
      if (status != null && status != 429 && status < 500) {
        _queue.removeRange(0, batch.length);
        onDrop?.call(WhinDropReason.rejected, batch.length);
        continue;
      }
      _attempt += 1;
      if (_attempt > maxRetries) {
        _queue.removeRange(0, batch.length);
        onDrop?.call(WhinDropReason.retriesExhausted, batch.length);
        _attempt = 0;
        _retryAt = DateTime.fromMillisecondsSinceEpoch(0);
        continue;
      }
      _retryAt = clock().add(Duration(milliseconds: min(1000 * pow(2, _attempt - 1).toInt(), 60000)));
    }
  }
}

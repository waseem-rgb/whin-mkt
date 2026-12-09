// Repro: safeNext() (apps/web/src/lib/session.ts:94) lets "/\t/evil.example" through; the WHATWG URL
// parser (used by window.location.assign and Location headers) strips tab/newline -> "//evil.example".
function safeNext(next) {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';
  return next; // isPublicPage check omitted: it only matches app public paths
}
for (const raw of ['%2F%09%2Fevil.example', '%2F%0A%2Fevil.example', '%2F%0D%2Fevil.example%2Fx']) {
  const next = new URLSearchParams('next=' + raw).get('next');
  const out = safeNext(next);
  console.log(JSON.stringify(next), '->', JSON.stringify(out), '->', new URL(out, 'https://mkt.example').href);
}

// M08-01: /f/embed.js — the script embed. For each <div data-whin-form="<key>"> on the page it adds
// an iframe of the hosted form, passing on the page's UTM tags (and M13-03 ad click ids), address and referrer (so answers
// are tagged with where they came from), and keeps the frame as tall as the form.

const SCRIPT = `(function () {
  var script = document.currentScript;
  var origin = script ? new URL(script.src).origin : '';
  var keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'li_fat_id'];
  var here = new URLSearchParams(window.location.search);
  document.querySelectorAll('[data-whin-form]').forEach(function (box) {
    if (box.getAttribute('data-whin-ready')) return;
    var key = box.getAttribute('data-whin-form') || '';
    if (!/^fm_[A-Za-z0-9_-]{16,40}$/.test(key)) return;
    box.setAttribute('data-whin-ready', '1');
    var query = new URLSearchParams({ embed: '1', page: window.location.href.slice(0, 1000) });
    if (document.referrer) query.set('ref', document.referrer.slice(0, 1000));
    var lang = box.getAttribute('data-lang');
    if (lang) query.set('lang', lang);
    keys.forEach(function (name) { var value = here.get(name); if (value) query.set(name, value.slice(0, 200)); });
    var frame = document.createElement('iframe');
    frame.src = origin + '/f/' + encodeURIComponent(key) + '?' + query.toString();
    frame.title = box.getAttribute('data-title') || 'Form';
    frame.loading = 'lazy';
    frame.style.width = '100%';
    frame.style.border = '0';
    frame.style.minHeight = '480px';
    box.appendChild(frame);
    window.addEventListener('message', function (event) {
      if (event.origin !== origin || !event.data || event.data.whinForm !== key) return;
      var height = Number(event.data.height);
      if (height > 0 && height < 20000) frame.style.height = height + 'px';
    });
  });
})();
`;

export function GET(): Response {
  return new Response(SCRIPT, {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' },
  });
}

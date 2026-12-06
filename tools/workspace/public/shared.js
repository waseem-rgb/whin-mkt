// Shared helpers for the local dev pages: icons, header, tiny Markdown renderer.
let ICONS = {};
export async function loadIcons() { ICONS = await (await fetch('/icons.json')).json(); }
export function ic(n, s = 18) { return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" class="icon" aria-hidden="true">${ICONS[n] || ICONS['circle-dashed'] || ''}</svg>`; }
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const LOGO = `<svg class="logo logo-brand" viewBox="0 0 1386 308" role="img" aria-label="WHIN-MKT"><path class="logo-word" d="M292.06 85.28 240.72 275H176.46L146.54 151.92L115.6 275H51.68L0 85.28H58.14L85 220.94L116.96 85.28H178.5L210.8 220.26L237.32 85.28Z M498.7 164.16V275H440.9V171.98Q440.9 152.94 431.04 142.4Q421.18 131.86 404.52 131.86Q387.86 131.86 378 142.4Q368.14 152.94 368.14 171.98V275H310V23.4H368.14V110.78Q376.98 98.2 392.28 90.72Q407.58 83.24 426.62 83.24Q459.26 83.24 478.98 104.83Q498.7 126.42 498.7 164.16Z M593.14 85.28V275H535V85.28Z M820.7 164.16V275H762.9V171.98Q762.9 152.94 753.04 142.4Q743.18 131.86 726.52 131.86Q709.86 131.86 700 142.4Q690.14 152.94 690.14 171.98V275H632V85.28H690.14V110.44Q698.98 97.86 713.94 90.55Q728.9 83.24 747.6 83.24Q780.92 83.24 800.81 104.83Q820.7 126.42 820.7 164.16Z"></path><path class="logo-accent" d="M530 31.62Q530 18.02 539.69 9.01Q549.38 0 564.68 0Q579.64 0 589.33 9.01Q599.02 18.02 599.02 31.62Q599.02 44.88 589.33 53.89Q579.64 62.9 564.68 62.9Q549.38 62.9 539.69 53.89Q530 44.88 530 31.62Z"></path><rect class="logo-accent" x="847" y="51" width="539.05" height="257" rx="40"></rect><text x="1116" y="262" text-anchor="middle" style="font:800 220px Inter,system-ui,sans-serif;fill:var(--logo-tag-ink)">MKT</text></svg>`;

export function header(active) {
  const links = [['/', 'Home', 'house'], ['/guide/', 'Platform guide', 'book-open'], ['/tracker/', 'Build tracker', 'list-checks'], ['/docs.html?f=docs/REQUIREMENTS.md', 'Requirements', 'file-text'], ['/docs.html?f=docs/WORKFLOW.md', 'Workflow', 'workflow'], ['/prototype/', 'Prototype', 'layout-grid']];
  return `<header class="topbar app-header dev-header"><div class="app-header-start"><a href="/" style="display:inline-flex">${LOGO}</a><span class="dev-tag">Local</span></div>
  <nav class="dev-nav" aria-label="Local tools">${links.map(([h, l, i]) => `<a href="${h}"${active === l ? ' aria-current="page"' : ''}>${ic(i, 16)}<span>${l}</span></a>`).join('')}</nav>
  <div class="app-header-end"><button type="button" class="icon-button plain" id="themeBtn" title="Light / dark">${ic('moon')}</button></div></header>`;
}
export function wireTheme() {
  const k = 'whin-mkt-theme';
  try { const t = localStorage.getItem(k); if (t) document.documentElement.dataset.theme = t; } catch {}
  document.getElementById('themeBtn')?.addEventListener('click', () => {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t; try { localStorage.setItem(k, t); } catch {}
  });
}

/** Small Markdown renderer for our docs: headings, tables, lists, task lists, code, quotes, links, bold, italics. */
export function md(src, base = '') {
  const inline = (t) => esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,]|$)/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, l, h) => {
      if (/^https?:/.test(h)) return `<a href="${h}" target="_blank" rel="noopener">${l}</a>`;
      if (/\.md(#.*)?$/.test(h)) { const path = new URL(h, 'http://x/' + base).pathname.slice(1); return `<a href="/docs.html?f=${path}">${l}</a>`; }
      return `<a href="/raw/${new URL(h, 'http://x/' + base).pathname.slice(1)}">${l}</a>`;
    });
  const lines = src.replace(/\r/g, '').split('\n'); let out = ''; let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) { let code = ''; i++; while (i < lines.length && !/^```/.test(lines[i])) code += lines[i++] + '\n'; i++; out += `<pre><code>${esc(code)}</code></pre>`; continue; }
    const h = l.match(/^(#{1,4})\s+(.*)/); if (h) { const n = h[1].length; out += `<h${n} class="md-h${n}">${inline(h[2])}</h${n}>`; i++; continue; }
    if (/^\|/.test(l)) { const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]); const cells = (r) => r.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
      const head = cells(rows[0]); const body = rows.slice(2).map(cells);
      out += `<div class="tbl-wrap"><table class="tbl"><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; continue; }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) { const ordered = /^\s*\d+\./.test(l); let items = ''; while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) { let t = lines[i++].replace(/^\s*([-*]|\d+\.)\s+/, ''); const task = t.match(/^\[( |x)\]\s+(.*)/i); items += task ? `<li class="task"><input type="checkbox" disabled ${task[1] !== ' ' ? 'checked' : ''}> ${inline(task[2])}</li>` : `<li>${inline(t)}</li>`; } out += ordered ? `<ol>${items}</ol>` : `<ul>${items}</ul>`; continue; }
    if (/^>\s?/.test(l)) { let q = ''; while (i < lines.length && /^>\s?/.test(lines[i])) q += lines[i++].replace(/^>\s?/, '') + ' '; out += `<blockquote>${inline(q)}</blockquote>`; continue; }
    if (/^---+$/.test(l.trim())) { out += '<hr>'; i++; continue; }
    if (!l.trim()) { i++; continue; }
    let p = ''; while (i < lines.length && lines[i].trim() && !/^(#|\||```|>|\s*([-*]|\d+\.)\s)/.test(lines[i])) p += lines[i++] + ' '; out += `<p>${inline(p)}</p>`;
  }
  return out;
}

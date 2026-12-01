'use client';

import { useLayoutEffect } from 'react';

type Marked = { __whinScripts?: Record<string, true> };

/**
 * A small script that must run before the page paints (the theme). The server writes it
 * into the page and the browser runs it at once. As in WHIN-Finance: when a page answers a real
 * 404, Next.js sends an empty error shell and the browser draws the page itself, and a <script>
 * React draws never runs; then this runs it once, before the first paint.
 *
 * CSP (R1 CW-3): every page carries a Content-Security-Policy with a nonce for the request
 * (proxy.ts). Both the server <script> and the createElement fallback below carry that nonce, or
 * the theme script wouldn't run (404 pages would then draw light on a dark device).
 */
export function InlineScript({
  name,
  code,
  nonce,
}: {
  name: string;
  code: string;
  nonce?: string;
}) {
  const marked = `(window.__whinScripts=window.__whinScripts||{})[${JSON.stringify(name)}]=true;${code}`;
  useLayoutEffect(() => {
    if ((window as Marked).__whinScripts?.[name]) return;
    const script = document.createElement('script');
    if (nonce) script.nonce = nonce;
    script.text = marked;
    document.head.appendChild(script);
    script.remove();
  }, [name, marked, nonce]);
  return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: marked }} />;
}

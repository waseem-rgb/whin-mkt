'use client';

import { useRef, useState } from 'react';
import { previewSource } from '@/lib/email-builder';

/**
 * M06-02: an email as the API rendered it, in a sandboxed frame: no scripts, no forms, no pop-ups
 * (links do nothing), only this app's own pictures (the page's Content-Security-Policy applies).
 * "allow-same-origin" without "allow-scripts" lets the page measure the email's height.
 */
export function EmailFrame(props: { html: string; title: string; width?: number | 'full'; className?: string }) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState(480);
  const measure = () => {
    const doc = frame.current?.contentDocument;
    const next = doc?.documentElement?.scrollHeight ?? 0;
    if (next > 0) setHeight(Math.min(Math.max(next, 200), 6000));
  };
  return (
    <div className={`eb-frame-wrap ${props.className ?? ''}`}>
      <iframe
        ref={frame}
        className="eb-frame"
        title={props.title}
        sandbox="allow-same-origin"
        referrerPolicy="no-referrer"
        srcDoc={previewSource(props.html)}
        onLoad={measure}
        style={{ inlineSize: props.width === undefined || props.width === 'full' ? '100%' : `${props.width}px`, blockSize: `${height}px` }}
      />
    </div>
  );
}

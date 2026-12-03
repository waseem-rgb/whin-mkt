'use client';

import { type DragEvent, type KeyboardEvent, type PointerEvent, type ReactNode, type WheelEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '../components/buttons';
import { cx } from '../cx';
import { Icon, type IconName } from '../icons';

/**
 * M09-01: WHIN-MKT's flow canvas (plain SVG lines + positioned cards, no library). Each node sits at
 * its position (x = its centre, y = its top) and has out-ports: one "next" port, or a "yes" and a
 * "no" port. People drag nodes to move them, drag from a port onto a node to connect, drag the empty
 * canvas to pan, Ctrl / ⌘ + wheel or the buttons to zoom, and "Fit" to see every node. Things from
 * a palette can be dropped (dataTransfer "text/plain").
 *
 * Keyboard: every node is a focusable button. Enter / Space selects it, the arrow keys move it
 * (Shift: bigger steps), Delete / Backspace removes it, Escape clears the selection. Connecting
 * without a mouse is left to the page (e.g. a "Next step" select in its inspector).
 *
 * RTL: positions are mirrored (x is drawn at −x), so the "yes" side stays on the reading-start side.
 */
export type FlowPort = 'next' | 'yes' | 'no';

export type FlowNode = {
  id: string;
  x: number;
  y: number;
  title: string;
  subtitle?: string;
  icon?: IconName;
  /** Read by screen readers after the title (status, problems…). */
  description?: string;
  /** Short text chips (e.g. "To fill", "2 problems"), never colour alone. */
  badges?: { text: string; tone?: 'error' | 'warning' | 'info' | 'neutral' }[];
  /** A small line of numbers under the card (e.g. "Reached 12 · Waiting 3"). */
  stats?: string;
  ports: FlowPort[];
  /** False: cannot be moved or deleted (e.g. the trigger). */
  movable?: boolean;
  /** Draws the card in the problem style (an error badge tells the reason in words). */
  invalid?: boolean;
  kind?: 'trigger' | 'step';
};

export type FlowEdge = { from: string; to: string; port: FlowPort };

export type FlowCanvasLabels = {
  zoomIn: string;
  zoomOut: string;
  fit: string;
  yes: string;
  no: string;
  /** Read with every node: how to use it from the keyboard. */
  keyboardHelp: string;
  /** The port's accessible name, e.g. "Connect from {port}". */
  port: (port: FlowPort) => string;
};

export type FlowCanvasProps = {
  label: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  labels: FlowCanvasLabels;
  selected?: string | null;
  readOnly?: boolean;
  rtl?: boolean;
  /** Extra content shown over the canvas (e.g. an empty-state hint). */
  overlay?: ReactNode;
  onSelect?: (id: string | null) => void;
  onMove?: (id: string, x: number, y: number) => void;
  onConnect?: (from: string, port: FlowPort, to: string) => void;
  onDelete?: (id: string) => void;
  onDrop?: (value: string, x: number, y: number) => void;
  className?: string;
};

export const FLOW_NODE_WIDTH = 208;
export const FLOW_NODE_HEIGHT = 84;
const MIN_SCALE = 0.4;
const MAX_SCALE = 1.6;
const PAD = 40;

type View = { tx: number; ty: number; scale: number };
type Gesture =
  | { kind: 'pan'; startX: number; startY: number; view: View; moved: boolean }
  | { kind: 'move'; id: string; startX: number; startY: number; x: number; y: number; moved: boolean }
  | { kind: 'connect'; from: string; port: FlowPort };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function nodeClass(node: FlowNode, selected: boolean, dragging: boolean) {
  const trigger = node.kind === 'trigger';
  return cx("mkt-flow-node", trigger && "is-trigger", node.invalid && "is-invalid", selected && "is-selected", dragging && "is-dragging");
}

export function FlowCanvas(props: FlowCanvasProps) {
  const { nodes, edges, labels, rtl = false, readOnly = false } = props;
  const viewport = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ tx: 0, ty: 0, scale: 1 });
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  const [wire, setWire] = useState<{ from: string; port: FlowPort; x: number; y: number } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const justDragged = useRef(false);
  const fitted = useRef(false);
  const sx = useCallback((x: number) => (rtl ? -x : x), [rtl]);

  const placed = useMemo(() => nodes.map((node) => (drag && drag.id === node.id ? { ...node, x: drag.x, y: drag.y } : node)), [nodes, drag]);
  const byId = useMemo(() => new Map(placed.map((node) => [node.id, node])), [placed]);

  const portPoint = useCallback(
    (node: FlowNode, port: FlowPort) => {
      const offset = port === 'yes' ? -FLOW_NODE_WIDTH / 4 : port === 'no' ? FLOW_NODE_WIDTH / 4 : 0;
      return { x: sx(node.x) + (rtl ? -offset : offset), y: node.y + FLOW_NODE_HEIGHT };
    },
    [rtl, sx],
  );

  const fit = useCallback(() => {
    const box = viewport.current?.getBoundingClientRect();
    if (!box || box.width === 0 || nodes.length === 0) {
      setView({ tx: (box?.width ?? 0) / 2, ty: PAD, scale: 1 });
      return;
    }
    const xs = nodes.map((node) => sx(node.x));
    const minX = Math.min(...xs) - FLOW_NODE_WIDTH / 2;
    const maxX = Math.max(...xs) + FLOW_NODE_WIDTH / 2;
    const minY = Math.min(...nodes.map((node) => node.y));
    const maxY = Math.max(...nodes.map((node) => node.y)) + FLOW_NODE_HEIGHT + 24;
    const scale = clamp(Math.min((box.width - PAD * 2) / (maxX - minX), (box.height - PAD * 2) / (maxY - minY)), MIN_SCALE, 1);
    setView({ scale, tx: box.width / 2 - ((minX + maxX) / 2) * scale, ty: PAD - minY * scale });
  }, [nodes, sx]);

  useLayoutEffect(() => {
    if (fitted.current) return;
    fitted.current = true;
    fit();
  }, [fit]);

  const zoom = (factor: number, at?: { x: number; y: number }) =>
    setView((current) => {
      const scale = clamp(current.scale * factor, MIN_SCALE, MAX_SCALE);
      const box = viewport.current?.getBoundingClientRect();
      const px = at?.x ?? (box ? box.width / 2 : 0);
      const py = at?.y ?? (box ? box.height / 2 : 0);
      return { scale, tx: px - ((px - current.tx) / current.scale) * scale, ty: py - ((py - current.ty) / current.scale) * scale };
    });

  /** A point on the screen in canvas units (x already un-mirrored). */
  const toWorld = (clientX: number, clientY: number) => {
    const box = viewport.current?.getBoundingClientRect();
    const x = (clientX - (box?.left ?? 0) - view.tx) / view.scale;
    const y = (clientY - (box?.top ?? 0) - view.ty) / view.scale;
    return { x: rtl ? -x : x, y };
  };

  // Wheel zoom must be able to stop the page from scrolling, so it is not a passive listener.
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const stop = (event: globalThis.WheelEvent) => {
      if (event.ctrlKey || event.metaKey) event.preventDefault();
    };
    element.addEventListener('wheel', stop, { passive: false });
    return () => element.removeEventListener('wheel', stop);
  }, []);

  function onWheel(event: WheelEvent<HTMLDivElement>) {
    if (!(event.ctrlKey || event.metaKey)) return;
    const box = viewport.current?.getBoundingClientRect();
    zoom(event.deltaY < 0 ? 1.1 : 1 / 1.1, { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) });
  }

  function capture(event: PointerEvent) {
    try {
      viewport.current?.setPointerCapture(event.pointerId);
    } catch {
      // Not every environment supports pointer capture (e.g. tests).
    }
  }

  function onBackgroundDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    gesture.current = { kind: 'pan', startX: event.clientX, startY: event.clientY, view, moved: false };
    capture(event);
  }

  function onNodeDown(event: PointerEvent<HTMLElement>, node: FlowNode) {
    event.stopPropagation();
    if (event.button !== 0 || readOnly || node.movable === false) return;
    gesture.current = { kind: 'move', id: node.id, startX: event.clientX, startY: event.clientY, x: node.x, y: node.y, moved: false };
    capture(event);
  }

  function onPortDown(event: PointerEvent<HTMLElement>, node: FlowNode, port: FlowPort) {
    event.stopPropagation();
    if (event.button !== 0 || readOnly) return;
    gesture.current = { kind: 'connect', from: node.id, port };
    const at = toWorld(event.clientX, event.clientY);
    setWire({ from: node.id, port, x: at.x, y: at.y });
    capture(event);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    if (!current) return;
    if (current.kind === 'pan') {
      const dx = event.clientX - current.startX;
      const dy = event.clientY - current.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) current.moved = true;
      setView({ ...current.view, tx: current.view.tx + dx, ty: current.view.ty + dy });
    } else if (current.kind === 'move') {
      const dx = (event.clientX - current.startX) / view.scale;
      const dy = (event.clientY - current.startY) / view.scale;
      if (Math.abs(dx) + Math.abs(dy) > 3) current.moved = true;
      if (current.moved) setDrag({ id: current.id, x: Math.round(current.x + (rtl ? -dx : dx)), y: Math.round(current.y + dy) });
    } else {
      const at = toWorld(event.clientX, event.clientY);
      setWire({ from: current.from, port: current.port, x: at.x, y: at.y });
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    gesture.current = null;
    if (!current) return;
    if (current.kind === 'pan') {
      if (!current.moved) props.onSelect?.(null);
    } else if (current.kind === 'move') {
      if (current.moved && drag) {
        justDragged.current = true;
        props.onMove?.(current.id, drag.x, drag.y);
      }
      setDrag(null);
    } else {
      setWire(null);
      const target = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-flow-node]') : null;
      const to = target?.getAttribute('data-flow-node');
      if (to && to !== current.from) props.onConnect?.(current.from, current.port, to);
    }
  }

  function onNodeKey(event: KeyboardEvent<HTMLElement>, node: FlowNode) {
    const step = event.shiftKey ? 50 : 10;
    const canMove = !readOnly && node.movable !== false;
    const arrows: Record<string, [number, number]> = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [rtl ? step : -step, 0], ArrowRight: [rtl ? -step : step, 0] };
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      props.onSelect?.(node.id);
    } else if (event.key === 'Escape') {
      props.onSelect?.(null);
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && canMove) {
      event.preventDefault();
      props.onDelete?.(node.id);
    } else if (arrows[event.key] && canMove) {
      event.preventDefault();
      const [dx, dy] = arrows[event.key]!;
      props.onMove?.(node.id, node.x + dx, node.y + dy);
    }
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    if (readOnly || !props.onDrop) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    if (readOnly || !props.onDrop) return;
    event.preventDefault();
    const value = event.dataTransfer.getData('text/plain');
    if (!value) return;
    const at = toWorld(event.clientX, event.clientY);
    props.onDrop(value, Math.round(at.x), Math.round(at.y - FLOW_NODE_HEIGHT / 2));
  }

  const paths = edges.flatMap((edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return [];
    const start = portPoint(from, edge.port);
    const end = { x: sx(to.x), y: to.y };
    const bend = Math.max(40, Math.abs(end.y - start.y) / 2);
    return [{ key: `${edge.from}:${edge.port}:${edge.to}`, edge, start, d: `M ${start.x} ${start.y} C ${start.x} ${start.y + bend}, ${end.x} ${end.y - bend}, ${end.x} ${end.y}` }];
  });
  const wireFrom = wire ? byId.get(wire.from) : undefined;
  const wireStart = wire && wireFrom ? portPoint(wireFrom, wire.port) : null;

  const direction = rtl ? 'rtl' : 'ltr';
  return (
    <div className={cx("mkt-flow", props.className)} dir={direction}>
      <div className="mkt-flow-tools" role="toolbar" aria-label={props.label}>
        <Button size="sm" onClick={() => zoom(1.2)}>
          {labels.zoomIn}
        </Button>
        <Button size="sm" onClick={() => zoom(1 / 1.2)}>
          {labels.zoomOut}
        </Button>
        <Button size="sm" onClick={fit}>
          {labels.fit}
        </Button>
        <span className="mkt-flow-zoom" aria-live="polite">
          {Math.round(view.scale * 100)}%
        </span>
      </div>
      <div
        ref={viewport}
        className="mkt-flow-viewport"
        role="group"
        aria-label={props.label}
        data-panning={gesture.current?.kind === 'pan' || undefined}
        onPointerDown={onBackgroundDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          gesture.current = null;
          setDrag(null);
          setWire(null);
        }}
        onWheel={onWheel}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <div className="mkt-flow-world" style={{ transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})` }}>
          <svg className="mkt-flow-lines" width="1" height="1" aria-hidden="true">
            <defs>
              <marker id="mkt-flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" />
              </marker>
            </defs>
            {paths.map((path) => (
              <g key={path.key} className={cx("mkt-flow-edge", path.edge.port !== "next" && `is-${path.edge.port}`)}>
                <path d={path.d} markerEnd="url(#mkt-flow-arrow)" />
                {path.edge.port !== 'next' && (
                  <text x={path.start.x} y={path.start.y + 18} textAnchor="middle">
                    {path.edge.port === 'yes' ? labels.yes : labels.no}
                  </text>
                )}
              </g>
            ))}
            {wire && wireStart && <path className="mkt-flow-wire" d={`M ${wireStart.x} ${wireStart.y} L ${sx(wire.x)} ${wire.y}`} />}
          </svg>
          {placed.map((node) => (
            <div
              key={node.id}
              className={nodeClass(node, props.selected === node.id, drag?.id === node.id)}
              style={{ left: sx(node.x) - FLOW_NODE_WIDTH / 2, top: node.y, width: FLOW_NODE_WIDTH }}
              data-flow-node={node.id}
            >
              <div
                className="mkt-flow-card"
                role="button"
                tabIndex={0}
                aria-pressed={props.selected === node.id}
                aria-label={[node.title, node.subtitle, node.description, ...(node.badges ?? []).map((badge) => badge.text), labels.keyboardHelp].filter(Boolean).join('. ')}
                onPointerDown={(event) => onNodeDown(event, node)}
                onClick={() => {
                  if (justDragged.current) {
                    justDragged.current = false;
                    return;
                  }
                  props.onSelect?.(node.id);
                }}
                onKeyDown={(event) => onNodeKey(event, node)}
              >
                <span className="mkt-flow-head">
                  {node.icon && <Icon name={node.icon} size={16} />}
                  <span className="mkt-flow-title">{node.title}</span>
                </span>
                {node.subtitle && <span className="mkt-flow-sub">{node.subtitle}</span>}
                {(node.badges ?? []).length > 0 && (
                  <span className="mkt-flow-badges">
                    {node.badges!.map((badge) => (
                      <span key={badge.text} className={cx("mkt-flow-badge", `is-${badge.tone ?? "neutral"}`)}>
                        {badge.text}
                      </span>
                    ))}
                  </span>
                )}
              </div>
              {node.stats && <span className="mkt-flow-stats">{node.stats}</span>}
              {!readOnly &&
                node.ports.map((port) => (
                  <span
                    key={port}
                    className={cx("mkt-flow-port", `is-${port}`)}
                    role="presentation"
                    title={labels.port(port)}
                    aria-hidden="true"
                    onPointerDown={(event) => onPortDown(event, node, port)}
                  />
                ))}
            </div>
          ))}
        </div>
        {props.overlay && <div className="mkt-flow-overlay">{props.overlay}</div>}
      </div>
    </div>
  );
}

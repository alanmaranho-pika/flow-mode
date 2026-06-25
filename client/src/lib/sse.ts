/**
 * Singleton EventSource for /events. Ported from Pika-Editor (client/src/sse.ts).
 *
 * Why singleton: each component opening its own `new EventSource('/events')`
 * quickly blows past the browser's per-origin HTTP/1.1 connection limit (6 in
 * Chromium). Once saturated, new requests — including image <src> fetches —
 * queue forever. Vite HMR makes it worse (reloads mount fresh subscriptions
 * while old ones leak). Solution: one shared EventSource for the page lifetime;
 * components register a callback via subscribe() and get a dispose() back.
 */

import type { ServerEvent } from "./serverEvents";

type Listener = (ev: ServerEvent) => void;

const listeners = new Set<Listener>();
let es: EventSource | null = null;

function ensureOpen(): void {
  if (es || typeof window === "undefined") return;
  es = new EventSource("/events");
  es.addEventListener("message", (msg) => {
    let parsed: ServerEvent;
    try {
      parsed = JSON.parse(msg.data);
    } catch {
      return;
    }
    for (const fn of listeners) {
      try {
        fn(parsed);
      } catch {
        /* listeners shouldn't throw */
      }
    }
  });
  es.onerror = () => {
    // EventSource auto-reconnects; don't tear down on transient blips.
  };
}

/** Subscribe to all SSE messages. Returns an idempotent dispose function. */
export function subscribeServerEvents(fn: Listener): () => void {
  ensureOpen();
  listeners.add(fn);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    listeners.delete(fn);
    // Deliberately keep the EventSource open for the page lifetime (HMR churn).
  };
}

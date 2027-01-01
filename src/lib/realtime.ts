export type RealtimeEventName =
  | 'ready'
  | 'dm:new'
  | 'dm:typing'
  | 'dm:read'
  | 'group:new'
  | 'notification:new'
  | 'notification:removed'
  | 'call:incoming'
  | 'monetization:updated'
  | 'chronicle:viewed'
  | 'post:viewed';

type Listener = (payload: unknown) => void;

let eventSource: EventSource | null = null;
let activeUserId: number | null = null;
let reconnectTimer: number | null = null;
const listenersByEvent = new Map<string, Set<Listener>>();

function dispatch(eventName: string, payload: unknown): void {
  const handlers = listenersByEvent.get(eventName);
  if (!handlers || handlers.size === 0) return;
  for (const fn of Array.from(handlers)) {
    try {
      fn(payload);
    } catch {
      // keep other subscribers healthy
    }
  }
}

function attachEventHandlers(es: EventSource): void {
  const events: RealtimeEventName[] = [
    'ready',
    'dm:new',
    'dm:typing',
    'dm:read',
    'group:new',
    'notification:new',
    'notification:removed',
    'call:incoming',
    'monetization:updated',
    'chronicle:viewed',
    'post:viewed',
  ];
  for (const ev of events) {
    es.addEventListener(ev, (raw) => {
      const msg = raw as MessageEvent<string>;
      let parsed: unknown = null;
      if (msg.data) {
        try {
          parsed = JSON.parse(msg.data);
        } catch {
          parsed = null;
        }
      }
      dispatch(ev, parsed);
    });
  }
}

export function disconnectRealtime(): void {
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  activeUserId = null;
}

export function connectRealtime(userId: number | null): void {
  if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
  if (!userId) {
    disconnectRealtime();
    return;
  }
  if (activeUserId === userId && eventSource && eventSource.readyState !== EventSource.CLOSED) {
    return;
  }
  disconnectRealtime();
  activeUserId = userId;

  const openStream = () => {
    if (activeUserId !== userId) return;
    try {
      const es = new EventSource('/api/realtime/stream', { withCredentials: true });
      eventSource = es;
      attachEventHandlers(es);
      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED && activeUserId === userId) {
          eventSource = null;
          if (reconnectTimer === null) {
            reconnectTimer = window.setTimeout(() => {
              reconnectTimer = null;
              openStream();
            }, 3000);
          }
        }
      };
    } catch {
      // gracefully fall back to polling if EventSource is blocked
    }
  };

  openStream();
}

export function subscribeRealtime<T = unknown>(
  eventName: RealtimeEventName,
  handler: (payload: T) => void
): () => void {
  let set = listenersByEvent.get(eventName);
  if (!set) {
    set = new Set();
    listenersByEvent.set(eventName, set);
  }
  const wrapped: Listener = (payload) => handler(payload as T);
  set.add(wrapped);
  return () => {
    const current = listenersByEvent.get(eventName);
    if (!current) return;
    current.delete(wrapped);
    if (current.size === 0) {
      listenersByEvent.delete(eventName);
    }
  };
}

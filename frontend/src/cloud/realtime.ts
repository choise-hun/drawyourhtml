import { CloudError, type CloudApi } from './api';

const PROTOCOL = 'dyh.collaboration.v1';
const RETRY_SECONDS = [1, 2, 4, 8, 16, 30];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Role = 'owner' | 'editor' | 'viewer';
type RealtimeHandlers = {
  onState: (state: 'connecting' | 'disconnected' | 'ready' | 'access-check') => void;
  /** Confirms that the caller's current REST authorization and file check succeeded. */
  onReady: (signal: AbortSignal) => Promise<boolean>;
  onInvalidate: (signal: AbortSignal) => void;
  onPresence: (onlineUserIds: string[]) => void;
};

type Message =
  | { type: 'ready'; role: Role; expiresAt: string }
  | { type: 'invalidate' }
  | { type: 'presence'; onlineUserIds: string[] };

function readMessage(data: unknown, projectId: string): Message | null {
  if (typeof data !== 'string') return null;
  try {
    const value: unknown = JSON.parse(data);
    if (value === null || typeof value !== 'object' || !('projectId' in value) ||
        value.projectId !== projectId || !('type' in value)) return null;
    if (value.type === 'invalidate') return { type: 'invalidate' };
    if (value.type === 'ready' && 'role' in value && 'expiresAt' in value &&
        (value.role === 'owner' || value.role === 'editor' || value.role === 'viewer') &&
        typeof value.expiresAt === 'string' && Number.isFinite(Date.parse(value.expiresAt))) {
      return { type: 'ready', role: value.role, expiresAt: value.expiresAt };
    }
    if (value.type === 'presence' && 'onlineUserIds' in value &&
        Array.isArray(value.onlineUserIds) && value.onlineUserIds.length <= 51 &&
        value.onlineUserIds.every((id: unknown) => typeof id === 'string' && UUID.test(id))) {
      return { type: 'presence', onlineUserIds: value.onlineUserIds };
    }
  } catch {
    // Invalid JSON is a protocol failure, handled by the caller.
  }
  return null;
}

/** One project and account generation. Dispose before changing either or leaving the view. */
export function connectRealtime(
  api: Pick<CloudApi, 'realtimeUrl' | 'createRealtimeTicket'>,
  projectId: string,
  handlers: RealtimeHandlers,
): () => void {
  const lifetime = new AbortController();
  let attempt: AbortController | undefined;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  function disconnect() {
    attempt?.abort();
    attempt = undefined;
    socket?.close(1000);
    socket = undefined;
  }

  function retryLater() {
    if (lifetime.signal.aborted) return;
    const seconds = RETRY_SECONDS[Math.min(failures++, RETRY_SECONDS.length - 1)];
    retry = setTimeout(() => void connect(), seconds * (1 + 0.25 * Math.random()) * 1000);
    handlers.onState('disconnected');
  }

  async function connect() {
    if (lifetime.signal.aborted) return;
    const current = new AbortController();
    attempt = current;
    const signal = current.signal;
    const fail = () => {
      if (signal.aborted) return;
      disconnect();
      retryLater();
    };

    handlers.onState('connecting');
    try {
      const url = api.realtimeUrl();
      const { ticket } = await api.createRealtimeTicket(projectId, signal);
      if (signal.aborted) return;
      const ws = new WebSocket(url, PROTOCOL);
      socket = ws;
      let authenticated = false;
      let validated = false;
      let invalidated = false;
      let latestPresence: string[] | undefined;

      ws.onopen = () => {
        if (!signal.aborted) ws.send(JSON.stringify({ type: 'auth', ticket }));
      };
      ws.onclose = (event) => {
        if (signal.aborted) return;
        disconnect();
        if (event.code === 4404) handlers.onState('access-check');
        else retryLater();
      };
      ws.onmessage = async (event) => {
        if (signal.aborted) return;
        const message = readMessage(event.data, projectId.toLowerCase());
        if (!message || (message.type === 'ready') === authenticated) {
          fail();
          return;
        }
        if (message.type === 'ready') {
          authenticated = true;
          try {
            const ok = await handlers.onReady(signal);
            if (signal.aborted) return;
            if (!ok) { fail(); return; }
          } catch {
            fail();
            return;
          }
          failures = 0;
          validated = true;
          handlers.onState('ready');
          if (signal.aborted) return;
          if (latestPresence) handlers.onPresence(latestPresence);
          if (invalidated && !signal.aborted) handlers.onInvalidate(signal);
        } else if (message.type === 'presence') {
          if (validated) handlers.onPresence(message.onlineUserIds);
          else latestPresence = message.onlineUserIds;
        } else if (validated) {
          handlers.onInvalidate(signal);
        } else {
          invalidated = true;
        }
      };
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof CloudError && (error.status === 401 || (error.status === 404 && error.code === 'NOT_FOUND'))) {
        disconnect();
        handlers.onState('access-check');
        return;
      }
      fail();
    }
  }

  void connect();
  return () => {
    lifetime.abort();
    clearTimeout(retry);
    disconnect();
  };
}

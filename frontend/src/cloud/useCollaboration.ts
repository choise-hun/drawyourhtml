import { useLayoutEffect, useRef, useState } from 'react';
import type { CloudApi } from './api';
import { connectRealtime } from './realtime';

type ChannelState = 'connecting' | 'disconnected' | 'ready' | 'access-check';
type Check = (signal: AbortSignal, lock: boolean) => Promise<boolean>;

/** The Home sharing window and the editor lease the same single project channel. */
export function useCollaboration(api: CloudApi | null, pid: string | null, scope: string, ownerEditor: boolean, check: Check) {
  const checkCurrent = useRef(check);
  const ownerEditing = useRef(ownerEditor);
  const checkAgain = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    checkCurrent.current = check;
    ownerEditing.current = ownerEditor;
  });
  const [channel, setChannel] = useState<{
    api: CloudApi; pid: string; state: ChannelState; presence: string[] | null; pulse: number;
  } | null>(null);
  useLayoutEffect(() => {
    if (!api || !pid) {
      setChannel(null);
      return;
    }
    const life = new AbortController();
    let running: Promise<boolean> | null = null;
    let pending = false;
    let lockNext = false;
    let disposeChannel: (() => void) | undefined;
    let needsReconnect = false;
    const update = (update: (current: NonNullable<typeof channel>) => NonNullable<typeof channel>) => {
      if (!life.signal.aborted) setChannel((current) => current?.api === api && current.pid === pid ? update(current) : current);
    };
    const run = (lock = false) => {
      pending = true;
      lockNext ||= lock;
      if (running) return running;
      running = (async () => {
        let ok = false;
        while (pending && !life.signal.aborted) {
          const accessCheck = lockNext;
          pending = lockNext = false;
          ok = await checkCurrent.current(life.signal, accessCheck);
          update((current) => ({ ...current, pulse: current.pulse + 1 }));
        }
        return ok;
      })().finally(() => { running = null; });
      return running;
    };
    function connect() {
      disposeChannel?.();
      needsReconnect = false;
      let wasReady = false;
      disposeChannel = connectRealtime(api!, pid!, {
        onState(state) {
          update((current) => ({ ...current, state, presence: null }));
          if (state === 'access-check') {
            needsReconnect = true;
            void run(true);
          } else if (state === 'ready') wasReady = true;
          else if (state === 'disconnected' && wasReady) {
            wasReady = false;
            void run();
          }
        },
        onReady: () => run(),
        onInvalidate: () => void run(),
        onPresence: (presence) => update((current) => ({ ...current, presence })),
      });
    }
    const recheck = () => {
      if (document.visibilityState !== 'visible') return;
      void run().then((ok) => {
        if (ok && needsReconnect && !life.signal.aborted) connect();
      });
    };
    const back = () => {
      if (document.visibilityState !== 'visible') return;
      // The owner editor already refreshes on return and online through ProjectSession.
      if (!ownerEditing.current) recheck();
      else if (needsReconnect) connect();
    };
    setChannel({ api, pid, state: 'connecting', presence: null, pulse: 0 });
    connect();
    checkAgain.current = recheck;
    const timer = setInterval(recheck, 30000);
    window.addEventListener('focus', back);
    window.addEventListener('online', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      checkAgain.current = null;
      life.abort();
      disposeChannel?.();
      clearInterval(timer);
      window.removeEventListener('focus', back);
      window.removeEventListener('online', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [api, pid]);
  useLayoutEffect(() => { checkAgain.current?.(); }, [api, pid, scope]);
  return channel?.api === api && channel?.pid === pid ? channel : null;
}

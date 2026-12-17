// TPL-2c 담은 화면·부품의 원본을 읽어 버전을 확인한다(명세 §3.1 적재). 정제·조립 도구는 선택함에서만 읽는다.
import { useEffect, useRef, useState } from 'react';
import { refKey, type Item } from './catalog';
import type { Texts } from './compose';

/** 읽기가 이보다 길면 중단하고 다시 읽게 한다(S-10) */
const LOAD_LIMIT = 10000;

/** 확인한 원본과 조립 함수 */
export type Kit = { texts: Texts; lib: typeof import('./compose') };
export type KitState = {
  /** 읽는 중이면 null */
  kit: Kit | null;
  /** 원본을 못 읽었거나 목록의 선언과 어긋난 항목 */
  failed: Item[];
  retry: () => void;
};

export function useKit(items: Item[]): KitState {
  const framed = items.filter((i) => i.kind === 'screen' || i.kind === 'part');
  const sig = framed.map(refKey).sort().join();
  const [attempt, setAttempt] = useState(0);
  const want = sig + '#' + attempt;
  const [done, setDone] = useState<{ of: string; kit: Kit | null; failed: Item[] }>({ of: '', kit: null, failed: [] });
  const texts = useRef(new Map<string, string>());

  // 선택이 같으면 다시 그려져도 새로 읽지 않는다(sig). 늦게 끝난 이전 읽기는 signal로 버린다.
  useEffect(() => {
    if (!sig) return;
    const stop = new AbortController(), limit = new AbortController();
    const timer = setTimeout(() => limit.abort(), LOAD_LIMIT);
    const signal = AbortSignal.any([stop.signal, limit.signal]);
    void (async () => {
      let kit: Kit | null = null, failed = framed;
      try {
        const [lib, { loadSource }] = await Promise.all([import('./compose'), import('./importTemplate')]);
        const missing = framed.filter((i) => !texts.current.has(refKey(i)));
        const read = await Promise.allSettled(missing.map(async (item) => {
          const text = await loadSource(item, signal);
          lib.checkSource(item, text);
          return text;
        }));
        read.forEach((r, n) => r.status === 'fulfilled' && texts.current.set(refKey(missing[n]), r.value));
        failed = missing.filter((_, n) => read[n].status === 'rejected');
        kit = { texts: new Map(texts.current), lib };
      } catch (err) {
        // 조립 도구 자체를 못 읽었다. 전부 못 연 것으로 알리고 다시 읽게 한다
        console.error('템플릿 도구를 읽지 못했어요', err);
      } finally {
        clearTimeout(timer);
      }
      if (!stop.signal.aborted) setDone({ of: want, kit, failed });
    })();
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [want]);

  const ready = done.of === want;
  return { kit: ready ? done.kit : null, failed: ready ? done.failed : [], retry: () => setAttempt((n) => n + 1) };
}

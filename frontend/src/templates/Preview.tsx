// TPL-2c 조합 미리보기(명세 §2.1 중앙, §5.1 프리뷰): 조립한 화면을 가져올 폭 그대로 보여 준다.
// 응답을 받기 전에는 담은 화면을 기본 부품으로, 통과한 뒤에는 그 조합과 폭으로 고정해 보여 준다(V9).
import React, { Suspense, lazy, useMemo, useState } from 'react';
import { SOURCE_INVALID, refKey, type Item } from './catalog';
import { starterParts, type Accepted } from './brief';
import type { Combo, Mode } from './compose';
import type { Resolved } from './selection';
import type { KitState } from './useKit';

/** 정제 도구와 함께 읽는다 */
const ComposedPreview = lazy(() => import('./SourcePreview').then((m) => ({ default: m.ComposedPreview })));
const SOURCE_FAILED = '템플릿을 열 수 없어요';

export type Assembly = {
  /** 응답이 통과한 조합이면 true. 이때만 가져올 수 있다 */
  fixed: boolean;
  combo: Combo | null;
  html: string | null;
  /** 만들 수 없는 이유. 읽는 중이면 빈 글 */
  why: string;
  screens: Item[];
  screen: Item | null;
  width: number;
  mode: Mode;
  setScreen: (key: string) => void;
  setWidth: (w: number) => void;
  setMode: (m: Mode) => void;
};

/** 미리보기와 `편집기로 가져오기`가 함께 쓰는 조립 값 */
export function useAssembly(resolved: Resolved, rev: number, choice: Accepted | null, items: Item[], source: KitState): Assembly {
  const [at, setAt] = useState<{ screen: string; width: number }>({ screen: '', width: 0 });
  const [mode, setMode] = useState<Mode>('light');
  const { theme } = resolved;
  const screens = resolved.picked.filter((i) => i.kind === 'screen');
  const picked = screens.find((i) => refKey(i) === at.screen) ?? screens[0] ?? null;
  const can = (w: number) => !!picked && !!theme && 'parts' in starterParts(resolved, picked, w, theme);
  const widths = picked?.widths ?? [];
  const width = choice?.width ?? (widths.includes(at.width) ? at.width : widths.find(can) ?? widths[0] ?? 0);
  const { kit } = source;

  const made = useMemo((): Pick<Assembly, 'combo' | 'html' | 'why'> => {
    const no = (why: string) => ({ combo: null, html: null, why });
    let combo: Combo | null = null;
    if (choice) {
      combo = kit && kit.lib.comboOf(choice, items, mode);
      if (kit && !combo) return no(SOURCE_FAILED);
    } else {
      if (!picked) return no('화면 후보를 담으면 여기에서 미리 볼 수 있어요');
      if (!theme) return no('테마를 고르면 여기에서 미리 볼 수 있어요');
      const start = starterParts(resolved, picked, width, theme);
      if ('why' in start) return no(`${width}px로 만들 수 없어요 · ${start.why}`);
      combo = { screen: picked, width, theme, mode, parts: start.parts, copy: {} };
    }
    if (source.failed.length) return no(SOURCE_FAILED);
    if (!kit || !combo) return no('');
    try {
      return { combo, html: kit.lib.compose(combo, kit.texts), why: '' };
    } catch (err) {
      if (err instanceof Error && err.message === SOURCE_INVALID) return no(SOURCE_FAILED);
      throw err;
    }
    // resolved는 그릴 때마다 새로 만들어지므로 넣지 않고, 선택이 바뀔 때 오르는 rev를 본다
  }, [kit, rev, choice, items, mode, picked, width, theme, source.failed.length]);

  return {
    ...made, fixed: !!choice, screens, screen: choice ? made.combo?.screen ?? null : picked, width, mode,
    setScreen: (screen) => setAt({ screen, width: 0 }),
    setWidth: (w) => setAt({ screen: picked ? refKey(picked) : '', width: w }),
    setMode,
  };
}

export function Preview({ assembly: a, retry }: { assembly: Assembly; retry: () => void }) {
  const lead = (
    <>
      {!a.fixed && a.screens.length > 1 && a.screen && (
        <select className="home-sort asm-screen" aria-label="미리 볼 화면" value={refKey(a.screen)}
          onChange={(ev) => a.setScreen(ev.target.value)}>
          {a.screens.map((s) => <option key={refKey(s)} value={refKey(s)}>{s.title}</option>)}
        </select>
      )}
      {!a.fixed && a.screen && (a.screen.widths ?? []).length > 1 && (
        <div className="tpl-choice" role="group" aria-label="미리보기 폭">
          {a.screen.widths!.map((w) => (
            <button key={w} aria-pressed={w === a.width} onClick={() => a.setWidth(w)}>{w}px</button>
          ))}
        </div>
      )}
      <div className="tpl-choice" role="group" aria-label="밝기">
        {(['light', 'dark'] as const).map((m) => (
          <button key={m} aria-pressed={a.mode === m} onClick={() => a.setMode(m)}>{m === 'light' ? '밝게' : '어둡게'}</button>
        ))}
      </div>
    </>
  );
  if (a.html === null || !a.combo)
    return (
      <>
        <div className="tpl-choices">{lead}</div>
        <div className="tpl-preview" aria-busy={!a.why}>
          <p role="status">{a.why || '불러오는 중…'}</p>
          {a.why === SOURCE_FAILED && <button className="asm-retry" onClick={retry}>다시 읽기</button>}
        </div>
      </>
    );
  return (
    <Suspense fallback={<div className="tpl-preview" aria-busy="true"><p role="status">불러오는 중…</p></div>}>
      <ComposedPreview item={a.combo.screen} html={a.html} width={a.width} lead={lead} />
    </Suspense>
  );
}

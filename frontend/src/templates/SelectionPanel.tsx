// TPL-2a 선택함 본문(명세 §3.2, 화면계약_TPL_선택함.md): 담은 후보·함께 필요함·테마 하나.
// TPL-2b: `AI 요청`(기획·초안 요청 복사와 응답 검증)을 연다. TODO(stub): 3분할 조립·프리뷰·편집기로 가져오기(TPL-2c)는 이 본문을 이어받는다. 갈 곳이 없는 버튼을 먼저 두지 않는다.
import React from 'react';
import { KIND_LABEL, refKey, type Item, type Ref } from './catalog';
import type { BriefMemory } from './brief';
import { summarize, type Resolved } from './selection';

type Props = {
  resolved: Resolved;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  onOpen: (item: Item) => void;
  onRemove: (item: Item) => void;
  onDropLost: (ref: Ref) => void;
  onTheme: (theme: Item) => void;
  onFind: () => void;
  brief: BriefMemory;
  /** AI 요청 창을 연다. 누른 버튼을 넘겨 닫을 때 초점을 돌려준다 */
  onAsk: (from: HTMLElement) => void;
  rev: number;
};

const SWATCH = ['bg1', 'text1', 'accent'] as const;

export function SelectionPanel({ resolved, headRef, onOpen, onRemove, onDropLost, onTheme, onFind, brief, onAsk, rev }: Props) {
  const { picked, lost, needed, required, themes, theme, unsupported } = resolved;
  const sum = summarize(resolved);
  const empty = !picked.length && !lost.length;

  /** 지운 행의 다음(없으면 앞) 빼기 버튼으로 초점을 옮긴다. 마지막이면 제목으로 간다. */
  const remove = (ev: React.MouseEvent<HTMLButtonElement>, run: () => void) => {
    const all = [...ev.currentTarget.closest('.tpl-bag')!.querySelectorAll<HTMLButtonElement>('[data-remove]')];
    const at = all.indexOf(ev.currentTarget);
    (all[at + 1] ?? all[at - 1] ?? headRef.current)?.focus();
    run();
  };

  return (
    <div className="tpl-bag" data-layout-ignore="G1: 본문 세로 스크롤 아래로 이어지는 선택함">
      <div className="tpl-bag-head">
        <h2 ref={headRef} tabIndex={-1}>선택함</h2>
        {!empty && <button className="tpl-ask" onClick={(ev) => onAsk(ev.currentTarget)}>AI 요청</button>}
      </div>
      {empty ? (
        <div className="home-empty">
          <p>아직 담은 후보가 없어요</p>
          <button onClick={onFind}>템플릿 찾기</button>
        </div>
      ) : (
        <>
          <p className="tpl-bag-sum">
            화면 {sum.screen} · 부품 {sum.part} · 동작 {sum.pattern}{sum.needed > 0 && ` · 함께 필요 ${sum.needed}`}
          </p>
          {(['plan', 'draft'] as const).map((ph) => {
            const a = brief.accepted[ph];
            return a && a.rev === rev && (
              <p key={ph} className="tpl-bag-hint" data-accepted={ph}>
                {ph === 'plan' ? '기획' : '초안'} 응답 통과 · {picked.find((i) => i.id === a.screen.id)?.title ?? a.screen.id}
                {a.result === 'partial_fit' && ' (AI 보완 항목 있음)'}
              </p>
            );
          })}
          <section aria-labelledby="tpl-bag-picked">
            <h3 id="tpl-bag-picked">담은 후보</h3>
            <ul className="tpl-bag-list">
              {picked.map((i) => (
                <li key={refKey(i)}>
                  <button className="tpl-bag-name" onClick={() => onOpen(i)}
                    data-layout-ignore="G3: 긴 템플릿 이름 한 줄 말줄임(전체 이름은 title)" title={i.title}>
                    {i.title}
                  </button>
                  <span className="tpl-bag-meta">
                    {KIND_LABEL[i.kind]} · v{i.version}{required.has(refKey(i)) && ' · 다른 후보에도 필요'}
                  </span>
                  <button className="tpl-bag-remove" data-remove aria-label={i.title + ' 후보에서 빼기'}
                    onClick={(ev) => remove(ev, () => onRemove(i))}>
                    빼기
                  </button>
                </li>
              ))}
              {lost.map((r) => (
                <li key={refKey(r)}>
                  <span className="tpl-bag-name">{r.id}</span>
                  <span className="tpl-bag-meta">v{r.version} · 지금 목록에 없어서 열 수 없어요</span>
                  <button className="tpl-bag-remove" data-remove aria-label={r.id + ' 후보에서 빼기'}
                    onClick={(ev) => remove(ev, () => onDropLost(r))}>
                    빼기
                  </button>
                </li>
              ))}
            </ul>
          </section>
          {needed.length > 0 && (
            <section aria-labelledby="tpl-bag-needed">
              <h3 id="tpl-bag-needed">함께 필요함</h3>
              <ul className="tpl-bag-list">
                {needed.map(({ item, by }) => (
                  <li key={refKey(item)}>
                    <button className="tpl-bag-name" onClick={() => onOpen(item)}
                      data-layout-ignore="G3: 긴 템플릿 이름 한 줄 말줄임(전체 이름은 title)" title={item.title}>
                      {item.title}
                    </button>
                    <span className="tpl-bag-meta">{KIND_LABEL[item.kind]} · v{item.version} · {by.map((p) => p.title).join(', ')}에 필요</span>
                  </li>
                ))}
              </ul>
              <p className="tpl-bag-hint">필요한 후보를 빼야 함께 사라져요.</p>
            </section>
          )}
          {themes.length > 0 && (
            <fieldset className="tpl-theme">
              <legend>테마</legend>
              <p className="tpl-bag-hint">하나만 고를 수 있어요. 바꿔도 담은 후보는 그대로예요.</p>
              {themes.map((t) => (
                <label key={refKey(t)} className="tpl-theme-opt" data-layout-ignore="G7a: 행 전체(label)가 누르는 자리, 높이 40px">
                  <input type="radio" name="tpl-theme" checked={theme ? refKey(theme) === refKey(t) : false}
                    onChange={() => onTheme(t)} />
                  <span className="tpl-theme-name">{t.title}</span>
                  <span className="tpl-swatch" aria-hidden="true" data-layout-ignore="G5b: 테마 견본은 카탈로그의 색 값을 그대로 보여 준다">
                    {(['light', 'dark'] as const).flatMap((mode) =>
                      SWATCH.map((role) => <i key={mode + role} style={{ background: t[mode]?.[role] }} />))}
                  </span>
                  <span className="tpl-theme-sum">{t.summary}</span>
                </label>
              ))}
              {!theme && <p className="tpl-bag-hint">테마를 아직 고르지 않았어요</p>}
              {theme && unsupported.length > 0 && (
                <p className="tpl-bag-warn">이 테마를 지원하지 않는 후보: {unsupported.map((i) => i.title).join(', ')}</p>
              )}
            </fieldset>
          )}
        </>
      )}
    </div>
  );
}

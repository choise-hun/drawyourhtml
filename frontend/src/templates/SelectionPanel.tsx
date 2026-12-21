// TPL-2a 선택함 본문(명세 §3.2, 화면계약_TPL_선택함.md): 담은 후보·함께 필요함·테마 하나.
// TPL-2c: 조립 3분할(시안 정할 것 3 후보 A) — 왼쪽 계층 요약·테마, 가운데 조합 미리보기, 오른쪽 출력(요청·응답·토큰).
// 응답이 통과한 조합이 있을 때만 `편집기로 가져오기`를 둔다. 1150~1279px에서는 오른쪽 칸을 버튼으로 열고 닫는다.
import React, { useState } from 'react';
import { KIND_LABEL, refKey, type Item, type Ref } from './catalog';
import { activeChoice, freshRequest, type Accepted, type BriefMemory } from './brief';
import { ADDED, ChoiceDetail, PHASE_LABEL } from './ChoiceDialog';
import { TOKEN_NOTE, compileAll, DESIGN_FILE } from './compile';
import type { Combo, Mode } from './compose';
import { CopyBody, FileTabs, tabId } from './FileViews';
import { Preview, useAssembly } from './Preview';
import { resolveRules, type RuleSet } from './rules';
import { summarize, type Resolved } from './selection';
import { ROLE_LABEL, ThemeEditor } from './ThemeEditor';
import type { KitState } from './useKit';
import type { UserTheme } from './userThemes';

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
  items: Item[];
  /** 담은 후보의 원본 */
  source: KitState;
  onImport: (item: Item, width: number, trigger: HTMLElement, combo: Combo) => void;
  /** 출력 칸의 DESIGN.md와 내 테마(TPL-3c) */
  rules: RuleSet;
  catalogVersion: number;
  themes: UserTheme[];
  onCopyTheme: () => string | null;
  onEditTheme: (theme: UserTheme) => void;
  onDeleteTheme: (id: string) => void;
};

const SWATCH = ['bg1', 'text1', 'accent'] as const;

/**
 * 오른쪽 칸. `요청` 탭은 복사한 요청·통과한 조합의 근거·테마 값,
 * `DESIGN.md` 탭은 AI 규칙 화면과 같은 파일 본문이다(TPL-3c, 화면계약_TPL_선택함.md §9).
 */
function Output({ brief, rev, choice, items, theme, mode, rules, catalogVersion }: {
  brief: BriefMemory; rev: number; choice: Accepted | null; items: Item[]; theme: Item | null; mode: Mode;
  rules: RuleSet; catalogVersion: number;
}) {
  const [tab, setTab] = useState('request');
  const request = freshRequest(brief, rev, brief.input.width);
  const tokens = theme?.[mode];
  /** 그 화면의 `만들 내용`과 무관하게 디자인 규격만 만든다 */
  const design = () => {
    const set: RuleSet = { ...rules, tracks: ['B'] };
    const res = resolveRules(set, items, theme);
    const file = compileAll(set, res, theme, catalogVersion).files.find((f) => f.path === DESIGN_FILE);
    if (!file) {
      const why = res.issues.filter((i) => i.level === 'block').map((i) => i.message);
      return <p className="tpl-bag-hint">{why.join(' · ') || '테마를 고르면 만들 수 있어요'}</p>;
    }
    return (
      <>
        <p className="rule-meta"><span>약 {file.tokens.now} 토큰 · {TOKEN_NOTE}</span></p>
        <CopyBody name={file.path} body={file.body} />
      </>
    );
  };
  return (
    <aside id="asm-out" className="asm-out" aria-label="출력" data-align-group="asm:top">
      <FileTabs label="출력 종류" panel="asm-out-panel" align="out-tabs:top,height" active={tab} onPick={setTab}
        items={[{ id: 'request', text: '요청' }, { id: 'design', text: DESIGN_FILE }]} />
      <div id="asm-out-panel" role="tabpanel" aria-labelledby={tabId('asm-out-panel', tab)} className="rule-panel">
        {tab === 'design' ? design() : (
          <>
            {request ? (
              <textarea aria-label={PHASE_LABEL[request.phase] + ' 요청 전문'} rows={6} readOnly value={request.text}
                onFocus={(ev) => ev.target.select()} />
            ) : (
              <p className="tpl-bag-hint">{brief.request ? '선택이 바뀌었어요. 요청을 다시 복사해 주세요' : '아직 복사한 요청이 없어요'}</p>
            )}
            {choice && (
              <>
                <h3>고른 조합</h3>
                <div className="asm-why"><ChoiceDetail choice={choice} items={items} /></div>
              </>
            )}
            {theme && tokens && (
              <>
                <h3>토큰 · {mode === 'light' ? '밝게' : '어둡게'}</h3>
                <ul className="asm-tokens">
                  {Object.entries(tokens).map(([role, value]) => (
                    <li key={role}>
                      <i style={{ background: value }} data-layout-ignore="G5b: 테마 견본은 카탈로그의 색 값을 그대로 보여 준다" />
                      <span>{ROLE_LABEL[role]}</span>
                      <code>{value}</code>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}

export function SelectionPanel({
  resolved, headRef, onOpen, onRemove, onDropLost, onTheme, onFind, brief, onAsk, rev, items, source, onImport,
  rules, catalogVersion, themes: own, onCopyTheme, onEditTheme, onDeleteTheme,
}: Props) {
  const { picked, lost, needed, required, themes, theme, unsupported } = resolved;
  const sum = summarize(resolved);
  const empty = !picked.length && !lost.length;
  const choice = activeChoice(brief, rev);
  const assembly = useAssembly(resolved, rev, choice, items, source);
  const [out, setOut] = useState(false);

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
        {!empty && (
          <div className="asm-actions">
            <button className="asm-toggle" aria-expanded={out} aria-controls="asm-out" onClick={() => setOut(!out)}>
              {out ? '출력 숨기기' : '출력 보기'}
            </button>
            <button className="tpl-ask" data-second={choice ? true : undefined} onClick={(ev) => onAsk(ev.currentTarget)}>AI 요청</button>
            {choice && (
              <button className="asm-import" disabled={!assembly.html}
                onClick={(ev) => assembly.combo && onImport(assembly.combo.screen, assembly.width, ev.currentTarget, assembly.combo)}>
                {choice.result === 'partial_fit' ? '확인 후 편집기로 가져오기' : '편집기로 가져오기'}
              </button>
            )}
          </div>
        )}
      </div>
      {empty ? (
        <div className="home-empty">
          <p>아직 담은 후보가 없어요</p>
          <button onClick={onFind}>템플릿 찾기</button>
        </div>
      ) : (
        <div className={'asm' + (out ? ' open' : '')}>
          <div className="asm-left" data-align-group="asm:top">
            <p className="tpl-bag-sum">
              화면 {sum.screen} · 부품 {sum.part} · 동작 {sum.pattern}{sum.needed > 0 && ` · 함께 필요 ${sum.needed}`}
            </p>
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
                    </label>
                ))}
                <p className="tpl-bag-hint">{theme ? theme.summary : '테마를 아직 고르지 않았어요'}</p>
                {theme && unsupported.length > 0 && (
                  <p className="tpl-bag-warn">이 테마를 지원하지 않는 후보: {unsupported.map((i) => i.title).join(', ')}</p>
                )}
              </fieldset>
            )}
            {theme && (
              <ThemeEditor theme={theme} own={own.find((t) => t.id === theme.id) ?? null} count={own.length}
                onCopy={onCopyTheme} onChange={onEditTheme} onDelete={() => onDeleteTheme(theme.id)} />
            )}
          </div>
          <section className="asm-mid" aria-label="조합 미리보기" data-align-group="asm:top">
            {(['plan', 'draft'] as const).map((ph) => {
              const a = brief.accepted[ph];
              return a && a.rev === rev && (
                <p key={ph} className="asm-note" data-accepted={ph}>
                  {PHASE_LABEL[ph]} 응답 통과 · {picked.find((i) => i.id === a.screen.id)?.title ?? a.screen.id} · {a.width}px
                  {a.result === 'partial_fit' && ' (AI 보완 항목 있음)'}
                </p>
              );
            })}
            <Preview assembly={assembly} retry={source.retry} />
            {choice && choice.proposedAdditions.length > 0 && (
              <div className="asm-added" role="note">
                <p>{ADDED}</p>
                <ul>{choice.proposedAdditions.map((x) => <li key={x.area + x.description}>{x.area}: {x.description}</li>)}</ul>
                <p>미리보기에는 넣지 않았어요. 가져온 뒤 직접 더하거나 후보를 추가해 주세요.</p>
              </div>
            )}
            {choice && assembly.screen?.format === 'single' && (assembly.screen.states ?? []).length > 1 && (
              <p className="tpl-bag-hint">편집기에는 정상 상태 한 장을 가져가요.</p>
            )}
          </section>
          <Output brief={brief} rev={rev} choice={choice} items={items} theme={theme} mode={assembly.mode}
            rules={rules} catalogVersion={catalogVersion} />
        </div>
      )}
    </div>
  );
}

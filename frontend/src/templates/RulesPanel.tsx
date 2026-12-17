// TPL-3a AI 규칙 본문(명세 §2.1·§5.1, 시안 정할 것 3 후보 A, 화면계약_TPL_AI규칙.md).
// 왼쪽 빠른 시작·모델·범위, 가운데 팩과 잠긴 고정 규칙, 오른쪽 확인할 점과 모델별로 들어갈 규칙.
// 판정은 rules.ts가 하고 여기서는 고른 값과 결과만 보여 준다. 규칙 본문은 늘 글자로만 넣는다.
import React, { useRef, useState } from 'react';
import { MODELS, refKey, validBody, type Item, type Model, type Strength } from './catalog';
import {
  BUNDLES, MODEL_FILE, MODEL_LABEL, STAGES, STAGE_LABEL, TRACK_LABEL, editPack, planBundle, resolveRules, rulesOf,
  togglePack, toggleTarget, toggleTrack, type Line, type RuleSet, type Stage, type Track,
} from './rules';
import { chooseTheme, resolveSelection, type Selection } from './selection';

type Props = {
  set: RuleSet;
  selection: Selection;
  theme: Item | null;
  items: Item[];
  headRef: React.RefObject<HTMLHeadingElement | null>;
  /** 규칙이 바뀐다. 번들은 테마·후보도 함께 바꾼다 */
  onChange: (set: RuleSet, note: string, selection?: Selection) => void;
};

const ROW = 'G7a: 행 전체(label)가 누르는 자리, 높이 40px';

function Option({ name, hint, checked, onToggle }: { name: string; hint?: string; checked: boolean; onToggle: () => void }) {
  return (
    <label className="rule-opt" data-align-group="rule-opt:height" data-layout-ignore={ROW}>
      <input type="checkbox" aria-label={name} checked={checked} onChange={onToggle} />
      <span>{name}{hint && <small>{hint}</small>}</span>
    </label>
  );
}

const Lines = ({ lines }: { lines: Line[] }) => (
  <ol className="rule-lines">
    {lines.map((l) => <li key={refKey(l.ref)}><strong>{l.title}</strong> <small>{l.strength}</small><p>{l.body}</p></li>)}
  </ol>
);

export function RulesPanel({ set, selection, theme, items, headRef, onChange }: Props) {
  const [out, setOut] = useState(false);
  const [bundle, setBundle] = useState<string | null>(null);
  /** 고치기를 펼친 팩 */
  const [editing, setEditing] = useState<string | null>(null);
  const bundles = useRef<HTMLDivElement>(null),
    body = useRef<HTMLTextAreaElement>(null);
  const res = resolveRules(set, items, theme);
  const themes = resolveSelection(selection, items).themes;
  const packs = rulesOf(items, 'pack');
  const fixed = [
    ...(set.tracks.includes('A') ? rulesOf(items, 'base') : []),
    ...(set.tracks.includes('B') ? rulesOf(items, 'design') : []),
  ];
  const opened = BUNDLES.find((b) => b.id === bundle);
  const plan = opened && planBundle(opened, set, selection, items);

  /** 바뀐 뒤 막힌 개수를 읽어 준다 */
  const change = (next: RuleSet) => {
    const stops = resolveRules(next, items, theme).issues.filter((i) => i.level === 'block').length;
    onChange(next, stops ? `막힌 선택 ${stops}개` : '막힌 선택이 없어요');
  };
  const closeBundle = () => {
    setBundle(null);
    bundles.current?.querySelector<HTMLButtonElement>(`[data-bundle="${bundle}"]`)?.focus();
  };

  return (
    <div className="tpl-bag" data-layout-ignore="G1: 본문 세로 스크롤 아래로 이어지는 규칙">
      <div className="tpl-bag-head">
        <h2 ref={headRef} tabIndex={-1}>AI 규칙</h2>
        <div className="asm-actions">
          <button className="asm-toggle" aria-expanded={out} aria-controls="rule-out" onClick={() => setOut(!out)}>
            {out ? '출력 숨기기' : '출력 보기'}
          </button>
        </div>
      </div>
      <div className={'asm' + (out ? ' open' : '')}>
        <div className="asm-left rule-left" data-align-group="asm:top">
          <section aria-labelledby="rule-start"
            onKeyDown={(ev) => {
              if (ev.key !== 'Escape' || !bundle) return;
              ev.stopPropagation();
              closeBundle();
            }}>
            <h3 id="rule-start">빠른 시작</h3>
            <div ref={bundles} className="rule-bundles">
              {BUNDLES.map((b) => (
                <button key={b.id} data-bundle={b.id} aria-label={b.title} aria-expanded={bundle === b.id}
                  onClick={() => setBundle(bundle === b.id ? null : b.id)}>
                  <span>{b.title}</span>
                  <small>{b.summary}</small>
                </button>
              ))}
            </div>
            {opened && (
              <div className="asm-added" role="group" aria-label={opened.title + '을 적용하면'}>
                {!plan ? <p>지금 목록에 없는 규칙이 있어 적용할 수 없어요</p>
                  : !plan.changes.length ? <p>이미 적용돼 있어요</p>
                    : <ul>{plan.changes.map((c) => <li key={c.label}>{c.label}: {c.text}</li>)}</ul>}
                <div className="rule-actions">
                  {plan && plan.changes.length > 0 && (
                    <button className="rule-apply" onClick={() => {
                      onChange(plan.set, opened.title + '을 적용했어요', plan.sel);
                      closeBundle();
                    }}>적용</button>
                  )}
                  <button onClick={closeBundle}>{plan?.changes.length ? '취소' : '닫기'}</button>
                </div>
              </div>
            )}
          </section>
          <fieldset>
            <legend>모델</legend>
            {MODELS.map((m) => (
              <Option key={m} name={MODEL_LABEL[m]} hint={MODEL_FILE[m]} checked={set.targets.includes(m)}
                onToggle={() => change(toggleTarget(set, m))} />
            ))}
          </fieldset>
          <fieldset>
            <legend>만들 내용</legend>
            {(['A', 'B'] as Track[]).map((t) => (
              <Option key={t} name={TRACK_LABEL[t]} checked={set.tracks.includes(t)} onToggle={() => change(toggleTrack(set, t))} />
            ))}
            {/* 후보가 없으면 선택함에 테마가 나오지 않아, 규칙만 쓸 때도 여기서 고를 수 있어야 한다 */}
            {set.tracks.includes('B') && (
              <label className="rule-field">
                테마
                <select value={theme?.id ?? ''} onChange={(ev) => {
                  const next = chooseTheme(selection, themes.find((t) => t.id === ev.target.value)!, items);
                  onChange(set, next.note, next.sel);
                }}>
                  {!theme && <option value="" disabled>고르지 않음</option>}
                  {themes.map((t) => <option key={refKey(t)} value={t.id}>{t.title}</option>)}
                </select>
              </label>
            )}
          </fieldset>
          <fieldset>
            <legend>작업 방식</legend>
            <label className="rule-field">
              세션 단계
              <select value={set.stage ?? ''} onChange={(ev) => change({ ...set, stage: (ev.target.value || null) as Stage | null })}>
                <option value="">정하지 않음</option>
                {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
              </select>
            </label>
            <Option name="짧게 쓰기" checked={set.compact} onToggle={() => change({ ...set, compact: !set.compact })} />
          </fieldset>
        </div>

        <section className="asm-mid rule-mid" aria-labelledby="rule-packs" data-align-group="asm:top">
          <h3 id="rule-packs">규칙 팩 {set.packs.length}/{packs.length}</h3>
          <ul className="rule-packs">
            {packs.map((item) => {
              const pick = set.packs.find((p) => refKey(p.ref) === refKey(item));
              const open = !!pick && editing === item.id;
              const bad = !!pick && pick.body !== null && !validBody(pick.body);
              return (
                <li key={refKey(item)}>
                  <div className="rule-pack">
                    <Option name={item.title} hint={item.summary} checked={!!pick} onToggle={() => change(togglePack(set, item))} />
                    {pick && (
                      <button aria-label={item.title + ' 고치기'} aria-expanded={open} onClick={() => setEditing(open ? null : item.id)}>
                        고치기
                      </button>
                    )}
                  </div>
                  {open && (
                    <div className="rule-edit" role="group" aria-label={item.title + ' 고치기'}>
                      <div className="rule-edit-row">
                        <label>
                          강도{' '}
                          <select value={pick.strength} onChange={(ev) => change(editPack(set, item, { strength: ev.target.value as Strength }))}>
                            <option>필수</option>
                            <option>권장</option>
                          </select>
                        </label>
                        {item.targets!.map((m: Model) => (
                          <label key={m} data-layout-ignore="G7a: 28px 행(label) 전체가 누르는 자리">
                            <input type="checkbox" checked={pick.targets.includes(m)}
                              onChange={() => change(editPack(set, item, {
                                targets: pick.targets.includes(m) ? pick.targets.filter((x) => x !== m) : [...pick.targets, m],
                              }))} />
                            {MODEL_LABEL[m]}
                          </label>
                        ))}
                      </div>
                      <textarea ref={body} aria-label="본문" rows={4} value={pick.body ?? item.body} aria-invalid={bad}
                        aria-describedby={bad ? 'rule-body-error' : undefined}
                        onChange={(ev) => change(editPack(set, item, { body: ev.target.value }))} />
                      {bad && <p id="rule-body-error" className="rule-error">주소·태그 없는 글 1~8000자로 적어 주세요</p>}
                      {pick.body !== null && (
                        <button onClick={() => {
                          change(editPack(set, item, { body: null }));
                          body.current?.focus();
                        }}>원문으로</button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {fixed.length > 0 && (
            <details className="rule-fixed">
              <summary>잠긴 고정 규칙 {fixed.length}개</summary>
              <ul>{fixed.map((i) => <li key={refKey(i)}><strong>{i.title}</strong><p>{i.body}</p></li>)}</ul>
            </details>
          )}
        </section>

        {/* TODO(stub): 파일 본문·토큰·복사는 TPL-3b. 지금은 파일마다 들어갈 규칙만 보여 준다 */}
        <aside id="rule-out" className="asm-out rule-out" aria-label="출력" data-align-group="asm:top">
          {res.issues.length > 0 && (
            <section className="rule-issues" aria-labelledby="rule-issues">
              <h3 id="rule-issues">확인할 점</h3>
              <ul>
                {res.issues.map((i) => (
                  <li key={i.code + i.ids.join()}>{i.message}</li>
                ))}
              </ul>
            </section>
          )}
          {res.files.map((f) => (
            <section key={f.model} className="rule-file" aria-label={f.file}>
              <h3>{f.file}</h3>
              <p>규칙 {f.lines.length}개{f.limit && ` · 단계 상한 파일 ${f.limit.files}개 · diff ${f.limit.diff}줄`}</p>
              <details><summary>들어갈 규칙 보기</summary><Lines lines={f.lines} /></details>
            </section>
          ))}
          {!res.blocked.B && theme && (
            <section className="rule-file" aria-label="DESIGN.md">
              <h3>DESIGN.md</h3>
              <p>{theme.title} · 규칙 {res.design.length}개</p>
              <details><summary>들어갈 규칙 보기</summary><Lines lines={res.design} /></details>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

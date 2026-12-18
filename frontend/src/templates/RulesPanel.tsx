// TPL-3a·3b AI 규칙 본문(명세 §2.1·§5.1·§5.2, 시안 정할 것 3 후보 A, 화면계약_TPL_AI규칙.md).
// 왼쪽 빠른 시작·모델·범위·설정 파일, 가운데 팩과 잠긴 고정 규칙, 오른쪽 확인할 점과 파일 탭(본문·토큰·복사).
// 판정은 rules.ts, 파일 본문은 compile.ts, 설정 읽기·쓰기는 config.ts가 하고 여기서는 고른 값과 결과만 보여 준다.
// 규칙 본문은 늘 글자로만 넣는다. 탭에 보이는 글과 복사하는 글은 compile.ts가 만든 같은 문자열이다.
import React, { useEffect, useRef, useState } from 'react';
import { MODELS, refKey, validBody, type Item, type Model, type Strength } from './catalog';
import { TOKEN_NOTE, compileAll } from './compile';
import { CONFIG_FILE, CONFIG_MAX, buildConfig, configText, customCount, readConfig, type Read } from './config';
import {
  BUNDLES, MODEL_FILE, MODEL_LABEL, STAGES, STAGE_LABEL, TRACK_LABEL, editPack, planBundle, resolveRules, rulesOf,
  togglePack, toggleTarget, toggleTrack, type RuleSet, type Stage, type Track,
} from './rules';
import { chooseTheme, resolveSelection, type Selection } from './selection';

type Props = {
  set: RuleSet;
  selection: Selection;
  theme: Item | null;
  items: Item[];
  catalogVersion: number;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  /** 규칙이 바뀐다. 번들·설정 가져오기는 테마·후보도 함께 바꾼다 */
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

const BUDGET_MAX = 1_000_000;
const tabId = (path: string) => 'rule-tab-' + path.replace(/\W/g, '-');

/** 내려받기를 요청한다. 실제 디스크 저장은 브라우저 설정을 따르므로 '저장했어요'라고 쓰지 않는다 */
function download(text: string, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function RulesPanel({ set, selection, theme, items, catalogVersion, headRef, onChange }: Props) {
  const [out, setOut] = useState(false);
  const [bundle, setBundle] = useState<string | null>(null);
  /** 고치기를 펼친 팩 */
  const [editing, setEditing] = useState<string | null>(null);
  /** 보고 있는 출력 파일. 사라지면 첫 파일로 돌아간다 */
  const [active, setActive] = useState<string | null>(null);
  /** 마지막 복사의 결과. 같은 파일·같은 본문일 때만 보인다 */
  const [copied, setCopied] = useState<{ path: string; body: string; ok: boolean } | null>(null);
  /** 예산 칸에 적는 중인 글. 올바른 값일 때만 설정에 반영한다 */
  const [draft, setDraft] = useState<string | null>(null);
  const [review, setReview] = useState<{ read: Extract<Read, { ok: true }>; set: RuleSet; sel: Selection } | null>(null);
  const [failure, setFailure] = useState<string[] | null>(null);
  const bundles = useRef<HTMLDivElement>(null),
    body = useRef<HTMLTextAreaElement>(null),
    shown = useRef<HTMLTextAreaElement>(null),
    tabs = useRef(new Map<string, HTMLButtonElement | null>()),
    picker = useRef<HTMLInputElement>(null),
    reviewBox = useRef<HTMLDivElement>(null),
    copySeq = useRef(0),
    readSeq = useRef(0);
  const res = resolveRules(set, items, theme);
  const compiled = compileAll(set, res, theme, catalogVersion);
  const file = compiled.files.find((f) => f.path === active) ?? compiled.files[0] ?? null;
  /** 비동기 작업이 끝났을 때 지금 화면의 값을 읽는다 */
  const latest = useRef({ set, selection, items, catalogVersion, file });
  latest.current = { set, selection, items, catalogVersion, file };
  const fresh = review && review.set === set && review.sel === selection ? review : null;
  useEffect(() => {
    if (fresh) reviewBox.current?.focus();
  }, [fresh]);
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

  const moveTab = (ev: React.KeyboardEvent) => {
    const at = compiled.files.findIndex((f) => f === file);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: compiled.files.length - 1 }[ev.key];
    if (to === undefined || at < 0) return;
    ev.preventDefault();
    const next = compiled.files[(to + compiled.files.length) % compiled.files.length];
    setActive(next.path);
    tabs.current.get(next.path)?.focus();
  };

  /** 늦게 끝난 복사는 최신 복사나 바뀐 본문 위에 결과를 남기지 않는다 */
  const copy = async () => {
    if (!file) return;
    const at = file, seq = ++copySeq.current;
    setCopied(null);
    let ok = true;
    try {
      await navigator.clipboard.writeText(at.body);
    } catch {
      ok = false;
    }
    const current = latest.current.file;
    if (seq !== copySeq.current || current?.path !== at.path || current.body !== at.body) return;
    setCopied({ path: at.path, body: at.body, ok });
    if (!ok) {
      shown.current?.focus();
      shown.current?.select();
    }
  };
  const copyNote = copied && file && copied.path === file.path && copied.body === file.body ? copied : null;

  const budget = draft ?? String(set.budget);
  const budgetBad = draft !== null && !(/^\d+$/.test(draft) && Number(draft) >= 1 && Number(draft) <= BUDGET_MAX);

  const saveConfig = () => {
    const config = buildConfig(set, selection, catalogVersion);
    download(configText(config), CONFIG_FILE);
    onChange(set, `${CONFIG_FILE} 내려받기를 요청했어요`);
  };
  /** 파일을 읽는 동안 다른 파일을 고르면 먼저 고른 것은 버린다 */
  const readFile = async (input: HTMLInputElement) => {
    const chosen = input.files?.[0], seq = ++readSeq.current;
    input.value = '';
    setReview(null);
    setFailure(null);
    if (!chosen) return;
    let content = '';
    if (chosen.size <= CONFIG_MAX) {
      try {
        content = await chosen.text();
      } catch {
        if (seq === readSeq.current) setFailure(['파일을 읽지 못했어요']);
        return;
      }
    }
    if (seq !== readSeq.current) return;
    if (chosen.size > CONFIG_MAX) return setFailure(['1MiB를 넘는 파일은 읽지 않아요']);
    const now = latest.current;
    const read = readConfig(content, now.items, now.catalogVersion, { set: now.set, sel: now.selection });
    if (read.ok) setReview({ read, set: now.set, sel: now.selection });
    else setFailure(read.errors);
  };
  const closeReview = () => {
    setReview(null);
    picker.current?.focus();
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
            {set.targets.includes('local') && (
              <label className="rule-field">
                Local 토큰 예산
                <input type="number" inputMode="numeric" min={1} max={BUDGET_MAX} step={1} value={budget} aria-invalid={budgetBad}
                  aria-describedby={budgetBad ? 'rule-budget-error' : undefined}
                  onChange={(ev) => {
                    const v = ev.target.value;
                    setDraft(v);
                    if (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= BUDGET_MAX) {
                      onChange({ ...set, budget: Number(v) }, `Local 토큰 예산 ${Number(v)}`);
                    }
                  }}
                  onBlur={() => setDraft(null)} />
                {budgetBad && <span id="rule-budget-error" className="rule-error">1 이상 {BUDGET_MAX} 이하 정수로 적어 주세요</span>}
              </label>
            )}
          </fieldset>
          <details className="rule-config" onKeyDown={(ev) => {
            if (ev.key !== 'Escape' || !fresh) return;
            ev.stopPropagation();
            closeReview();
          }}>
            <summary>설정 파일</summary>
            <p className="rule-note">
              고른 모델·팩·테마·후보와 고친 본문 {customCount(buildConfig(set, selection, catalogVersion))}개가 들어가요.
              요청·로그인·프로젝트 정보는 들어가지 않아요.
            </p>
            <div className="rule-actions">
              <button onClick={saveConfig}>설정 저장</button>
            </div>
            <label className="rule-field">
              설정 가져오기
              <input ref={picker} type="file" accept=".json,application/json" onChange={(ev) => void readFile(ev.currentTarget)} />
            </label>
            {failure && (
              <div className="asm-added" role="alert">
                <p>가져오지 못했어요. 지금 설정은 그대로예요.</p>
                <ul>{failure.map((e) => <li key={e}>{e}</li>)}</ul>
              </div>
            )}
            {fresh && (
              <div ref={reviewBox} className="asm-added" role="group" aria-label="가져오기 확인" tabIndex={-1}>
                {fresh.read.changes.length ? <ul>{fresh.read.changes.map((c) => <li key={c.label}>{c.label}: {c.text}</li>)}</ul>
                  : <p>지금 설정과 같아요</p>}
                {fresh.read.issues.length > 0 && (
                  <p>적용하면 확인할 점 {fresh.read.issues.length}개가 보여요: {fresh.read.issues.map((i) => i.message).join(' · ')}</p>
                )}
                <div className="rule-actions">
                  {fresh.read.changes.length > 0 && (
                    <button className="rule-apply" onClick={() => {
                      onChange(fresh.read.set, '설정을 가져왔어요', fresh.read.sel);
                      closeReview();
                    }}>적용</button>
                  )}
                  <button onClick={closeReview}>{fresh.read.changes.length ? '취소' : '닫기'}</button>
                </div>
              </div>
            )}
          </details>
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

        <aside id="rule-out" className="asm-out rule-out" aria-label="출력" data-align-group="asm:top">
          {(res.issues.length > 0 || compiled.warnings.length > 0) && (
            <section className="rule-issues" aria-labelledby="rule-issues">
              <h3 id="rule-issues">확인할 점</h3>
              <ul>
                {res.issues.map((i) => (
                  <li key={i.code + i.ids.join()}>{i.message}</li>
                ))}
                {compiled.warnings.map((w) => <li key={w.key}>{w.message}</li>)}
              </ul>
            </section>
          )}
          {file && (
            <section className="rule-files" aria-labelledby="rule-files">
              <h3 id="rule-files">출력 파일</h3>
              <div className="rule-tabs" role="tablist" aria-label="출력 파일" onKeyDown={moveTab}>
                {compiled.files.map((f) => (
                  <button key={f.path} id={tabId(f.path)} role="tab" aria-selected={f === file} aria-controls="rule-panel"
                    tabIndex={f === file ? 0 : -1} ref={(el) => { tabs.current.set(f.path, el); }}
                    onClick={() => setActive(f.path)}>
                    {f.path}
                  </button>
                ))}
              </div>
              <div id="rule-panel" role="tabpanel" aria-labelledby={tabId(file.path)} className="rule-panel">
                <p className="rule-meta">
                  {file.model
                    ? `규칙 ${res.files.find((r) => r.model === file.model)!.lines.length}개${(() => {
                      const limit = res.files.find((r) => r.model === file.model)!.limit;
                      return limit ? ` · 단계 상한 파일 ${limit.files}개 · diff ${limit.diff}줄` : '';
                    })()}`
                    : `${theme!.title} · 규칙 ${res.design.length}개`}
                  <span>약 {file.tokens.now} 토큰 · {TOKEN_NOTE}</span>
                  <span>짧게 쓰기 전 {file.tokens.plain} → 후 {file.tokens.short}</span>
                </p>
                <textarea ref={shown} readOnly rows={16} className="rule-body" aria-label={file.path + ' 내용'} value={file.body} />
                <div className="rule-actions">
                  <button className="rule-apply" onClick={() => void copy()}>선택 파일 복사</button>
                </div>
                {copyNote?.ok && <p role="status" className="rule-note">{copyNote.path}를 복사했어요</p>}
                {copyNote && !copyNote.ok && (
                  <p role="alert" className="rule-error">복사하지 못했어요. 위 본문이 선택돼 있으니 직접 복사해 주세요</p>
                )}
              </div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

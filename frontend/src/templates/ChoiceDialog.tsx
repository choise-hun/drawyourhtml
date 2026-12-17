// TPL-2b `AI 요청` 창(명세 §4.1): 기획·초안 요청을 복사하고, 외부 AI의 응답을 붙여 넣어 검증한다.
// 입력·요청·통과한 조합은 BriefMemory(탭 메모리)에만 둔다. 검증이 실패해도 기존에 통과한 조합은 그대로 둔다.
// 선택함(selection.rev)·폭·단계가 달라지면 복사본은 유효 표시가 풀리고 이전 응답은 STALE_REQUEST로 막힌다.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { refKey, type Item } from './catalog';
import {
  FIELD_MAX, GOAL_MAX, blockers, buildBrief, freshRequest, inputProblems, lockFor, validateChoice, widthsOf,
  type Accepted, type BriefInput, type BriefMemory, type Phase, type Verdict,
} from './brief';
import type { Resolved, Selection } from './selection';
import type { KitState } from './useKit';

const COPIED = '복사했어요. 외부 AI에 붙여 넣고, 받은 응답을 아래에 붙여 주세요.';
const COPY_FAILED = '복사하지 못했어요. 아래 전문을 직접 선택해 복사해 주세요.';
const KEEP = '기존에 통과한 조합은 그대로 두었어요.';
/** 미지정 항목 보완 확인(명세 §4.1 partial_fit) */
export const ADDED = '적재 목록에 없는 항목이 있어 AI가 임시로 보완했어요 — 괜찮으신가요?';
export const PHASE_LABEL: Record<Phase, string> = { plan: '기획', draft: '초안' };

export function ChoiceDialog({ memory, resolved, selection, items, catalogVersion, source, returnTo, onClose, onChange }: {
  memory: BriefMemory;
  resolved: Resolved;
  selection: Selection;
  items: Item[];
  catalogVersion: number;
  /** 담은 후보의 원본. 다 읽기 전이나 못 읽은 것이 있으면 요청을 만들지 않는다(명세 §3.2-2) */
  source: KitState;
  returnTo: HTMLElement | null;
  onClose: () => void;
  /** 메모리를 고친 뒤 선택함 본문이 다시 그려지게 한다 */
  onChange: () => void;
}) {
  const [, setTick] = useState(0);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [status, setStatus] = useState('');
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLDialogElement>(null),
    first = useRef<HTMLTextAreaElement>(null),
    alive = useRef(true);

  useLayoutEffect(() => {
    alive.current = true;
    const dialog = box.current!;
    if (!dialog.open) dialog.showModal();
    first.current?.focus();
    return () => {
      alive.current = false;
      if (returnTo?.isConnected) requestAnimationFrame(() => returnTo.focus());
    };
  }, [returnTo]);

  const input = memory.input;
  const options = widthsOf(resolved);
  // 고른 폭이 지금 선택에 없으면 비운다. 폭이 하나뿐이면 그 폭으로 정한다
  const width = input.width !== null && options.includes(input.width) ? input.width : options.length === 1 ? options[0] : null;
  const theme = resolved.theme;
  const { kit, failed } = source;
  const stops = [
    ...blockers(resolved, width, theme),
    ...(failed.length ? ['템플릿을 열 수 없어요: ' + failed.map((i) => i.title).join(', ')] : kit ? [] : ['담은 템플릿을 불러오는 중이에요']),
  ];
  const problems = inputProblems(input);
  const request = freshRequest(memory, selection.rev, width);
  const staleCopy = !!memory.request && !request;
  const plan = lockFor(memory.accepted.plan, selection.rev, width);
  const accepted = memory.accepted[input.phase]?.rev === selection.rev ? memory.accepted[input.phase]! : null;
  const sync = () => {
    setTick((n) => n + 1);
    onChange();
  };
  const edit = (patch: Partial<BriefInput>) => {
    memory.input = { ...memory.input, ...patch };
    setCopying(false);
    setStatus('');
    setError('');
    sync();
  };

  const copy = async () => {
    if (copying || stops.length || problems.length || !theme || width === null || !kit) return;
    setCopying(true);
    const next = buildBrief({ ...input, width }, resolved, theme, selection.rev, catalogVersion,
      input.phase === 'draft' ? plan : null, undefined, (item) => {
        const text = kit.texts.get(refKey(item));
        return text === undefined ? [] : kit.lib.copyOf(text);
      });
    // 새로 복사하면 이전 요청의 응답은 받지 않는다
    memory.request = next;
    memory.input = { ...memory.input, width };
    // 다시 복사하거나 입력을 고치면 앞선 복사의 알림도 폐기한다.
    const copiedInput = memory.input;
    const current = () => alive.current && memory.request === next && memory.input === copiedInput;
    setVerdict(null);
    setError('');
    setStatus('');
    sync();
    try {
      await navigator.clipboard.writeText(next.text);
      if (current()) setStatus(COPIED);
    } catch {
      if (current()) setError(COPY_FAILED);
    } finally {
      if (current()) setCopying(false);
    }
  };

  const check = () => {
    if (!kit || failed.length) return;
    const out = validateChoice(memory.paste, {
      request, selection, items, resolved, theme, catalogVersion,
      copyKeys: (screen, parts) => kit.lib.copyKeysOf(kit.texts, screen, parts),
    });
    setVerdict(out);
    if (out.ok && out.kind === 'accepted') {
      memory.accepted = { ...memory.accepted, [out.choice.phase]: out.choice };
      memory.last = out.choice.phase;
      sync();
    }
  };

  const area = (id: string, text: string, value: string, set: (v: string) => void, max: number, rows: number,
    ref?: React.Ref<HTMLTextAreaElement>) => {
    const n = [...value.trim()].length;
    const invalid = n > max;
    return (
      <div className="impl-field">
        <label htmlFor={id}>{text}</label>
        <textarea id={id} ref={ref} rows={rows} value={value} aria-invalid={invalid}
          aria-describedby={invalid ? id + '-err' : undefined} onChange={(ev) => set(ev.target.value)} />
        {invalid && <p id={id + '-err'} role="alert">{max}자까지 쓸 수 있어요 (지금 {n}자)</p>}
      </div>
    );
  };

  return (
    <dialog ref={box} className="sharing-dialog impl-dialog choice-dialog" aria-labelledby="choice-title" data-canvas-keys="off"
      onCancel={(ev) => {
        ev.preventDefault();
        onClose();
      }}>
      <div className="share-head">
        <h2 id="choice-title">AI 요청</h2>
        <button aria-label="닫기" onClick={onClose}>×</button>
      </div>
      <p>담은 후보 안에서만 고르도록 외부 AI에 요청하고, 받은 응답을 앱이 검증해요. 키 입력이나 유료 호출은 없어요. 브라우저 밖에 복사하거나 저장한 자료는 회수할 수 없어요.</p>
      <div className="tpl-choice" role="group" aria-label="요청 단계">
        {(['plan', 'draft'] as const).map((p) => (
          <button key={p} aria-pressed={input.phase === p} onClick={() => edit({ phase: p })}>{PHASE_LABEL[p]}</button>
        ))}
      </div>
      {input.phase === 'draft' && (
        <p className="choice-note">{plan ? `확정한 기획(${plan.screen.id})을 고정해서 요청해요` : '확정한 기획이 없어서 같은 선택 검사를 먼저 해요'}</p>
      )}

      {area('choice-goal', '목적', input.goal, (goal) => edit({ goal }), GOAL_MAX, 3, first)}
      {area('choice-audience', '대상 사용자', input.audience, (audience) => edit({ audience }), FIELD_MAX, 1)}
      {area('choice-action', '주요 행동', input.primaryAction, (primaryAction) => edit({ primaryAction }), FIELD_MAX, 1)}
      <fieldset className="choice-width">
        <legend>폭</legend>
        {options.length ? options.map((w) => (
          <label key={w}>
            <input type="radio" name="choice-width" checked={width === w} onChange={() => edit({ width: w })} />
            {w}px
          </label>
        )) : <span>화면 후보를 담으면 고를 수 있어요</span>}
      </fieldset>
      <p className="choice-note">테마: {theme ? theme.title : '아직 고르지 않았어요'}</p>

      {stops.length > 0 && (
        <ul className="choice-stops" role="status" aria-label="요청을 만들 수 없는 이유">
          {stops.map((s) => <li key={s}>{s}</li>)}
        </ul>
      )}
      {staleCopy && <p className="choice-note" role="status">선택이 바뀌었어요. 요청을 다시 복사해 주세요</p>}
      {problems.length > 0 && !stops.length && <p className="choice-note">목적·대상 사용자·주요 행동을 모두 적으면 복사할 수 있어요</p>}
      <div className="invite-actions">
        <button className="primary" disabled={copying || stops.length > 0 || problems.length > 0} onClick={() => void copy()}>
          {PHASE_LABEL[input.phase]} 요청 복사
        </button>
        <button onClick={onClose}>닫기</button>
      </div>
      {status && <p className="share-feedback" role="status">{status}</p>}
      {error && <p className="share-feedback" role="alert">{error}</p>}
      {request && (
        <div className="impl-field">
          <label htmlFor="choice-text">복사한 요청 전문</label>
          <textarea id="choice-text" rows={5} readOnly value={request.text} onFocus={(ev) => ev.target.select()} />
        </div>
      )}

      <h3>외부 AI 응답 붙여넣기</h3>
      <div className="impl-field">
        <label htmlFor="choice-paste">응답(JSON)</label>
        <textarea id="choice-paste" rows={5} value={memory.paste} aria-invalid={!!verdict && !verdict.ok}
          aria-describedby="choice-result"
          onChange={(ev) => {
            memory.paste = ev.target.value;
            setVerdict(null);
            setTick((n) => n + 1);
          }} />
      </div>
      <div className="invite-actions">
        <button disabled={!memory.paste.trim() || !kit || failed.length > 0} onClick={check}>응답 확인</button>
      </div>
      <div id="choice-result" className="choice-result" role="status" aria-live="polite">
        <Result verdict={verdict} items={items} />
      </div>
      {verdict?.ok && verdict.kind === 'accepted' && (
        <div className="invite-actions">
          <button onClick={onClose}>조합 미리보기</button>
        </div>
      )}
      {accepted && (!verdict || !verdict.ok || verdict.kind !== 'accepted') && (
        <p className="choice-note">통과한 {PHASE_LABEL[accepted.phase]} 조합이 있어요 · {titleOf(items, accepted.screen)}</p>
      )}
    </dialog>
  );
}

const titleOf = (items: Item[], r: { id: string; version: number }) =>
  items.find((i) => refKey(i) === refKey(r))?.title ?? r.id;

function Result({ verdict, items }: { verdict: Verdict | null; items: Item[] }) {
  if (!verdict) return null;
  if (!verdict.ok) {
    return (
      <div className="choice-fail" data-code={verdict.code}>
        <p><strong>{verdict.message}</strong> <small>{verdict.code}</small></p>
        {verdict.details.length > 0 && <ul>{verdict.details.map((d) => <li key={d}>{d}</li>)}</ul>}
        <p>{KEEP}</p>
      </div>
    );
  }
  if (verdict.kind === 'no_fit') {
    return (
      <div className="choice-fail" data-code="no_fit">
        <p><strong>조건에 맞는 후보가 없어요</strong></p>
        <p>{verdict.reason}</p>
        <p>후보를 더 담거나 요구를 고쳐서 새 요청을 복사해 주세요. {KEEP}</p>
      </div>
    );
  }
  const c: Accepted = verdict.choice;
  return (
    <div className="choice-ok" data-result={c.result}>
      <p><strong>{c.result === 'selected' ? '응답이 통과했어요' : ADDED}</strong></p>
      <ChoiceDetail choice={c} items={items} />
    </div>
  );
}

/** 선택 근거·반영된 슬롯·제외 사유(명세 §4.1 통과). 창과 선택함의 출력 칸이 함께 쓴다 */
export function ChoiceDetail({ choice: c, items }: { choice: Accepted; items: Item[] }) {
  return (
    <>
      <p>{c.reason}</p>
      <ul>
        <li>화면: {titleOf(items, c.screen)} · v{c.screen.version}</li>
        {Object.entries(c.slots).map(([k, v]) => <li key={k}>슬롯 {k}: {titleOf(items, v)}</li>)}
        {c.patterns.map((p) => <li key={refKey(p)}>동작: {titleOf(items, p)}</li>)}
        {c.alternatives.map((a) => <li key={refKey(a.ref)}>제외: {titleOf(items, a.ref)} — {a.reason}</li>)}
      </ul>
      {c.proposedAdditions.length > 0 && (
        <>
          <p>보완된 항목</p>
          <ul>{c.proposedAdditions.map((a) => <li key={a.area + a.description}>{a.area}: {a.description} ({a.reason})</li>)}</ul>
        </>
      )}
    </>
  );
}

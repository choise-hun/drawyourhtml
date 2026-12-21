// TPL-3c 내 규칙 창(명세 §5.2-5, 시안 정할 것 1 후보 B, 화면계약_TPL_AI규칙.md §9-1). 모양은 .sharing-dialog·.impl-dialog를 잇는다.
// 입력은 창 안에만 두고 `저장`·`추가`를 지나야 규칙에 들어간다. ×·취소·Esc는 버린다. 지우기는 한 번 더 묻는다.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MODELS, validBody, validTitle, type Model, type Strength } from './catalog';
import { MODEL_LABEL, type CustomRule } from './rules';

export type RuleFields = Omit<CustomRule, 'id'>;

export function CustomRuleDialog({ rule, defaults, returnTo, onSave, onDelete, onClose }: {
  /** null이면 새 규칙 */
  rule: CustomRule | null;
  /** 새 규칙의 대상 모델 */
  defaults: Model[];
  returnTo: HTMLElement;
  onSave: (fields: RuleFields) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [fields, setFields] = useState<RuleFields>(rule ?? { title: '', body: '', strength: '필수', targets: defaults });
  /** 한 번 저장을 누른 뒤에만 이유를 보인다 */
  const [tried, setTried] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const box = useRef<HTMLDialogElement>(null),
    title = useRef<HTMLInputElement>(null),
    body = useRef<HTMLTextAreaElement>(null),
    model = useRef<HTMLInputElement>(null),
    keep = useRef<HTMLButtonElement>(null),
    drop = useRef<HTMLButtonElement>(null),
    asked = useRef(false);

  useLayoutEffect(() => {
    const dialog = box.current!;
    if (!dialog.open) dialog.showModal();
    title.current?.focus();
    return () => {
      if (returnTo.isConnected) requestAnimationFrame(() => returnTo.focus());
    };
  }, [returnTo]);
  useEffect(() => {
    if (confirming) keep.current?.focus();
    else if (asked.current) drop.current?.focus();
    asked.current = confirming;
  }, [confirming]);

  const bad = {
    title: !validTitle(fields.title),
    body: !validBody(fields.body),
    targets: !fields.targets.length,
  };
  const show = (name: keyof typeof bad) => tried && bad[name];
  const set = (patch: Partial<RuleFields>) => setFields((f) => ({ ...f, ...patch }));
  const save = (ev: React.FormEvent) => {
    ev.preventDefault();
    setTried(true);
    const first = bad.title ? title : bad.body ? body : bad.targets ? model : null;
    if (first) return first.current?.focus();
    onSave({ title: fields.title.trim(), body: fields.body, strength: fields.strength, targets: fields.targets });
  };
  const name = rule ? '내 규칙 고치기' : '내 규칙 추가';

  return (
    <dialog ref={box} className="sharing-dialog impl-dialog rule-dialog" aria-labelledby="rule-dialog-title" data-canvas-keys="off"
      onCancel={(ev) => {
        ev.preventDefault();
        if (confirming) setConfirming(false);
        else onClose();
      }}
      // 브라우저가 연달은 Esc를 막지 못하게 닫아 버려도 화면 상태가 따라간다
      onClose={onClose}>
      <div className="share-head">
        <h2 id="rule-dialog-title">{name}</h2>
        <button type="button" aria-label="닫기" onClick={onClose}>×</button>
      </div>
      <form noValidate onSubmit={save}>
        <label className="impl-field">
          제목
          <input ref={title} value={fields.title} aria-invalid={show('title')} aria-describedby={show('title') ? 'rule-title-error' : undefined}
            onChange={(ev) => set({ title: ev.target.value })} />
        </label>
        {show('title') && <p id="rule-title-error" className="rule-error">주소·태그 없는 한 줄 1~60자로 적어 주세요</p>}
        <label className="impl-field">
          본문
          <textarea ref={body} rows={6} value={fields.body} aria-invalid={show('body')}
            aria-describedby={show('body') ? 'rule-new-body-error' : undefined}
            onChange={(ev) => set({ body: ev.target.value })} />
        </label>
        {show('body') && <p id="rule-new-body-error" className="rule-error">주소·태그 없는 글 1~8000자로 적어 주세요</p>}
        <label className="impl-field rule-strength">
          강도
          <select value={fields.strength} onChange={(ev) => set({ strength: ev.target.value as Strength })}>
            <option>필수</option>
            <option>권장</option>
          </select>
        </label>
        <fieldset className="rule-models" aria-describedby={show('targets') ? 'rule-models-error' : undefined}>
          <legend>대상 모델</legend>
          {MODELS.map((m, n) => (
            <label key={m}>
              <input ref={n === 0 ? model : undefined} type="checkbox" checked={fields.targets.includes(m)}
                onChange={() => set({ targets: MODELS.filter((x) => (x === m) !== fields.targets.includes(x)) })} />
              {MODEL_LABEL[m]}
            </label>
          ))}
        </fieldset>
        {show('targets') && <p id="rule-models-error" className="rule-error">대상 모델을 하나 이상 골라 주세요</p>}
        {/* key가 다르지 않으면 누른 버튼이 그 자리에서 submit으로 바뀌어 창이 저장되며 닫힌다 */}
        {confirming ? (
          <div key="confirm" className="rule-dialog-foot" role="group" aria-label="지우기 확인">
            <p>이 규칙을 지울까요? 되돌릴 수 없어요.</p>
            <button type="button" onClick={onDelete}>지우기</button>
            <button type="button" ref={keep} onClick={() => setConfirming(false)}>남기기</button>
          </div>
        ) : (
          <div key="foot" className="rule-dialog-foot">
            {rule && <button type="button" ref={drop} className="rule-drop" onClick={() => setConfirming(true)}>지우기</button>}
            <button type="button" onClick={onClose}>취소</button>
            <button type="submit" className="primary">{rule ? '저장' : '추가'}</button>
          </div>
        )}
      </form>
    </dialog>
  );
}

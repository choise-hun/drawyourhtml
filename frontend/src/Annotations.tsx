// AI 표시 목록과 고른 요청의 속성(EDIT-3). 표시 데이터와 실행 취소는 편집기가 맡고, 여기서는 고르기와 값 입력만 한다.
import React, { useEffect, useRef } from 'react';
import type { Editor } from './canvas/editor';
import { boundsOf, leavesOf, pickedLeaves } from './canvas/annotations';
import type { Leaf } from './model';

/** 값 하나. 입력을 끝낼 때(네이티브 `change`) 한 번 기록해 조절 1회 = 실행 취소 1단계로 만든다. */
function Value({ label, type, value, min, set }: {
  label: string;
  type: 'number' | 'color';
  value: string | number;
  min?: number;
  set: (input: HTMLInputElement) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const latest = useRef(set);
  latest.current = set;
  const shown = typeof value === 'number' ? String(Number(value.toFixed(1))) : value;
  useEffect(() => {
    const el = ref.current!;
    const commit = () => {
      if (el.value && el.validity.valid) latest.current(el);
      else el.value = el.defaultValue;
    };
    el.addEventListener('change', commit);
    return () => el.removeEventListener('change', commit);
  }, []);
  useEffect(() => {
    ref.current!.value = shown;
  }, [shown]);
  return (
    <label>
      {label}
      <input ref={ref} aria-label={label} type={type} step="any" min={min} defaultValue={shown} />
    </label>
  );
}

export function Annotations({ editor, shared, canRequest, onRequest }: {
  editor: Editor;
  /** 클라우드 프로젝트: 다른 구성원에게도 보인다 */
  shared: boolean;
  canRequest: boolean;
  onRequest: (trigger: HTMLElement) => void;
}) {
  const { annotations: list, picked, markLocked: locked, hidden } = editor;
  const at = list.findIndex((a) => a.id === picked?.id);
  const chosen = list[at];
  const ready = list.filter((a) => a.note).length;
  return (
    <section className="annotations fields" aria-label="AI 표시 목록">
      <div className="section-title">
        AI 표시
        {list.length > 0 && (
          <button onClick={() => editor.hideMarks(!hidden)}>{hidden ? '표시 보이기' : '표시 숨기기'}</button>
        )}
      </div>
      <p className="hint">
        {shared ? '결과물에는 들어가지 않지만 프로젝트 구성원에게도 보여요' : '결과물에는 들어가지 않아요'}
      </p>
      {!list.length && <p className="hint">영역을 끌어 표시하고, 옆을 눌러 요청을 적어 주세요</p>}
      {list.length > 0 && (
        <ol>
          {list.map((a, i) => (
            <li key={a.id}>
              <button
                aria-pressed={a === chosen}
                title={a.note?.text!.content}
                onClick={() => editor.pickMark(a === chosen && !picked!.part ? undefined : a.id)}
              >
                <b>{i + 1}</b>
                <span data-layout-ignore="G3: 요청 글 한 줄 말줄임(전체 글은 고르면 보이고 title에도 있다)">
                  {a.note?.text!.content ?? '글 없음'}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {editor.adding && (
        <p className="hint" role="status">
          요청 {list.findIndex((a) => a.id === editor.adding) + 1}에 추가할 영역을 끌어 주세요. 빈 곳을 누르면 끝나요
        </p>
      )}
      {chosen && picked && !locked && <Details key={chosen.id} editor={editor} index={at} />}
      {chosen && locked && <p className="hint note">{chosen.note?.text!.content}</p>}
      {list.length > 0 && (
        <button className="primary" disabled={!canRequest || !ready} onClick={(ev) => onRequest(ev.currentTarget)}>
          표시로 요청
        </button>
      )}
    </section>
  );
}

function Details({ editor, index }: { editor: Editor; index: number }) {
  const list = editor.annotations,
    a = list[index],
    picked = editor.picked!,
    one = picked.part;
  const leaves = pickedLeaves(a, one);
  const box = boundsOf(leaves);
  const marks = leaves.filter((n) => !n.text),
    note = leaves.find((n) => n.text);
  const edit = (fn: (n: Leaf) => Leaf) => editor.editMarks(picked, fn);
  const content = a.note?.text!.content ?? '';
  const sizable = one && note?.kind !== 'text';
  return (
    <>
      <div className="annotation-parts" role="group" aria-label="고칠 대상">
        <button aria-pressed={!one} onClick={() => editor.pickMark(a.id)}>묶음</button>
        {a.marks.map((n, i) => (
          <button key={n.id} aria-pressed={one === n.id} onClick={() => editor.pickMark(a.id, n.id)}>
            {n.name} {i + 1}
          </button>
        ))}
        {a.note && (
          <button aria-pressed={one === a.note.id} onClick={() => editor.pickMark(a.id, a.note!.id)}>글</button>
        )}
      </div>
      <textarea
        key={content}
        aria-label="요청 글"
        rows={3}
        defaultValue={content}
        placeholder="AI에게 요청할 내용을 적어 주세요"
        onKeyDown={(ev) => {
          if (ev.key !== 'Escape' || ev.nativeEvent.isComposing) return;
          ev.currentTarget.value = content;
          ev.currentTarget.blur();
        }}
        onBlur={(ev) => {
          if (ev.target.value.trim()) editor.noteText(a.id, ev.target.value);
          else ev.target.value = content;
        }}
      />
      <Value
        label="표시 색"
        type="color"
        value={(marks[0]?.style.stroke ?? note?.text!.color ?? '').toLowerCase()}
        set={({ value }) => {
          const color = value.toUpperCase();
          edit((n) => ({
            ...n,
            style: { ...n.style, stroke: n.style.stroke && color },
            text: n.text && { ...n.text, color },
          }));
        }}
      />
      {marks.length > 0 && (
        <Value label="선 굵기" type="number" min={1} value={marks[0].style.strokeWidth}
          set={({ valueAsNumber: strokeWidth }) =>
            edit((n) => (n.text ? n : { ...n, style: { ...n.style, strokeWidth } }))} />
      )}
      {note && (
        <Value label="글자 크기" type="number" min={1} value={note.text!.fontSize}
          set={({ valueAsNumber: fontSize }) => edit((n) => (n.text ? { ...n, text: { ...n.text, fontSize } } : n))} />
      )}
      {(['x', 'y'] as const).map((k) => (
        <Value key={k} label={'표시 ' + k.toUpperCase()} type="number" value={box[k]}
          set={({ valueAsNumber: v }) =>
            edit((n) => ({ ...n, bbox: { ...n.bbox, [k]: n.bbox[k] + v - box[k] } }))} />
      ))}
      {sizable &&
        (['w', 'h'] as const).map((k) => (
          <Value key={k} label={'표시 ' + k.toUpperCase()} type="number" min={1} value={box[k]}
            set={({ valueAsNumber: v }) =>
              edit((n) => ({
                ...n,
                bbox: { ...n.bbox, [k]: v },
                ...(k === 'h' && n.drawing?.type === 'textBox' ? { drawing: { ...n.drawing, minHeight: v } } : {}),
              }))} />
        ))}
      {list.length > 1 && (
        <label>
          연결할 요청
          <select aria-label="연결할 요청" value="" onChange={(ev) => editor.connectMark(picked, ev.target.value)}>
            <option value="">선택</option>
            {list.map((b, i) =>
              b === a ? null : (
                <option key={b.id} value={b.id} disabled={!!note && !!b.note}>
                  요청 {i + 1}
                </option>
              )
            )}
          </select>
        </label>
      )}
      <div className="annotation-actions">
        <button onClick={() => editor.addMarks(a.id)}>표시 추가</button>
        {one && leavesOf(a).length > 1 && <button onClick={() => editor.separateMark(picked)}>분리</button>}
        <button onClick={() => editor.removeMarks(picked)}>{one ? '삭제' : '요청 삭제'}</button>
      </div>
    </>
  );
}

import React from 'react';
import type { Editor } from './canvas/editor';
import type { Paint, TypeStyle } from './model';
import { ALIGN_MODES, canAlign, type AlignMode } from './canvas/align.mjs';
/** 정렬 줄 아이콘(시안 F3 정할 것 2 후보 A, 16px 상자·1.5px 선). */
const ALIGN_ICONS: Record<AlignMode, { label: string; path: string }> = {
  left: { label: '왼쪽 정렬', path: 'M2.5 1.5v13M5 4.5h8M5 10.5h5' },
  hcenter: { label: '가로 가운데 정렬', path: 'M8 1.5v13M3.5 4.5h9M5 10.5h6' },
  right: { label: '오른쪽 정렬', path: 'M13.5 1.5v13M3 4.5h8M6 10.5h5' },
  hspace: { label: '가로 간격 같게', path: 'M1.5 2v12M14.5 2v12M5.5 5v6M10.5 5v6' },
  top: { label: '위 정렬', path: 'M1.5 2.5h13M4.5 5v8M10.5 5v5' },
  vcenter: { label: '세로 가운데 정렬', path: 'M1.5 8h13M4.5 3.5v9M10.5 5v6' },
  bottom: { label: '아래 정렬', path: 'M1.5 13.5h13M4.5 3v8M10.5 6v5' },
  vspace: { label: '세로 간격 같게', path: 'M2 1.5h12M2 14.5h12M5 5.5h6M5 10.5h6' },
};
function AlignRow({ editor, count }: { editor: Editor; count: number }) {
  return (
    <div className="align-row" role="group" aria-label="정렬">
      {ALIGN_MODES.map((mode) => {
        const { label, path } = ALIGN_ICONS[mode];
        const ok = canAlign(mode, count);
        const hint =
          count < 2
            ? '2개 이상 선택하면 정렬할 수 있어요'
            : '3개 이상 선택하면 간격을 같게 할 수 있어요';
        return (
          <button
            key={mode}
            aria-label={label}
            title={ok ? label : `${label} — ${hint}`}
            disabled={!ok}
            onClick={() => editor.align(mode)}
          >
            <svg aria-hidden="true" viewBox="0 0 16 16">
              <path d={path} />
            </svg>
          </button>
        );
      })}
    </div>
  );
}
export function Inspector({ editor }: { editor: Editor | null }) {
  const count = editor?.ids.length ?? 0;
  if (editor && count > 1)
    return (
      <div className="fields">
        <div>{count}개 선택</div>
        <h2>정렬</h2>
        <AlignRow editor={editor} count={count} />
      </div>
    );
  const n = editor?.active;
  if (!editor || !n) return <p>객체를 선택해 주세요.</p>;
  const geom = (key: 'x' | 'y' | 'w' | 'h', v: number) =>
    editor.update(n.id, { bbox: { ...n.bbox, [key]: v } });
  const paint = (patch: Partial<Paint>) =>
    editor.update(n.id, { style: { ...n.style, ...patch } });
  const text = (patch: Partial<TypeStyle>) =>
    n.text && editor.update(n.id, { text: { ...n.text, ...patch } });
  function numeric(
    label: string,
    value: number,
    set: (v: number) => void,
    min?: number,
    max?: number
  ) {
    return (
      <label key={label}>
        {label}
        <input
          aria-label={label}
          type="number"
          step="any"
          value={Number(value.toFixed(3))}
          min={min}
          max={max}
          onChange={(e) => {
            const v = e.target.valueAsNumber;
            if (Number.isFinite(v) && e.target.validity.valid) set(v);
          }}
        />
      </label>
    );
  }
  function picker(
    label: string,
    value: string | null,
    set: (s: string) => void
  ) {
    return (
      <label>
        {label}
        <input
          type="color"
          value={/^#[\da-f]{6}$/i.test(value || '') ? value! : '#000000'}
          onChange={(e) => set(e.target.value.toUpperCase())}
        />
      </label>
    );
  }
  return (
    <div className="fields">
      <div>{n.name}</div>
      <h2>정렬</h2>
      <AlignRow editor={editor} count={1} />
      <p className="hint">2개 이상 선택하면 정렬할 수 있어요</p>
      <h2>위치·크기</h2>
      {(['x', 'y', 'w', 'h'] as const).map((k) =>
        numeric(
          k.toUpperCase(),
          n.bbox[k],
          (v) => geom(k, v),
          k === 'w' || k === 'h' ? 1 : undefined
        )
      )}
      <h2>외형·채우기</h2>
      {numeric('곡률', n.style.radius, (v) => paint({ radius: v }), 0)}
      {numeric('투명도', n.style.opacity, (v) => paint({ opacity: v }), 0, 1)}
      {picker('배경색', n.style.fill, (v) => paint({ fill: v }))}
      <h2>외곽선</h2>
      {picker('테두리 색', n.style.stroke, (v) => paint({ stroke: v }))}
      {numeric(
        '테두리 두께',
        n.style.strokeWidth,
        (v) => paint({ strokeWidth: v }),
        0
      )}
      {n.text && (
        <>
          <h2>글자</h2>
          <label>
            내용
            <input
              id="content"
              value={n.text.content}
              onChange={(e) => text({ content: e.target.value })}
            />
          </label>
          {numeric(
            '글자 크기',
            n.text.fontSize,
            (v) => text({ fontSize: v }),
            1
          )}
          {picker('글자 색', n.text.color, (v) => text({ color: v }))}
          {numeric(
            '글자 굵기',
            n.text.fontWeight,
            (v) => text({ fontWeight: v }),
            1,
            1000
          )}
          <label>
            정렬
            <select
              value={n.text.align}
              onChange={(e) =>
                text({ align: e.target.value as TypeStyle['align'] })
              }
            >
              <option value="left">왼쪽</option>
              <option value="center">가운데</option>
              <option value="right">오른쪽</option>
            </select>
          </label>
        </>
      )}
    </div>
  );
}

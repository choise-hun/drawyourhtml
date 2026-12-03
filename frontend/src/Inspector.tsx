import React from 'react';
import type { Editor } from './canvas/editor';
import type { Paint, TypeStyle } from './model';
export function Inspector({ editor }: { editor: Editor | null }) {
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

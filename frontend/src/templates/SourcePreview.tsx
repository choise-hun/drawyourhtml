// TPL-1c 상세 미리보기(시안 정할 것 2 후보 A): 원본을 16:9 틀에 줄여 보여 주고 폭·후보·상태를 바꾼다.
// 문서는 정제 뒤 스크립트 없는 격리 iframe에만 넣는다(H-ARCH-07).
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { STATE_LABEL, type Item } from './catalog';
import { loadSource, previewLayers, readPreview, type Source } from './importTemplate';

function Choice({ name, options, value, onPick }: {
  name: string; options: { value: string; label: string }[]; value: string; onPick: (v: string) => void;
}) {
  if (options.length < 2) return null;
  return (
    <div className="tpl-choice" role="group" aria-label={name}>
      {options.map((o) => (
        <button key={o.value} aria-pressed={o.value === value} data-align-group="tpl-choice:center-y"
          onClick={() => onPick(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** `width`는 가져올 폭이기도 해서 부모가 갖는다. 원본을 못 읽으면 `onReady(false)`. */
export function SourcePreview({ item, width, onWidth, onReady }: {
  item: Item; width: number; onWidth: (w: number) => void; onReady: (ok: boolean) => void;
}) {
  const [source, setSource] = useState<Source | null>(null),
    [failed, setFailed] = useState(false),
    [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const stop = new AbortController();
    setFailed(false);
    setSource(null);
    onReady(false);
    loadSource(item, stop.signal)
      .then((text) => {
        if (stop.signal.aborted) return;
        setSource(readPreview(text));
        onReady(true);
      })
      .catch(() => !stop.signal.aborted && setFailed(true));
    return () => stop.abort();
  }, [item.id, item.version, item.sourceKey, attempt]);

  if (failed)
    return (
      <div className="home-empty" role="alert">
        <p>템플릿을 열 수 없어요</p>
        <button onClick={() => setAttempt((n) => n + 1)}>다시 읽기</button>
      </div>
    );
  return (
    <SourceView item={item} source={source} width={width} lead={
      <Choice name="미리보기 폭" value={String(width)} onPick={(v) => onWidth(Number(v))}
        options={(item.widths ?? []).map((w) => ({ value: String(w), label: w + 'px' }))} />
    } />
  );
}

/** TPL-2c 조립한 문서. 밝기·문구가 바뀌어도 보던 후보·상태는 그대로 둔다 */
export function ComposedPreview({ item, html, width, lead }: { item: Item; html: string; width: number; lead: React.ReactNode }) {
  const source = useMemo(() => readPreview(html), [html]);
  return <SourceView key={item.id} item={item} source={source} width={width} lead={lead} />;
}

/** 줄여 보여 주는 틀과 후보·상태 전환. `lead`는 같은 줄 앞쪽에 두는 전환이다 */
function SourceView({ item, source, width, lead }: { item: Item; source: Source | null; width: number; lead: React.ReactNode }) {
  const [variantAt, setVariant] = useState(''),
    [stateId, setState] = useState('default'),
    [box, setBox] = useState(0);
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = frame.current!;
    const watch = new ResizeObserver(() => setBox(el.clientWidth));
    watch.observe(el);
    setBox(el.clientWidth);
    return () => watch.disconnect();
  }, []);

  const variant = source?.plan?.variants.find((v) => v.id === variantAt) ?? source?.plan?.variants.find((v) => v.recommended);
  const variantId = variant?.id ?? '';
  const layers = useMemo(() => (source ? previewLayers(source, variantId, stateId) : []), [source, variantId, stateId]);
  const states = variant
    ? variant.states.map((s) => ({ value: s.id, label: s.label }))
    : (item.states ?? []).map((s) => ({ value: s, label: STATE_LABEL[s] }));
  // 모바일 폭은 화면 한 장(844px)이 틀 안에 다 보이게 줄인다(아래에 붙는 확인 창이 잘리지 않게)
  const height = width < 600 ? 844 : (width * 9) / 16;
  const scale = Math.min(1, box / width, (box * 9) / 16 / height);
  return (
    <>
      <div className="tpl-choices">
        {lead}
        <Choice name="후보" value={variantId} onPick={(v) => { setVariant(v); setState('default'); }}
          options={(source?.plan?.variants ?? []).map((v) => ({ value: v.id, label: v.id + ' · ' + v.label }))} />
        <Choice name="미리보기 상태" value={stateId} onPick={setState} options={states} />
      </div>
      <div ref={frame} className="tpl-preview" aria-busy={!source}>
        {!source && <p role="status">불러오는 중…</p>}
        {/* 같은 iframe의 srcDoc을 바꾸면 브라우저 기록이 쌓여 `뒤로`를 가로챈다. 문서마다 새로 만든다 */}
        {scale > 0 && layers.map((html, i) => (
          <iframe key={i + html} title={item.title + ' 미리보기' + (i ? ' 겹침' : '')} sandbox="" srcDoc={html} tabIndex={-1}
            style={{
              width,
              height,
              left: (box - width * scale) / 2,
              transform: `scale(${scale})`,
            }} />
        ))}
      </div>
    </>
  );
}

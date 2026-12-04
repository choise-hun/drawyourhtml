// F4-3 보기 화면: 미리보기 동작 영역(goto·toast), 후보 비교 모달. 화면 상태·요청 순번은 App이 갖고 여기는 그리기만 한다.
import React, { useEffect, useRef } from 'react';
import type { Editor } from './canvas/editor';
import type { FrameAction } from './import/spec';
import type { Board, Leaf } from './model';
import { renderStatic } from './export/download';

/** E2E가 비교 카드 렌더를 후보별로 붙잡는다. 운영에서는 항상 null. */
export const compareGate: { wait: null | ((variantId: string) => Promise<void>) } = { wait: null };

/** 비교 카드 그림: 내보내기와 같은 정적 렌더(잘라내지 않고 아트보드 전체, 종횡비 유지). */
export function thumbnail(board: Board, nodes: Leaf[]) {
  const { width, height } = board.artboard;
  const ratio = Math.min(1, 720 / Math.max(width, height));
  return renderStatic(board, nodes, ratio, (el) => el.toDataURL('image/png'));
}

type Box = { x: number; y: number; w: number; h: number };
const visible = (n: Leaf) => n.style.opacity > 0;
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const covers = (top: Box, under: Box) =>
  top.x <= under.x + 0.5 &&
  top.y <= under.y + 0.5 &&
  top.x + top.w >= under.x + under.w - 0.5 &&
  top.y + top.h >= under.y + under.h - 0.5;

/** 위 리프 여러 개의 합집합이 `under`를 빈틈없이 덮는가(좌표 격자로 칸마다 확인). 한 리프로 덮는 경우도 포함한다. */
function coveredByUnion(tops: Leaf[], under: Box) {
  const rects = tops.map((m) => m.bbox).filter((b) => overlaps(b, under));
  if (!rects.length) return false;
  if (rects.some((b) => covers(b, under))) return true;
  const cut = (lo: number, hi: number, pts: number[]) =>
    [lo, hi, ...pts.filter((v) => v > lo && v < hi)].sort((a, b) => a - b);
  const xs = cut(under.x, under.x + under.w, rects.flatMap((b) => [b.x, b.x + b.w]));
  const ys = cut(under.y, under.y + under.h, rects.flatMap((b) => [b.y, b.y + b.h]));
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) {
      if (xs[i + 1] - xs[i] <= 0.5 || ys[j + 1] - ys[j] <= 0.5) continue; // 반 픽셀 이하 틈은 covers와 같은 허용치
      const cx = (xs[i] + xs[i + 1]) / 2,
        cy = (ys[j] + ys[j + 1]) / 2;
      if (!rects.some((b) => cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h)) return false;
    }
  return true;
}

/**
 * 미리보기 동작 영역(F4-3 §1). 현재 프레임 `actions` 중 지금 리프가 있는 것만 네이티브 버튼으로 둔다.
 * 위치·크기는 리프 상자 × 캔버스 변환(확대·이동을 따라감). 버튼보다 위에 있는 가시 리프는 같은 DOM 순서의
 * 차단 상자로 두어 덮인 부분을 누르면 아무 일도 없게 한다. 완전히 덮인 버튼은 만들지 않는다(키보드로도 실행 불가).
 */
export function PreviewLayer({
  editor,
  actions,
  label,
  frameRef,
  onAction,
}: {
  editor: Editor;
  actions: FrameAction[];
  label: string;
  frameRef: React.Ref<HTMLDivElement>;
  onAction: (action: FrameAction) => void;
}) {
  const [z, , , , dx, dy] = editor.canvas.viewportTransform;
  const byLeaf = new Map(actions.map((a) => [a.leafId, a]));
  const nodes = editor.nodes;
  const first = nodes.findIndex((n) => byLeaf.has(n.id));
  const items: React.ReactNode[] = [];
  if (first >= 0)
    nodes.forEach((n, i) => {
      if (i < first || !visible(n)) return;
      const action = byLeaf.get(n.id);
      const style = {
        left: dx + n.bbox.x * z,
        top: dy + n.bbox.y * z,
        width: n.bbox.w * z,
        height: n.bbox.h * z,
      };
      if (action) {
        if (coveredByUnion(nodes.slice(i + 1).filter(visible), n.bbox)) return;
        const name = n.text?.content.trim() || n.name;
        items.push(
          <button
            key={n.id}
            type="button"
            className="action"
            aria-label={name}
            data-leaf={n.id}
            data-layout-ignore="G2 G7a: 가져온 HTML 요소의 상자를 캔버스 축척 그대로 따르는 동작 영역(겹침·크기는 원본 배치)"
            style={style}
            onClick={() => onAction(action)}
          />
        );
      } else if (nodes.slice(first, i).some((m) => byLeaf.has(m.id) && overlaps(m.bbox, n.bbox)))
        items.push(
          <div
            key={n.id}
            className="action-block"
            aria-hidden="true"
            data-layout-ignore="G1 G2: 위에 있는 리프가 아래 동작 영역을 가리는 차단 상자(원본 배치)"
            style={style}
          />
        );
    });
  return (
    <div
      ref={frameRef}
      className="preview-frame"
      role="group"
      aria-label={label}
      tabIndex={-1}
      data-canvas-keys="off"
    >
      {items}
    </div>
  );
}

export type CompareCard = {
  variantId: string;
  name: string;
  current: boolean;
  status: 'loading' | 'ready' | 'missing' | 'error';
  src?: string;
};

/**
 * 후보 비교 모달(F4-3 §2). 네이티브 모달 대화상자: 뒤쪽은 비활성, Esc·`비교 닫기`로 닫는다.
 * Tab은 대화상자 안에서만 돈다. 닫은 뒤 포커스 복귀는 호출자가 한다.
 */
export function CompareDialog({
  title,
  cards,
  onClose,
}: {
  title: string;
  cards: CompareCard[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    d.querySelector<HTMLElement>('.compare-head button')?.focus();
    // Esc(취소)는 기본 동작대로 닫히고 `close` 이벤트로 알린다.
    const closed = () => close.current();
    d.addEventListener('close', closed);
    return () => {
      d.removeEventListener('close', closed);
      if (d.open) d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="compare"
      aria-labelledby="compare-title"
      data-canvas-keys="off"
      onKeyDown={(ev) => {
        if (ev.key !== 'Tab') return;
        const list = Array.from(
          ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')
        );
        if (!list.length) return;
        const at = list.indexOf(document.activeElement as HTMLElement);
        const next = ev.shiftKey
          ? list[(at - 1 + list.length) % list.length]
          : list[(at + 1) % list.length];
        ev.preventDefault();
        next.focus();
      }}
    >
      <div className="compare-head">
        <div>
          <h2 id="compare-title">{title}</h2>
          <p className="compare-detail">후보별 수정본 · 읽기 전용</p>
        </div>
        <button type="button" onClick={onClose}>
          비교 닫기
        </button>
      </div>
      <div className="compare-grid">
        {cards.map((c) => (
          <figure
            key={c.variantId}
            aria-current={c.current ? 'true' : undefined}
            data-variant={c.variantId}
            data-align-group="compare-cards:top,height@1150"
          >
            <figcaption>
              <span
                className="compare-name"
                title={c.name}
                data-layout-ignore="G3: 긴 후보 라벨은 카드 폭에서 말줄임(전체 이름은 title)"
              >
                {c.name}
              </span>
              {c.current && <span className="compare-current"> · 현재 후보</span>}
            </figcaption>
            <div className="compare-art">
              {c.status === 'ready' ? (
                <img src={c.src} alt={c.name + ' 화면'} />
              ) : (
                <p className={c.status === 'loading' ? 'compare-note' : 'compare-note unavailable'}>
                  {c.status === 'loading'
                    ? '불러오는 중…'
                    : c.status === 'missing'
                      ? '이 상태 없음'
                      : '이 상태를 불러오지 못했어요'}
                </p>
              )}
            </div>
          </figure>
        ))}
      </div>
    </dialog>
  );
}

/** 미리보기 토스트 자리(작업 영역의 상태 알림). 비어 있으면 보이지 않는다. */
export function Toast({ text }: { text: string }) {
  return (
    <div className="toast" role="status">
      {text}
    </div>
  );
}

/** 지정 시간 뒤 한 번 부르는 타이머 정리 훅(언마운트 때 해제). */
export function useTimer() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    set(fn: () => void, ms: number) {
      clearTimeout(timer.current);
      timer.current = setTimeout(fn, ms);
    },
    clear() {
      clearTimeout(timer.current);
      timer.current = undefined;
    },
  };
}

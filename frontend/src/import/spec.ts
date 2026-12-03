import {
  parseFragment,
  serialize,
  type DefaultTreeAdapterTypes as AST,
} from 'parse5';
import { renderStatic } from '../export/download';
import type { Board } from '../model';

// dyh-spec v1 (개발산출물/표준_시안_규격.md §2) 판정과 프레임별 문서 만들기. 실행 없이 정제된 AST만 본다.

export type FrameAction = {
  leafId: string;
  goto: string | null;
  toast: string | null;
};
export type ImportedFrame = {
  stateId: string;
  label: string;
  kind: 'screen' | 'overlay';
  baseStateId: string | null;
  board: Board;
  actions: FrameAction[];
};
export type ImportedVariant = {
  id: 'A' | 'B' | 'C';
  label: string;
  recommended: boolean;
  frames: ImportedFrame[];
};
export type ImportedDocument =
  | { kind: 'single'; board: Board }
  | {
      kind: 'spec';
      specVersion: 1;
      width: number;
      variants: ImportedVariant[];
    };

export type SpecState = {
  id: string;
  label: string;
  kind: 'screen' | 'overlay';
  base: SpecState | null;
  node: AST.Element;
  /** AST 단계에서 생긴 프레임 경고(예: button·a 밖의 동작 속성) */
  warnings: string[];
};
export type SpecVariant = {
  id: 'A' | 'B' | 'C';
  label: string;
  recommended: boolean;
  node: AST.Element;
  states: SpecState[];
};
export type SpecPlan = { width: number; variants: SpecVariant[] };

/** E2E가 프레임 촬영 직후를 붙잡아 늦은 완료·실패를 재현한다(glassGate와 같은 방식). 운영에서는 항상 null. */
export const specGate: { wait: null | (() => Promise<void>) } = { wait: null };

const ID = /^[a-z0-9-]+$/;
const WIDTH = /^[1-9][0-9]*$/;
const isElement = (n: AST.ChildNode): n is AST.Element => 'tagName' in n;
const attr = (el: AST.Element, name: string) =>
  el.attrs.find((a) => a.name === name)?.value;
function child(parent: AST.ParentNode, tag: string) {
  return parent.childNodes.find(
    (n) => isElement(n) && n.tagName === tag
  ) as AST.Element;
}
function* elements(el: AST.ParentNode): Generator<AST.Element> {
  for (const n of el.childNodes)
    if (isElement(n)) {
      yield n;
      yield* elements(n);
    }
}
/** 공백·주석·style만 허용하고 나머지 직접 자식을 돌려준다. */
function children(parent: AST.Element, where: string) {
  const out: AST.Element[] = [];
  for (const n of parent.childNodes) {
    if (n.nodeName === '#text' && 'value' in n && n.value.trim())
      throw Error(where + '에 화면 글자가 있어요');
    if (isElement(n) && n.tagName !== 'style') out.push(n);
  }
  return out;
}

/** 버전 마커가 없으면 null(레거시 한 장). 있으면 v1만 검증해 계획을 돌려주고, 아니면 원인과 함께 던진다. */
export function parseSpec(tree: AST.Document): SpecPlan | null {
  const body = child(child(tree, 'html'), 'body');
  const marker = attr(body, 'data-dyh-spec');
  if (marker === undefined) return null;
  if (marker !== '1') throw Error('지원하지 않는 시안 버전이에요.');
  const rawWidth = attr(body, 'data-dyh-width') ?? '';
  const width = WIDTH.test(rawWidth) ? Number(rawWidth) : NaN;
  if (!(width >= 320 && width <= 1920))
    throw Error(
      '시안 폭(data-dyh-width)은 320~1920 사이의 정수여야 해요 (지금 "' +
        rawWidth +
        '")'
    );
  const variants: SpecVariant[] = [];
  for (const el of children(body, '후보 밖')) {
    const id = attr(el, 'data-dyh-variant');
    if (id === undefined || el.tagName !== 'section')
      throw Error('후보 밖에 화면 요소가 있어요 (<' + el.tagName + '>)');
    const label = (attr(el, 'data-dyh-label') ?? '').trim();
    variants.push({
      id: id as SpecVariant['id'],
      label,
      recommended: attr(el, 'data-dyh-recommended') !== undefined,
      node: el,
      states: [],
    });
  }
  const order = variants.map((v) => v.id).join(', ');
  if (order !== 'A, B, C')
    throw Error(
      '후보 section은 A·B·C 순서로 하나씩 있어야 해요 (지금 ' +
        (order || '없음') +
        ')'
    );
  const recommended = variants.filter((v) => v.recommended).length;
  if (recommended !== 1)
    throw Error(
      '추천 후보(data-dyh-recommended)는 정확히 하나여야 해요 (지금 ' +
        recommended +
        '개)'
    );
  const valid = new Set<AST.Element>();
  let total = 0;
  for (const v of variants) {
    const where = '후보 ' + v.id;
    if (!v.label) throw Error(where + ': 이름(data-dyh-label)이 비어 있어요');
    valid.add(v.node);
    const bases = new Map<SpecState, string>();
    for (const el of children(v.node, where + '의 상태 화면 밖')) {
      const id = attr(el, 'data-dyh-state');
      if (id === undefined || el.tagName !== 'div')
        throw Error(
          where + ': 상태 화면 밖에 요소가 있어요 (<' + el.tagName + '>)'
        );
      if (!ID.test(id))
        throw Error(
          where + ': 상태 ID "' + id + '"는 영문 소문자·숫자·-만 쓸 수 있어요'
        );
      if (v.states.some((s) => s.id === id))
        throw Error(where + ': 상태 ID "' + id + '"가 겹쳐요');
      const at = where + ' · 상태 ' + id;
      const label = (attr(el, 'data-dyh-state-label') ?? '').trim();
      if (!label) throw Error(at + ': 이름(data-dyh-state-label)이 비어 있어요');
      const kind = attr(el, 'data-dyh-kind') ?? 'screen';
      if (kind !== 'screen' && kind !== 'overlay')
        throw Error(at + ': data-dyh-kind는 screen 또는 overlay여야 해요');
      const state: SpecState = { id, label, kind, base: null, node: el, warnings: [] };
      if (kind === 'overlay') {
        const base = attr(el, 'data-dyh-base');
        if (!base) throw Error(at + ': base 상태(data-dyh-base)가 없어요');
        bases.set(state, base);
      }
      // 동작 속성은 button·a에서만 읽는다(R5). 나머지는 무시하고 경고만 남긴다.
      let stray = 0;
      for (const d of elements(el))
        if (
          !['button', 'a'].includes(d.tagName) &&
          (attr(d, 'data-dyh-goto') !== undefined ||
            attr(d, 'data-dyh-toast') !== undefined)
        )
          stray++;
      if (stray)
        state.warnings.push('button·a 밖의 동작 속성 ' + stray + '곳을 무시했어요');
      valid.add(el);
      v.states.push(state);
    }
    if (v.states.length < 1 || v.states.length > 4)
      throw Error(where + ': 상태 화면은 1~4개여야 해요 (지금 ' + v.states.length + '개)');
    if (!v.states.some((s) => s.id === 'default'))
      throw Error(where + ': default 상태가 없어요');
    for (const [state, baseId] of bases) {
      const at = where + ' · 상태 ' + state.id;
      const base = v.states.find((s) => s.id === baseId);
      if (!base) throw Error(at + ': base 상태 "' + baseId + '"가 없어요');
      state.base = base;
    }
    for (const state of v.states) {
      const seen = new Set<SpecState>();
      for (let s: SpecState | null = state; s; s = s.base) {
        if (seen.has(s))
          throw Error(where + ' · 상태 ' + state.id + ': base가 순환해요');
        seen.add(s);
      }
    }
    total += v.states.length;
  }
  if (total < 3 || total > 12)
    throw Error('상태 화면은 전체 3~12개여야 해요 (지금 ' + total + '개)');
  for (const el of elements(body))
    if (
      !valid.has(el) &&
      (attr(el, 'data-dyh-state') !== undefined ||
        attr(el, 'data-dyh-variant') !== undefined)
    )
      throw Error(
        '후보·상태 자리 밖에 상태 화면이 있어요 (' +
          (attr(el, 'data-dyh-state') ?? attr(el, 'data-dyh-variant')) +
          ')'
      );
  return { width, variants };
}

/** base를 먼저 렌더하는 순서(위상 순서). 결과 배열은 원본 순서로 다시 맞춘다. */
export function renderOrder(plan: SpecPlan) {
  const out: { variant: SpecVariant; state: SpecState }[] = [];
  const done = new Set<SpecState>();
  for (const variant of plan.variants)
    for (;;) {
      // parseSpec가 순환을 이미 반려했으므로 남은 상태가 있으면 언제나 하나는 고를 수 있다.
      const next = variant.states.find(
        (s) => !done.has(s) && (!s.base || done.has(s.base))
      );
      if (!next) break;
      done.add(next);
      out.push({ variant, state: next });
    }
  return out;
}

const RENDER = 'data-dyh-render';
// 대상 프레임 하나만 상자를 만든다. 다른 후보·상태는 DOM에 남겨(형제·위치 선택자 관계 유지) display만 끈다.
// 페이지 바깥 쌓기 여백(body·후보 section의 여백·간격)은 측정·촬영에서 뺀다.
const FRAME_CSS =
  'html,body,[' + RENDER + '=path]{margin:0!important;padding:0!important;border:0!important;gap:0!important;min-height:0!important;height:auto!important}' +
  '[' + RENDER + '=skip]{display:none!important}' +
  '[' + RENDER + '=target]{margin:0!important}';
// 오버레이는 투명 배경에서 자체 막·비편집 부분만 찍는다(base는 앱이 아래에 깐다).
const OVERLAY_CSS =
  'html,body,[' + RENDER + '=path]{background:transparent!important;box-shadow:none!important}';

/** 같은 정제 AST에서 대상 프레임 하나만 보이는 문서를 만든다. 표시만 잠깐 붙이고 직렬화 뒤 되돌린다. */
export function frameHtml(
  tree: AST.Document,
  plan: SpecPlan,
  variant: SpecVariant,
  state: SpecState
) {
  const marks: [AST.Element, AST.Element['attrs'][number]][] = [];
  const mark = (el: AST.Element, value: string) => {
    const a = { name: RENDER, value };
    el.attrs.push(a);
    marks.push([el, a]);
  };
  for (const v of plan.variants) {
    if (v !== variant) {
      mark(v.node, 'skip');
      continue;
    }
    mark(v.node, 'path');
    for (const s of v.states) mark(s.node, s === state ? 'target' : 'skip');
  }
  const head = child(child(tree, 'html'), 'head');
  const style = parseFragment(
    '<style>' + FRAME_CSS + (state.kind === 'overlay' ? OVERLAY_CSS : '') + '</style>'
  ).childNodes[0];
  head.childNodes.push(style);
  try {
    return serialize(tree);
  } finally {
    head.childNodes.pop();
    for (const [el, a] of marks) el.attrs.splice(el.attrs.indexOf(a), 1);
  }
}

/** button·a의 동작 속성을 읽는다. 잘못된 goto는 이동만 무효로 두고 경고, 유효한 toast는 유지한다. */
export function actionFor(
  el: Element,
  leafId: string,
  ids: ReadonlySet<string>,
  warnings: string[]
): FrameAction | null {
  if (!['button', 'a'].includes(el.localName)) return null;
  const goto = el.getAttribute('data-dyh-goto');
  const toast = el.getAttribute('data-dyh-toast')?.trim() || null;
  let target: string | null = null;
  if (goto !== null) {
    if (ids.has(goto)) target = goto;
    else warnings.push('없는 상태로 가는 이동을 무시했어요 ("' + goto + '")');
  }
  return target || toast ? { leafId, goto: target, toast } : null;
}

/**
 * 오버레이 합성: base의 (합성된) 배경 + base 리프(내보내기와 같은 정적 렌더) + 오버레이 투명 층.
 * F4-1은 원본 리프로, F4-2부터는 수정된 base 리프로 다시 부른다.
 */
export async function compose(base: Board, layer: HTMLCanvasElement) {
  const out = document.createElement('canvas');
  out.width = layer.width;
  out.height = layer.height;
  await renderStatic(base, base.original, layer.width / base.artboard.width, (el) => {
    const ctx = out.getContext('2d')!;
    ctx.drawImage(el, 0, 0, out.width, out.height);
    ctx.drawImage(layer, 0, 0);
  });
  return out;
}

/** 테스트 모드 요약(App `__DYH_TEST__.importDocument`). 캔버스는 크기·픽셀 수만 남긴다. */
export function summarize(doc: ImportedDocument) {
  const board = (b: Board) => ({
    fileName: b.source.fileName,
    sha256: b.source.sha256,
    width: b.artboard.width,
    height: b.artboard.height,
    background: b.artboard.background,
    leaves: b.original.length,
    nodes: b.original.map((n) => ({
      id: n.id,
      kind: n.kind,
      tag: n.source?.tag,
      text: n.text?.content ?? null,
      color: n.text?.color ?? null,
      fill: n.style.fill,
      bbox: n.bbox,
    })),
    warnings: b.warnings,
    overlayLayer: !!b.overlayLayer,
  });
  if (doc.kind === 'single') return { kind: doc.kind, ...board(doc.board) };
  let pixels = 0;
  for (const v of doc.variants)
    for (const f of v.frames)
      pixels +=
        f.board.background.width * f.board.background.height +
        (f.board.overlayLayer
          ? f.board.overlayLayer.width * f.board.overlayLayer.height
          : 0);
  return {
    kind: doc.kind,
    width: doc.width,
    pixels,
    variants: doc.variants.map((v) => ({
      id: v.id,
      label: v.label,
      recommended: v.recommended,
      frames: v.frames.map((f) => ({
        stateId: f.stateId,
        label: f.label,
        kind: f.kind,
        baseStateId: f.baseStateId,
        actions: f.actions,
        ...board(f.board),
      })),
    })),
  };
}

/** 테스트 모드 픽셀 읽기(CSS px 좌표 → 래스터 px). */
export function pixelAt(
  doc: ImportedDocument | null,
  variantId: string,
  stateId: string,
  layer: 'background' | 'overlay',
  x: number,
  y: number
) {
  if (doc?.kind !== 'spec') return null;
  const f = doc.variants
    .find((v) => v.id === variantId)
    ?.frames.find((s) => s.stateId === stateId);
  const c = layer === 'overlay' ? f?.board.overlayLayer : f?.board.background;
  if (!f || !c) return null;
  const s = c.width / f.board.artboard.width;
  return Array.from(
    c.getContext('2d')!.getImageData(Math.floor(x * s), Math.floor(y * s), 1, 1).data
  );
}

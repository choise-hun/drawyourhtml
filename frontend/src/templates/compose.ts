// TPL-2c 조립(명세 §3.1·§4.1·§6.1, V9): 검증된 선택을 검수된 원본에 반영한다. 순수 함수만 둔다.
// 고치는 것은 원본이 표시한 자리뿐이다 — 슬롯(data-tpl-slot)의 부품, 문구(data-tpl-copy)의 평문, 테마 변수(--tpl-*).
// 고정 골격·간격·순서는 원본의 것이다. 응답의 글은 글자 노드로만 넣어 HTML·CSS·스크립트가 되지 않는다(H-ARCH-07).
import { parse, parseFragment, serialize, type DefaultTreeAdapterTypes as AST } from 'parse5';
import { SOURCE_INVALID, refKey, type Item, type Ref, type Slot, type Tokens } from './catalog';
import type { Accepted } from './brief';

export type Mode = 'light' | 'dark';
/** 화면 하나를 만드는 데 필요한 전부. 미리보기와 편집기로 가져오기가 같은 값을 쓴다 */
export type Combo = {
  screen: Item;
  width: number;
  theme: Item;
  mode: Mode;
  /** 슬롯 key → 부품 */
  parts: Record<string, Item>;
  /** 문구 key → 평문. 없는 키는 원문을 유지한다 */
  copy: Record<string, string>;
};
/** 원본이 선언한 편집 가능 문구. slot이 있으면 그 자리의 기본 부품을 쓸 때만 화면에 있다 */
export type CopyKey = { key: string; text: string; slot: string | null };
/** refKey → 버전을 확인한 원본 글 */
export type Texts = ReadonlyMap<string, string>;

const invalid = () => Error(SOURCE_INVALID);
const isElement = (n: AST.ChildNode): n is AST.Element => 'tagName' in n;
const attr = (el: AST.Element, name: string) => el.attrs.find((a) => a.name === name)?.value;
function* elements(parent: AST.ParentNode): Generator<AST.Element> {
  for (const n of parent.childNodes)
    if (isElement(n)) {
      yield n;
      yield* elements(n);
    }
}
const find = (tree: AST.Document, tag: string) => [...elements(tree)].find((e) => e.tagName === tag)!;
/** 상태별로 바꿔 보이는 요소(.s-loading 등)의 상태. 표시가 없으면 항상 보이는 default */
const stateOf = (el: AST.Element) => /(?:^|\s)s-(default|loading|empty|error)(?:\s|$)/.exec(attr(el, 'class') ?? '')?.[1] ?? 'default';

/** 한 슬롯을 이루는 요소들. 같은 부모 아래 있어야 하고, 원본에 담긴 부품은 목록의 기본 부품과 같아야 한다 */
function slotNodes(tree: AST.Document, slot: Slot) {
  const nodes = [...elements(tree)].filter((e) => attr(e, 'data-tpl-slot') === slot.key);
  const native = slot.defaultRef ? refKey(slot.defaultRef) : undefined;
  if (!nodes.length || nodes.some((n) => n.parentNode !== nodes[0].parentNode || attr(n, 'data-tpl-part') !== native))
    throw invalid();
  return { nodes, native };
}

function copyNodes(tree: AST.Document) {
  const out = new Map<string, AST.Element>();
  for (const el of elements(tree)) {
    const key = attr(el, 'data-tpl-copy');
    if (key === undefined) continue;
    // 글자만 가진 요소여야 문구를 바꿔도 구조가 남는다
    if (!/^[a-z0-9-]{1,64}$/.test(key) || out.has(key) || el.childNodes.some(isElement)) throw invalid();
    out.set(key, el);
  }
  return out;
}
const copyText = (el: AST.Element) =>
  el.tagName === 'input'
    ? attr(el, 'placeholder') ?? ''
    : el.childNodes.map((n) => (n.nodeName === '#text' && 'value' in n ? n.value : '')).join('');

/** 원본에 부품을 끼운 나무. 기본 부품이면 원본의 내용을 그대로 두고, 대체 부품이면 그 자리만 바꾼다 */
function assemble(texts: Texts, screen: Item, parts: Record<string, Item>) {
  const source = texts.get(refKey(screen));
  if (source === undefined) throw invalid();
  const tree = parse(source);
  for (const key of Object.keys(parts)) if (!screen.slots?.some((s) => s.key === key)) throw invalid();
  for (const slot of screen.slots ?? []) {
    const { nodes, native } = slotNodes(tree, slot);
    const part = parts[slot.key];
    if (!part) {
      if (slot.required) throw invalid();
      // 고르지 않은 선택 자리는 비운다
      nodes[0].parentNode!.childNodes = nodes[0].parentNode!.childNodes.filter((n) => !(nodes as AST.ChildNode[]).includes(n));
      continue;
    }
    if (!slot.allowed.some((a) => refKey(a) === refKey(part))) throw invalid();
    if (refKey(part) === native) continue;
    const text = texts.get(refKey(part));
    if (text === undefined) throw invalid();
    const from = parse(text);
    const incoming = find(from, 'body').childNodes;
    const covered = new Set(incoming.filter(isElement).map(stateOf));
    const parent = nodes[0].parentNode!;
    // 부품에 없는 상태(예: 카드 목록의 로딩·오류)는 원본의 안내를 남겨 빈 화면이 되지 않게 한다
    const gone = new Set<AST.ChildNode>(nodes.filter((n) => covered.has(stateOf(n))));
    parent.childNodes.splice(parent.childNodes.indexOf(nodes[0]), 0, ...incoming);
    parent.childNodes = parent.childNodes.filter((n) => !gone.has(n));
    for (const n of incoming) n.parentNode = parent;
    const head = find(tree, 'head');
    for (const style of elements(find(from, 'head')))
      if (style.tagName === 'style' && attr(style, 'data-tpl-css') === 'part') {
        head.childNodes.push(style);
        style.parentNode = head;
      }
  }
  return tree;
}

/* ------------------------------------------------------------------ 테마 */

const FONT: Record<string, string> = {
  sans: "system-ui,'Segoe UI',sans-serif",
  serif: "Georgia,'Noto Serif KR',serif",
  mono: 'ui-monospace,Consolas,monospace',
};
const SHADOW: Record<string, string> = {
  none: 'none', soft: '0 1px 3px rgba(0,0,0,.12)', raised: '0 6px 16px rgba(0,0,0,.16)',
};

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** 테마의 색 가운데 이 바탕에서 읽히는 첫 색(4.5:1). 없으면 대비가 가장 큰 색 */
const readable = (bg: string, colors: string[]) =>
  colors.find((c) => contrast(bg, c) >= 4.5) ?? [...colors].sort((a, b) => contrast(bg, b) - contrast(bg, a))[0];

/** 원본의 --tpl-* 자리에 넣을 값. 카탈로그 검증(parseCatalog)을 지난 테마만 받는다 */
export function themeVars(theme: Item, mode: Mode): Record<string, string> {
  const t = theme[mode] as Tokens | undefined, type = theme.typeScale, r = theme.radius;
  if (theme.kind !== 'preset' || !t || !type || !r || !theme.border) throw invalid();
  return {
    bg1: t.bg1, bg2: t.bg2, bg3: t.bg3, text1: t.text1, text2: t.text2, line1: t.line1, line2: t.line2,
    accent: t.accent,
    'on-accent': readable(t.accent, [t.bg1, t.text1]),
    badge: readable(t.bg3, [t.accent, ...(t.accent2 ? [t.accent2] : []), t.text1]),
    'font-body': FONT[type.bodyFont], 'font-heading': FONT[type.headingFont],
    'min-size': type.minSize + 'px', line: String(type.lineHeight), tracking: type.letterSpacing + 'em',
    'radius-md': r.md + 'px', 'radius-lg': r.lg + 'px', 'radius-pill': r.pill + 'px',
    shadow: SHADOW[theme.elevation ?? 'none'], border: theme.border.thin + 'px',
  };
}

/* ------------------------------------------------------------------ 밖에서 쓰는 함수 */

/** 원본 하나가 목록의 선언과 맞는지 본다(슬롯 표시·문구 키 고유). 어긋나면 SOURCE_INVALID */
export function checkSource(item: Item, text: string) {
  const tree = parse(text);
  for (const slot of item.slots ?? []) slotNodes(tree, slot);
  copyNodes(tree);
}

/** 원본이 선언한 문구 키와 원문 */
export function copyOf(text: string): CopyKey[] {
  return [...copyNodes(parse(text))].map(([key, el]) => {
    let slot: string | null = null;
    for (let at: AST.ParentNode | null = el; at && 'attrs' in at; at = at.parentNode) slot = attr(at, 'data-tpl-slot') ?? slot;
    return { key, text: copyText(el), slot };
  });
}

/** 부품을 끼운 뒤에도 화면에 있는 문구 키(명세 §4.1 copy) */
export const copyKeysOf = (texts: Texts, screen: Item, parts: Record<string, Item>) =>
  [...copyNodes(assemble(texts, screen, parts)).keys()];

/** 화면 문서를 만든다. 선언되지 않은 문구 키·슬롯·부품은 조용히 넘기지 않고 던진다 */
export function compose(combo: Combo, texts: Texts): string {
  const tree = assemble(texts, combo.screen, combo.parts);
  const copy = copyNodes(tree);
  for (const [key, value] of Object.entries(combo.copy)) {
    const el = copy.get(key);
    if (!el) throw invalid();
    if (el.tagName === 'input') {
      el.attrs = [...el.attrs.filter((a) => a.name !== 'placeholder'), { name: 'placeholder', value }];
    } else {
      el.childNodes = [{ nodeName: '#text', value, parentNode: el } as AST.TextNode];
    }
  }
  const vars = Object.entries(themeVars(combo.theme, combo.mode)).map(([k, v]) => `--tpl-${k}:${v}`).join(';');
  const head = find(tree, 'head');
  for (const node of parseFragment(`<style data-tpl-css="theme">:root{${vars}}</style>`).childNodes) {
    node.parentNode = head;
    head.childNodes.push(node);
  }
  return serialize(tree);
}

/** 통과한 응답을 조립 값으로 바꾼다. 고정한 버전이 목록에 없으면 null(최신판으로 바꾸지 않는다) */
export function comboOf(choice: Accepted, items: Item[], mode: Mode): Combo | null {
  const by = new Map(items.map((i) => [refKey(i), i]));
  const get = (r: Ref, kind: Item['kind']) => {
    const hit = by.get(refKey(r));
    return hit?.kind === kind ? hit : null;
  };
  const screen = get(choice.screen, 'screen'), theme = get(choice.preset, 'preset');
  if (!screen || !theme || !screen.widths?.includes(choice.width)) return null;
  const parts: Record<string, Item> = {};
  for (const [key, r] of Object.entries(choice.slots)) {
    const part = get(r, 'part');
    if (!part) return null;
    parts[key] = part;
  }
  return { screen, width: choice.width, theme, mode, parts, copy: choice.copy };
}

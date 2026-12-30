// 로컬 프레임 레코드 → 서버 본문(F5-2 §4.3, F5-3 E8). dataURL 키만 같은 자리의 `sha256:` 참조 키로 바꾸고
// 그 밖의 키·순서·숫자는 그대로 둔다(`JSON.stringify` 결과가 로컬과 같은 모양).
import type { FrameRecord } from '../store/db';
import type { SerializedBoard, SerializedLeaf } from '../store/serialize';
import type { Annotation } from '../model';

type Rec = Pick<FrameRecord, 'board' | 'nodes'>;

function leaves(rec: Rec): SerializedLeaf[] {
  return rec.board ? [...rec.board.original, ...rec.nodes] : [];
}

/** 프레임이 담은 dataURL(배경·리프 이미지·아이콘). 중복 제거, 등장 순서 */
export function collectDataUrls(rec: Rec): string[] {
  const out = new Set<string>();
  if (rec.board) out.add(rec.board.backgroundDataUrl);
  for (const leaf of leaves(rec)) {
    if (leaf.imageDataUrl) out.add(leaf.imageDataUrl);
    for (const icon of leaf.icons ?? []) out.add(icon.dataUrl);
  }
  return [...out];
}

/** 키 이름만 바꾸고 순서는 지킨다. */
function renameKeys(obj: object, map: (key: string, value: unknown) => [string, unknown]) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const [nk, nv] = map(k, v);
    out[nk] = nv;
  }
  return out;
}

function leaf(l: SerializedLeaf, refOf: (dataUrl: string) => string) {
  return renameKeys(l, (k, v) => {
    if (k === 'imageDataUrl') return ['imageAsset', refOf(v as string)];
    if (k === 'icons')
      return [
        k,
        (v as { dataUrl: string; bbox: object }[]).map((i) =>
          renameKeys(i, (ik, iv) => (ik === 'dataUrl' ? ['asset', refOf(iv as string)] : [ik, iv]))
        ),
      ];
    return [k, v];
  });
}

/** 파츠 리프 → 서버 리프(R15 `nodes`) */
export function toServerLeaves(nodes: SerializedLeaf[], refOf: (dataUrl: string) => string) {
  return nodes.map((l) => leaf(l, refOf));
}
/** 리프 묶음(파츠)이 담은 dataURL. 중복 제거, 등장 순서 */
export function leafDataUrls(nodes: SerializedLeaf[]) {
  const out = new Set<string>();
  for (const leaf of nodes) {
    if (leaf.imageDataUrl) out.add(leaf.imageDataUrl);
    for (const icon of leaf.icons ?? []) out.add(icon.dataUrl);
  }
  return [...out];
}

export function toServerContent(
  rec: Pick<FrameRecord, 'board' | 'nodes' | 'groups' | 'annotations'>,
  refOf: (dataUrl: string) => string,
  supported = rec.nodes.some(n => n.drawing),
  annotated = !!rec.annotations?.length
): object {
  if (!supported && rec.nodes.some(n => n.drawing)) bad('content.drawingVersion', '서버 업데이트 후 저장해 주세요');
  if (!annotated && rec.annotations?.length) bad('content.annotations', '서버 업데이트 후 저장해 주세요');
  const version = supported ? { drawingVersion: 1 } : {};
  // 빈 배열도 보낸다: 서버는 키가 없으면 표시를 모르는 구버전 화면으로 보고 덮어쓰기를 막는다.
  const marks = annotated ? { annotations: rec.annotations ?? [] } : {};
  if (!rec.board) return { ...version, board: null, nodes: [], groups: rec.groups, ...marks };
  const board = renameKeys(rec.board, (k, v) => {
    if (k === 'backgroundDataUrl') return ['backgroundAsset', refOf(v as string)];
    if (k === 'original') return [k, (v as SerializedLeaf[]).map((l) => leaf(l, refOf))];
    return [k, v];
  });
  return { ...version, board, nodes: rec.nodes.map((l) => leaf(l, refOf)), groups: rec.groups, ...marks };
}

// ── 서버 본문 → 로컬 레코드(F5-4 §3·§3.1). 렌더·IndexedDB 반영 전에 모양·한도·참조를 검사하고,
// 렌더러가 쓰는 필드만 같은 키 순서로 되살린다. 이미지 키는 참조 필드만 받는다(dataURL·URL 키 폴백 없음).
export const MAX_LEAVES = 5000;
export const MAX_GROUPS = 1000;
export const MAX_GROUP_NAME = 100;
export const MAX_LABEL = 200;
export const MAX_ACTIONS = 500;
const REF_RE = /^sha256:[0-9a-f]{64}$/;
const STATE_ID = /^[a-z0-9-]{1,64}$/;
const LEAF_KINDS = new Set(['text', 'box', 'button', 'input', 'image', 'mask', 'group']);
const ORIGINS = new Set(['imported', 'drawn', 'library']);
const LEAF_KEYS = new Set(['id', 'kind', 'name', 'origin', 'source', 'bbox', 'style', 'text', 'groupId', 'original', 'inset', 'drawing']);
const BOARD_KEYS = new Set(['source', 'artboard', 'warnings']);

/** 참조 문자열(`sha256:<hex>`)을 검증한 dataURL로 읽는다(해당 프로젝트 R12만). */
export type AssetReader = (ref: string, signal: AbortSignal) => Promise<string>;

export class ContentError extends Error {
  readonly path: string;
  constructor(path: string, reason: string) {
    super(`받은 내용이 올바르지 않아요(${path}: ${reason})`);
    this.name = 'ContentError';
    this.path = path;
  }
}
const bad = (path: string, reason: string): never => {
  throw new ContentError(path, reason);
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
function str(v: unknown, path: string, max = Infinity) {
  if (typeof v !== 'string') bad(path, '문자열이어야 해요');
  if ([...(v as string)].length > max) bad(path, `${max}자를 넘어요`);
  return v as string;
}
function bounds(v: unknown, path: string, rotation = false) {
  if (!isObj(v)) return bad(path, '객체여야 해요');
  for (const k of rotation ? ['x', 'y', 'w', 'h', 'rotation'] : ['x', 'y', 'w', 'h'])
    if (!finite(v[k])) bad(path + '.' + k, '유한한 수여야 해요');
  return v;
}
export function assetRef(v: unknown, path: string) {
  if (typeof v !== 'string' || !REF_RE.test(v)) bad(path, 'sha256 참조가 아니에요');
  return v as string;
}

/** 리프 하나: 구조 검사 후 허용 필드만 키 순서대로 복사하고 참조를 dataURL로 바꾼다. */
async function leafFrom(v: unknown, path: string, read: (ref: string) => Promise<string>): Promise<SerializedLeaf> {
  if (!isObj(v)) return bad(path, '객체여야 해요');
  str(v.id, path + '.id');
  if (!LEAF_KINDS.has(v.kind as string)) bad(path + '.kind', '알 수 없는 종류예요');
  str(v.name, path + '.name');
  if (!ORIGINS.has(v.origin as string)) bad(path + '.origin', '알 수 없는 출처예요');
  const b = bounds(v.bbox, path + '.bbox', true);
  if ('drawing' in v) {
    const d = v.drawing;
    const at = path + '.drawing';
    if (!isObj(d) || v.kind !== 'box' || v.source !== null || v.origin === 'imported' ||
        'imageAsset' in v || 'icons' in v || Number(b.w) <= 0 || Number(b.h) <= 0 ||
        (d.type !== 'textBox' && v.text !== null)) return bad(at, '그리기 요소가 올바르지 않아요');
    const s = v.style;
    if (!isObj(s) || !finite(s.strokeWidth) || s.strokeWidth < 0 || !finite(s.opacity) ||
        s.opacity < 0 || s.opacity > 1 || !finite(s.radius) || s.radius < 0) bad(at, '그리기 스타일이 올바르지 않아요');
    const size = Object.keys(d).length;
    if (d.type === 'textBox') {
      if (size !== 3 || !finite(d.padding) || d.padding < 0 || !finite(d.minHeight) || d.minHeight <= 0 ||
          !isObj(v.text) || typeof v.text.content !== 'string' || typeof v.text.fontFamily !== 'string' ||
          typeof v.text.color !== 'string' || !finite(v.text.fontSize) || v.text.fontSize <= 0 ||
          !finite(v.text.lineHeight) || v.text.lineHeight <= 0 || !finite(v.text.letterSpacing) ||
          !finite(v.text.fontWeight) || v.text.fontWeight < 1 || v.text.fontWeight > 1000) bad(at, '글자 박스가 올바르지 않아요');
    } else if (d.type === 'ellipse') {
      if (size !== 1) bad(at, '타원에 추가 키가 있어요');
    } else {
      const p = d.points;
      if (size !== 2 || typeof d.type !== 'string' || !['line','arrow','pen','highlighter'].includes(d.type) ||
          !Array.isArray(p) || !p.length || p.some(pair => !Array.isArray(pair) || pair.length !== 2 ||
            pair.some(x => !finite(x) || x < 0 || x > 1)) ||
          (['line','arrow'].includes(d.type) && (p.length !== 2 || p[0].every((x:number,i:number) => x === p[1][i]))))
        bad(at, '점 좌표가 올바르지 않아요');
    }
  }
  if (!isObj(v.style)) bad(path + '.style', '객체여야 해요');
  if (v.text !== null && !isObj(v.text)) bad(path + '.text', '객체 또는 null이어야 해요');
  if (v.source !== null && v.source !== undefined && !isObj(v.source)) bad(path + '.source', '객체 또는 null이어야 해요');
  if ('groupId' in v) str(v.groupId, path + '.groupId');
  for (const k of ['imageDataUrl', 'dataUrl']) if (k in v) bad(path + '.' + k, 'dataURL 키는 받지 않아요');
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v)) {
    if (k === 'imageAsset') out.imageDataUrl = await read(assetRef(val, path + '.imageAsset'));
    else if (k === 'icons') {
      if (!Array.isArray(val)) bad(path + '.icons', '배열이어야 해요');
      const icons: { dataUrl: string; bbox: object }[] = [];
      for (const [j, icon] of (val as unknown[]).entries()) {
        const at = `${path}.icons[${j}]`;
        if (!isObj(icon)) bad(at, '객체여야 해요');
        const i = icon as Record<string, unknown>;
        if (Object.keys(i).some((x) => x !== 'asset' && x !== 'bbox')) bad(at, 'asset·bbox 밖의 키예요');
        bounds(i.bbox, at + '.bbox');
        icons.push({ dataUrl: await read(assetRef(i.asset, at + '.asset')), bbox: structuredClone(i.bbox as object) });
      }
      out.icons = icons;
    } else if (LEAF_KEYS.has(k)) out[k] = structuredClone(val);
  }
  return out as SerializedLeaf;
}

async function leavesFrom(v: unknown, path: string, read: (ref: string) => Promise<string>) {
  if (!Array.isArray(v)) return bad(path, '배열이어야 해요');
  if (v.length > MAX_LEAVES) bad(path, `${MAX_LEAVES}개를 넘어요`);
  const ids = new Set<string>();
  const out: SerializedLeaf[] = [];
  for (const [i, leaf] of v.entries()) {
    const l = await leafFrom(leaf, `${path}[${i}]`, read);
    if (ids.has(l.id)) bad(`${path}[${i}].id`, '중복 id예요');
    ids.add(l.id);
    out.push(l);
  }
  return out;
}

const ID_MAX = 64;
const PAINT = /^(#[0-9a-f]{6}|rgba\([0-9., ]{1,40}\))$/i;
function exact(v: unknown, keys: string[], path: string) {
  if (!isObj(v)) return bad(path, '객체여야 해요');
  for (const k of Object.keys(v)) if (!keys.includes(k)) bad(path + '.' + k, '받지 않는 키예요');
  for (const k of keys) if (!(k in v)) bad(path + '.' + k, '필수 키가 없어요');
  return v;
}
/** AI 표시(EDIT-3): 서버 `validateAnnotations`와 같은 규칙. 글은 HTML로 해석하지 않고 평문 그대로 둔다. */
async function annotationsFrom(v: unknown, used: string[], path: string): Promise<Annotation[]> {
  if (!Array.isArray(v)) return bad(path, '배열이어야 해요');
  const ids = new Set(used);
  const takeId = (id: unknown, at: string) => {
    if (typeof id !== 'string' || !id.trim() || id.length > ID_MAX) return bad(at, `1~${ID_MAX}자 문자열이어야 해요`);
    if (ids.has(id)) bad(at, '중복 id예요');
    ids.add(id);
  };
  const num = (n: unknown, at: string, min = -Infinity, max = Infinity) => {
    if (!finite(n) || n < min || n > max) bad(at, '올바른 숫자가 아니에요');
  };
  const paint = (c: unknown, at: string) => {
    if (typeof c !== 'string' || !PAINT.test(c)) bad(at, '올바른 색이 아니에요');
  };
  const leafOf = async (value: unknown, note: boolean, at: string) => {
    if (!isObj(value)) return bad(at, '객체여야 해요');
    const { drawing, ...rest } = value;
    exact(rest, ['id', 'kind', 'name', 'origin', 'source', 'bbox', 'style', 'text'], at);
    takeId(rest.id, at + '.id');
    if (rest.origin !== 'drawn') bad(at + '.origin', 'drawn이어야 해요');
    if (rest.source !== null) bad(at + '.source', 'null이어야 해요');
    const b = exact(rest.bbox, ['x', 'y', 'w', 'h', 'rotation'], at + '.bbox');
    for (const k of ['x', 'y', 'rotation']) num(b[k], `${at}.bbox.${k}`);
    for (const k of ['w', 'h']) num(b[k], `${at}.bbox.${k}`, Number.MIN_VALUE);
    const s = exact(rest.style, ['fill', 'stroke', 'strokeWidth', 'radius', 'opacity', 'shadow'], at + '.style');
    for (const k of ['fill', 'stroke']) if (s[k] !== null) paint(s[k], `${at}.style.${k}`);
    for (const k of ['strokeWidth', 'radius']) num(s[k], `${at}.style.${k}`, 0);
    num(s.opacity, at + '.style.opacity', 0, 1);
    if (s.shadow !== null) bad(at + '.style.shadow', 'null이어야 해요');
    const type = isObj(drawing) ? drawing.type : undefined;
    if (!note) {
      if (rest.kind !== 'box') bad(at + '.kind', 'box여야 해요');
      if (rest.text !== null) bad(at + '.text', 'null이어야 해요');
      if (type === 'textBox') bad(at + '.drawing.type', '글은 note에 넣어야 해요');
    } else {
      const t = exact(rest.text, ['content', 'fontFamily', 'fontSize', 'fontWeight', 'color', 'align', 'lineHeight', 'letterSpacing'], at + '.text');
      if (!str(t.content, at + '.text.content').trim()) bad(at + '.text.content', '빈 글이에요');
      str(t.fontFamily, at + '.text.fontFamily');
      paint(t.color, at + '.text.color');
      if (!['left', 'center', 'right'].includes(t.align as string)) bad(at + '.text.align', '올바른 정렬이 아니에요');
      for (const k of ['fontSize', 'lineHeight']) num(t[k], `${at}.text.${k}`, Number.MIN_VALUE);
      num(t.fontWeight, at + '.text.fontWeight', 1, 1000);
      num(t.letterSpacing, at + '.text.letterSpacing');
      if (rest.kind !== ('drawing' in value ? 'box' : 'text')) bad(at + '.kind', '글 종류가 올바르지 않아요');
      if ('drawing' in value && type !== 'textBox') bad(at + '.drawing.type', 'textBox여야 해요');
    }
    await leafFrom(value, at, async () => bad(at, '이미지를 담을 수 없어요'));
    return structuredClone(value) as Annotation['marks'][number];
  };
  let total = 0;
  const out: Annotation[] = [];
  for (const [i, item] of v.entries()) {
    const at = `${path}[${i}]`;
    const a = exact(item, ['id', 'marks', 'note'], at);
    takeId(a.id, at + '.id');
    if (!Array.isArray(a.marks)) return bad(at + '.marks', '배열이어야 해요');
    if (!a.marks.length && a.note === null) bad(at, '표시나 글이 하나 이상 있어야 해요');
    total += a.marks.length + (a.note === null ? 0 : 1);
    if (total > MAX_LEAVES) bad(path, `${MAX_LEAVES}개를 넘어요`);
    const marks: Annotation['marks'] = [];
    for (const [j, m] of a.marks.entries()) marks.push(await leafOf(m, false, `${at}.marks[${j}]`));
    out.push({ id: a.id as string, marks, note: a.note === null ? null : await leafOf(a.note, true, at + '.note') });
  }
  return out;
}

/** 같은 묶음의 이미지는 한 번만 읽는다. 하나라도 실패하면 묶음 전체 실패(부분 설치 없음). */
function memo(assetOf: AssetReader, signal: AbortSignal) {
  const seen = new Map<string, Promise<string>>();
  return (ref: string) => {
    signal.throwIfAborted();
    let p = seen.get(ref);
    if (!p) seen.set(ref, (p = assetOf(ref, signal)));
    return p;
  };
}

/** R8 `content` → 프레임 레코드의 board·nodes·groups(표시가 있으면 annotations도) */
export async function fromServerContent(
  content: unknown,
  assetOf: AssetReader,
  signal: AbortSignal
): Promise<Pick<FrameRecord, 'board' | 'nodes' | 'groups' | 'annotations'>> {
  const read = memo(assetOf, signal);
  if (!isObj(content)) return bad('content', '객체여야 해요');
  if (Object.keys(content).some((k) => k !== 'board' && k !== 'nodes' && k !== 'groups' && k !== 'drawingVersion' && k !== 'annotations'))
    bad('content', 'board·nodes·groups 밖의 키예요');
  if ('drawingVersion' in content && content.drawingVersion !== 1) bad('content.drawingVersion', '지원하지 않는 버전이에요');
  const groupsIn = content.groups;
  if (!Array.isArray(groupsIn)) return bad('content.groups', '배열이어야 해요');
  if (groupsIn.length > MAX_GROUPS) bad('content.groups', `${MAX_GROUPS}개를 넘어요`);
  const groups = groupsIn.map((g, i) => {
    if (!isObj(g)) return bad(`content.groups[${i}]`, '객체여야 해요');
    return { id: str(g.id, `content.groups[${i}].id`), name: str(g.name, `content.groups[${i}].name`, MAX_GROUP_NAME) };
  });
  const b = content.board;
  if (b === null) {
    if (!Array.isArray(content.nodes) || content.nodes.length) bad('content.nodes', '빈 보드에는 리프가 없어야 해요');
    if ('annotations' in content && !(Array.isArray(content.annotations) && !content.annotations.length))
      bad('content.annotations', '빈 보드에는 표시가 없어야 해요');
    signal.throwIfAborted();
    return { board: null, nodes: [], groups };
  }
  if (!isObj(b)) return bad('content.board', '객체 또는 null이어야 해요');
  if ('backgroundDataUrl' in b) bad('content.board.backgroundDataUrl', 'dataURL 키는 받지 않아요');
  const src = b.source as Record<string, unknown>;
  if (!isObj(src)) bad('content.board.source', '객체여야 해요');
  str(src.fileName, 'content.board.source.fileName');
  for (const k of ['viewportWidth', 'pageHeight']) if (!finite(src[k])) bad('content.board.source.' + k, '수여야 해요');
  const art = b.artboard as Record<string, unknown>;
  if (!isObj(art) || !finite(art.width) || !finite(art.height) || (art.width as number) <= 0 || (art.height as number) <= 0)
    bad('content.board.artboard', '크기가 올바르지 않아요');
  if (!Array.isArray(b.warnings)) bad('content.board.warnings', '배열이어야 해요');
  const board: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(b)) {
    if (k === 'backgroundAsset') board.backgroundDataUrl = await read(assetRef(val, 'content.board.backgroundAsset'));
    else if (k === 'original') board.original = await leavesFrom(val, 'content.board.original', read);
    else if (BOARD_KEYS.has(k)) board[k] = structuredClone(val);
  }
  if (!('backgroundDataUrl' in board)) bad('content.board.backgroundAsset', '배경 참조가 없어요');
  if (!('original' in board)) bad('content.board.original', '배열이어야 해요');
  const nodes = await leavesFrom(content.nodes, 'content.nodes', read);
  if ((board.original as SerializedLeaf[]).some(n => n.drawing)) bad('content.board.original', '원본에 그리기가 있어요');
  if (nodes.some(n => n.drawing) && content.drawingVersion !== 1) bad('content.drawingVersion', '버전이 없어요');
  const annotations = 'annotations' in content && {
    annotations: await annotationsFrom(
      content.annotations,
      [...(board.original as SerializedLeaf[]), ...nodes, ...groups].map((n) => n.id),
      'content.annotations'
    ),
  };
  signal.throwIfAborted();
  return { board: board as unknown as SerializedBoard, nodes, groups, ...annotations };
}

/** R14 `nodes`(파츠 리프) */
export async function fromServerLeaves(nodes: unknown, assetOf: AssetReader, signal: AbortSignal) {
  const out = await leavesFrom(nodes, 'nodes', memo(assetOf, signal));
  signal.throwIfAborted();
  return out;
}

/**
 * R6 문서 메타 검사(§3.1): 배열 수·중복·single/spec 구분·상태 라벨 수·overlay base의 같은 후보·존재·비순환,
 * action 대상의 같은 후보 상태, 안전 정수 revision, 파싱 가능한 시각. 문서 없음(`documentId:null`)은 그대로 통과.
 */
export function checkDocument(doc: unknown): asserts doc is import('./api').DocumentDto {
  if (!isObj(doc)) return bad('document', '객체여야 해요');
  const frames = doc.frames,
    variants = doc.variants;
  if (!Array.isArray(frames) || !Array.isArray(variants)) return bad('document', 'frames·variants는 배열이어야 해요');
  if (doc.documentId === null) {
    if (frames.length || variants.length || doc.kind !== null) bad('document', '빈 문서 모양이 아니에요');
    return;
  }
  if (typeof doc.documentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(doc.documentId)) bad('document.documentId', 'UUID가 아니에요');
  if (typeof doc.updatedAt !== 'string' || Number.isNaN(Date.parse(doc.updatedAt))) bad('document.updatedAt', '시각이 아니에요');
  const keys = new Map<string, Record<string, unknown>>();
  for (const [i, f] of frames.entries()) {
    const at = `document.frames[${i}]`;
    if (!isObj(f)) return bad(at, '객체여야 해요');
    const key = f.variantId + '/' + f.stateId;
    if (keys.has(key)) bad(at, '프레임 키가 겹쳐요');
    keys.set(key, f);
    str(f.label, at + '.label', MAX_LABEL);
    if (f.kind !== 'screen' && f.kind !== 'overlay') bad(at + '.kind', 'screen·overlay가 아니에요');
    if (!Number.isSafeInteger(f.revision) || (f.revision as number) < 1) bad(at + '.revision', '양의 안전 정수가 아니에요');
    if (typeof f.updatedAt !== 'string' || Number.isNaN(Date.parse(f.updatedAt))) bad(at + '.updatedAt', '시각이 아니에요');
    if (!Array.isArray(f.actions) || f.actions.length > MAX_ACTIONS) bad(at + '.actions', '동작 목록이 올바르지 않아요');
  }
  if (doc.kind === 'single') {
    if (doc.specVersion !== null || variants.length || frames.length !== 1) bad('document', 'single 문서 모양이 아니에요');
    const f = frames[0] as Record<string, unknown>;
    if (f.variantId !== 'single' || f.stateId !== 'default' || f.kind !== 'screen' || f.baseStateId !== null)
      bad('document.frames[0]', 'single/default 화면이 아니에요');
    if ((f.actions as unknown[]).length) bad('document.frames[0].actions', 'single 문서는 동작이 없어야 해요');
    return;
  }
  if (doc.kind !== 'spec' || doc.specVersion !== 1) return bad('document.kind', 'spec v1이 아니에요');
  if (variants.length < 1 || variants.length > 3) bad('document.variants', '후보는 1~3개예요');
  const seen = new Set<string>();
  let total = 0;
  for (const [i, v] of variants.entries()) {
    const at = `document.variants[${i}]`;
    if (!isObj(v)) return bad(at, '객체여야 해요');
    if (!['A', 'B', 'C'].includes(v.id as string) || seen.has(v.id as string)) bad(at + '.id', '후보 id가 올바르지 않아요');
    seen.add(v.id as string);
    str(v.label, at + '.label', MAX_LABEL);
    if (typeof v.recommended !== 'boolean') bad(at + '.recommended', '참거짓이 아니에요');
    const ids = v.stateIds,
      labels = v.stateLabels;
    if (!Array.isArray(ids) || !Array.isArray(labels) || ids.length !== labels.length || ids.length < 1 || ids.length > 4)
      return bad(at, '상태 목록이 올바르지 않아요');
    if (new Set(ids).size !== ids.length || !ids.includes('default')) bad(at + '.stateIds', '상태 id가 겹치거나 default가 없어요');
    for (const [j, s] of ids.entries()) if (typeof s !== 'string' || !STATE_ID.test(s)) bad(`${at}.stateIds[${j}]`, '상태 id 형식이 아니에요');
    for (const [j, l] of labels.entries()) str(l, `${at}.stateLabels[${j}]`, MAX_LABEL);
    total += ids.length;
    for (const s of ids as string[]) {
      const f = keys.get(v.id + '/' + s);
      if (!f) return bad(at, `프레임 ${v.id}/${s}이 없어요`);
      if (f.kind === 'overlay') {
        // base: 같은 후보, 존재, 화면까지 비순환
        let cur: Record<string, unknown> | undefined = f;
        const path = new Set<string>();
        while (cur?.kind === 'overlay') {
          const base = cur.baseStateId;
          if (typeof base !== 'string' || !(ids as string[]).includes(base) || path.has(base))
            bad(`${at}/${s}.baseStateId`, 'base가 없거나 순환해요');
          path.add(base as string);
          cur = keys.get(v.id + '/' + base);
        }
      } else if (f.baseStateId !== null) bad(`${at}/${s}.baseStateId`, '화면은 base가 없어야 해요');
      for (const [k, a] of (f.actions as unknown[]).entries()) {
        if (!isObj(a) || typeof a.leafId !== 'string') return bad(`${at}/${s}.actions[${k}]`, '동작 모양이 아니에요');
        if (a.goto !== null && !(ids as string[]).includes(a.goto as string)) bad(`${at}/${s}.actions[${k}].goto`, '같은 후보 상태가 아니에요');
        if (a.toast !== null && typeof a.toast !== 'string') bad(`${at}/${s}.actions[${k}].toast`, '문자열이 아니에요');
      }
    }
  }
  if (total !== frames.length) bad('document.frames', '프레임 수가 상태 수와 달라요');
}

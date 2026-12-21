// TPL-1b 버전 카탈로그(명세 §2.2·§3.1): 배포본의 읽기 전용 목록을 읽어 검증하고, 검색·분류·필터·정렬한다.
// 손상 항목은 고치지 않고 뺀다(§6.3). 그림·원본은 임의 URL이 아니라 배포 목록의 리소스 키로만 가리킨다.

export type Ref = { id: string; version: number };
export type Kind = 'screen' | 'part' | 'pattern' | 'preset' | 'rule';
/** 화면 안 자리 하나(명세 §3.1): 한 자리에 부품 하나, 필수 자리에는 기본 부품이 있어야 한다 */
export type Slot = {
  key: string;
  type: string;
  required: boolean;
  allowed: Ref[];
  defaultRef: Ref | null;
  patternRefs: Ref[];
};
/** 테마가 정하는 역할별 색(밝은 쪽·어두운 쪽이 같은 키를 가진다) */
export type Tokens = Record<string, string>;
/** 규칙을 쓸 AI 모델(명세 §5.1) */
export const MODELS = ['claude', 'gpt', 'gemini', 'local'] as const;
export type Model = (typeof MODELS)[number];
export type Strength = '필수' | '권장';
/** base·design은 트랙별 고정 규칙, model은 모델별 보정 문안, pack만 사용자가 고르고 고친다 */
export type RuleGroup = 'base' | 'design' | 'model' | 'pack';
export type Item = {
  id: string;
  version: number;
  kind: Kind;
  title: string;
  author: string;
  license: string;
  category: string;
  tags: string[];
  rank: number;
  updatedAt: string;
  summary: string;
  requires: Ref[];
  excludes: Ref[];
  /** screen·part */
  thumbnailKey?: string;
  sourceKey?: string;
  widths?: number[];
  states?: string[];
  presetRefs?: Ref[];
  /** screen */
  format?: 'single' | 'spec-v1';
  slots?: Slot[];
  defaultPreset?: Ref | null;
  /** part */
  slotType?: string;
  /** preset(TPL-2a) */
  light?: Tokens;
  dark?: Tokens;
  typeScale?: { headingFont: string; bodyFont: string; monoFont: string; minSize: number; lineHeight: number; letterSpacing: number };
  spacing?: { unit: number; scale: number[] };
  radius?: { sm: number; md: number; lg: number; pill: number };
  elevation?: string;
  border?: { thin: number; thick: number };
  /** pattern */
  appliesTo?: string[];
  trigger?: string;
  behavior?: string;
  stateRules?: string;
  accessibility?: string;
  /** rule(TPL-3a) */
  group?: RuleGroup;
  targets?: Model[];
  strength?: Strength;
  body?: string;
  locked?: boolean;
};
export type Catalog = { version: number; items: Item[]; dropped: number };

export const KIND_LABEL: Record<Kind, string> = { screen: '화면', part: '부품', pattern: '동작', preset: '테마', rule: '규칙' };
export const STATE_LABEL: Record<string, string> = { default: '정상', loading: '로딩', empty: '빈 결과', error: '오류' };
export const EDIT_LABEL = { edit: '편집 가능', text: '설명 전용' } as const;
export type Editable = keyof typeof EDIT_LABEL;
export type SortKey = 'rank' | 'updated' | 'name';
export type Query = {
  text: string;
  category: string | null;
  kinds: Kind[];
  widths: number[];
  states: string[];
  editable: Editable[];
  sort: SortKey;
};

const ID = /^[a-z][a-z0-9-]{0,63}$/;
const KEY = /^[a-z0-9-]{1,64}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const whole = (v: unknown, min: number): v is number => Number.isInteger(v) && (v as number) >= min;
const listOf = <T,>(v: unknown, ok: (x: unknown) => x is T): v is T[] => Array.isArray(v) && v.every(ok);
const isRef = (v: unknown): v is Ref => isObject(v) && typeof v.id === 'string' && ID.test(v.id) && whole(v.version, 1);
const key = (v: unknown) => typeof v === 'string' && KEY.test(v);
export const refKey = (r: Ref) => r.id + '@' + r.version;

/** 테마의 필수 색 역할. 강조 둘째(accent2)만 없어도 된다(명세 §5.1: 강조 1~2) */
export const TOKEN_ROLES = ['bg1', 'bg2', 'bg3', 'text1', 'text2', 'text3', 'line1', 'line2', 'accent', 'success', 'warning', 'error'];
const OPTIONAL_ROLES = ['accent2'];
const HEX = /^#[0-9a-fA-F]{6}$/;
/** 폰트·그림자는 등록된 값만 받는다(명세 §5.2-5) */
const FONTS = ['sans', 'serif', 'mono'];
const SHADOWS = ['none', 'soft', 'raised'];
const finite = (v: unknown, min: number, max = Infinity): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

const validTokens = (v: unknown): v is Tokens =>
  isObject(v) && TOKEN_ROLES.every((k) => typeof v[k] === 'string' && HEX.test(v[k] as string)) &&
  Object.keys(v).every((k) => (TOKEN_ROLES.includes(k) || OPTIONAL_ROLES.includes(k)) && HEX.test(v[k] as string));

/** 밝은 쪽과 어두운 쪽은 같은 역할 키를 가져야 한다 */
export function validPreset(v: Record<string, unknown>) {
  if (!validTokens(v.light) || !validTokens(v.dark)) return false;
  const a = Object.keys(v.light).sort().join(), b = Object.keys(v.dark).sort().join();
  if (a !== b) return false;
  const t = v.typeScale, sp = v.spacing, r = v.radius, bd = v.border;
  if (!isObject(t) || !FONTS.includes(t.headingFont as string) || !FONTS.includes(t.bodyFont as string) || t.monoFont !== 'mono' ||
    !finite(t.minSize, 12, 24) || !finite(t.lineHeight, 1, 3) || !finite(t.letterSpacing, -0.2, 0.2)) return false;
  if (!isObject(sp) || !whole(sp.unit, 1) || !Array.isArray(sp.scale) || !sp.scale.length ||
    !sp.scale.every((n, i, all) => whole(n, 1) && (i === 0 || n > all[i - 1]))) return false;
  if (!isObject(r) || !['sm', 'md', 'lg', 'pill'].every((k) => finite(r[k], 0))) return false;
  if (typeof v.elevation !== 'string' || !SHADOWS.includes(v.elevation)) return false;
  return isObject(bd) && finite(bd.thin, 0.5) && finite(bd.thick, 0.5);
}

function validSlots(v: unknown): v is Slot[] {
  if (!Array.isArray(v)) return false;
  const keys = new Set<string>();
  return v.every((s) => {
    if (!isObject(s) || !key(s.key) || keys.has(s.key as string) || !key(s.type) || typeof s.required !== 'boolean') return false;
    keys.add(s.key as string);
    if (!listOf(s.allowed, isRef) || !s.allowed.length || !listOf(s.patternRefs, isRef)) return false;
    const names = s.allowed.map(refKey);
    if (new Set(names).size !== names.length || new Set(s.patternRefs.map(refKey)).size !== s.patternRefs.length) return false;
    if (s.defaultRef === null) return !s.required;
    return isRef(s.defaultRef) && names.includes(refKey(s.defaultRef));
  });
}

export const BODY_MAX = 8000;
/** 규칙 본문은 평문 1~8000자다. 화면에는 글자로만 넣는다(명세 §5.2-5) */
export const validBody = (v: unknown): v is string =>
  typeof v === 'string' && !!v.trim() && [...v].length <= BODY_MAX &&
  !/<\s*\/?\s*[a-zA-Z!?]|javascript\s*:|https?:\/\/|[\u0000-\u0008\u000b-\u001f]/i.test(v);

export const TITLE_MAX = 60;
/** 사용자가 적는 이름은 한 줄 평문 1~60자다(TPL-3c). 파일 경로에는 쓰지 않는다 */
export const validTitle = (v: unknown): v is string =>
  validBody(v) && !/[\n\r\t]/.test(v) && [...v].length <= TITLE_MAX;

/** 팩만 잠금이 풀려 있고, 잠긴 규칙은 늘 필수다 */
function validRule(v: Record<string, unknown>) {
  if (!['base', 'design', 'model', 'pack'].includes(v.group as string) || !validBody(v.body)) return false;
  if (!listOf(v.targets, (x): x is Model => (MODELS as readonly unknown[]).includes(x)) || !v.targets.length ||
    new Set(v.targets).size !== v.targets.length) return false;
  if (v.group === 'model' && v.targets.length !== 1) return false;
  if (v.locked !== (v.group !== 'pack')) return false;
  return v.strength === '필수' || (v.strength === '권장' && !v.locked);
}

function validItem(v: unknown): v is Item {
  if (!isObject(v)) return false;
  if (!(typeof v.id === 'string' && ID.test(v.id) && whole(v.version, 1) && whole(v.rank, 0))) return false;
  if (![v.title, v.author, v.license, v.category, v.summary].every(text) || !listOf(v.tags, text)) return false;
  if (!(typeof v.updatedAt === 'string' && UTC.test(v.updatedAt) && !Number.isNaN(Date.parse(v.updatedAt)))) return false;
  if (!listOf(v.requires, isRef) || !listOf(v.excludes, isRef)) return false;
  for (const refs of [v.requires, v.excludes]) {
    if (new Set(refs.map(refKey)).size !== refs.length) return false;
  }
  if (
    (v.thumbnailKey !== undefined && !key(v.thumbnailKey)) ||
    (v.sourceKey !== undefined && !key(v.sourceKey)) ||
    (v.widths !== undefined && !listOf(v.widths, (x): x is number => whole(x, 1))) ||
    (v.states !== undefined && !listOf(v.states, (x): x is string => typeof x === 'string' && Object.hasOwn(STATE_LABEL, x))) ||
    (v.presetRefs !== undefined && !listOf(v.presetRefs, isRef)) ||
    (v.appliesTo !== undefined && !listOf(v.appliesTo, text)) ||
    (v.trigger !== undefined && !text(v.trigger)) ||
    (v.behavior !== undefined && !text(v.behavior)) ||
    (v.stateRules !== undefined && !text(v.stateRules)) ||
    (v.accessibility !== undefined && !text(v.accessibility))
  ) return false;
  const framed = () =>
    key(v.thumbnailKey) && key(v.sourceKey) &&
    listOf(v.widths, (x): x is number => whole(x, 1)) && (v.widths as number[]).length > 0 &&
    listOf(v.states, (x): x is string => typeof x === 'string' && Object.hasOwn(STATE_LABEL, x)) && (v.states as string[]).length > 0 &&
    listOf(v.presetRefs, isRef);
  switch (v.kind) {
    case 'screen':
      // 슬롯 참조의 종류·자리 유형 대응은 목록 전체를 보는 sound()가 맡는다
      return framed() && (v.format === 'single' || v.format === 'spec-v1') && validSlots(v.slots) &&
        (v.defaultPreset === null || (isRef(v.defaultPreset) &&
          (v.presetRefs as Ref[]).some((r) => refKey(r) === refKey(v.defaultPreset as Ref))));
    case 'part':
      return framed() && text(v.slotType);
    case 'pattern':
      return listOf(v.appliesTo, text) && [v.trigger, v.behavior, v.stateRules, v.accessibility].every(text);
    case 'preset':
      return validPreset(v);
    case 'rule':
      return validRule(v);
    default:
      return false;
  }
}

/** 참조가 없거나 순환하는 항목을 뺀다. 뺀 항목에 기대던 항목도 이어서 빠진다. */
function sound(items: Item[]) {
  let rest = items;
  for (;;) {
    const by = new Map(rest.map((i) => [refKey(i), i]));
    const incompatible = (start: Item) => {
      const seen = new Set<string>(), queue = [...start.requires];
      const excluded = new Set(start.excludes.map(refKey));
      while (queue.length) {
        const at = refKey(queue.pop()!);
        if (at === refKey(start)) return true;
        if (seen.has(at)) continue;
        seen.add(at);
        const dependency = by.get(at);
        if (!dependency) return true;
        queue.push(...dependency.requires);
        for (const ref of dependency.excludes) excluded.add(refKey(ref));
      }
      if (excluded.has(refKey(start))) return true;
      for (const key of seen) if (excluded.has(key)) return true;
      return false;
    };
    // 화면의 슬롯·테마가 가리키는 항목은 같은 목록에 있고 종류가 맞아야 한다(명세 §3.1)
    const kindOf = (r: Ref, kind: Kind) => by.get(refKey(r))?.kind === kind;
    const wired = (i: Item) =>
      (i.presetRefs ?? []).every((r) => kindOf(r, 'preset')) &&
      (i.kind !== 'screen' || (i.slots ?? []).every((s) =>
        s.allowed.every((r) => kindOf(r, 'part') && by.get(refKey(r))?.slotType === s.type) &&
        s.patternRefs.every((r) => kindOf(r, 'pattern'))));
    const next = rest.filter((i) =>
      [...i.requires, ...i.excludes, ...(i.presetRefs ?? [])].every((r) => by.has(refKey(r))) && wired(i) && !incompatible(i));
    if (next.length === rest.length) return next;
    rest = next;
  }
}

/** 목록 전체가 다른 형식이면 던지고, 항목 하나의 손상은 그 항목만 뺀다. */
export function parseCatalog(raw: unknown): Catalog {
  if (!isObject(raw) || raw.schema !== 'dyh.catalog/v1' || !whole(raw.version, 1) || !Array.isArray(raw.items))
    throw new Error('CATALOG_INVALID');
  const ids = new Set<string>();
  const unique = raw.items.filter((v): v is Item => {
    if (!validItem(v) || ids.has(v.id)) return false;
    ids.add(v.id);
    return true;
  });
  const items = sound(unique);
  return { version: raw.version, items, dropped: raw.items.length - items.length };
}

export async function loadCatalog(signal: AbortSignal) {
  const res = await fetch('/templates/catalog.json', { signal });
  if (!res.ok) throw new Error('CATALOG_UNAVAILABLE');
  return parseCatalog(await res.json());
}

/** 원본이 없거나 형식·버전이 목록과 다를 때의 오류 이름(TPL-1c) */
export const SOURCE_INVALID = 'SOURCE_INVALID';

export const thumbUrl = (thumbnailKey: string) => '/templates/thumbs/' + thumbnailKey + '.svg';

const fold = (s: string) => s.normalize('NFC').toLocaleLowerCase('ko');

/** 검색어마다 제목·제작자·태그 중 하나에 있어야 하고, 필터는 그룹 안 OR·그룹 사이 AND. 동률은 id 순. */
export function filterCatalog(items: Item[], q: Query): Item[] {
  const words = fold(q.text).split(/\s+/).filter(Boolean);
  const any = <T,>(chosen: T[], has: (v: T) => boolean) => !chosen.length || chosen.some(has);
  return items
    .filter((i) => i.kind === 'screen' || i.kind === 'part' || i.kind === 'pattern')
    .filter((i) => {
      const hay = [i.title, i.author, ...i.tags].map(fold);
      return words.every((w) => hay.some((h) => h.includes(w)));
    })
    .filter((i) => !q.category || i.category === q.category)
    .filter((i) =>
      any(q.kinds, (k) => i.kind === k) &&
      any(q.widths, (w) => !!i.widths?.includes(w)) &&
      any(q.states, (s) => !!i.states?.includes(s)) &&
      any(q.editable, (e) => (e === 'edit') === (i.kind !== 'pattern')))
    .sort((a, b) => {
      const d =
        q.sort === 'name' ? a.title.localeCompare(b.title, 'ko')
          : q.sort === 'updated' ? Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
            : a.rank - b.rank;
      return d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
}

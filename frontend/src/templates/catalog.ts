// TPL-1b 버전 카탈로그(명세 §2.2·§3.1): 배포본의 읽기 전용 목록을 읽어 검증하고, 검색·분류·필터·정렬한다.
// 손상 항목은 고치지 않고 뺀다(§6.3). 그림·원본은 임의 URL이 아니라 배포 목록의 리소스 키로만 가리킨다.

export type Ref = { id: string; version: number };
export type Kind = 'screen' | 'part' | 'pattern' | 'preset' | 'rule';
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
  /** pattern */
  appliesTo?: string[];
  trigger?: string;
  behavior?: string;
  stateRules?: string;
  accessibility?: string;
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
const refKey = (r: Ref) => r.id + '@' + r.version;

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
      // TODO(stub): 슬롯 내부 검증과 테마 필수 조건은 TPL-2의 조립이 더한다
      return framed() && (v.format === 'single' || v.format === 'spec-v1') && Array.isArray(v.slots) &&
        (v.defaultPreset === null || (isRef(v.defaultPreset) &&
          (v.presetRefs as Ref[]).some((r) => refKey(r) === refKey(v.defaultPreset as Ref))));
    case 'part':
      return framed() && text(v.slotType);
    case 'pattern':
      return listOf(v.appliesTo, text) && [v.trigger, v.behavior, v.stateRules, v.accessibility].every(text);
    case 'preset':
    case 'rule':
      // TODO(stub): 토큰·규칙 본문 검증은 TPL-2·TPL-3
      return true;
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
    const next = rest.filter((i) =>
      [...i.requires, ...i.excludes, ...(i.presetRefs ?? [])].every((r) => by.has(refKey(r))) && !incompatible(i));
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

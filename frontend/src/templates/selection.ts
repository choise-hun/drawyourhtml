// TPL-2a 선택함(명세 §3.2): 후보 체크를 버전 고정으로 담고, 필요한 부품·동작을 '함께 필요함'으로 보여 준다.
// 순수 함수만 둔다. 저장은 계정별 탭 메모리(Gallery의 GalleryMemory)이고 URL·history.state에는 아무것도 남기지 않는다.
// 선택이 바뀔 때마다 rev를 올린다 — 기획·초안 요청(TPL-2b)은 이 값으로 이전 응답·복사본의 유효 표시를 푼다.
import { refKey, type Item, type Ref } from './catalog';

export type Selection = { picks: Ref[]; theme: Ref | null; rev: number };
/** 사용자가 직접 담을 수 있는 종류. 테마는 선택함 안에서 하나만 고른다. */
export const PICKABLE = ['screen', 'part', 'pattern'] as const;

export const emptySelection = (): Selection => ({ picks: [], theme: null, rev: 0 });

const same = (a: Ref, b: Ref) => a.id === b.id && a.version === b.version;
const has = (list: Ref[], r: Ref) => list.some((x) => same(x, r));

export type Needed = { item: Item; by: Item[] };
export type Resolved = {
  /** 담은 순서대로 */
  picked: Item[];
  /** 카탈로그에서 사라졌거나 버전이 달라져 열 수 없는 담은 항목 */
  lost: Ref[];
  /** 담은 항목이 (이어서) 필요로 하지만 직접 담지 않은 항목. 담은 항목을 빼야 사라진다. */
  needed: Needed[];
  /** 담았든 아니든 다른 담은 항목이 필요로 하는 항목의 키. 이 항목은 직접 빼도 남는다. */
  required: Set<string>;
  themes: Item[];
  theme: Item | null;
  /** 고른 테마를 지원하지 않는 담은·필요 항목. 자동으로 바꾸거나 빼지 않는다(명세 §3.2-2). */
  unsupported: Item[];
};

export function resolveSelection(sel: Selection, items: Item[]): Resolved {
  const by = new Map(items.map((i) => [refKey(i), i]));
  const picked: Item[] = [], lost: Ref[] = [];
  for (const r of sel.picks) {
    const item = by.get(refKey(r));
    if (item && (PICKABLE as readonly string[]).includes(item.kind)) picked.push(item);
    else lost.push(r);
  }
  const parents = new Map<string, Item[]>();
  for (const root of picked) {
    const seen = new Set<string>(), queue = [...root.requires];
    while (queue.length) {
      const ref = queue.pop()!;
      const k = refKey(ref);
      if (seen.has(k)) continue;
      seen.add(k);
      const dependency = by.get(k);
      if (!dependency) continue;
      parents.set(k, [...(parents.get(k) ?? []), root]);
      queue.push(...dependency.requires);
    }
  }
  const pickedKeys = new Set(picked.map(refKey));
  const needed = [...parents]
    .filter(([k]) => !pickedKeys.has(k))
    .map(([k, list]) => ({ item: by.get(k)!, by: list }))
    .sort((a, b) => a.item.rank - b.item.rank || (a.item.id < b.item.id ? -1 : 1));
  const themes = items.filter((i) => i.kind === 'preset').sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1));
  const theme = sel.theme ? themes.find((t) => same(t, sel.theme!)) ?? null : null;
  const unsupported = theme
    ? [...picked, ...needed.map((n) => n.item)].filter(
      (i) => (i.kind === 'screen' || i.kind === 'part') && !has(i.presetRefs ?? [], theme))
    : [];
  return { picked, lost, needed, required: new Set(parents.keys()), themes, theme, unsupported };
}

/** 안내문(aria-live)과 새 선택을 함께 돌려준다 */
export type Change = { sel: Selection; note: string };

const parentNames = (list: Item[]) => list.map((p) => p.title).join(', ');
const count = (sel: Selection, items: Item[]) => {
  const r = resolveSelection(sel, items);
  return `선택함 ${r.picked.length + r.lost.length}개` + (r.needed.length ? `, 함께 필요 ${r.needed.length}개` : '');
};
const next = (sel: Selection, patch: Partial<Selection>): Selection => ({ ...sel, ...patch, rev: sel.rev + 1 });

/** 후보 체크. 함께 필요함으로만 있는 항목은 눌러도 바뀌지 않고 이유만 알린다. */
export function togglePick(sel: Selection, item: Item, items: Item[]): Change {
  const now = resolveSelection(sel, items);
  const mine = has(sel.picks, item);
  if (!mine) {
    const parents = now.needed.find((n) => refKey(n.item) === refKey(item));
    if (parents) {
      return { sel, note: `함께 필요해서 뺄 수 없어요 · ${item.title} · 먼저 ${parentNames(parents.by)} 후보를 빼세요` };
    }
    const base = next(sel, { picks: [...sel.picks, { id: item.id, version: item.version }] });
    // 처음 담는 화면의 기본 테마를 비어 있는 테마 자리에 한 번만 채운다. 이미 고른 테마는 바꾸지 않는다.
    const first = item.kind === 'screen' && !sel.theme && item.defaultPreset &&
      items.some((i) => i.kind === 'preset' && same(i, item.defaultPreset!));
    const added = first ? { ...base, theme: item.defaultPreset! } : base;
    return { sel: added, note: `후보에 담았어요 · ${item.title} · ${count(added, items)}` };
  }
  const removed = next(sel, { picks: sel.picks.filter((r) => !same(r, item)) });
  const after = resolveSelection(removed, items);
  const stays = after.needed.find((n) => refKey(n.item) === refKey(item));
  return {
    sel: removed,
    note: `후보에서 뺐어요 · ${item.title}` +
      (stays ? ` (${parentNames(stays.by)}에 함께 필요해서 남아 있어요)` : '') + ` · ${count(removed, items)}`,
  };
}

/** 카탈로그에서 사라진 담은 항목을 목록에서 뺀다 */
export function dropPick(sel: Selection, ref: Ref, items: Item[]): Change {
  const removed = next(sel, { picks: sel.picks.filter((r) => !same(r, ref)) });
  return { sel: removed, note: `후보에서 뺐어요 · ${ref.id} · ${count(removed, items)}` };
}

/** 테마는 하나다. 바꿔도 담은 항목은 그대로 두고 지원하지 않는 항목만 알린다. */
export function chooseTheme(sel: Selection, theme: Item, items: Item[]): Change {
  if (sel.theme && same(sel.theme, theme)) return { sel, note: '' };
  const changed = next(sel, { theme: { id: theme.id, version: theme.version } });
  const out = resolveSelection(changed, items).unsupported;
  return {
    sel: changed,
    note: `테마를 ${theme.title}(으)로 골랐어요` +
      (out.length ? ` · 이 테마를 지원하지 않는 항목 ${out.length}개: ${out.map((i) => i.title).join(', ')}` : ''),
  };
}

/** 종류별로 센 요약. 화면·부품·동작 순서 */
export function summarize(r: Resolved) {
  const n = (k: Item['kind']) => r.picked.filter((i) => i.kind === k).length;
  return { screen: n('screen'), part: n('part'), pattern: n('pattern'), needed: r.needed.length };
}

// TPL-3a AI 규칙 선택과 충돌 판정(명세 §5.1·§5.2, V10). 순수 함수만 둔다.
// 규칙 원문은 카탈로그(kind: rule)에 있고 여기서는 고른 값(RuleSet)과 그 결과(모델별로 쓸 규칙·막힌 이유)만 다룬다.
// 파일 본문·토큰은 compile.ts, 설정 저장은 config.ts(TPL-3b), 묶음 파일은 TPL-3c가 이 결과를 입력으로 쓴다.
import { MODELS, refKey, validBody, validTitle, type Item, type Model, type Ref, type RuleGroup, type Strength } from './catalog';
import { isUserId } from './userThemes';
import { chooseTheme, resolveSelection, togglePick, type Selection } from './selection';

/** A = AI 규칙, B = 디자인 규격 */
export type Track = 'A' | 'B';
export const STAGES = ['0', '1', '2', '3', '4', '3-P', 'handoff'] as const;
export type Stage = (typeof STAGES)[number];
export type PackPick = { ref: Ref; strength: Strength; targets: Model[]; /** 고친 본문. 원문이면 null */ body: string | null };
/** 사용자가 직접 적은 규칙(TPL-3c). id는 user- 접두사, 대상 모델은 하나 이상 */
export type CustomRule = { id: string; title: string; body: string; strength: Strength; targets: Model[] };
export const CUSTOM_LIMIT = 50;
export type RuleSet = {
  tracks: Track[];
  targets: Model[];
  packs: PackPick[];
  stage: Stage | null;
  compact: boolean;
  /** Local 토큰 예산 */
  budget: number;
  /** 사용자 규칙. 만든 순서대로 팩 뒤에 출력한다 */
  custom: CustomRule[];
};

export const MODEL_LABEL: Record<Model, string> = { claude: 'Claude', gpt: 'GPT/Codex', gemini: 'Gemini', local: 'Local' };
export const MODEL_FILE: Record<Model, string> = { claude: 'CLAUDE.md', gpt: 'AGENTS.md', gemini: 'GEMINI.md', local: 'LOCAL_LLM_RULES.md' };
export const TRACK_LABEL: Record<Track, string> = { A: 'AI 규칙', B: '디자인 규격' };
export const STAGE_LABEL: Record<Stage, string> = {
  '0': '0단계 · 바로 구현', '1': '1단계 · 명세', '2': '2단계 · 구현', '3': '3단계 · 독립 검증', '4': '4단계 · 마무리',
  '3-P': '3-P · 특정 리뷰', handoff: '마무리 위임',
};

/** 반드시 있어야 하는 잠긴 규칙. 목록이 손상돼 하나라도 빠지면 조용히 넘기지 않고 출력을 막는다 */
export const FIXED: Record<Track, string[]> = {
  A: ['base-evidence', 'base-tests', 'base-git-scope', 'base-no-force', 'base-human-merge', 'base-latest-intent',
    'base-independent-review', 'base-declare-additions'],
  B: ['design-tokens-only', 'design-calm-effects', 'design-no-native-dialog', 'design-one-cta', 'design-fold-help', 'design-alignment'],
};
const SPLIT = 'pack-spec-split';
const GOLDILOCKS = 'pack-goldilocks';
/** 단계 멘트가 기대는 팩 */
const STAGE_PACK: Partial<Record<Stage, string>> = {
  '1': 'pack-four-stage', '2': 'pack-four-stage', '3': 'pack-four-stage', '4': 'pack-four-stage',
  '3-P': 'pack-pinpoint', handoff: 'pack-handoff',
};

export type Limit = { files: number; diff: number };
/** 골디락스 팩의 상한과, 팩과 상관없이 Local 파일에만 붙는 상한(명세 §5.1) */
const PACK_LIMIT: Limit = { files: 7, diff: 700 };
const LOCAL_LIMIT: Limit = { files: 3, diff: 300 };

export const newRuleSet = (): RuleSet => ({ tracks: ['A'], targets: [], packs: [], stage: null, compact: false, budget: 3000, custom: [] });

const byRank = (a: Item, b: Item) => a.rank - b.rank || (a.id < b.id ? -1 : 1);
const same = (a: Ref, b: Ref) => a.id === b.id && a.version === b.version;
/** 고른 순서와 무관하게 늘 같은 순서로 둔다 */
const inOrder = <T,>(all: readonly T[], chosen: T[]) => all.filter((x) => chosen.includes(x));
const flip = <T,>(all: readonly T[], chosen: T[], x: T) =>
  inOrder(all, chosen.includes(x) ? chosen.filter((y) => y !== x) : [...chosen, x]);

export const rulesOf = (items: Item[], group: Item['group']) =>
  items.filter((i) => i.kind === 'rule' && i.group === group).sort(byRank);

export const toggleTarget = (set: RuleSet, model: Model): RuleSet => ({ ...set, targets: flip(MODELS, set.targets, model) });
export const toggleTrack = (set: RuleSet, track: Track): RuleSet => ({ ...set, tracks: flip(['A', 'B'] as const, set.tracks, track) });

const newPick = (item: Item): PackPick => ({ ref: { id: item.id, version: item.version }, strength: item.strength!, targets: [...item.targets!], body: null });

/** 팩만 고르고 뺄 수 있다. 잠긴 규칙은 그대로 둔다 */
export function togglePack(set: RuleSet, item: Item): RuleSet {
  if (item.kind !== 'rule' || item.locked) return set;
  const rest = set.packs.filter((p) => !same(p.ref, item));
  return { ...set, packs: rest.length < set.packs.length ? rest : [...rest, newPick(item)] };
}

/** 고른 팩의 강도·모델·본문만 바꾼다. 원문과 같은 본문은 고치지 않은 것으로 본다 */
export function editPack(set: RuleSet, item: Item, patch: Partial<Omit<PackPick, 'ref'>>): RuleSet {
  if (item.kind !== 'rule' || item.locked) return set;
  return {
    ...set,
    packs: set.packs.map((p) => {
      if (!same(p.ref, item)) return p;
      const next = { ...p, ...patch };
      return { ...next, targets: inOrder(MODELS, next.targets), body: next.body === item.body ? null : next.body };
    }),
  };
}

const CUSTOM_KEYS = ['id', 'title', 'body', 'strength', 'targets'];
/** 저장·가져오기가 함께 쓰는 사용자 규칙 검사. 정한 항목 밖의 이름은 받지 않는다 */
export function validCustom(v: unknown): v is CustomRule {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const r = v as CustomRule;
  return Object.keys(r).length === CUSTOM_KEYS.length && CUSTOM_KEYS.every((k) => Object.hasOwn(r, k)) &&
    isUserId(r.id) && validTitle(r.title) && validBody(r.body) && (r.strength === '필수' || r.strength === '권장') &&
    Array.isArray(r.targets) && r.targets.length > 0 && new Set(r.targets).size === r.targets.length &&
    r.targets.every((m) => (MODELS as readonly string[]).includes(m));
}

/** 같은 id면 그 자리에서 바꾸고 없으면 끝에 더한다. 검사에 걸리거나 자리가 없으면 그대로 둔다 */
export function putCustom(set: RuleSet, rule: CustomRule): RuleSet {
  const next = { ...rule, targets: inOrder(MODELS, rule.targets) };
  if (!validCustom(next)) return set;
  const at = set.custom.findIndex((r) => r.id === next.id);
  if (at < 0) return set.custom.length >= CUSTOM_LIMIT ? set : { ...set, custom: [...set.custom, next] };
  return { ...set, custom: set.custom.map((r, i) => (i === at ? next : r)) };
}
export const dropCustom = (set: RuleSet, id: string): RuleSet => ({ ...set, custom: set.custom.filter((r) => r.id !== id) });

export type IssueCode =
  | 'TRACK_REQUIRED' | 'MODEL_REQUIRED' | 'THEME_REQUIRED' | 'FIXED_MISSING' | 'LOCKED_RULE' | 'PACK_LOST' | 'PACK_DUPLICATE'
  | 'PACK_MISSING' | 'PACK_CONFLICT' | 'PACK_UNUSED' | 'CUSTOM_UNUSED' | 'BODY_INVALID' | 'STAGE_CONFLICT' | 'STAGE_PACK_MISSING';
/** block이면 그 트랙의 출력을 만들지 않는다 */
export type Issue = { code: IssueCode; level: 'block' | 'warn'; tracks: Track[]; message: string; /** 관련된 규칙 id */ ids: string[] };

export type Line = { ref: Ref; title: string; group: RuleGroup | 'user'; strength: Strength; body: string; locked: boolean };
export type RuleFile = { model: Model; file: string; lines: Line[]; limit: Limit | null };
export type Resolution = {
  issues: Issue[];
  blocked: Record<Track, boolean>;
  /** 고른 모델마다 하나. 규칙 트랙이 막히면 비어 있다 */
  files: RuleFile[];
  /** 디자인 규격의 고정 규칙. 디자인 트랙이 막히면 비어 있다 */
  design: Line[];
};

const lineOf = (item: Item, pick?: PackPick): Line => ({
  ref: { id: item.id, version: item.version }, title: item.title, group: item.group!,
  strength: pick?.strength ?? item.strength!, body: pick?.body ?? item.body!, locked: item.locked!,
});

/** 고른 값을 전부 검사하고, 막히지 않은 트랙만 고정 → 모델 보정 → 팩 순서로 펼친다 */
export function resolveRules(set: RuleSet, items: Item[], theme: Item | null): Resolution {
  const issues: Issue[] = [];
  const add = (code: IssueCode, message: string, ids: string[] = [], tracks: Track[] = ['A'], level: Issue['level'] = 'block') =>
    issues.push({ code, level, tracks, message, ids });
  const on = (t: Track) => set.tracks.includes(t);
  const by = new Map(items.filter((i) => i.kind === 'rule').map((i) => [refKey(i), i]));
  const titleOf = (id: string) => items.find((i) => i.id === id)?.title ?? id;

  if (!set.tracks.length) add('TRACK_REQUIRED', '만들 내용을 하나 이상 골라 주세요', [], ['A', 'B']);
  for (const t of set.tracks) {
    const group = t === 'A' ? 'base' : 'design';
    const have = new Set(rulesOf(items, group).map((i) => i.id));
    const missing = FIXED[t].filter((id) => !have.has(id));
    if (missing.length) add('FIXED_MISSING', `꼭 필요한 고정 규칙 ${missing.length}개를 읽지 못했어요`, missing, [t]);
  }
  if (on('B') && !theme) add('THEME_REQUIRED', '디자인 규격을 만들려면 테마를 골라 주세요', [], ['B']);

  const packs: { item: Item; pick: PackPick }[] = [];
  if (on('A')) {
    if (!set.targets.length) add('MODEL_REQUIRED', '모델을 하나 이상 골라 주세요');
    for (const m of set.targets) {
      if (!rulesOf(items, 'model').some((i) => i.targets![0] === m)) add('FIXED_MISSING', `${MODEL_LABEL[m]} 보정 규칙을 읽지 못했어요`, ['model-' + m]);
    }
    const seen = new Set<string>();
    for (const pick of set.packs) {
      const item = by.get(refKey(pick.ref));
      if (!item) { add('PACK_LOST', `${titleOf(pick.ref.id)} v${pick.ref.version} 팩이 지금 목록에 없어요`, [pick.ref.id]); continue; }
      if (item.locked) { add('LOCKED_RULE', `${item.title}은(는) 잠긴 규칙이라 바꿀 수 없어요`, [item.id]); continue; }
      if (seen.has(item.id)) { add('PACK_DUPLICATE', `${item.title} 팩이 두 번 들어 있어요`, [item.id]); continue; }
      seen.add(item.id);
      packs.push({ item, pick });
    }
    packs.sort((a, b) => byRank(a.item, b.item));
    const reported = new Set<string>();
    for (const { item, pick } of packs) {
      if (pick.body !== null && !validBody(pick.body)) add('BODY_INVALID', `${item.title} 본문은 주소·태그 없는 글 1~8000자여야 해요`, [item.id]);
      if (set.targets.length && !set.targets.some((m) => pick.targets.includes(m) && item.targets!.includes(m)))
        add('PACK_UNUSED', `${item.title} 팩을 쓸 모델이 없어요`, [item.id], ['A'], 'warn');
      for (const r of item.requires) {
        if (by.has(refKey(r)) && !by.get(refKey(r))!.locked && !seen.has(r.id))
          add('PACK_MISSING', `${item.title} 팩에는 ${titleOf(r.id)} 팩이 함께 필요해요`, [item.id, r.id]);
      }
      for (const r of item.excludes) {
        const pair = [item.id, r.id].sort();
        if (!seen.has(r.id) || reported.has(pair.join())) continue;
        reported.add(pair.join());
        add('PACK_CONFLICT', `${item.title} 팩과 ${titleOf(r.id)} 팩은 함께 쓸 수 없어요`, pair);
      }
    }
    for (const rule of set.custom) {
      const { id, title, targets } = rule;
      if (!validCustom(rule)) add('BODY_INVALID', `내 규칙 ${title}을(를) 쓸 수 없어요`, [id]);
      else if (set.targets.length && !set.targets.some((m) => targets.includes(m)))
        add('CUSTOM_UNUSED', `내 규칙 ${title}을(를) 쓸 모델이 없어요`, [id], ['A'], 'warn');
    }
    const applies = (m: Model, id: string) =>
      packs.some(({ item, pick }) => item.id === id && item.targets!.includes(m) && pick.targets.includes(m));
    const hasConflict = set.targets.length ? set.targets.some((m) => applies(m, SPLIT)) : seen.has(SPLIT);
    if (set.stage === '0' && hasConflict)
      add('STAGE_CONFLICT', `0단계는 바로 구현해서 ${titleOf(SPLIT)} 팩과 함께 쓸 수 없어요`, [SPLIT]);
    const need = set.stage && STAGE_PACK[set.stage];
    const missingNeed = need && (set.targets.length ? set.targets.some((m) => !applies(m, need)) : !seen.has(need));
    if (missingNeed) add('STAGE_PACK_MISSING', `${STAGE_LABEL[set.stage!]}에는 ${titleOf(need)} 팩이 필요해요`, [need]);
  }

  const blocked = (t: Track) => !on(t) || issues.some((i) => i.level === 'block' && i.tracks.includes(t));
  const state = { A: blocked('A'), B: blocked('B') };
  const files = state.A ? [] : set.targets.map((model): RuleFile => {
    const mine = packs.filter(({ item, pick }) => item.targets!.includes(model) && pick.targets.includes(model));
    return {
      model, file: MODEL_FILE[model],
      lines: [
        ...rulesOf(items, 'base').filter((i) => i.targets!.includes(model)).map((i) => lineOf(i)),
        ...rulesOf(items, 'model').filter((i) => i.targets!.includes(model)).map((i) => lineOf(i)),
        ...mine.map(({ item, pick }) => lineOf(item, pick)),
        ...set.custom.filter((r) => r.targets.includes(model)).map((r): Line => ({
          ref: { id: r.id, version: 1 }, title: r.title, group: 'user', strength: r.strength, body: r.body, locked: false,
        })),
      ],
      limit: model === 'local' ? LOCAL_LIMIT : mine.some(({ item }) => item.id === GOLDILOCKS) ? PACK_LIMIT : null,
    };
  });
  return { issues, blocked: state, files, design: state.B ? [] : rulesOf(items, 'design').map((i) => lineOf(i)) };
}

/** 빠른 시작. 적지 않은 값은 지금 고른 것을 유지한다(명세 §5.1) */
export type Bundle = {
  id: string; title: string; summary: string;
  tracks?: Track[]; targets?: Model[]; packs?: string[]; compact?: boolean; theme?: string; patterns?: string[];
};
export const BUNDLES: Bundle[] = [
  { id: 'solo', title: '솔로 절약형', summary: '혼자 작업할 때 확인과 인계를 가볍게',
    tracks: ['A', 'B'], packs: [GOLDILOCKS, 'pack-handoff', 'pack-pinpoint'], theme: 'minimal-saas' },
  { id: 'trust', title: '고신뢰형', summary: '역할을 나누고 다른 모델이 검증',
    tracks: ['A', 'B'], packs: ['pack-four-stage', 'pack-adversarial', 'pack-defects'] },
  { id: 'local', title: '로컬 경량형', summary: '작은 로컬 모델에 맞춰 짧고 작게',
    tracks: ['A', 'B'], targets: ['local'], compact: true, patterns: ['loading-skeleton', 'empty-result', 'error-retry'] },
];

export type Plan = { set: RuleSet; sel: Selection; changes: { label: string; text: string }[] };

/** 번들을 적용하면 바뀔 값. 적용 전에 보여 주고, 목록에 없는 항목을 가리키면 null이다 */
export function planBundle(bundle: Bundle, set: RuleSet, sel: Selection, items: Item[]): Plan | null {
  const find = (id: string, kind: Item['kind']) => items.find((i) => i.id === id && i.kind === kind);
  const packs = bundle.packs?.map((id) => find(id, 'rule'));
  const patterns = (bundle.patterns ?? []).map((id) => find(id, 'pattern'));
  const theme = bundle.theme ? find(bundle.theme, 'preset') : undefined;
  if ((bundle.theme && !theme) || [...(packs ?? []), ...patterns].some((i) => !i)) return null;

  const changes: Plan['changes'] = [];
  const next: RuleSet = { ...set };
  const swap = (label: string, was: string[], now: string[]) => {
    const plus = now.filter((x) => !was.includes(x)), minus = was.filter((x) => !now.includes(x));
    if (plus.length || minus.length)
      changes.push({ label, text: [plus.length && '더함 ' + plus.join(', '), minus.length && '뺌 ' + minus.join(', ')].filter(Boolean).join(' · ') });
  };
  if (bundle.tracks) {
    next.tracks = bundle.tracks;
    swap('만들 내용', set.tracks.map((t) => TRACK_LABEL[t]), bundle.tracks.map((t) => TRACK_LABEL[t]));
  }
  if (bundle.targets) {
    next.targets = bundle.targets;
    swap('모델', set.targets.map((m) => MODEL_LABEL[m]), bundle.targets.map((m) => MODEL_LABEL[m]));
  }
  if (packs) {
    // 남는 팩은 고친 강도·모델·본문을 유지한다
    next.packs = packs.map((i) => set.packs.find((p) => same(p.ref, i!)) ?? newPick(i!));
    const name = (p: PackPick) => (items.find((i) => same(i, p.ref))?.title ?? p.ref.id) + (p.body === null ? '' : '(고친 본문)');
    swap('팩', set.packs.map(name), next.packs.map(name));
  }
  if (bundle.compact !== undefined && bundle.compact !== set.compact) {
    next.compact = bundle.compact;
    changes.push({ label: '짧게 쓰기', text: bundle.compact ? '켬' : '끔' });
  }
  let picked = sel;
  if (theme && !(sel.theme && same(sel.theme, theme))) {
    const was = items.find((i) => sel.theme && same(i, sel.theme))?.title ?? '없음';
    picked = chooseTheme(picked, theme, items).sel;
    changes.push({ label: '테마', text: `${was} → ${theme.title}` });
  }
  const added = patterns.filter((p) => {
    const now = resolveSelection(picked, items);
    if ([...now.picked, ...now.needed.map((n) => n.item)].some((i) => same(i, p!))) return false;
    picked = togglePick(picked, p!, items).sel;
    return true;
  });
  if (added.length) changes.push({ label: '디자인 후보', text: '더함 ' + added.map((p) => p!.title).join(', ') });
  return { set: next, sel: picked, changes };
}

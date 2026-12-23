// TPL-3b 설정 저장과 복원(명세 §5.2-4·5, V11): builder-config.json 만들기와 읽기. 순수 함수만 둔다.
// 읽기는 현재 작업을 건드리지 않고 임시 값으로 전부 확인한 뒤 차이와 확인할 점을 돌려준다. 실패하면 이유만 돌려준다.
// 지원하지 않는 버전·없는 참조를 최신판으로 바꾸지 않는다. 요청 ID·인증·프로젝트·원본 장면·대화는 파일에 넣지 않는다.
import { MODELS, refKey, validBody, type Item, type Model, type Ref, type Strength } from './catalog';
import {
  CUSTOM_LIMIT, MODEL_LABEL, STAGES, STAGE_LABEL, TRACK_LABEL, resolveRules, validCustom, type CustomRule, type Issue,
  type PackPick, type RuleSet, type Stage, type Track,
} from './rules';
import { PICKABLE, type Selection } from './selection';
import { THEME_LIMIT, isUserId, validUserTheme, withUserThemes, type UserTheme } from './userThemes';

export const CONFIG_SCHEMA = 'dyh.builder/v1';
export const CONFIG_FILE = 'builder-config.json';
/** 가져올 수 있는 크기(명세 §5.2-5) */
export const CONFIG_MAX = 2 * 1024 * 1024;
const BUDGET_MAX = 1_000_000;
const CANDIDATE_MAX = 200;

export type Config = {
  schema: typeof CONFIG_SCHEMA;
  catalogVersion: number;
  tracks: Track[];
  targets: Model[];
  packs: { ref: Ref; strength: Strength; targets: Model[]; body: string | null }[];
  preset: Ref | null;
  candidates: Ref[];
  /** 통과한 AI 조합. 복원하면 허용 집합 검사를 건너뛰게 되므로 아직 저장하지 않는다(TODO(stub): 조합 저장·복원) */
  selection: null;
  /** 사용자 규칙과 내 테마(TPL-3c) */
  custom: (({ kind: 'rule' } & CustomRule) | ({ kind: 'preset' } & UserTheme))[];
  budget: number;
  compact: boolean;
  stage: Stage | null;
};

const ref = (r: Ref): Ref => ({ id: r.id, version: r.version });

export function buildConfig(set: RuleSet, sel: Selection, catalogVersion: number, themes: UserTheme[] = []): Config {
  return {
    schema: CONFIG_SCHEMA, catalogVersion,
    tracks: [...set.tracks], targets: [...set.targets],
    packs: set.packs.map((p) => ({ ref: ref(p.ref), strength: p.strength, targets: [...p.targets], body: p.body })),
    preset: sel.theme ? ref(sel.theme) : null,
    candidates: sel.picks.map(ref),
    selection: null,
    custom: [
      ...set.custom.map((r) => ({ kind: 'rule' as const, ...structuredClone(r) })),
      ...themes.map((t) => ({ kind: 'preset' as const, ...structuredClone(t) })),
    ],
    budget: set.budget, compact: set.compact, stage: set.stage,
  };
}

/** 같은 설정이면 늘 같은 글이다 */
export const configText = (config: Config) => JSON.stringify(config, null, 2) + '\n';

/** 저장할 수는 있어도 다시 가져올 수 없는 크기인지. 저장·내보내기 전에 알린다 */
export const configTooBig = (text: string) => new TextEncoder().encode(text).length > CONFIG_MAX;
export const CONFIG_BIG_NOTE = '본문이 많아 설정 파일이 2MiB를 넘어 다시 가져올 수 없어요. 고친 본문이나 내 규칙을 줄여 주세요';

/** 파일에 사용자가 고친 본문이 들어가는지(저장 전에 알린다, 명세 §5.2-4) */
export const customCount = (config: Config) => config.packs.filter((p) => p.body !== null).length;

export type Change = { label: string; text: string };
export type Read =
  | { ok: true; set: RuleSet; sel: Selection; themes: UserTheme[]; changes: Change[]; issues: Issue[] }
  | { ok: false; errors: string[] };

const TOP = ['schema', 'catalogVersion', 'tracks', 'targets', 'packs', 'preset', 'candidates', 'selection', 'custom', 'budget', 'compact', 'stage'];
const PICK_KEYS = ['ref', 'strength', 'targets', 'body'];
const POISON = ['__proto__', 'constructor', 'prototype'];
const ID = /^[a-z][a-z0-9-]{0,63}$/;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const whole = (v: unknown, min: number): v is number => Number.isInteger(v) && (v as number) >= min;
const sameKeys = (o: Record<string, unknown>, keys: string[]) =>
  Object.keys(o).length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(o, k));
const same = (a: Ref, b: Ref) => a.id === b.id && a.version === b.version;

/** 어느 깊이에 있든 프로토타입을 건드리는 이름이 있으면 거부한다. 재귀 없이 훑는다 */
function poisoned(root: unknown): boolean {
  const todo = [root];
  while (todo.length) {
    const v = todo.pop();
    if (!v || typeof v !== 'object') continue;
    for (const k of Object.keys(v)) {
      if (POISON.includes(k)) return true;
      todo.push((v as Record<string, unknown>)[k]);
    }
  }
  return false;
}

const asRef = (v: unknown): Ref | null =>
  isObject(v) && sameKeys(v, ['id', 'version']) && typeof v.id === 'string' && ID.test(v.id) && whole(v.version, 1)
    ? { id: v.id, version: v.version } : null;

const inOrder = <T,>(all: readonly T[], chosen: T[]) => all.filter((x) => chosen.includes(x));
/** 목록이 허용된 값만, 중복 없이 들어 있는지 */
const subset = <T,>(v: unknown, allowed: readonly T[]): v is T[] =>
  Array.isArray(v) && v.every((x) => (allowed as readonly unknown[]).includes(x)) && new Set(v).size === v.length;

/** 이름 목록의 차이를 '더함·뺌'으로 적는다 */
function swap(changes: Change[], label: string, was: string[], now: string[]) {
  const plus = now.filter((x) => !was.includes(x)), minus = was.filter((x) => !now.includes(x));
  if (plus.length || minus.length)
    changes.push({ label, text: [plus.length && '더함 ' + plus.join(', '), minus.length && '뺌 ' + minus.join(', ')].filter(Boolean).join(' · ') });
}

/**
 * 설정 글을 읽어 적용했을 때의 값과 차이를 돌려준다. 현재 값은 바꾸지 않는다.
 * 구조·참조·잠금·본문이 어긋나면 실패하고, 선택이 서로 부딪치는 것은 적용 뒤 화면과 같은 '확인할 점'으로 알린다.
 */
export function readConfig(
  text: string, listed: Item[], catalogVersion: number, now: { set: RuleSet; sel: Selection; themes?: UserTheme[] },
): Read {
  // 지금 메모리의 내 테마는 빼고 검사한다. 가져올 파일이 스스로 갖고 온 내 테마만 인정한다
  const items = listed.filter((i) => !isUserId(i.id));
  const fail = (...errors: string[]): Read => ({ ok: false, errors });
  if (configTooBig(text)) return fail('2MiB를 넘는 파일은 읽지 않아요');
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return fail('JSON 형식이 아니에요');
  }
  if (!isObject(raw)) return fail('설정 파일은 JSON 객체여야 해요');
  if (poisoned(raw)) return fail('허용하지 않는 이름이 들어 있어요');
  const unknown = Object.keys(raw).filter((k) => !TOP.includes(k));
  if (unknown.length) return fail(`알 수 없는 항목이에요: ${unknown.slice(0, 5).join(', ')}`);
  const missing = TOP.filter((k) => !Object.prototype.hasOwnProperty.call(raw, k));
  if (missing.length) return fail(`빠진 항목이 있어요: ${missing.join(', ')}`);
  if (raw.schema !== CONFIG_SCHEMA) return fail('지원하지 않는 설정 형식이에요');
  if (!whole(raw.catalogVersion, 1)) return fail('카탈로그 버전이 올바르지 않아요');
  if (raw.catalogVersion !== catalogVersion)
    return fail(`카탈로그 v${raw.catalogVersion}용 설정이에요. 지금은 v${catalogVersion}이라 최신판으로 바꾸지 않고 읽지 않았어요`);

  const errors: string[] = [];
  const by = new Map(items.map((i) => [refKey(i), i]));

  const custom: CustomRule[] = [], themes: UserTheme[] = [];
  if (!Array.isArray(raw.custom) || raw.custom.length > CUSTOM_LIMIT + THEME_LIMIT) errors.push('사용자 항목 목록이 올바르지 않아요');
  else {
    const seen = new Set<string>();
    for (const c of raw.custom) {
      if (!isObject(c)) { errors.push('사용자 항목 모양이 올바르지 않아요'); continue; }
      const { kind, ...value } = c;
      const valid = kind === 'rule' ? validCustom(value) : kind === 'preset' ? validUserTheme(value) : false;
      if (!valid) { errors.push(kind === 'preset' ? '내 테마 값이 올바르지 않아요' : '내 규칙이 올바르지 않아요'); continue; }
      const entry = value as CustomRule & UserTheme;
      if (seen.has(entry.id)) { errors.push('사용자 항목 id가 겹쳐요'); continue; }
      seen.add(entry.id);
      if (kind === 'rule') custom.push({ ...entry, targets: inOrder(MODELS, entry.targets) });
      else if (by.get(refKey(entry.base))?.kind !== 'preset') errors.push(`${entry.title}의 원본 테마가 지금 목록에 없어요`);
      else themes.push(entry);
    }
    if (custom.length > CUSTOM_LIMIT || themes.length > THEME_LIMIT) errors.push('사용자 항목이 너무 많아요');
  }
  for (const item of withUserThemes(items, themes)) if (isUserId(item.id)) by.set(refKey(item), item);

  const tracks = subset(raw.tracks, ['A', 'B'] as const) ? inOrder(['A', 'B'] as const, raw.tracks) : (errors.push('만들 내용이 올바르지 않아요'), []);
  const targets = subset(raw.targets, MODELS) ? inOrder(MODELS, raw.targets) : (errors.push('모델이 올바르지 않아요'), []);
  const stage = raw.stage === null || (STAGES as readonly unknown[]).includes(raw.stage) ? (raw.stage as Stage | null) : (errors.push('세션 단계가 올바르지 않아요'), null);
  if (typeof raw.compact !== 'boolean') errors.push('짧게 쓰기 값이 올바르지 않아요');
  if (!whole(raw.budget, 1) || raw.budget > BUDGET_MAX) errors.push('토큰 예산이 올바르지 않아요');
  if (raw.selection !== null) errors.push('AI 조합 복원은 아직 지원하지 않아요');

  const packs: PackPick[] = [];
  if (!Array.isArray(raw.packs)) errors.push('팩 목록이 올바르지 않아요');
  else {
    const seen = new Set<string>();
    for (const p of raw.packs) {
      const r = isObject(p) && sameKeys(p, PICK_KEYS) ? asRef(p.ref) : null;
      if (!isObject(p) || !r) { errors.push('팩 항목 모양이 올바르지 않아요'); continue; }
      const item = by.get(refKey(r));
      if (!item || item.kind !== 'rule') { errors.push(`${r.id} v${r.version} 팩이 지금 목록에 없어요`); continue; }
      if (item.locked) { errors.push(`${item.title}은(는) 잠긴 규칙이라 가져올 수 없어요`); continue; }
      if (seen.has(item.id)) { errors.push(`${item.title} 팩이 두 번 들어 있어요`); continue; }
      seen.add(item.id);
      if (p.strength !== '필수' && p.strength !== '권장') { errors.push(`${item.title} 강도가 올바르지 않아요`); continue; }
      if (!subset(p.targets, item.targets!)) { errors.push(`${item.title} 대상 모델이 올바르지 않아요`); continue; }
      if (p.body !== null && !validBody(p.body)) { errors.push(`${item.title} 본문은 주소·태그 없는 글 1~8000자여야 해요`); continue; }
      packs.push({
        ref: r, strength: p.strength, targets: inOrder(MODELS, p.targets),
        // 원문과 같은 본문은 고치지 않은 것으로 본다(editPack과 같은 규칙)
        body: p.body === null || p.body === item.body ? null : p.body,
      });
    }
  }

  let theme: Ref | null = null;
  if (raw.preset !== null) {
    const r = asRef(raw.preset), item = r && by.get(refKey(r));
    if (!r || !item || item.kind !== 'preset') errors.push('테마가 지금 목록에 없어요');
    else theme = r;
  }
  const picks: Ref[] = [];
  if (!Array.isArray(raw.candidates) || raw.candidates.length > CANDIDATE_MAX) errors.push('후보 목록이 올바르지 않아요');
  else {
    for (const c of raw.candidates) {
      const r = asRef(c), item = r && by.get(refKey(r));
      if (!r || !item || !(PICKABLE as readonly string[]).includes(item.kind)) errors.push('후보가 지금 목록에 없어요');
      else if (picks.some((x) => same(x, r))) errors.push(`${item.title} 후보가 두 번 들어 있어요`);
      else picks.push(r);
    }
  }
  if (errors.length) return fail(...[...new Set(errors)].slice(0, 8));

  const set: RuleSet = {
    tracks, targets, packs, stage, compact: raw.compact as boolean, budget: raw.budget as number, custom,
  };
  const was = now.themes ?? [];
  /** 고른 테마가 내 테마면 값이 바뀐 것도 테마가 바뀐 것이다(이전 AI 응답 무효) */
  const repainted = !!theme && JSON.stringify(was.find((t) => t.id === theme!.id)) !== JSON.stringify(themes.find((t) => t.id === theme!.id));
  const moved = repainted || !(sameList(picks, now.sel.picks) && sameTheme(theme, now.sel.theme));
  const sel: Selection = moved ? { picks, theme, rev: now.sel.rev + 1 } : now.sel;

  const title = (r: Ref) => by.get(refKey(r))?.title ?? was.find((t) => t.id === r.id)?.title ?? r.id;
  const changes: Change[] = [];
  swap(changes, '만들 내용', now.set.tracks.map((t) => TRACK_LABEL[t]), tracks.map((t) => TRACK_LABEL[t]));
  swap(changes, '모델', now.set.targets.map((m) => MODEL_LABEL[m]), targets.map((m) => MODEL_LABEL[m]));
  packDiff(changes, now.set.packs, packs, title);
  if (now.set.stage !== stage) changes.push({ label: '세션 단계', text: `${stage ? STAGE_LABEL[stage] : '정하지 않음'}` });
  if (now.set.compact !== set.compact) changes.push({ label: '짧게 쓰기', text: set.compact ? '켬' : '끔' });
  if (now.set.budget !== set.budget) changes.push({ label: 'Local 토큰 예산', text: `${now.set.budget} → ${set.budget}` });
  if (!sameTheme(theme, now.sel.theme))
    changes.push({ label: '테마', text: `${now.sel.theme ? title(now.sel.theme) : '없음'} → ${theme ? title(theme) : '없음'}` });
  const shown = changes.length;
  swap(changes, '디자인 후보', now.sel.picks.map(title), picks.map(title));
  // 첫 화면 후보가 기본 미리보기라 순서만 달라도 다른 설정이다
  if (changes.length === shown && !sameList(picks, now.sel.picks)) changes.push({ label: '디자인 후보', text: '순서 바뀜' });
  ownDiff(changes, '내 규칙', now.set.custom, custom);
  ownDiff(changes, '내 테마', was, themes);

  const themeItem = theme ? by.get(refKey(theme)) ?? null : null;
  return { ok: true, set, sel, themes, changes, issues: resolveRules(set, items, themeItem).issues };
}

/** 내 규칙·내 테마는 id로 짝지어 더함·뺌·내용이 바뀐 것·순서 변경을 적는다 */
function ownDiff(changes: Change[], label: string, was: { id: string; title: string }[], now: { id: string; title: string }[]) {
  const before = new Map(was.map((x) => [x.id, x])), after = new Set(now.map((x) => x.id));
  const plus = now.filter((x) => !before.has(x.id)).map((x) => x.title);
  const minus = was.filter((x) => !after.has(x.id)).map((x) => x.title);
  const moved = now.filter((x) => before.has(x.id) && JSON.stringify(before.get(x.id)) !== JSON.stringify(x)).map((x) => x.title);
  const keptBefore = was.filter((x) => after.has(x.id)).map((x) => x.id);
  const keptAfter = now.filter((x) => before.has(x.id)).map((x) => x.id);
  const reordered = keptBefore.length > 1 && keptBefore.some((id, i) => id !== keptAfter[i]);
  const text = [
    plus.length && '더함 ' + plus.join(', '),
    minus.length && '뺌 ' + minus.join(', '),
    moved.length && '바꿈 ' + moved.join(', '),
    reordered && '순서 바뀜',
  ].filter(Boolean).join(' · ');
  if (text) changes.push({ label, text });
}

/**
 * 팩은 참조(id)로 짝지어 더함·뺌과, 같은 팩의 버전·강도·대상 모델·본문 차이를 함께 적는다.
 * 이름만 비교하면 본문 A→B나 대상 모델만 바뀐 설정이 '같아요'로 보여 복원되지 않는다(V11).
 */
function packDiff(changes: Change[], was: PackPick[], now: PackPick[], title: (r: Ref) => string) {
  const before = new Map(was.map((p) => [p.ref.id, p]));
  const after = new Map(now.map((p) => [p.ref.id, p]));
  const plus = now.filter((p) => !before.has(p.ref.id)).map((p) => title(p.ref));
  const minus = was.filter((p) => !after.has(p.ref.id)).map((p) => title(p.ref));
  const moved: string[] = [];
  for (const p of now) {
    const q = before.get(p.ref.id);
    if (!q) continue;
    const what = [
      !same(q.ref, p.ref) && `v${q.ref.version} → v${p.ref.version}`,
      q.strength !== p.strength && `${q.strength} → ${p.strength}`,
      !sameModels(q.targets, p.targets) && `대상 모델 ${p.targets.map((m) => MODEL_LABEL[m]).join(', ') || '없음'}`,
      q.body !== p.body && (p.body === null ? '본문 원문으로' : '본문 바뀜'),
    ].filter(Boolean);
    if (what.length) moved.push(`${title(p.ref)}(${what.join(', ')})`);
  }
  const text = [plus.length && '더함 ' + plus.join(', '), minus.length && '뺌 ' + minus.join(', '), moved.length && '바꿈 ' + moved.join(', ')]
    .filter(Boolean).join(' · ');
  if (text) changes.push({ label: '팩', text });
}

const sameModels = (a: Model[], b: Model[]) => a.length === b.length && a.every((m) => b.includes(m));
const sameList = (a: Ref[], b: Ref[]) => a.length === b.length && a.every((r, i) => same(r, b[i]));
const sameTheme = (a: Ref | null, b: Ref | null) => (a === null || b === null ? a === b : same(a, b));

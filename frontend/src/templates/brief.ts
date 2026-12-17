// TPL-2b 기획·초안 요청과 응답 검증(명세 §3.2-2·§4.1, V8). 순수 함수만 둔다.
// 요청(dyh.brief/v1)은 선택함의 담은 후보 안에서만 고르게 하고, 응답(dyh.choice/v1)은 앱이 검증한 뒤에만 받아들인다.
// 검증이 실패하면 호출한 쪽의 기존 조합(Accepted)은 건드리지 않는다. 응답의 HTML·CSS·스크립트는 어디서도 실행·삽입하지 않는다.
import { refKey, type Item, type Ref } from './catalog';
import type { CopyKey } from './compose';
import type { Resolved, Selection } from './selection';

export type Phase = 'plan' | 'draft';
export type BriefInput = { goal: string; audience: string; primaryAction: string; width: number | null; phase: Phase };

export const GOAL_MAX = 2000;
export const FIELD_MAX = 200;
const REASON_MAX = 1000;
const NOTE_MAX = 300;
const RESPONSE_MAX = 256 * 1024;

const same = (a: Ref, b: Ref) => a.id === b.id && a.version === b.version;
const chars = (s: string) => [...s.trim()].length;
const label = (r: Ref) => r.id + '@v' + r.version;

/** 이 폭·테마에서 쓸 수 있는지 한 항목씩 본 결과 */
export type Cand = { item: Item; ok: boolean; why: string };

/** 요청에 넣는 후보: 담은 것 + 함께 필요함. 일부를 조용히 빼지 않고 못 쓰는 이유를 붙여 둔다. */
export function candidatesOf(r: Resolved, width: number | null, theme: Item | null): Cand[] {
  const seen = new Set<string>();
  return [...r.picked, ...r.needed.map((n) => n.item)]
    .filter((i) => !seen.has(refKey(i)) && !!seen.add(refKey(i)))
    .map((item) => {
      if (item.kind === 'pattern') return { item, ok: true, why: '' };
      const reasons: string[] = [];
      if (width !== null && !item.widths?.includes(width)) reasons.push(`${width}px 폭을 지원하지 않아요`);
      if (theme && !(item.presetRefs ?? []).some((p) => same(p, theme))) reasons.push(`${theme.title} 테마를 지원하지 않아요`);
      return { item, ok: !reasons.length, why: reasons.join(' · ') };
    });
}

/** 화면이 요구하는 부품·동작을 끝까지 따라간 목록(자기 자신 제외) */
function closureOf(root: Item, by: Map<string, Item>): Item[] {
  const seen = new Set<string>(), out: Item[] = [], queue = [...root.requires];
  while (queue.length) {
    const k = refKey(queue.pop()!);
    if (seen.has(k)) continue;
    seen.add(k);
    const item = by.get(k);
    if (!item) continue;
    out.push(item);
    queue.push(...item.requires);
  }
  return out;
}

/** 화면 하나가 이 폭·테마에서 한 조합이 되지 못하는 이유. 되면 null */
function comboIssue(screen: Cand, cands: Cand[]): string | null {
  if (!screen.ok) return screen.why;
  const by = new Map(cands.map((c) => [refKey(c.item), c]));
  for (const need of closureOf(screen.item, new Map(cands.map((c) => [refKey(c.item), c.item])))) {
    const c = by.get(refKey(need));
    if (c && !c.ok) return `함께 필요한 ${c.item.title}: ${c.why}`;
  }
  for (const slot of screen.item.slots ?? []) {
    if ((slot.required || slot.defaultRef) && !slot.allowed.some((a) => by.get(refKey(a))?.ok)) {
      return `${slot.key} 자리에 쓸 수 있는 부품이 후보에 없어요`;
    }
  }
  return null;
}

/** 응답을 받기 전의 미리보기: 슬롯마다 기본 부품(못 쓰면 쓸 수 있는 첫 부품). 조합이 안 되면 이유를 준다 */
export function starterParts(r: Resolved, screen: Item, width: number, theme: Item): { parts: Record<string, Item> } | { why: string } {
  const cands = candidatesOf(r, width, theme);
  const why = comboIssue(cands.find((c) => refKey(c.item) === refKey(screen))!, cands);
  if (why) return { why };
  const ok = new Map(cands.filter((c) => c.ok).map((c) => [refKey(c.item), c.item]));
  const parts: Record<string, Item> = {};
  for (const slot of screen.slots ?? []) {
    if (!slot.required && !slot.defaultRef) continue;
    const at = [...(slot.defaultRef ? [slot.defaultRef] : []), ...slot.allowed].find((a) => ok.has(refKey(a)));
    if (at) parts[slot.key] = ok.get(refKey(at))!;
  }
  return { parts };
}

/** 폭을 고를 수 있는 값: 담은 화면이 지원하는 폭의 합집합, 큰 폭부터 */
export const widthsOf = (r: Resolved): number[] =>
  [...new Set([...r.picked, ...r.needed.map((n) => n.item)].filter((i) => i.kind === 'screen').flatMap((i) => i.widths ?? []))]
    .sort((a, b) => b - a);

/** 요청을 만들 수 없는 이유(명세 §3.2-2 뒤 두 조건: 미지원 폭·유효 조합 0개). 비어 있으면 만들 수 있다. */
export function blockers(r: Resolved, width: number | null, theme: Item | null): string[] {
  const out: string[] = [];
  if (r.lost.length) out.push(`목록에 없는 후보 ${r.lost.length}개를 먼저 빼 주세요`);
  const screens = r.picked.filter((i) => i.kind === 'screen');
  if (!screens.length) out.push('화면 후보를 하나 이상 담아 주세요');
  if (!theme) out.push('선택함에서 테마를 골라 주세요');
  if (width === null) {
    if (screens.length) out.push('폭을 골라 주세요');
    return out;
  }
  if (!theme || !screens.length) return out;
  const cands = candidatesOf(r, width, theme);
  const shown = cands.filter((c) => c.item.kind === 'screen' && r.picked.some((p) => refKey(p) === refKey(c.item)));
  const issues = shown.map((c) => [c, comboIssue(c, cands)] as const);
  if (!issues.some(([, why]) => !why)) {
    out.push(`${width}px · ${theme.title}로 만들 수 있는 조합이 없어요`);
    for (const [c, why] of issues) out.push(`${c.item.title}: ${why}`);
  }
  return out;
}

/** 입력칸 검사. 비어 있거나 길이를 넘으면 그 칸의 이름을 돌려준다 */
export function inputProblems(input: BriefInput): string[] {
  const bad: string[] = [];
  const g = chars(input.goal);
  if (g < 1 || g > GOAL_MAX) bad.push('goal');
  for (const k of ['audience', 'primaryAction'] as const) {
    const n = chars(input[k]);
    if (n < 1 || n > FIELD_MAX) bad.push(k);
  }
  return bad;
}

/** 이 요청·응답 형식에만 붙는 고정 규칙. 작업 규칙(카탈로그 kind: rule, rules.ts)과 달리 candidates·selection 필드를 가리켜 여기에 둔다 */
export const FIXED_RULES = [
  { id: 'allowed-only', strength: '필수', body: 'candidates에 있는 id@version만 고른다. 목록 밖 id·다른 version·슬롯 허용 목록 밖 부품을 쓰지 않는다.' },
  { id: 'declare-additions', strength: '필수', body: '템플릿·명세에 없어 임의로 보완한 내용은 selection.proposedAdditions에 따로 적고 result를 partial_fit으로 한다. 사용자 확인을 구한다.' },
  { id: 'no-markup', strength: '필수', body: '응답에 HTML·CSS·스크립트를 넣지 않는다. 모든 설명은 평문이다.' },
  { id: 'no-fit', strength: '필수', body: '맞는 후보가 없으면 지어내지 않고 result를 no_fit으로, 부족한 기능을 reason에 적고 selection을 null로 한다.' },
] as const;

export type Accepted = {
  requestId: string;
  phase: Phase;
  rev: number;
  width: number;
  result: 'selected' | 'partial_fit';
  reason: string;
  screen: Ref;
  preset: Ref;
  slots: Record<string, Ref>;
  patterns: Ref[];
  copy: Record<string, string>;
  alternatives: { ref: Ref; reason: string }[];
  proposedAdditions: { area: string; description: string; reason: string }[];
};

/** 복사한 요청 한 건. 선택함의 rev·폭·단계가 달라지면 이 요청의 응답은 받지 않는다(명세 §2.2) */
export type BriefRequest = {
  requestId: string;
  phase: Phase;
  rev: number;
  width: number;
  catalogVersion: number;
  theme: Ref;
  locked: Accepted | null;
  text: string;
};

const refOf = (i: Ref): Ref => ({ id: i.id, version: i.version });

/** 요청 본문. 후보마다 목적·상태·제약·슬롯·허용 부품·의존 관계와 테마 값을 담는다(명세 §4.1) */
export function buildBrief(
  input: BriefInput, r: Resolved, theme: Item, rev: number, catalogVersion: number, locked: Accepted | null,
  requestId: string = crypto.randomUUID(),
  /** 원본이 선언한 문구. 초안 요청에만 담는다(기획은 문구를 비운다) */
  copyOf: (item: Item) => CopyKey[] = () => [],
): BriefRequest {
  const width = input.width!;
  const cands = candidatesOf(r, width, theme);
  const okKeys = new Set(cands.filter((c) => c.ok).map((c) => refKey(c.item)));
  const titleOf = new Map(cands.map((c) => [refKey(c.item), c.item.title]));
  const copy = (c: Cand) => (input.phase === 'draft' ? { copy: copyOf(c.item) } : {});
  const row = (c: Cand) => ({
    ref: refOf(c.item), title: c.item.title, summary: c.item.summary, usable: c.ok, ...(c.ok ? {} : { unusableReason: c.why }),
    requires: c.item.requires.map((q) => ({ ...refOf(q), title: titleOf.get(refKey(q)) ?? null })),
    excludes: c.item.excludes.map(refOf),
  });
  const body = {
    schema: 'dyh.brief/v1',
    requestId,
    phase: input.phase,
    catalogVersion,
    goal: input.goal.trim(),
    audience: input.audience.trim(),
    primaryAction: input.primaryAction.trim(),
    width,
    preset: {
      ref: refOf(theme), title: theme.title, light: theme.light, dark: theme.dark, typeScale: theme.typeScale,
      spacing: theme.spacing, radius: theme.radius, elevation: theme.elevation, border: theme.border,
    },
    candidates: {
      screens: cands.filter((c) => c.item.kind === 'screen').map((c) => ({
        ...row(c), states: c.item.states, widths: c.item.widths, ...copy(c),
        slots: (c.item.slots ?? []).map((s) => ({
          key: s.key, type: s.type, required: s.required, defaultRef: s.defaultRef,
          allowed: s.allowed.filter((a) => okKeys.has(refKey(a))).map(refOf),
          patternRefs: s.patternRefs.map(refOf),
        })),
      })),
      parts: cands.filter((c) => c.item.kind === 'part').map((c) => ({
        ...row(c), slotType: c.item.slotType, states: c.item.states, widths: c.item.widths, ...copy(c),
      })),
      patterns: cands.filter((c) => c.item.kind === 'pattern').map((c) => ({
        ...row(c), appliesTo: c.item.appliesTo, trigger: c.item.trigger, behavior: c.item.behavior,
        stateRules: c.item.stateRules, accessibility: c.item.accessibility,
      })),
    },
    fixedRules: FIXED_RULES,
    lockedSelection: locked && {
      screen: locked.screen, preset: locked.preset, slots: locked.slots, patterns: locked.patterns,
    },
    responseFormat: {
      schema: 'dyh.choice/v1',
      requestId: '요청의 requestId를 그대로',
      phase: '요청의 phase를 그대로',
      catalogVersion: '요청의 catalogVersion을 그대로',
      result: 'selected | partial_fit | no_fit',
      reason: `평문 1~${REASON_MAX}자`,
      selection: {
        screen: '{ id, version }', preset: '요청의 preset.ref',
        slots: '{ 슬롯key: { id, version } } — 모든 필수 슬롯과 기본 부품이 있는 슬롯을 적는다',
        patterns: '[{ id, version }]',
        copy: input.phase === 'plan' ? '{} (기획에서는 비운다)' : '{ 문구key: 평문 1~200자 } — 고른 화면의 copy에 있는 key만. slot이 적힌 key는 그 슬롯에 defaultRef를 쓸 때만, 다른 부품을 쓰면 그 부품의 copy key를 쓴다. 적지 않으면 원문(text)을 유지한다',
        alternatives: `[{ ref: { id, version }, reason: 평문 1~${NOTE_MAX}자 }] — 배제한 화면`,
        proposedAdditions: `[{ area, description, reason }] 각 평문 1~${NOTE_MAX}자. 없으면 []`,
      },
      note: 'no_fit이면 selection은 null. selected이면 proposedAdditions는 [], partial_fit이면 1개 이상.',
    },
  };
  const text =
    'drawyourhtml 템플릿 ' + (input.phase === 'plan' ? '기획' : '초안') + ' 요청(dyh.brief/v1)이에요. ' +
    'candidates 안에서만 고르고, 응답은 responseFormat의 JSON 하나로만 답해 주세요(JSON 밖의 설명 없이).\n\n' +
    JSON.stringify(body, null, 2);
  return { requestId, phase: input.phase, rev, width, catalogVersion, theme: refOf(theme), locked, text };
}

/* ------------------------------------------------------------------ 응답 검증 */

export type Code =
  | 'INVALID_RESPONSE' | 'STALE_REQUEST' | 'OUTSIDE_SET' | 'SLOT_MISMATCH' | 'REQUIRED_MISSING' | 'LOCKED_CHOICE' | 'RULE_CONFLICT';
export const CODE_MESSAGE: Record<Code, string> = {
  INVALID_RESPONSE: '응답 형식을 확인해 주세요',
  STALE_REQUEST: '선택이 바뀌었어요. 요청을 다시 복사해 주세요',
  OUTSIDE_SET: '후보에 없는 항목이 들어 있어요',
  SLOT_MISMATCH: '슬롯에 허용되지 않은 부품이 들어 있어요',
  REQUIRED_MISSING: '필수 슬롯 또는 함께 필요한 항목이 빠졌어요',
  LOCKED_CHOICE: '확정한 기획과 달라요. 기획으로 돌아가 다시 선택해 주세요',
  RULE_CONFLICT: '함께 쓸 수 없는 항목이 같이 들어 있어요',
};

export type Verdict =
  | { ok: true; kind: 'accepted'; choice: Accepted }
  | { ok: true; kind: 'no_fit'; reason: string }
  | { ok: false; code: Code; message: string; details: string[] };

const fail = (code: Code, ...details: string[]): Verdict => ({ ok: false, code, message: CODE_MESSAGE[code], details });
class Reject extends Error {
  verdict: Verdict;
  constructor(verdict: Verdict) {
    super('reject');
    this.verdict = verdict;
  }
}
const bad = (code: Code, ...details: string[]): never => { throw new Reject(fail(code, ...details)); };

const STR = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
const NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** 중복 키·후행 문자·깊은 중첩을 거절하는 엄격한 JSON 읽기. 객체는 프로토타입 없이 만든다. */
function parseStrict(src: string): unknown {
  let i = 0;
  const here = () => ` (${i}번째 글자 근처)`;
  const ws = () => { while (i < src.length && ' \t\n\r'.includes(src[i])) i++; };
  const eat = (re: RegExp) => { re.lastIndex = i; const m = re.exec(src); if (m) i += m[0].length; return m?.[0] ?? null; };
  const value = (depth: number): unknown => {
    if (depth > 24) return bad('INVALID_RESPONSE', '중첩이 너무 깊어요');
    ws();
    const c = src[i];
    if (c === '{') {
      i++;
      const o: Record<string, unknown> = Object.create(null);
      ws();
      if (src[i] === '}') { i++; return o; }
      for (;;) {
        ws();
        const k = eat(STR);
        if (k === null) return bad('INVALID_RESPONSE', '키는 큰따옴표 문자열이어야 해요' + here());
        const key = JSON.parse(k) as string;
        if (key in o) return bad('INVALID_RESPONSE', `중복된 키: ${key}`);
        ws();
        if (src[i++] !== ':') return bad('INVALID_RESPONSE', "':'가 필요해요" + here());
        o[key] = value(depth + 1);
        ws();
        const d = src[i++];
        if (d === '}') return o;
        if (d !== ',') return bad('INVALID_RESPONSE', "',' 또는 '}'가 필요해요" + here());
      }
    }
    if (c === '[') {
      i++;
      const a: unknown[] = [];
      ws();
      if (src[i] === ']') { i++; return a; }
      for (;;) {
        a.push(value(depth + 1));
        ws();
        const d = src[i++];
        if (d === ']') return a;
        if (d !== ',') return bad('INVALID_RESPONSE', "',' 또는 ']'가 필요해요" + here());
      }
    }
    if (c === '"') return JSON.parse(eat(STR)!) as string;
    for (const [word, v] of [['true', true], ['false', false], ['null', null]] as const) {
      if (src.startsWith(word, i)) { i += word.length; return v; }
    }
    const n = eat(NUM);
    if (n !== null) return Number(n);
    return bad('INVALID_RESPONSE', 'JSON이 아니에요' + here());
  };
  const out = value(0);
  ws();
  if (i < src.length) bad('INVALID_RESPONSE', 'JSON 뒤에 다른 글자가 있어요' + here());
  return out;
}

/** 채팅 앱이 JSON을 ``` 로 감싸 주는 경우만 벗긴다. 그 밖의 앞뒤 글은 그대로 두어 거절한다. */
const unfence = (s: string) => /^\s*```[a-zA-Z]*\s*\n([\s\S]*?)\n\s*```\s*$/.exec(s)?.[1] ?? s;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** 평문 규칙: 태그·스크립트 주소처럼 읽히는 글은 받지 않는다. 설명문은 명령으로 실행하지 않는다 */
const MARKUP = /<\s*\/?\s*[a-zA-Z!?]|javascript\s*:/i;

function obj(v: unknown, path: string, keys: string[]): Record<string, unknown> {
  if (!isObj(v)) return bad('INVALID_RESPONSE', `${path}: 객체여야 해요`);
  for (const k of Object.keys(v)) if (!keys.includes(k)) bad('INVALID_RESPONSE', `${path}.${k}: 알 수 없는 키`);
  for (const k of keys) if (!(k in v)) bad('INVALID_RESPONSE', `${path}.${k}: 빠졌어요`);
  return v;
}
function plain(v: unknown, path: string, max: number): string {
  if (typeof v !== 'string' || chars(v) < 1 || chars(v) > max) return bad('INVALID_RESPONSE', `${path}: 평문 1~${max}자여야 해요`);
  if (MARKUP.test(v)) return bad('INVALID_RESPONSE', `${path}: HTML·스크립트는 받지 않아요`);
  return v.trim();
}
function refIn(v: unknown, path: string): Ref {
  const o = obj(v, path, ['id', 'version']);
  if (typeof o.id !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(o.id)) return bad('INVALID_RESPONSE', `${path}.id: 형식이 달라요`);
  if (!Number.isInteger(o.version) || (o.version as number) < 1) return bad('INVALID_RESPONSE', `${path}.version: 양의 정수여야 해요`);
  return { id: o.id, version: o.version as number };
}
const list = (v: unknown, path: string): unknown[] => (Array.isArray(v) ? v : bad('INVALID_RESPONSE', `${path}: 배열이어야 해요`));

export type ValidateContext = {
  /** 마지막으로 복사한 요청. 없으면 응답은 항상 STALE_REQUEST */
  request: BriefRequest | null;
  selection: Selection;
  items: Item[];
  resolved: Resolved;
  theme: Item | null;
  catalogVersion: number;
  /** 부품을 끼운 화면에 실제로 있는 문구 키(compose.ts copyKeysOf). 초안에 문구가 있을 때만 부른다 */
  copyKeys: (screen: Item, parts: Record<string, Item>) => string[];
};

/** 명세 §4.1 검증 순서. 실패해도 기존 조합은 호출한 쪽이 그대로 둔다. */
export function validateChoice(raw: string, ctx: ValidateContext): Verdict {
  try {
    return check(raw, ctx);
  } catch (e) {
    if (e instanceof Reject) return e.verdict;
    throw e;
  }
}

function check(raw: string, ctx: ValidateContext): Verdict {
  if (new TextEncoder().encode(raw).length > RESPONSE_MAX) bad('INVALID_RESPONSE', '응답은 256KiB까지만 받아요');
  if (!raw.trim()) bad('INVALID_RESPONSE', '응답이 비어 있어요');
  const top = obj(parseStrict(unfence(raw)), '응답', ['schema', 'requestId', 'phase', 'catalogVersion', 'result', 'reason', 'selection']);
  if (top.schema !== 'dyh.choice/v1') bad('INVALID_RESPONSE', 'schema: dyh.choice/v1이어야 해요');
  if (typeof top.requestId !== 'string') bad('INVALID_RESPONSE', 'requestId: 문자열이어야 해요');
  const req = ctx.request;
  if (!req || top.requestId !== req.requestId || req.rev !== ctx.selection.rev) return bad('STALE_REQUEST');
  if (top.phase !== req.phase) bad('INVALID_RESPONSE', `phase: ${req.phase}이어야 해요`);
  if (top.catalogVersion !== req.catalogVersion || top.catalogVersion !== ctx.catalogVersion)
    bad('INVALID_RESPONSE', `catalogVersion: ${req.catalogVersion}이어야 해요`);
  if (top.result !== 'selected' && top.result !== 'partial_fit' && top.result !== 'no_fit')
    bad('INVALID_RESPONSE', 'result: selected, partial_fit, no_fit 중 하나여야 해요');
  const reason = plain(top.reason, 'reason', REASON_MAX);
  if (top.result === 'no_fit') {
    if (top.selection !== null) bad('INVALID_RESPONSE', 'selection: no_fit이면 null이어야 해요');
    return { ok: true, kind: 'no_fit', reason };
  }
  const sel = obj(top.selection, 'selection', ['screen', 'preset', 'slots', 'patterns', 'copy', 'alternatives', 'proposedAdditions']);
  const result = top.result as 'selected' | 'partial_fit';

  const theme = ctx.theme;
  const cands = candidatesOf(ctx.resolved, req.width, theme);
  const okBy = new Map(cands.filter((c) => c.ok).map((c) => [refKey(c.item), c.item]));
  const allBy = new Map(cands.map((c) => [refKey(c.item), c]));
  const kindOk = (ref: Ref, path: string, kind: Item['kind']): Item => {
    const hit = okBy.get(refKey(ref));
    if (hit && hit.kind === kind) return hit;
    const unusable = allBy.get(refKey(ref));
    const allowed = [...okBy.values()].filter((i) => i.kind === kind).map((i) => label(i)).join(', ') || '없음';
    return bad('OUTSIDE_SET', `${path}: 받은 ${label(ref)}` + (unusable?.why ? `(${unusable.why})` : ''), `허용: ${allowed}`);
  };

  // 화면과 테마
  const screenRef = refIn(sel.screen, 'selection.screen'), presetRef = refIn(sel.preset, 'selection.preset');
  if (!same(presetRef, req.theme)) bad('OUTSIDE_SET', `selection.preset: 받은 ${label(presetRef)}`, `허용: ${label(req.theme)}`);
  const screen = kindOk(screenRef, 'selection.screen', 'screen');

  // 슬롯: 허용 목록·필수값. 선택은 기본 부품도 명시한다
  const slotsIn = obj(sel.slots, 'selection.slots', Object.keys(isObj(sel.slots) ? sel.slots : {}));
  const defs = new Map((screen.slots ?? []).map((s) => [s.key, s]));
  const slots: Record<string, Ref> = {}, parts: Record<string, Item> = {};
  const picked: Item[] = [screen];
  for (const key of Object.keys(slotsIn)) {
    const def = defs.get(key);
    const ref = refIn(slotsIn[key], `selection.slots.${key}`);
    if (!def) bad('SLOT_MISMATCH', `selection.slots.${key}: ${screen.title}에 없는 슬롯`, `슬롯: ${[...defs.keys()].join(', ') || '없음'}`);
    const part = kindOk(ref, `selection.slots.${key}`, 'part');
    if (!def!.allowed.some((a) => same(a, ref)))
      bad('SLOT_MISMATCH', `selection.slots.${key}: 받은 ${label(ref)}`, `허용: ${def!.allowed.filter((a) => okBy.has(refKey(a))).map(label).join(', ')}`);
    slots[key] = ref;
    parts[key] = part;
    picked.push(part);
  }
  for (const def of defs.values()) {
    if ((def.required || def.defaultRef) && !(def.key in slots)) {
      bad('REQUIRED_MISSING', `selection.slots.${def.key}: ${def.required ? '필수 ' : ''}슬롯이 비어 있어요`,
        '기본 부품: ' + (def.defaultRef ? label(def.defaultRef) : '없음'));
    }
  }

  // 동작
  const patterns: Ref[] = [];
  list(sel.patterns, 'selection.patterns').forEach((v, n) => {
    const ref = refIn(v, `selection.patterns[${n}]`);
    if (patterns.some((p) => same(p, ref))) bad('INVALID_RESPONSE', `selection.patterns[${n}]: 중복 ${label(ref)}`);
    patterns.push(ref);
    picked.push(kindOk(ref, `selection.patterns[${n}]`, 'pattern'));
  });

  // 의존·배제: 고른 항목이 필요로 하는 것은 모두 고른 항목 안에 있어야 하고, 서로 배제하면 안 된다
  const chosen = new Map(picked.map((i) => [refKey(i), i]));
  const all = new Map(ctx.items.map((i) => [refKey(i), i]));
  for (const item of picked) {
    for (const dep of closureOf(item, all)) {
      if (!chosen.has(refKey(dep))) {
        bad('REQUIRED_MISSING', `${item.title}에 함께 필요한 ${dep.title}(${label(dep)})가 선택에 없어요`);
      }
    }
    for (const ex of item.excludes) {
      if (chosen.has(refKey(ex))) bad('RULE_CONFLICT', `${item.title}은(는) ${all.get(refKey(ex))?.title ?? label(ex)}와 함께 쓸 수 없어요`);
    }
  }

  // 확정한 기획
  const lock = req.locked;
  if (lock) {
    const lockSlots = Object.keys(lock.slots).sort().join(), nowSlots = Object.keys(slots).sort().join();
    const slotsSame = lockSlots === nowSlots && Object.keys(slots).every((k) => same(slots[k], lock.slots[k]));
    const lockPat = lock.patterns.map(refKey).sort().join(), nowPat = patterns.map(refKey).sort().join();
    if (!same(screenRef, lock.screen) || !same(presetRef, lock.preset) || !slotsSame || lockPat !== nowPat)
      bad('LOCKED_CHOICE', `확정한 기획: ${label(lock.screen)} · 슬롯 ${Object.entries(lock.slots).map(([k, v]) => `${k}=${label(v)}`).join(', ') || '없음'}`);
  }

  // 배제한 화면: 후보 화면이어야 하고 고른 화면과 겹치면 안 된다
  const alternatives: Accepted['alternatives'] = [];
  list(sel.alternatives, 'selection.alternatives').forEach((v, n) => {
    const o = obj(v, `selection.alternatives[${n}]`, ['ref', 'reason']);
    const ref = refIn(o.ref, `selection.alternatives[${n}].ref`);
    if (same(ref, screenRef) || alternatives.some((a) => same(a.ref, ref)))
      bad('INVALID_RESPONSE', `selection.alternatives[${n}]: 고른 화면이나 다른 대안과 겹쳐요 (${label(ref)})`);
    if (!allBy.has(refKey(ref)) || allBy.get(refKey(ref))!.item.kind !== 'screen')
      bad('OUTSIDE_SET', `selection.alternatives[${n}].ref: 받은 ${label(ref)}`, '허용: 후보 화면');
    alternatives.push({ ref, reason: plain(o.reason, `selection.alternatives[${n}].reason`, NOTE_MAX) });
  });

  // 문구: 기획은 비우고, 초안은 원본이 선언한 키만 받는다(부품을 바꾼 뒤에도 화면에 있어야 한다)
  const copyIn = obj(sel.copy, 'selection.copy', Object.keys(isObj(sel.copy) ? sel.copy : {}));
  const copy: Record<string, string> = {};
  for (const k of Object.keys(copyIn)) {
    if (req.phase === 'plan') bad('INVALID_RESPONSE', `selection.copy.${k}: 기획에서는 문구를 비워야 해요`);
    if (!/^[a-z0-9-]{1,64}$/.test(k)) bad('INVALID_RESPONSE', `selection.copy.${k}: 문구 키 형식이 달라요`);
    copy[k] = plain(copyIn[k], `selection.copy.${k}`, FIELD_MAX);
  }
  if (Object.keys(copy).length) {
    const declared = ctx.copyKeys(screen, parts);
    for (const k of Object.keys(copy)) {
      if (!declared.includes(k)) bad('INVALID_RESPONSE', `selection.copy.${k}: 이 화면에 없는 문구 키`, `허용: ${declared.join(', ') || '없음'}`);
    }
  }

  // 미지정 보완: selected는 없고 partial_fit은 1개 이상
  const proposedAdditions = list(sel.proposedAdditions, 'selection.proposedAdditions').map((v, n) => {
    const o = obj(v, `selection.proposedAdditions[${n}]`, ['area', 'description', 'reason']);
    return {
      area: plain(o.area, `selection.proposedAdditions[${n}].area`, NOTE_MAX),
      description: plain(o.description, `selection.proposedAdditions[${n}].description`, NOTE_MAX),
      reason: plain(o.reason, `selection.proposedAdditions[${n}].reason`, NOTE_MAX),
    };
  });
  if (result === 'selected' && proposedAdditions.length) bad('INVALID_RESPONSE', 'proposedAdditions: selected이면 비워야 해요(보완이 있으면 partial_fit)');
  if (result === 'partial_fit' && !proposedAdditions.length) bad('INVALID_RESPONSE', 'proposedAdditions: partial_fit이면 1개 이상 적어야 해요');

  return {
    ok: true, kind: 'accepted',
    choice: {
      requestId: req.requestId, phase: req.phase, rev: req.rev, width: req.width, result, reason,
      screen: screenRef, preset: presetRef, slots, patterns, copy, alternatives, proposedAdditions,
    },
  };
}

/** 이 선택(rev)·폭에서 받은 기획 확정본만 초안을 잠근다. 선택이나 폭이 바뀌었으면 null */
export const lockFor = (plan: Accepted | undefined, rev: number, width?: number | null): Accepted | null =>
  plan && plan.phase === 'plan' && plan.rev === rev && (width === undefined || plan.width === width) ? plan : null;

/** 탭 메모리(GalleryMemory.brief). 계정이 바뀌면 메모리와 함께 버려진다(명세 §3.2-4) */
export type BriefMemory = {
  input: BriefInput;
  request: BriefRequest | null;
  /** 단계별로 마지막에 통과한 조합. rev가 현재와 다르면 유효하지 않다 */
  accepted: Partial<Record<Phase, Accepted>>;
  /** 마지막으로 통과한 단계. 미리보기와 가져오기는 이 조합을 쓴다 */
  last: Phase | null;
  paste: string;
};
export const newBriefMemory = (): BriefMemory => ({
  input: { goal: '', audience: '', primaryAction: '', width: null, phase: 'plan' }, request: null, accepted: {}, last: null, paste: '',
});

/** 미리보고 가져올 조합: 마지막에 통과했고 선택(rev)이 그대로인 것. 선택이 바뀌었으면 null */
export function activeChoice(m: BriefMemory, rev: number): Accepted | null {
  const at = m.last && m.accepted[m.last];
  return at && at.rev === rev ? at : null;
}

/** 지금 선택·폭·단계에서 아직 쓸 수 있는 복사본. 하나라도 달라졌으면 null(명세 §2.2 마지막 행) */
export const freshRequest = (m: BriefMemory, rev: number, width: number | null): BriefRequest | null =>
  m.request && m.request.rev === rev && m.request.width === width && m.request.phase === m.input.phase ? m.request : null;

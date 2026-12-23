// TPL-3b 파일별 컴파일(명세 §5.2-1·2, V10): resolveRules 결과와 테마를 UTF-8 LF 본문으로 만든다. 순수 함수만 둔다.
// 같은 입력은 늘 같은 본문을 만든다(시각·무작위 값 없음). 탭에 보이는 글과 복사하는 글은 이 본문 하나다.
// 규칙 본문은 글자로만 넣고 해석하지 않는다. 묶음 파일·ZIP 경로는 package.ts(TPL-3c).
import { TOKEN_ROLES, type Item, type Model, type Strength } from './catalog';
import {
  MODEL_LABEL, STAGE_LABEL, type Limit, type Line, type Resolution, type RuleFile, type RuleSet, type Stage,
} from './rules';

/** 모델별 추정치: 진입문·참조 본문·멘트가 한 파일에 들어 있으므로 그 파일의 UTF-8 바이트 수 / 3 올림(명세 §5.2-2) */
export const estimateTokens = (text: string) => Math.ceil(new TextEncoder().encode(text).length / 3);
export const TOKEN_NOTE = '실제 토크나이저와 다른 추정치예요';

export type TokenCount = {
  /** 지금 설정(짧게 쓰기 켬/끔)의 값 */
  now: number;
  /** 짧게 쓰기를 끈 값 */
  plain: number;
  /** 짧게 쓰기를 켠 값 */
  short: number;
};
export type OutFile = {
  /** 탭 이름과 파일 이름. 사용자 문자열로 만들지 않는다 */
  path: string;
  model: Model | null;
  body: string;
  tokens: TokenCount;
};
export type Warning = { key: string; message: string };
export type Compiled = { files: OutFile[]; warnings: Warning[] };

export const DESIGN_FILE = 'DESIGN.md';

const GROUP_TITLE = { base: '고정 규칙', design: '고정 규칙', model: '모델 보정', pack: '선택 팩', user: '내 규칙' } as const;

/** 예시 문장만 덜어 내는 표시. 고정 조건·선택지·스키마가 들어 있는 문장은 건드리지 않는다 */
const EXAMPLE = /^(?:(?:예|예시)\s*:|예를 들어\s*[:,])/;
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

const RANK: Record<Strength, number> = { 권장: 0, 필수: 1 };
/** 줄바꿈도 문장의 끝이다(마침표 없이 줄로 나눈 조건이 앞줄의 예시와 함께 빠지지 않는다). 예시뿐인 본문은 그대로 둔다 */
const sentences = (body: string) => {
  const all = body.split(/(?<=[.。!?])\s+|\n/).map(norm).filter(Boolean);
  const kept = all.filter((s) => !EXAMPLE.test(s));
  return kept.length ? kept : all;
};

/**
 * 짧게 쓰기: 예시 문장과 같은 파일 안에서 되풀이한 같은 문장만 뺀다.
 * 같은 문장이 여러 강도로 나오면 가장 강한 강도의 첫 자리에만 남겨 요구가 약해지지 않게 한다(화면 계약 §7).
 * 본문이 통째로 사라지면 그 규칙은 같은 말이 남은 자리로 갈음한다.
 */
function squeezeAll(list: Line[]): string[] {
  const best = new Map<string, number>();
  for (const l of list) for (const s of sentences(l.body)) best.set(s, Math.max(best.get(s) ?? 0, RANK[l.strength]));
  const seen = new Set<string>();
  return list.map((l) => sentences(l.body).filter((s) => {
    if (seen.has(s) || RANK[l.strength] < best.get(s)!) return false;
    seen.add(s);
    return true;
  }).join(' '));
}

export const ruleLines = (list: Line[], compact: boolean) => {
  const out: string[] = [];
  const short = compact ? squeezeAll(list) : [];
  let last = '';
  list.forEach((l, i) => {
    const text = compact ? short[i] : l.body;
    if (!text) return;
    if (l.group !== last) {
      last = l.group;
      out.push(compact ? `## ${GROUP_TITLE[l.group]}` : `\n## ${GROUP_TITLE[l.group]}\n`);
    }
    out.push(compact ? `- [${l.strength}] ${l.title}: ${text}` : `### ${l.title} (${l.strength})\n\n${text}\n`);
  });
  return out;
};

const limitText = (limit: Limit) => `한 단계에 바꾸는 파일 ${limit.files}개 이하, diff ${limit.diff}줄 이하`;

/** 세션 멘트: 단계마다 채울 자리를 둔다(명세 §5.1). 자리는 {…}로 적고 사용자가 채운다 */
const MENT_COMMON = ['작업 ID: {작업 ID}', '목표: {한 줄 목표}', '범위: {만들 파일과 건드리지 말 것}', '선행 조건: {머지된 PR·브랜치}'];
const MENT_TAIL = ['검증: {실행할 명령과 기대 결과}', '금지 사항: {하지 말 것}'];
const STAGE_NOTE: Record<Stage, { about: string; extra: string[] }> = {
  '0': { about: '명세 없이 바로 구현한다. 작은 변경에만 쓴다.', extra: [] },
  '1': { about: '구현하지 않고 명세만 쓴다.', extra: ['명세 산출물: {경로}'] },
  '2': { about: '명세대로 구현하고 타깃 테스트까지 끝낸다.', extra: ['명세: {경로}'] },
  '3': { about: '구현과 다른 세션이 코드와 실행 결과를 독립 검증한다.', extra: ['검증 대상: {PR 또는 브랜치}'] },
  '4': { about: '최종 테스트와 문서·PR 정리를 마친다.', extra: ['남은 정리: {항목}'] },
  '3-P': { about: 'CI 통과 뒤 남은 특정 리뷰 지적만 확인하고 고친다.', extra: ['통과 근거: {통과한 검사}', '대상 파일·줄: {경로:줄}'] },
  handoff: { about: '구현과 타깃 테스트 뒤 남은 일을 한 번에 넘긴다.', extra: ['남은 일: {커밋·PR·CI 확인·기록}', '실제 실행 증거: {명령과 출력 끝}'] },
};

export function ment(stage: Stage, model: Model | null, compact: boolean): string[] {
  const note = STAGE_NOTE[stage];
  const head = [`모델: ${model ? MODEL_LABEL[model] : '{모델}'} · effort: {effort}`];
  const body = [...MENT_COMMON, ...head, ...note.extra, ...MENT_TAIL];
  return compact
    ? [`## 세션 멘트 · ${STAGE_LABEL[stage]}`, ...body.map((l) => `- ${l}`)]
    : [`\n## 세션 멘트 · ${STAGE_LABEL[stage]}\n`, `${note.about} 아래 칸을 채워 새 세션 첫 글로 붙여 넣는다.\n`, ...body.map((l) => `- ${l}`)];
}

export const finish = (parts: string[]) => parts.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\s+$/, '') + '\n';

function ruleBody(file: RuleFile, set: RuleSet, catalogVersion: number, compact: boolean): string {
  const head = [`# ${file.file}`];
  if (!compact) {
    head.push('', `대상 모델: ${MODEL_LABEL[file.model]}. 이 저장소에서 작업할 때 필수는 반드시 지키고, 권장은 특별한 이유가 없으면 따른다.`);
    head.push('', `> drawyourhtml 템플릿 · AI 규칙 · 카탈로그 v${catalogVersion}`);
  }
  const limit = file.limit
    ? [compact ? `## 단계 상한\n- ${limitText(file.limit)}` : `\n## 단계 상한\n\n- ${limitText(file.limit)}\n`]
    : [];
  return finish([...head, ...limit, ...ruleLines(file.lines, compact), ...(set.stage ? ment(set.stage, file.model, compact) : [])]);
}

const FONT: Record<string, string> = { sans: '산세리프', serif: '세리프', mono: '고정폭' };
const SHADOW: Record<string, string> = { none: '없음', soft: '약한 그림자', raised: '떠 있는 그림자' };

/** 토큰 표와 글자·간격·곡률. DESIGN.md와 활성 프리셋 문서가 같은 글을 쓴다 */
export function tokenLines(theme: Item, compact: boolean): string[] {
  const roles = [...TOKEN_ROLES, ...(theme.light?.accent2 ? ['accent2'] : [])];
  const t = theme.typeScale!, sp = theme.spacing!, r = theme.radius!, b = theme.border!;
  const rows = roles.map((k) => `| ${k} | ${theme.light![k]} | ${theme.dark![k]} |`);
  const facts = [
    `- 글꼴: 제목 ${FONT[t.headingFont]}, 본문 ${FONT[t.bodyFont]}, 코드 ${FONT[t.monoFont]}`,
    `- 글자: 최소 ${t.minSize}px, 행간 ${t.lineHeight}, 자간 ${t.letterSpacing}`,
    `- 간격: 기준 ${sp.unit}px, 단계 ${sp.scale.join(' · ')}`,
    `- 곡률: 작게 ${r.sm}px, 보통 ${r.md}px, 크게 ${r.lg}px, 알약 ${r.pill}px`,
    `- 그림자: ${SHADOW[theme.elevation!]}`,
    `- 선 두께: 얇게 ${b.thin}px, 굵게 ${b.thick}px`,
  ];
  return [
    compact ? `## 토큰 · ${theme.title}` : `\n## 토큰 · ${theme.title}\n`,
    ...(compact ? [] : ['색은 아래 역할 이름으로만 쓴다.\n']),
    '| 역할 | 밝게 | 어둡게 |',
    '| --- | --- | --- |',
    ...rows,
    compact ? '## 글자·간격·곡률' : '\n## 글자·간격·곡률\n',
    ...facts,
  ];
}

function designBody(theme: Item, design: Line[], catalogVersion: number, compact: boolean): string {
  const head = [`# ${DESIGN_FILE}`];
  if (!compact) head.push('', `> drawyourhtml 템플릿 · 디자인 규격 · ${theme.title} v${theme.version} · 카탈로그 v${catalogVersion}`);
  return finish([...head, ...ruleLines(design, compact), ...tokenLines(theme, compact)]);
}

/**
 * 막히지 않은 트랙의 파일을 만든다. 모델마다 하나(CLAUDE.md 등)와 DESIGN.md.
 * Local은 resolveRules가 준 상한(RuleFile.limit)을 본문에 함께 적고, 예산(set.budget)을 넘으면 압축 전후를 비교해 알린다.
 */
export function compileAll(set: RuleSet, res: Resolution, theme: Item | null, catalogVersion: number): Compiled {
  const build = (compact: boolean) => [
    ...res.files.map((f) => ({ path: f.file, model: f.model as Model | null, body: ruleBody(f, set, catalogVersion, compact) })),
    ...(!res.blocked.B && theme ? [{ path: DESIGN_FILE, model: null, body: designBody(theme, res.design, catalogVersion, compact) }] : []),
  ];
  const plain = build(false), short = build(true);
  const files = (set.compact ? short : plain).map((f, i): OutFile => ({
    ...f, tokens: { now: estimateTokens(f.body), plain: estimateTokens(plain[i].body), short: estimateTokens(short[i].body) },
  }));
  const warnings: Warning[] = [];
  for (const f of files) {
    if (f.model === 'local' && f.tokens.now > set.budget) {
      warnings.push({
        key: 'BUDGET:' + f.path,
        message: `${f.path}이(가) 예상 ${f.tokens.now} 토큰으로 예산 ${set.budget}을 넘어요 · 짧게 쓰기 전 ${f.tokens.plain} → 후 ${f.tokens.short}`,
      });
    }
  }
  return { files, warnings };
}

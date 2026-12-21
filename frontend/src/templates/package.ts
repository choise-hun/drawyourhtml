// TPL-3c 통합 내보내기(명세 §5.2-3·6, V10): 패키지에 담을 파일 목록과 ZIP 바이트를 만든다. 순수 함수만 둔다.
// 모델 파일과 DESIGN.md는 화면 탭·복사와 같은 본문(compileAll)이다. 경로는 여기 적은 고정 문자열만 쓰고
// 사용자 문자열(이름·본문)로 만들지 않는다. 압축하지 않는 ZIP이라 새 의존성이 없다(계획 TPL-W4).
import type { Item } from './catalog';
import { DESIGN_FILE, compileAll, finish, ment, ruleLines, tokenLines } from './compile';
import { CONFIG_FILE, buildConfig, configText } from './config';
import { MODEL_LABEL, STAGES, resolveRules, rulesOf, type Issue, type Line, type RuleFile, type RuleSet } from './rules';
import { resolveSelection, type Selection } from './selection';
import type { UserTheme } from './userThemes';

export const KIT_ROOT = 'my-ai-workspace-kit';
export const KIT_ZIP = KIT_ROOT + '.zip';
const RULES_DIR = 'docs/rules/';
const DESIGN_DIR = 'docs/design-system/';

export type KitFile = { path: string; body: string };
export type Kit = {
  files: KitFile[];
  /** 고른 트랙이 막힌 이유. 하나라도 있으면 패키지를 내려받지 않는다 */
  blocked: Issue[];
  theme: Item | null;
};
export type KitInput = {
  set: RuleSet;
  selection: Selection;
  themes: UserTheme[];
  /** 내 테마까지 합친 목록(withUserThemes) */
  items: Item[];
  catalogVersion: number;
};

const gap = (compact: boolean, text: string) => (compact ? text : `\n${text}\n`);

/** 모델 파일에 실제로 들어간 팩과 내 규칙을 한 번씩, 쓰는 모델과 함께 적는다 */
function packsDoc(files: RuleFile[], compact: boolean): string[] {
  const seen = new Map<string, { line: Line; models: string[] }>();
  for (const file of files) {
    for (const line of file.lines) {
      if (line.group !== 'pack' && line.group !== 'user') continue;
      const hit = seen.get(line.ref.id) ?? { line, models: [] };
      hit.models.push(MODEL_LABEL[file.model]);
      seen.set(line.ref.id, hit);
    }
  }
  const all = [...seen.values()].sort((a, b) => Number(a.line.group === 'user') - Number(b.line.group === 'user'));
  if (!all.length) return [gap(compact, '고른 팩이 없어요.')];
  let group = '';
  return all.flatMap(({ line, models }) => {
    const head = line.group === group ? [] : [gap(compact, line.group === 'user' ? '## 내 규칙' : '## 선택 팩')];
    group = line.group;
    return [
      ...head,
      compact
        ? `- [${line.strength}] ${line.title} (${models.join(', ')}): ${line.body.replace(/\s+/g, ' ').trim()}`
        : `### ${line.title} (${line.strength})\n\n대상 모델: ${models.join(', ')}\n\n${line.body}\n`,
    ];
  });
}

const list = (values?: (string | number)[]) => (values?.length ? values.join(', ') : '없음');

/** 담은 화면·부품·동작(함께 필요함 포함)을 구조·부품·UX 문서로 나눈다 */
function designDocs(picked: Item[], items: Item[], compact: boolean): KitFile[] {
  const titleOf = (id: string) => items.find((i) => i.id === id)?.title ?? id;
  const doc = (name: string, kind: Item['kind'], empty: string, section: (i: Item) => string[], tail: string[] = []) => {
    const chosen = picked.filter((i) => i.kind === kind);
    return {
      path: DESIGN_DIR + 'templates/' + name,
      body: finish([
        `# ${name}`,
        ...(chosen.length
          ? chosen.flatMap((i) => [gap(compact, `## ${i.title}`), ...section(i).map((l) => `- ${l}`)])
          : [gap(compact, empty)]),
        ...tail,
      ]),
    };
  };
  return [
    doc('01-structure.md', 'screen', '담은 화면이 없어요.', (s) => [
      s.summary,
      `지원 폭: ${list(s.widths?.map((w) => w + 'px'))}`,
      `상태: ${list(s.states)}`,
      ...(s.slots ?? []).map((slot) =>
        `슬롯 ${slot.key}(${slot.type}, ${slot.required ? '필수' : '선택'}): 허용 ${list(slot.allowed.map((r) => titleOf(r.id)))}` +
        (slot.defaultRef ? ` · 기본 ${titleOf(slot.defaultRef.id)}` : '')),
    ]),
    doc('02-components.md', 'part', '담은 부품이 없어요.', (p) => [
      p.summary,
      `자리 유형: ${p.slotType}`,
      `지원 폭: ${list(p.widths?.map((w) => w + 'px'))}`,
      `상태: ${list(p.states)}`,
    ]),
    doc('03-ux-patterns.md', 'pattern', '담은 동작이 없어요.', (p) => [
      `언제: ${p.trigger}`,
      `동작: ${p.behavior}`,
      `상태 규칙: ${p.stateRules}`,
      `접근성: ${p.accessibility}`,
    ], [
      gap(compact, '## 검증 조건'),
      '- 데이터 화면에는 로딩·빈 결과·오류(다시 시도)를 둔다.',
      '- 정상까지 네 상태를 밝게·어둡게, 390px·1280px에서 확인한다.',
    ]),
  ];
}

export function kitFiles({ set, selection, themes, items, catalogVersion }: KitInput): Kit {
  const resolved = resolveSelection(selection, items);
  const { theme } = resolved;
  const res = resolveRules(set, items, theme);
  const compiled = compileAll(set, res, theme, catalogVersion);
  const files: KitFile[] = compiled.files.filter((f) => f.model).map((f) => ({ path: f.path, body: f.body }));
  const { compact } = set;

  if (!res.blocked.A && res.files.length) {
    const base = rulesOf(items, 'base').map((i): Line => ({
      ref: { id: i.id, version: i.version }, title: i.title, group: 'base', strength: i.strength!, body: i.body!, locked: true,
    }));
    files.push(
      { path: RULES_DIR + 'harness-base.md', body: finish(['# harness-base.md', ...ruleLines(base, compact)]) },
      { path: RULES_DIR + 'workflow-packs.md', body: finish(['# workflow-packs.md', ...packsDoc(res.files, compact)]) },
      {
        path: RULES_DIR + 'prompt-templates.md',
        body: finish(['# prompt-templates.md', ...(set.stage ? [set.stage] : STAGES).flatMap((s) => ment(s, null, compact))]),
      },
    );
  }

  const design = compiled.files.find((f) => f.path === DESIGN_FILE);
  if (design && theme) {
    files.push(
      { path: DESIGN_DIR + DESIGN_FILE, body: design.body },
      { path: DESIGN_DIR + 'presets/active-preset.md', body: finish(['# active-preset.md', ...tokenLines(theme, compact)]) },
      ...designDocs([...resolved.picked, ...resolved.needed.map((n) => n.item)], items, compact),
    );
  }

  files.push({ path: CONFIG_FILE, body: configText(buildConfig(set, selection, catalogVersion, themes)) });
  return { files, blocked: res.issues.filter((i) => i.level === 'block'), theme };
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: Uint8Array) => (bytes.reduce((c, b) => CRC[(c ^ b) & 0xff] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

/** 1980-01-01. 시각을 고정해 같은 입력이 같은 바이트가 된다 */
const DOS_DATE = 0x21;
/** 이름이 UTF-8이라는 표시 */
const UTF8 = 0x0800;

/** 압축하지 않는(store) ZIP. 파일은 모두 root 폴더 아래에 둔다 */
export function zipBytes(files: KitFile[], root = KIT_ROOT): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  /** 크기 [바이트 수, 값] 목록을 리틀 엔디언으로 잇는다 */
  const record = (fields: [2 | 4, number][]) => {
    const out = new Uint8Array(fields.reduce((n, [size]) => n + size, 0)), view = new DataView(out.buffer);
    let at = 0;
    for (const [size, value] of fields) {
      if (size === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
      at += size;
    }
    return out;
  };
  for (const file of files) {
    const name = enc.encode(root + '/' + file.path), data = enc.encode(file.body);
    // 버전, 표시, 방식(0 = store), 시각, 날짜, CRC, 압축 크기, 원래 크기, 이름 길이, 덧붙임 길이
    const meta: [2 | 4, number][] = [
      [2, 20], [2, UTF8], [2, 0], [2, 0], [2, DOS_DATE], [4, crc32(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0],
    ];
    const local = record([[4, 0x04034b50], ...meta]);
    central.push(record([[4, 0x02014b50], [2, 20], ...meta, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
    parts.push(local, name, data);
    offset += local.length + name.length + data.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = record([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

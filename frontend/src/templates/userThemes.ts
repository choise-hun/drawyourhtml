// TPL-3c 내 테마(사용자 프리셋, 명세 §5.2-4·5). 순수 함수만 둔다.
// 기본 테마를 복사해 값만 고치고 원본은 그대로 둔다. 화면·부품의 지원 범위는 복사한 원본 테마(base)를 따른다.
// 저장은 계정별 탭 메모리(GalleryMemory.themes)와 builder-config.json뿐이고 서버에는 보내지 않는다.
import { validPreset, validTitle, TITLE_MAX, type Item, type Ref } from './catalog';

export type ThemeValues = {
  light: NonNullable<Item['light']>;
  dark: NonNullable<Item['dark']>;
  typeScale: NonNullable<Item['typeScale']>;
  spacing: NonNullable<Item['spacing']>;
  radius: NonNullable<Item['radius']>;
  elevation: string;
  border: NonNullable<Item['border']>;
};
export type UserTheme = { id: string; title: string; base: Ref } & ThemeValues;

export const THEME_LIMIT = 20;
const USER_ID = /^user-[a-z0-9-]{1,59}$/;
export const isUserId = (v: unknown): v is string => typeof v === 'string' && USER_ID.test(v);

/** 이보다 큰 번호(가져온 설정의 id)는 세지 않는다. 정수로 더할 수 없는 번호를 이으면 id가 겹치거나 깨진다 */
const SEQ_MAX = 1e9;
/** 이미 쓰는 번호 다음 것을 준다. 지운 번호는 마지막이 아니면 다시 쓰지 않는다 */
export function nextUserId(prefix: 'user-rule-' | 'user-theme-', ids: string[]): string {
  const used = ids.filter((id) => id.startsWith(prefix)).map((id) => Number(id.slice(prefix.length)) || 0);
  let next = Math.max(0, ...used.filter((n) => n <= SEQ_MAX)) + 1;
  while (ids.includes(prefix + next)) next++;
  return prefix + next;
}

const KEYS = ['id', 'title', 'base', 'light', 'dark', 'typeScale', 'spacing', 'radius', 'elevation', 'border'];
const NESTED: Record<'typeScale' | 'spacing' | 'radius' | 'border', string[]> = {
  typeScale: ['headingFont', 'bodyFont', 'monoFont', 'minSize', 'lineHeight', 'letterSpacing'],
  spacing: ['unit', 'scale'],
  radius: ['sm', 'md', 'lg', 'pill'],
  border: ['thin', 'thick'],
};
const exact = (v: unknown, keys: string[]) =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));

/** 카탈로그 테마와 같은 값 검사에 더해, 정한 이름만 받고 지나치게 큰 값을 막는다 */
export function validUserTheme(v: unknown): v is UserTheme {
  if (!exact(v, KEYS)) return false;
  const t = v as UserTheme;
  if (!isUserId(t.id) || !validTitle(t.title) || !exact(t.base, ['id', 'version'])) return false;
  if (typeof t.base.id !== 'string' || isUserId(t.base.id) || !Number.isInteger(t.base.version)) return false;
  if (!Object.entries(NESTED).every(([name, keys]) => exact(t[name as keyof typeof NESTED], keys))) return false;
  if (!validPreset(t)) return false;
  return t.spacing.unit <= 64 && t.spacing.scale.length <= 16 && t.spacing.scale.every((n) => n <= 999) &&
    Object.values(t.radius).every((n) => n <= 9999) && t.border.thin <= 20 && t.border.thick <= 20;
}

const valuesOf = (from: ThemeValues | Item): ThemeValues => structuredClone({
  light: from.light!, dark: from.dark!, typeScale: from.typeScale!, spacing: from.spacing!, radius: from.radius!,
  elevation: from.elevation!, border: from.border!,
});

/** 고른 테마를 복사한다. 내 테마를 복사하면 그 원본(base)을 이어받는다. 자리가 없으면 null */
export function copyTheme(from: Item, themes: UserTheme[], otherIds: string[] = []): UserTheme | null {
  if (from.kind !== 'preset' || themes.length >= THEME_LIMIT) return null;
  const id = nextUserId('user-theme-', [...themes.map((t) => t.id), ...otherIds]);
  const origin = themes.find((t) => t.id === from.id);
  const names = new Set([from.title, ...themes.map((t) => t.title)]);
  const stem = [...from.title.replace(/ 복사본( \d+)?$/, '')].slice(0, TITLE_MAX - 8).join('') + ' 복사본';
  let title = stem;
  for (let n = 2; names.has(title); n++) title = `${stem} ${n}`;
  return { id, title, base: origin ? { ...origin.base } : { id: from.id, version: from.version }, ...valuesOf(from) };
}

/**
 * 내 테마를 목록의 테마 항목으로 더하고, 원본 테마를 지원하는 화면·부품이 내 테마도 지원하게 한다.
 * 선택함·AI 요청·미리보기·가져오기는 늘 보던 목록 모양만 읽으면 된다. 받은 목록은 바꾸지 않는다.
 */
export function withUserThemes(items: Item[], themes: UserTheme[]): Item[] {
  if (!themes.length) return items;
  const own = themes.flatMap((t, i): Item[] => {
    const base = items.find((x) => x.kind === 'preset' && x.id === t.base.id && x.version === t.base.version);
    if (!base) return [];
    return [{
      ...base, id: t.id, version: 1, title: t.title, author: '나', tags: ['내 테마'], rank: 1000 + i,
      summary: `${base.title}을(를) 복사해 고친 내 테마예요`, ...valuesOf(t),
    }];
  });
  const extend = (refs: Ref[]) => [
    ...refs,
    ...themes.filter((t) => refs.some((r) => r.id === t.base.id && r.version === t.base.version)).map((t) => ({ id: t.id, version: 1 })),
  ];
  return [...items.map((i) => (i.presetRefs ? { ...i, presetRefs: extend(i.presetRefs) } : i)), ...own];
}

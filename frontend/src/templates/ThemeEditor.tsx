// TPL-3c 내 테마 고치기(명세 §5.2-4·5, 시안 정할 것 2 후보 A, 화면계약_TPL_선택함.md §9).
// 기본 테마는 그대로 두고 복사본만 고친다. 올바른 값은 바로 반영하고, 아닌 값은 입력만 남긴 채 이유를 보인다.
import React, { useEffect, useRef, useState } from 'react';
import { TOKEN_ROLES, type Item } from './catalog';
import { THEME_LIMIT, validUserTheme, type UserTheme } from './userThemes';

export const ROLE_LABEL: Record<string, string> = {
  bg1: '배경 1', bg2: '배경 2', bg3: '배경 3', text1: '글자 1', text2: '글자 2', text3: '글자 3', line1: '선 1', line2: '선 2',
  accent: '강조', accent2: '강조 2', success: '성공', warning: '경고', error: '오류',
};
const MODES = [['light', '밝게'], ['dark', '어둡게']] as const;
const FONT_OPTIONS = ['sans', 'serif', 'mono'];
const SHADOW_OPTIONS = ['none', 'soft', 'raised'];

type Field = {
  id: string; label: string; hint: string;
  read: (t: UserTheme) => string;
  /** 읽을 수 없으면 null. 범위는 validUserTheme가 본다 */
  write: (t: UserTheme, value: string) => UserTheme | null;
  options?: string[];
};

const number = (value: string) => (value.trim() && Number.isFinite(Number(value)) ? Number(value) : null);
const numeric = <K extends 'typeScale' | 'spacing' | 'radius' | 'border'>(group: K, name: string, label: string, hint: string): Field => ({
  id: group + '-' + name, label, hint,
  read: (t) => String((t[group] as Record<string, unknown>)[name]),
  write: (t, v) => {
    const n = number(v);
    return n === null ? null : { ...t, [group]: { ...t[group], [name]: n } };
  },
});
const choice = (group: 'typeScale', name: 'headingFont' | 'bodyFont', label: string): Field => ({
  id: group + '-' + name, label, hint: '', options: FONT_OPTIONS,
  read: (t) => t[group][name],
  write: (t, v) => ({ ...t, [group]: { ...t[group], [name]: v } }),
});

const TYPE_FIELDS: Field[] = [
  choice('typeScale', 'headingFont', '제목 글꼴'),
  choice('typeScale', 'bodyFont', '본문 글꼴'),
  numeric('typeScale', 'minSize', '가장 작은 글자', '12~24 사이 수'),
  numeric('typeScale', 'lineHeight', '줄 높이', '1~3 사이 수'),
  numeric('typeScale', 'letterSpacing', '자간', '-0.2~0.2 사이 수'),
  numeric('spacing', 'unit', '간격 단위', '1~64 정수'),
  {
    id: 'spacing-scale', label: '간격 눈금', hint: '커지는 정수를 쉼표로 16개까지(999 이하)',
    read: (t) => t.spacing.scale.join(', '),
    write: (t, v) => {
      const parts = v.split(',').map((x) => x.trim());
      return parts.every((x) => /^\d+$/.test(x)) ? { ...t, spacing: { ...t.spacing, scale: parts.map(Number) } } : null;
    },
  },
];
const SHAPE_FIELDS: Field[] = [
  numeric('radius', 'sm', '곡률 작게', '0~9999 수'),
  numeric('radius', 'md', '곡률 중간', '0~9999 수'),
  numeric('radius', 'lg', '곡률 크게', '0~9999 수'),
  numeric('radius', 'pill', '곡률 알약', '0~9999 수'),
  {
    id: 'elevation', label: '그림자', hint: '', options: SHADOW_OPTIONS,
    read: (t) => t.elevation,
    write: (t, v) => ({ ...t, elevation: v }),
  },
  numeric('border', 'thin', '얇은 선', '0.5~20 수'),
  numeric('border', 'thick', '굵은 선', '0.5~20 수'),
];

function ThemeFields({ theme, focus, onChange, onDelete }: {
  theme: UserTheme; focus: boolean; onChange: (theme: UserTheme) => void; onDelete: () => void;
}) {
  /** 적는 중인 글. 칸을 벗어날 때 올바른 값이면 지우고, 아니면 이유와 함께 남긴다 */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const name = useRef<HTMLInputElement>(null),
    keep = useRef<HTMLButtonElement>(null),
    drop = useRef<HTMLButtonElement>(null),
    asked = useRef(false);
  useEffect(() => {
    if (focus) name.current?.focus();
  }, [focus]);
  useEffect(() => {
    if (confirming) keep.current?.focus();
    else if (asked.current) drop.current?.focus();
    asked.current = confirming;
  }, [confirming]);

  const accepted = (f: Field, value: string) => {
    const next = f.write(theme, value);
    return next && validUserTheme(next) ? next : null;
  };
  /** 입력 하나의 값·상태·처리 */
  const bind = (f: Field) => {
    const draft = drafts[f.id];
    const bad = draft !== undefined && !accepted(f, draft);
    return {
      bad,
      props: {
        value: draft ?? f.read(theme),
        'aria-invalid': bad,
        'aria-describedby': bad ? 'theme-error-' + f.id : undefined,
        onChange: (ev: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
          const value = ev.target.value, next = accepted(f, value);
          setDrafts((d) => ({ ...d, [f.id]: value }));
          if (next) onChange(next);
        },
        onBlur: () => setDrafts((d) => {
          if (d[f.id] === undefined || !accepted(f, d[f.id])) return d;
          const { [f.id]: _, ...rest } = d;
          return rest;
        }),
      },
    };
  };
  const error = (f: Field) => <p id={'theme-error-' + f.id} className="rule-error">{f.hint}</p>;
  const row = (f: Field) => {
    const { bad, props } = bind(f);
    return (
      <React.Fragment key={f.id}>
        <label className="theme-row">
          <span>{f.label}</span>
          {f.options
            ? <select {...props}>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
            : <input {...props} />}
        </label>
        {bad && error(f)}
      </React.Fragment>
    );
  };
  const color = (mode: 'light' | 'dark', modeLabel: string, role: string): Field => ({
    id: mode + '-' + role, label: ROLE_LABEL[role] + ' ' + modeLabel, hint: '#과 6자리 값으로 적어 주세요',
    read: (t) => (t[mode] as Record<string, string>)[role],
    write: (t, v) => ({ ...t, [mode]: { ...t[mode], [role]: v.trim() } }),
  });
  const roles = [...TOKEN_ROLES.slice(0, 9), ...(theme.light.accent2 ? ['accent2'] : []), ...TOKEN_ROLES.slice(9)];
  const title: Field = {
    id: 'title', label: '이름', hint: '주소·태그 없는 한 줄 1~60자로 적어 주세요',
    read: (t) => t.title, write: (t, v) => ({ ...t, title: v }),
  };
  const titleBound = bind(title);

  return (
    <div className="theme-edit" role="group" aria-label={theme.title + ' 고치기'}>
      <label className="rule-field">
        이름
        <input ref={name} {...titleBound.props} />
      </label>
      {titleBound.bad && error(title)}
      <details open>
        <summary>색</summary>
        <div className="theme-head" aria-hidden="true"><span /><span>밝게</span><span>어둡게</span></div>
        {roles.map((role) => {
          const pair = MODES.map(([mode, modeLabel]) => {
            const f = color(mode, modeLabel, role);
            return { f, ...bind(f) };
          });
          return (
            <React.Fragment key={role}>
              <div className="theme-color">
                <span>{ROLE_LABEL[role]}</span>
                {pair.map(({ f, props }) => (
                  <span key={f.id} className="theme-tone">
                    <input type="color" aria-label={f.label + ' 색'} value={f.read(theme).toLowerCase()} onChange={props.onChange} />
                    <input aria-label={f.label + ' 값'} spellCheck={false} {...props} />
                  </span>
                ))}
              </div>
              {pair.map(({ f, bad }) => bad && <React.Fragment key={f.id}>{error(f)}</React.Fragment>)}
            </React.Fragment>
          );
        })}
      </details>
      <details>
        <summary>글자·간격</summary>
        {TYPE_FIELDS.map(row)}
      </details>
      <details>
        <summary>곡률·그림자·선</summary>
        {SHAPE_FIELDS.map(row)}
      </details>
      {confirming ? (
        <div className="rule-actions theme-confirm" role="group" aria-label="지우기 확인"
          onKeyDown={(ev) => {
            if (ev.key !== 'Escape') return;
            ev.stopPropagation();
            setConfirming(false);
          }}>
          <p>이 테마를 지울까요? 되돌릴 수 없어요.</p>
          <button onClick={onDelete}>지우기</button>
          <button ref={keep} onClick={() => setConfirming(false)}>남기기</button>
        </div>
      ) : (
        <div className="rule-actions">
          <button ref={drop} onClick={() => setConfirming(true)}>내 테마 지우기</button>
        </div>
      )}
    </div>
  );
}

export function ThemeEditor({ theme, own, count, onCopy, onChange, onDelete }: {
  /** 지금 고른 테마 */
  theme: Item;
  /** 고른 것이 내 테마면 그 값 */
  own: UserTheme | null;
  count: number;
  /** 복사해 고르고 새 id를 돌려준다 */
  onCopy: () => string | null;
  onChange: (theme: UserTheme) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState<{ id: string; focus: boolean } | null>(null);
  const copy = useRef<HTMLButtonElement>(null);
  /** 다른 테마를 고르면 편집 칸을 닫는다 */
  if (editing && editing.id !== theme.id) setEditing(null);
  const open = !!own && editing?.id === own.id;
  return (
    <div className="theme-tools">
      {own ? (
        <div className="rule-actions">
          <button aria-expanded={open} onClick={() => setEditing(open ? null : { id: own.id, focus: false })}>고치기</button>
        </div>
      ) : count < THEME_LIMIT ? (
        <div className="rule-actions">
          <button ref={copy} onClick={() => {
            const id = onCopy();
            if (id) setEditing({ id, focus: true });
          }}>복사해 고치기</button>
        </div>
      ) : <p className="tpl-bag-hint">내 테마는 {THEME_LIMIT}개까지 만들 수 있어요</p>}
      {open && (
        <ThemeFields key={theme.id} theme={own} focus={editing!.focus} onChange={onChange}
          onDelete={() => {
            onDelete();
            setEditing(null);
            requestAnimationFrame(() => copy.current?.focus());
          }} />
      )}
    </div>
  );
}

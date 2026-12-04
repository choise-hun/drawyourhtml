// F6-1 메뉴·이름 입력 창(명세 §3.3·§4, 시안 라이트 무광 판).
// - `Menu`: 좌측 사이드바 `▾` 프로젝트 메뉴와 Home 카드 메뉴가 같이 쓴다. 고정 위치(사이드바 스크롤 영역에 잘리지 않게)로
//   띄우고 화면 안으로 맞춘다. APG 메뉴(S-09): 열면 첫 항목, ↑/↓·Home/End 이동, Enter/Space 실행, Esc는 트리거로 복귀,
//   Tab은 닫기. 렌더 폭 같은 하위 메뉴는 →/Enter로 열고 ←/Esc로 부모 항목에 돌아온다. 바깥 클릭은 초점을 빼앗지 않는다.
// - `NameDialog`: `window.prompt` 대신 쓰는 이름 창(D8, APG 모달 S-03). 1~40자, 저장 중 중복 제출·닫기 막기, 실패는 창에 남긴다.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export const NAME_MAX = 40;

export type MenuEntry =
  | { type: 'item'; label: string; hint?: string; title?: string; disabled?: boolean; onSelect: () => void }
  | {
      type: 'radio';
      label: string;
      hint?: string;
      options: { label: string; checked: boolean; onSelect: () => void }[];
    }
  | { type: 'separator' };

/** 바깥(박스들 밖) 누름으로 닫기. 누른 곳의 초점은 건드리지 않는다. */
export function useOutside(open: boolean, boxes: React.RefObject<HTMLElement | null>[], close: () => void) {
  useEffect(() => {
    if (!open) return;
    const down = (ev: PointerEvent) => {
      const t = ev.target as Node;
      if (!boxes.some((b) => b.current?.contains(t))) close();
    };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  });
}

/** 고정 위치 상자를 화면 안(가장자리 8px)으로 맞춘다. */
function useClamp(box: React.RefObject<HTMLElement | null>, x: number, y: number, flipFrom?: number) {
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    let left = x;
    // 하위 메뉴가 오른쪽으로 넘치면 부모 메뉴 왼쪽에 연다.
    if (left + width > innerWidth - 8) left = flipFrom !== undefined ? flipFrom - width - 4 : innerWidth - 8 - width;
    setPos({
      left: Math.max(8, left),
      top: Math.max(8, Math.min(y, innerHeight - 8 - height)),
    });
  }, [box, x, y, flipFrom]);
  return pos;
}

const move = (key: string, at: number, count: number) =>
  key === 'ArrowDown'
    ? (at + 1) % count
    : key === 'ArrowUp'
      ? (at - 1 + count) % count
      : key === 'Home'
        ? 0
        : key === 'End'
          ? count - 1
          : -1;

export function Menu({
  label,
  entries,
  x,
  y,
  ignore = [],
  onClose,
}: {
  label: string;
  entries: MenuEntry[];
  x: number;
  y: number;
  /** 바깥 클릭으로 보지 않을 상자(트리거: 다시 누르면 닫기 토글) */
  ignore?: React.RefObject<HTMLElement | null>[];
  /** `refocus`: 트리거(또는 카드)로 초점을 돌려줄지. 바깥 클릭이면 false */
  onClose: (refocus: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null),
    subBox = useRef<HTMLDivElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]),
    subItems = useRef<(HTMLButtonElement | null)[]>([]);
  const [sub, setSub] = useState<{ index: number; x: number; y: number; flip: number } | null>(null);
  const pos = useClamp(box, x, y);
  useOutside(true, [box, subBox, ...ignore], () => onClose(false));
  const actionable = entries.map((e, i) => (e.type === 'separator' ? -1 : i)).filter((i) => i >= 0);
  useEffect(() => {
    items.current[actionable[0]]?.focus();
    // 처음 열 때만 첫 항목에 초점을 둔다.
  }, []);
  function openSub(index: number) {
    const el = items.current[index];
    const r = el?.getBoundingClientRect();
    const m = box.current?.getBoundingClientRect();
    if (!r || !m) return;
    setSub({ index, x: m.right + 4, y: r.top - 5, flip: m.left });
  }
  useEffect(() => {
    if (!sub) return;
    const entry = entries[sub.index];
    if (entry?.type !== 'radio') return;
    const at = Math.max(0, entry.options.findIndex((o) => o.checked));
    subItems.current[at]?.focus();
    // 하위 메뉴를 새로 열 때만 맞춘다.
  }, [sub?.index]);
  function closeSub() {
    const at = sub?.index;
    setSub(null);
    if (at !== undefined) items.current[at]?.focus();
  }
  function run(entry: MenuEntry) {
    if (entry.type !== 'item' || entry.disabled) return;
    onClose(true);
    entry.onSelect();
  }
  const subEntry = sub ? entries[sub.index] : null;
  const subPos = useClamp(subBox, sub?.x ?? 0, sub?.y ?? 0, sub?.flip);
  return (
    <>
      <div
        ref={box}
        className="menu"
        role="menu"
        data-canvas-keys="off"
        aria-label={label}
        style={pos}
        onKeyDown={(ev) => {
          if (ev.key === 'Escape') {
            ev.stopPropagation();
            ev.preventDefault();
            onClose(true);
            return;
          }
          if (ev.key === 'Tab') {
            // 트리거로 돌린 뒤 브라우저 기본 Tab 이동을 그대로 둔다.
            onClose(true);
            return;
          }
          const at = actionable.indexOf(items.current.indexOf(document.activeElement as HTMLButtonElement));
          const to = move(ev.key, at, actionable.length);
          if (to >= 0) {
            ev.preventDefault();
            setSub(null);
            items.current[actionable[to]]?.focus();
          }
        }}
      >
        {entries.map((entry, i) =>
          entry.type === 'separator' ? (
            <div key={'sep' + i} className="menu-sep" role="separator" />
          ) : (
            <button
              key={entry.label}
              ref={(el) => {
                items.current[i] = el;
              }}
              className="menu-item"
              role="menuitem"
              tabIndex={-1}
              title={entry.type === 'item' ? entry.title : undefined}
              aria-disabled={(entry.type === 'item' && entry.disabled) || undefined}
              aria-haspopup={entry.type === 'radio' ? 'menu' : undefined}
              aria-expanded={entry.type === 'radio' ? sub?.index === i : undefined}
              onMouseEnter={() => {
                if (entry.type === 'radio') openSub(i);
                else if (sub) setSub(null);
              }}
              onClick={() => (entry.type === 'radio' ? openSub(i) : run(entry))}
              onKeyDown={(ev) => {
                if (entry.type === 'radio' && (ev.key === 'ArrowRight' || ev.key === 'Enter' || ev.key === ' ')) {
                  ev.preventDefault();
                  openSub(i);
                }
              }}
            >
              <span>{entry.label}</span>
              {entry.hint && <span className="menu-hint">{entry.hint}</span>}
            </button>
          )
        )}
      </div>
      {sub && subEntry?.type === 'radio' && (
        <div
          ref={subBox}
          className="menu"
          role="menu"
          data-canvas-keys="off"
          aria-label={subEntry.label}
          style={subPos}
          onKeyDown={(ev) => {
            ev.stopPropagation();
            if (ev.key === 'Escape' || ev.key === 'ArrowLeft') {
              ev.preventDefault();
              closeSub();
              return;
            }
            if (ev.key === 'Tab') {
              onClose(true);
              return;
            }
            const at = subItems.current.indexOf(document.activeElement as HTMLButtonElement);
            const to = move(ev.key, at, subEntry.options.length);
            if (to >= 0) {
              ev.preventDefault();
              subItems.current[to]?.focus();
            }
          }}
        >
          {subEntry.options.map((o, k) => (
            <button
              key={o.label}
              ref={(el) => {
                subItems.current[k] = el;
              }}
              className="menu-item"
              role="menuitemradio"
              aria-checked={o.checked}
              tabIndex={-1}
              onClick={() => {
                onClose(true);
                o.onSelect();
              }}
            >
              <span>{o.label}</span>
              <span className="menu-check" aria-hidden="true">
                {o.checked ? '✓' : ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * 메뉴를 여는 버튼. 메뉴는 `anchor`(없으면 버튼) 왼쪽 아래에 연다. ↑/↓로도 연다.
 */
export function MenuButton({
  label,
  menuLabel,
  entries,
  className,
  title,
  disabled,
  alignGroup,
  anchor,
  children,
}: {
  label: string;
  menuLabel: string;
  entries: MenuEntry[];
  className?: string;
  title?: string;
  disabled?: boolean;
  alignGroup?: string;
  anchor?: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  function show() {
    const r = (anchor?.current ?? button.current)?.getBoundingClientRect();
    // 사이드바 헤더에 붙이면 좌 16px 기준선(sideLeft)에 맞춘다.
    if (r) setAt({ x: r.left + (anchor ? 16 : 0), y: r.bottom + 4 });
  }
  return (
    <>
      <button
        ref={button}
        className={className}
        aria-label={label}
        title={title}
        aria-haspopup="menu"
        aria-expanded={!!at}
        disabled={disabled}
        data-align-group={alignGroup}
        onClick={() => (at ? setAt(null) : show())}
        onKeyDown={(ev) => {
          if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
            ev.preventDefault();
            show();
          }
        }}
      >
        {children}
      </button>
      {at && (
        <Menu
          label={menuLabel}
          entries={entries}
          x={at.x}
          y={at.y}
          ignore={[button]}
          onClose={(refocus) => {
            setAt(null);
            if (refocus) button.current?.focus();
          }}
        />
      )}
    </>
  );
}

/**
 * 이름 입력 창(D8). 열면 입력 전체 선택. `onSubmit`은 실패 문구(없으면 '')를 돌려주고, 성공이면 `null`.
 * 닫히면 `returnTo`(창을 연 버튼·카드)로 초점을 돌려준다(S-15).
 */
export function NameDialog({
  title,
  initial,
  submitLabel,
  returnTo,
  onSubmit,
  onClose,
}: {
  title: string;
  initial: string;
  submitLabel: string;
  returnTo: HTMLElement | null;
  onSubmit: (name: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial.slice(0, NAME_MAX)),
    [error, setError] = useState(''),
    [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    box = useRef<HTMLDivElement>(null),
    alive = useRef(true);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
    alive.current = true;
    return () => {
      alive.current = false;
      if (returnTo?.isConnected) requestAnimationFrame(() => returnTo.focus());
    };
  }, [returnTo]);
  async function submit() {
    if (saving) return;
    const name = value.trim();
    if (!name) {
      setError('이름을 입력해 주세요.');
      input.current?.focus();
      return;
    }
    setSaving(true);
    setError('');
    const out = await onSubmit(name);
    if (!alive.current) return;
    setSaving(false);
    if (out === null) onClose();
    else {
      setError(out || '저장하지 못했어요. 다시 시도해 주세요.');
      input.current?.focus();
    }
  }
  const count = [...value].length;
  return (
    <div
      className="cloud-backdrop"
      onPointerDown={(ev) => {
        if (ev.target === ev.currentTarget && !saving) onClose();
      }}
    >
      <div
        ref={box}
        className="name-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="name-dialog-title"
        onKeyDown={(ev) => {
          if (ev.key === 'Escape') {
            ev.stopPropagation();
            if (!saving) onClose();
            return;
          }
          if (ev.key !== 'Tab') return;
          const all = [...box.current!.querySelectorAll<HTMLElement>('input, button:not(:disabled)')];
          const at = all.indexOf(document.activeElement as HTMLElement);
          ev.preventDefault();
          all[ev.shiftKey ? (at <= 0 ? all.length - 1 : at - 1) : (at + 1) % all.length]?.focus();
        }}
      >
        <h2 id="name-dialog-title">{title}</h2>
        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            void submit();
          }}
        >
          <label className="name-field">
            <span>프로젝트 이름</span>
            <input
              ref={input}
              value={value}
              maxLength={NAME_MAX}
              readOnly={saving}
              aria-invalid={!!error || undefined}
              aria-describedby="name-dialog-hint"
              onChange={(ev) => {
                setValue(ev.target.value);
                if (error) setError('');
              }}
            />
          </label>
          <div className="name-hint" id="name-dialog-hint">
            <span>1~{NAME_MAX}자</span>
            <span>
              {count}/{NAME_MAX}
            </span>
          </div>
          {error && (
            <p className="name-error" role="alert">
              {error}
            </p>
          )}
          <div className="cloud-dialog-actions">
            <button type="button" disabled={saving} onClick={onClose}>
              취소
            </button>
            <button type="submit" className="primary" disabled={saving}>
              {saving ? '저장 중…' : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

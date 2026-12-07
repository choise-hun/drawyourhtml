// 상단 바 계정 자리(F5 시안 1-B·5-D, F5-3 §4.1): 비로그인 칩 "이 기기에만 저장 ▾" → 로컬 모드 팝오버(Google·GitHub),
// 로그인 뒤 아바타 → 메뉴(이름·이메일, 로그아웃). 올리기·로그아웃 확인에 쓰는 모달 창도 여기 둔다.
// F6-3: 메뉴에 `MCP AI 설정`(로그아웃 위). `계정 설정`·`공유`는 기능이 생기는 Step(F7)에서 넣는다(눌러도 아무 일 없는 버튼 금지).
import React, { useEffect, useRef, useState } from 'react';
import type { AuthState, Provider } from './cloud/auth';

/** 바깥 클릭으로 닫기. Esc는 각 컨트롤이 포커스 복귀와 함께 처리한다(S-03·S-26). */
function useOutside(open: boolean, box: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const down = (ev: PointerEvent) => {
      if (!box.current?.contains(ev.target as Node)) close();
    };
    document.addEventListener('pointerdown', down);
    return () => document.removeEventListener('pointerdown', down);
  });
}

export function AccountControl({
  state,
  open,
  setOpen,
  onSignIn,
  onSignOut,
  onMcp,
}: {
  state: AuthState;
  /** 로컬 모드 팝오버 열림(다시 로그인에서도 연다) */
  open: boolean;
  setOpen: (open: boolean) => void;
  onSignIn: (provider: Provider) => Promise<void>;
  onSignOut: () => void;
  /** F6-3 `MCP AI 설정` 창 열기. 로그인 만료 중에는 이유를 보이고 막는다(aria-disabled) */
  onMcp: () => void;
}) {
  const [going, setGoing] = useState<Provider | null>(null),
    [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    first = useRef<HTMLButtonElement>(null);
  useOutside(open || menu, box, () => {
    setOpen(false);
    setMenu(false);
  });
  useEffect(() => {
    if (menu) first.current?.focus();
  }, [menu]);
  const escape = (ev: React.KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.stopPropagation();
    setOpen(false);
    setMenu(false);
    trigger.current?.focus();
  };
  /** 메뉴 항목 사이 ↑↓·Home·End 이동(APG 메뉴 버튼, S-09) */
  const menuKeys = (ev: React.KeyboardEvent<HTMLButtonElement>) => {
    const items = [...(ev.currentTarget.closest('[role=menu]')?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
    const at = items.indexOf(ev.currentTarget);
    const to =
      ev.key === 'ArrowDown' ? (at + 1) % items.length
      : ev.key === 'ArrowUp' ? (at - 1 + items.length) % items.length
      : ev.key === 'Home' ? 0
      : ev.key === 'End' ? items.length - 1
      : -1;
    if (to < 0) return;
    ev.preventDefault();
    items[to].focus();
  };
  async function signIn(provider: Provider) {
    if (going) return;
    setGoing(provider);
    try {
      await onSignIn(provider); // 성공하면 리다이렉트로 페이지를 떠난다
    } finally {
      setGoing(null);
    }
  }
  if (state.status === 'signed-in' || state.status === 'expired') {
    const { user } = state;
    return (
      <div className="account" ref={box} data-align-group="tbRow:center-y@1150" onKeyDown={escape}>
        <button
          ref={trigger}
          className={state.status === 'expired' ? 'account-avatar dim' : 'account-avatar'}
          aria-label={'계정: ' + user.displayName}
          aria-haspopup="menu"
          aria-expanded={menu}
          aria-controls="account-menu"
          onClick={() => setMenu(!menu)}
          onKeyDown={(ev) => {
            if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
              ev.preventDefault();
              setMenu(true);
            }
          }}
        >
          {user.displayName.trim().slice(0, 1).toUpperCase() || '?'}
        </button>
        {menu && (
          <ul
            className="account-menu"
            role="menu"
            id="account-menu"
            aria-label="계정"
            data-layout-ignore="G1: 상단 바 아래로 열리는 메뉴"
          >
            <li role="none" className="account-who">
              <b>{user.displayName}</b>
              <span>{user.email}</span>
            </li>
            <li role="none">
              <button
                ref={first}
                role="menuitem"
                data-align-group="accountMenuRow:left,width,height"
                aria-disabled={state.status === 'expired' || undefined}
                title={state.status === 'expired' ? '로그인이 만료됐어요. 다시 로그인하면 쓸 수 있어요' : undefined}
                onKeyDown={menuKeys}
                onClick={() => {
                  if (state.status === 'expired') return;
                  setMenu(false);
                  onMcp();
                }}
              >
                MCP AI 설정
              </button>
            </li>
            <li role="none">
              <button
                role="menuitem"
                data-align-group="accountMenuRow:left,width,height"
                onKeyDown={menuKeys}
                onClick={() => {
                  setMenu(false);
                  onSignOut();
                }}
              >
                로그아웃
              </button>
            </li>
          </ul>
        )}
      </div>
    );
  }
  const off = state.status === 'off';
  return (
    <div className="account" ref={box} data-align-group="tbRow:center-y@1150" onKeyDown={escape}>
      <button
        ref={trigger}
        className="account-chip"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="account-pop"
        disabled={state.status === 'loading'}
        onClick={() => setOpen(!open)}
      >
        {state.status === 'loading' ? '로그인 확인 중…' : '이 기기에만 저장 ▾'}
      </button>
      {open && (
        <div
          className="account-pop"
          role="dialog"
          id="account-pop"
          aria-label="로컬 모드"
          data-layout-ignore="G1: 상단 바 아래로 열리는 팝오버"
        >
          <b>로컬 모드</b>
          <p>
            지금은 이 브라우저에만 저장돼요. 로그인하면 클라우드 저장·공유·AI 연결을 쓸 수 있어요.
          </p>
          {off ? (
            <p className="hint">이 버전에서는 로그인을 쓸 수 없어요</p>
          ) : (
            <div className="account-actions">
              {(['google', 'github'] as const).map((p, i) => (
                <button
                  key={p}
                  className={i === 0 ? 'primary' : undefined}
                  disabled={!!going}
                  onClick={() => void signIn(p)}
                >
                  {going === p ? '이동 중…' : p === 'google' ? 'Google로 계속' : 'GitHub로 계속'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export type DialogAction = { label: string; primary?: boolean; onClick: () => void };

/** 모달 창: 열리면 제목에 포커스, Tab은 창 안에서만 돈다(S-03). `busy`면 버튼 잠금·Esc 무시(S-14). */
export function CloudDialog({
  title,
  body,
  actions,
  busy = false,
  error = '',
  onEscape,
}: {
  title: string;
  body: string;
  actions: DialogAction[];
  busy?: boolean;
  /** 실패 문구는 창에 남긴다(F5-4 §9 충돌 창) */
  error?: string;
  onEscape?: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <div className="cloud-backdrop">
      <div
        ref={box}
        className="cloud-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-dialog-title"
        aria-describedby="cloud-dialog-body"
        onKeyDown={(ev) => {
          if (ev.key === 'Escape') {
            ev.stopPropagation();
            if (!busy) onEscape?.();
          }
          if (ev.key !== 'Tab') return;
          const items = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
          if (!items.length) return ev.preventDefault();
          const at = items.indexOf(document.activeElement as HTMLElement);
          const next = ev.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
          ev.preventDefault();
          items[next].focus();
        }}
      >
        <h2 id="cloud-dialog-title" tabIndex={-1} ref={heading}>
          {title}
        </h2>
        <p id="cloud-dialog-body" role="status">
          {body}
        </p>
        {error && (
          <p className="cloud-dialog-error" role="alert">
            {error}
          </p>
        )}
        <div className="cloud-dialog-actions">
          {actions.map((a) => (
            <button key={a.label} className={a.primary ? 'primary' : undefined} disabled={busy} onClick={a.onClick}>
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

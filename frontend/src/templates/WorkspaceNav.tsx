// TPL-1a 작업 공간 이동(명세 §2.1·§2.2, 시안 정할 것 1 후보 A, 화면계약_TPL_작업공간.md).
// 최근 항목·템플릿에서는 224px(1150px대 192px) 사이드바, 편집기에서는 44px 레일 + 캔버스 위 덮개(비모달 펼침, S-26).
// 이동·저장 확인은 App이 맡고 여기서는 누름만 전한다.
import React, { useEffect, useRef, useState } from 'react';
import { useOutside } from '../ProjectMenu';
import { Icon, Svg, type TabItem } from '../TopTabBar';

const MARK = {
  menu: <path d="M3 4.5h10M3 8h10M3 11.5h10" />,
  recent: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5v3.2l2 1.3" />
    </>
  ),
  edit: <path d="m3 13 .7-2.8 6.9-6.9 2.1 2.1-6.9 6.9z" />,
};
const MENU_ID = 'workspace-menu';

export function WorkspaceNav({
  view,
  projects,
  current,
  locked,
  query,
  searchRef,
  onQuery,
  onHome,
  onTemplates,
  onEditor,
  onProject,
}: {
  view: 'home' | 'templates' | 'editor';
  /** 상단 탭과 같은 열린 프로젝트 */
  projects: TabItem[];
  /** 편집기에 열린 프로젝트(탐색 화면이면 null) */
  current: string | null;
  /** 프로젝트 작업·저장 확인 중: 이동을 막는다 */
  locked: boolean;
  query: string;
  searchRef: React.RefObject<HTMLInputElement | null>;
  onQuery: (value: string) => void;
  onHome: (focusTitle: boolean) => void;
  onTemplates: () => void;
  onEditor: () => void;
  onProject: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null),
    closer = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  const shown = open && view === 'editor';
  function close(refocus = false) {
    setOpen(false);
    if (refocus) toggle.current?.focus();
  }
  useOutside(shown, [toggle, menu], () => close());
  useEffect(() => {
    if (shown) closer.current?.focus();
  }, [shown]);
  // 뒤로가기·탭 전환처럼 덮개 밖에서 화면이 바뀌어도 닫는다.
  useEffect(() => setOpen(false), [view, current]);
  /** 덮개에서 고르면 먼저 닫는다. 이동이 실패해 편집기에 남아도 초점이 사라지지 않게 펼치기 버튼에 둔다. */
  const go = (move: () => void) => () => {
    if (locked) return;
    if (shown) close(true);
    move();
  };
  function row(label: string, icon: React.ReactNode, on: boolean, move: () => void, off = false) {
    return (
      <button
        className="ws-item"
        aria-current={on ? 'page' : undefined}
        aria-disabled={((locked || off) && !on) || undefined}
        data-align-group="wsItem:left,width,height"
        onClick={on ? () => shown && close(true) : off ? undefined : go(move)}
      >
        <Svg>{icon}</Svg>
        <span>{label}</span>
      </button>
    );
  }
  const pages = (
    <>
      {row('최근 항목', MARK.recent, view === 'home', () => onHome(true))}
      {row('템플릿', Icon.grid, view === 'templates', onTemplates)}
    </>
  );
  const list = projects.length > 0 && (
    <ul className="ws-projects" aria-label="작업 중인 프로젝트">
      {projects.map((p) => (
        <li key={p.id}>
          <button
            className="ws-item"
            title={p.name}
            aria-current={p.id === current ? 'page' : undefined}
            aria-disabled={(locked && p.id !== current) || undefined}
            data-align-group="wsItem:left,width,height"
            onClick={p.id === current ? () => close(true) : go(() => onProject(p.id))}
          >
            <Svg>{p.cloud ? Icon.cloud : Icon.file}</Svg>
            <span data-layout-ignore="G3: 긴 프로젝트 이름 한 줄 말줄임(전체 이름은 title)">{p.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );

  if (view !== 'editor')
    return (
      <nav className="ws-nav" aria-label="작업 공간" data-canvas-keys="off">
        <label className="home-search ws-search">
          <Svg small>{Icon.search}</Svg>
          <input
            ref={searchRef}
            type="search"
            aria-label="프로젝트 검색"
            placeholder="프로젝트 검색"
            value={query}
            onChange={(ev) => onQuery(ev.target.value)}
            onKeyDown={(ev) => {
              // 템플릿에서는 Enter로 최근 항목의 결과를 연다. 초점은 검색칸에 남긴다.
              if (ev.key === 'Enter' && !ev.nativeEvent.isComposing && view === 'templates' && !locked) onHome(false);
            }}
          />
        </label>
        {pages}
        <hr className="ws-line" />
        {row('편집기', MARK.edit, false, onEditor, !projects.length && view === 'home')}
        {list || <p className="ws-hint">열린 프로젝트가 없어요</p>}
      </nav>
    );
  return (
    <nav
      className="ws-nav rail"
      aria-label="작업 공간"
      data-canvas-keys="off"
      onKeyDown={(ev) => {
        if (ev.key !== 'Escape' || !shown) return;
        ev.stopPropagation();
        close(true);
      }}
    >
      <button
        ref={toggle}
        className="tb-icon"
        aria-label="작업 공간 펼치기"
        title="작업 공간 펼치기"
        aria-expanded={shown}
        aria-controls={shown ? MENU_ID : undefined}
        data-align-group="wsRail:center-x,width,height"
        onClick={() => setOpen(!open)}
      >
        <Svg>{MARK.menu}</Svg>
      </button>
      {shown && (
        <div ref={menu} id={MENU_ID} className="ws-over" data-layout-ignore="G1: 레일 오른쪽 캔버스 위로 여는 덮개">
          <div className="ws-head">
            <strong>작업 공간</strong>
            <button ref={closer} className="tb-icon" aria-label="작업 공간 닫기" title="닫기" onClick={() => close(true)}>
              <Svg>{Icon.close}</Svg>
            </button>
          </div>
          {pages}
          <hr className="ws-line" />
          {list}
        </div>
      )}
      <button
        className="tb-icon"
        aria-label="템플릿"
        title="템플릿"
        aria-disabled={locked || undefined}
        data-align-group="wsRail:center-x,width,height"
        onClick={go(onTemplates)}
      >
        <Svg>{Icon.grid}</Svg>
      </button>
      <button
        className="tb-icon"
        aria-label="편집기"
        title="편집기"
        aria-current="page"
        data-align-group="wsRail:center-x,width,height"
        onClick={() => close()}
      >
        <Svg>{MARK.edit}</Svg>
      </button>
    </nav>
  );
}

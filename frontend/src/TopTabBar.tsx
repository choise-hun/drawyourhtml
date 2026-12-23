// F6-1 최상단 탭 바(명세 §3.2, D1·D2·D11): `Home` + 열린 프로젝트 탭 + `+` + 우측 전역 상태.
// 탭은 APG 탭(S-08) 수동 활성화: ←/→/Home/End는 초점만, Enter/Space가 연다. 닫기 버튼은 탭 버튼의 형제(탭 순서 밖,
// Delete 키로도 닫는다). 탭 폭은 균등 축소(96~180px), 비활성 탭 ×는 올림·초점 때만 보인다(CSS).
import React from 'react';

export const Icon = {
  home: <path d="M2.5 7.5 8 3l5.5 4.5V13H9.5v-3h-3v3h-4z" />,
  plus: <path d="M8 3v10M3 8h10" />,
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  file: <path d="M4 2h5l3 3v9H4z" />,
  cloud: <path d="M4.5 12h7a2.5 2.5 0 0 0 .3-5A4 4 0 0 0 4 7.6 2.2 2.2 0 0 0 4.5 12z" />,
  down: <path d="m4 6 4 4 4-4" />,
  panel: (
    <>
      <rect x="2.5" y="3" width="11" height="10" rx="1" />
      <path d="M6.5 3v10" />
    </>
  ),
  kebab: <path d="M4 8h.01M8 8h.01M12 8h.01" strokeWidth="2.2" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4" />
      <path d="m10 10 3 3" />
    </>
  ),
  grid: <path d="M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z" />,
  list: <path d="M3 4h10M3 8h10M3 12h10" />,
  copy: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1" />
      <path d="M10.5 3h-8v8" />
    </>
  ),
  save: <path d="M8 2.5v8M5 7.5l3 3 3-3M3 13.5h10" />,
};
export function Svg({ children, small }: { children: React.ReactNode; small?: boolean }) {
  return (
    <svg className={small ? 'ico sm' : 'ico'} viewBox="0 0 16 16" aria-hidden="true">
      {children}
    </svg>
  );
}

export type TabItem = { id: string; name: string; cloud: boolean };
export const tabId = (id: string) => 'project-tab-' + id;
export const PANEL_ID = 'project-panel';

export function TopTabBar({
  tabs,
  selected,
  home,
  locked,
  onHome,
  onSelect,
  onClose,
  onNew,
  children,
}: {
  tabs: TabItem[];
  /** 편집기에 열린 탭(Home이면 null) */
  selected: string | null;
  home: boolean;
  /** 프로젝트 작업·프레임 전환 중: 탭 전환·Home·새 프로젝트를 막는다 */
  locked: boolean;
  onHome: () => void;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
  /** 우측 전역 슬롯(경고·저장 표찰·확대율·계정) */
  children: React.ReactNode;
}) {
  // 선택된 탭이 없으면(Home) 첫 탭이 탭 순서에 들어간다.
  const focusable = selected && tabs.some((t) => t.id === selected) ? selected : tabs[0]?.id;
  const focusTab = (i: number) => document.getElementById(tabId(tabs[i].id))?.focus();
  return (
    <header className="tabbar" data-canvas-keys="off">
      <button
        className="tb-icon"
        aria-label="홈"
        title="홈"
        aria-current={home ? 'page' : undefined}
        aria-disabled={(locked && !home) || undefined}
        data-align-group="tbRow:center-y@1150"
        onClick={() => !locked && !home && onHome()}
      >
        <Svg>{Icon.home}</Svg>
      </button>
      {tabs.length > 0 && (
        <div className="tabstrip" role="tablist" aria-label="열린 프로젝트">
          {tabs.map((t, i) => {
            const on = t.id === selected;
            return (
              <div
                key={t.id}
                className={on ? 'ptab on' : 'ptab'}
                role="presentation"
                data-align-group="tabCell:top,height,width"
              >
                <button
                  role="tab"
                  id={tabId(t.id)}
                  className="ptab-name"
                  aria-selected={on}
                  aria-controls={PANEL_ID}
                  aria-disabled={(locked && !on) || undefined}
                  tabIndex={t.id === focusable ? 0 : -1}
                  title={t.name}
                  data-align-group="tbRow:center-y@1150"
                  data-layout-ignore="G3: 균등 축소 탭의 긴 이름 말줄임(전체 이름은 title)"
                  onClick={() => !locked && !on && onSelect(t.id)}
                  onKeyDown={(ev) => {
                    const to =
                      ev.key === 'ArrowRight'
                        ? (i + 1) % tabs.length
                        : ev.key === 'ArrowLeft'
                          ? (i - 1 + tabs.length) % tabs.length
                          : ev.key === 'Home'
                            ? 0
                            : ev.key === 'End'
                              ? tabs.length - 1
                              : -1;
                    if (to >= 0) {
                      // 캔버스 단축키로 새지 않게 막는다. 초점만 옮기고 활성화는 Enter/Space.
                      ev.preventDefault();
                      focusTab(to);
                    } else if (ev.key === 'Delete' && !locked) {
                      ev.preventDefault();
                      onClose(t.id);
                    }
                  }}
                >
                  <Svg small>{t.cloud ? Icon.cloud : Icon.file}</Svg>
                  <span className="ptab-text">{t.name}</span>
                </button>
                <button
                  className="ptab-close"
                  tabIndex={-1}
                  aria-label={t.name + ' 탭 닫기'}
                  title="탭 닫기"
                  aria-disabled={locked || undefined}
                  onClick={() => !locked && onClose(t.id)}
                >
                  <Svg small>{Icon.close}</Svg>
                </button>
              </div>
            );
          })}
        </div>
      )}
      <button
        className="tb-icon"
        aria-label="새 프로젝트"
        title="새 프로젝트"
        disabled={locked}
        data-align-group="tbRow:center-y@1150"
        onClick={onNew}
      >
        <Svg>{Icon.plus}</Svg>
      </button>
      <div className="tb-right">{children}</div>
    </header>
  );
}

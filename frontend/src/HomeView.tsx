// F6-1 Home 프로젝트 허브(명세 §3.4·§3.5, D4·D5, 시안 Home 그리드/리스트·카드 메뉴·원격 열기 중/실패·R1 실패·빈 결과).
// 목록은 세션의 `listing`(현재 계정의 보이는 설치 프로젝트 + 원격 전용)으로 만든다. 열기·이름·삭제·올리기는 App이 처리한다.
import React, { useRef, useState } from 'react';
import { Menu, type MenuEntry } from './ProjectMenu';
import { Icon, Svg } from './TopTabBar';
import type { Listing } from './store/session';

export type HomeItem = {
  id: string;
  name: string;
  kind: Listing['kind'];
  createdAt: number;
  updatedAt: number;
  /** 앱이 만든 PNG data URL만(그 밖의 값은 자리 표시) */
  thumb?: string;
  share?: boolean;
  readOnly?: boolean;
  canDelete?: boolean;
  initials?: string[];
  memberCount?: number;
};
type Scope = 'all' | 'cloud' | 'device';
type Sort = 'updated' | 'name' | 'created';
type Mode = 'grid' | 'list';

const PNG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const WHERE: Record<Listing['kind'], string> = {
  device: '이 기기',
  cloud: '클라우드',
  remote: '다른 기기',
  blocked: '클라우드 · 열 수 없음',
};
const BLOCKED_TEXT = '이 기기의 다른 프로젝트와 겹쳐 열 수 없어요';

/** 상대 수정 시각(계기판 목소리). 7일이 넘으면 날짜. */
function ago(ms: number, now: number) {
  if (!Number.isFinite(ms)) return '';
  const min = Math.floor((now - ms) / 60000);
  if (min < 1) return '방금 전';
  if (min < 60) return min + '분 전';
  const h = Math.floor(min / 60);
  if (h < 24) return h + '시간 전';
  const d = Math.floor(h / 24);
  if (d === 1) return '어제';
  if (d < 7) return d + '일 전';
  return new Date(ms).toLocaleDateString('ko-KR');
}

export function HomeView({
  items,
  signedIn,
  listFailed,
  opening,
  failed,
  locked,
  canDelete,
  uploading,
  onNew,
  onOpen,
  onRename,
  onUpload,
  onDelete,
  onRetryList,
  onShare,
}: {
  items: HomeItem[];
  signedIn: boolean;
  /** R1 목록 실패(원격 전용 항목만 빠지고 설치된 항목은 그대로) */
  listFailed: boolean;
  /** 받는 중인 원격 항목 */
  opening: string | null;
  failed: { id: string; error: string } | null;
  /** 프로젝트 작업 중: 열기·이름·삭제·만들기를 막는다(원격 받기 중에는 다른 대상 선택·Esc 취소 가능) */
  locked: boolean;
  canDelete: boolean;
  uploading: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, returnTo: HTMLElement | null) => void;
  onUpload: (id: string) => void;
  onDelete: (id: string) => void;
  onRetryList: () => void;
  onShare: (id: string, trigger: HTMLElement | null) => void;
}) {
  const [query, setQuery] = useState(''),
    [scope, setScope] = useState<Scope>('all'),
    [sort, setSort] = useState<Sort>('updated'),
    [mode, setMode] = useState<Mode>('grid');
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; returnTo: HTMLElement | null } | null>(null);
  const search = useRef<HTMLInputElement>(null);
  // 렌더 때 정규화: 로그아웃하면 범위 필터가 사라지므로 '모든 프로젝트'로 본다.
  const shownScope: Scope = signedIn ? scope : 'all';
  const q = query.trim().toLowerCase();
  const shown = items
    .filter((it) => !q || it.name.toLowerCase().includes(q))
    .filter((it) =>
      shownScope === 'all' ? true : shownScope === 'device' ? it.kind === 'device' : it.kind !== 'device'
    )
    .sort((a, b) => {
      const d =
        sort === 'name'
          ? a.name.localeCompare(b.name, 'ko')
          : sort === 'created'
            ? b.createdAt - a.createdAt
            : b.updatedAt - a.updatedAt;
      return d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    });
  const now = Date.now();
  const target = menu && items.find((it) => it.id === menu.id);

  function entries(it: HomeItem): MenuEntry[] {
    const open: MenuEntry = {
      type: 'item', label: '열기', disabled: it.kind === 'blocked' || locked, onSelect: () => onOpen(it.id),
    };
    const share: MenuEntry[] = it.share ? [{
      type: 'item', label: '공유…', onSelect: () => onShare(it.id, menu?.returnTo ?? null),
    }] : [];
    if (it.kind === 'remote' || it.kind === 'blocked' || it.readOnly) return [open, ...share];
    return [
      open, ...share,
      {
        type: 'item',
        label: '이름 수정',
        disabled: locked,
        onSelect: () => onRename(it.id, menu?.returnTo ?? null),
      },
      ...(signedIn && it.kind === 'device'
        ? [
            {
              type: 'item' as const,
              label: uploading ? '올리는 중…' : '클라우드에 올리기',
              disabled: locked || uploading,
              onSelect: () => onUpload(it.id),
            },
          ]
        : []),
      { type: 'separator' },
      {
        type: 'item',
        label: '삭제',
        disabled: locked || !canDelete || it.canDelete === false,
        title: canDelete ? undefined : '마지막 프로젝트는 삭제할 수 없어요',
        onSelect: () => onDelete(it.id),
      },
    ];
  }

  function card(it: HomeItem) {
    const busy = opening === it.id,
      fail = failed?.id === it.id ? failed.error : null;
    const where = WHERE[it.kind],
      when = it.kind === 'blocked' ? '' : ago(it.updatedAt, now);
    const thumb =
      it.thumb && PNG.test(it.thumb) ? (
        <img src={it.thumb} alt="" />
      ) : (
        <span className="home-thumb-none">
          {it.kind === 'device' || it.kind === 'cloud' ? '' : <Svg small>{Icon.cloud}</Svg>}
          {mode === 'grid' ? '미리보기 없음' : ''}
        </span>
      );
    return (
      <li
        key={it.id}
        className="home-card"
        data-align-group={mode === 'grid' ? 'cardRow:top' : undefined}
        onContextMenu={(ev) => {
          ev.preventDefault();
          const open = ev.currentTarget.querySelector<HTMLElement>('.home-open');
          setMenu({ id: it.id, x: ev.clientX, y: ev.clientY, returnTo: open });
        }}
      >
        <div className="home-main">
        <button
          className="home-open"
          title={it.kind === 'blocked' ? BLOCKED_TEXT : it.name}
          aria-disabled={it.kind === 'blocked' || (locked && !busy) || undefined}
          aria-describedby={'home-meta-' + it.id}
          onClick={() => it.kind !== 'blocked' && !locked && onOpen(it.id)}
        >
          <span className="home-thumb" data-align-group={mode === 'grid' ? 'thumbRow:height' : undefined}>
            {thumb}
          </span>
          <span className="home-text">
            <span className="home-name" data-layout-ignore="G3: 카드 이름 한 줄 말줄임(전체 이름은 title)">
              {it.name}
            </span>
            {mode === 'grid' ? (
              <span className="home-meta" id={'home-meta-' + it.id}>
                {where}
                {when && ' · ' + when}
              </span>
            ) : (
              <>
                <span className="home-meta col" id={'home-meta-' + it.id}>
                  {where}
                </span>
                <span className="home-meta col">{when}</span>
              </>
            )}
          </span>
        </button>
        <button
          className="home-kebab"
          aria-label={it.name + ' 메뉴'}
          aria-haspopup="menu"
          aria-expanded={menu?.id === it.id}
          onClick={(ev) => {
            const r = ev.currentTarget.getBoundingClientRect();
            setMenu(menu?.id === it.id ? null : { id: it.id, x: r.left, y: r.bottom + 4, returnTo: ev.currentTarget });
          }}
        >
          <Svg>{Icon.kebab}</Svg>
        </button>
        </div>
        {!!it.initials?.length && <div className="home-share-initials" aria-label={it.memberCount + '명과 공유'}>
          {it.initials.map((initial, index) => <span key={index}>{initial}</span>)}
          {(it.memberCount ?? 0) > it.initials.length && <span>+{it.memberCount! - it.initials.length}</span>}
        </div>}
        {busy && (
          <div className="home-state" role="status">
            <span>
              내려받는 중… <span className="home-key">ESC 취소</span>
            </span>
            <span className="home-bar" aria-hidden="true">
              <i />
            </span>
          </div>
        )}
        {fail !== null && !busy && (
          <div className="home-state err" role="alert">
            <span>{fail || '열지 못했어요. 네트워크 연결을 확인한 뒤 다시 시도해 주세요.'}</span>
            <button disabled={locked} onClick={() => onOpen(it.id)}>
              다시 시도
            </button>
          </div>
        )}
      </li>
    );
  }

  return (
    <section className="home" aria-labelledby="home-title" data-canvas-keys="off">
      <div className="home-head">
        <h1 id="home-title" data-align-group="homeHead:center-y@1150;homeLeft:left">
          프로젝트
        </h1>
        <button className="primary main" disabled={locked} data-align-group="homeHead:center-y@1150" onClick={onNew}>
          <Svg>{Icon.plus}</Svg>새 프로젝트
        </button>
      </div>
      <div className="home-tool">
        <label className="home-search" data-align-group="homeTool:center-y@1150;homeLeft:left">
          <Svg small>{Icon.search}</Svg>
          <input
            ref={search}
            type="search"
            aria-label="프로젝트 검색"
            placeholder="프로젝트 검색"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
          />
        </label>
        {signedIn && (
          <div className="pill-seg" role="group" aria-label="범위" data-align-group="homeTool:center-y@1150">
            {(
              [
                ['all', '모든 프로젝트'],
                ['cloud', '클라우드'],
                ['device', '이 기기'],
              ] as const
            ).map(([v, label]) => (
              <button key={v} aria-pressed={shownScope === v} onClick={() => setScope(v)}>
                {label}
              </button>
            ))}
          </div>
        )}
        <select
          className="home-sort"
          aria-label="정렬"
          value={sort}
          data-align-group="homeTool:center-y@1150"
          onChange={(ev) => setSort(ev.target.value as Sort)}
        >
          <option value="updated">마지막으로 수정됨</option>
          <option value="name">이름순</option>
          <option value="created">생성순</option>
        </select>
        <div className="pill-seg views-seg" role="group" aria-label="보기" data-align-group="homeTool:center-y@1150">
          <button aria-label="그리드" aria-pressed={mode === 'grid'} onClick={() => setMode('grid')}>
            <Svg small>{Icon.grid}</Svg>
          </button>
          <button aria-label="리스트" aria-pressed={mode === 'list'} onClick={() => setMode('list')}>
            <Svg small>{Icon.list}</Svg>
          </button>
        </div>
      </div>
      {signedIn && listFailed && (
        <div className="home-banner" role="alert">
          <span>클라우드 목록을 새로 불러오지 못했어요. 이 기기에 있는 프로젝트만 보여요.</span>
          <button onClick={onRetryList}>다시 시도</button>
        </div>
      )}
      {shown.length === 0 ? (
        <div className="home-empty">
          <p>일치하는 프로젝트가 없어요</p>
          <button
            onClick={() => {
              setQuery('');
              setScope('all');
              search.current?.focus();
            }}
          >
            검색 초기화
          </button>
        </div>
      ) : (
        <ul className={mode === 'grid' ? 'home-grid' : 'home-grid list'} aria-label="프로젝트 목록">
          {shown.map(card)}
        </ul>
      )}
      {menu && target && (
        <Menu
          label="프로젝트 카드 메뉴"
          entries={entries(target)}
          x={menu.x}
          y={menu.y}
          onClose={(refocus) => {
            const back = menu.returnTo;
            setMenu(null);
            if (refocus) back?.focus();
          }}
        />
      )}
    </section>
  );
}

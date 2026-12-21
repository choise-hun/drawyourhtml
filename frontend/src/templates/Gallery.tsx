// TPL-1b 템플릿 탐색·상세(명세 §2, 시안 정할 것 2 후보 A, 화면계약_TPL_템플릿_탐색.md).
// 상세는 본문 전환이다. 분류·검색·필터·정렬·스크롤·초점은 탭 메모리에만 두고, 브라우저 기록에는 항목 ID만 남긴다.
// 후보 체크와 선택함은 TPL-2a(selection.ts·SelectionPanel.tsx). 선택은 GalleryMemory.selection에 계정별로 둔다.
import React, { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useOutside } from '../ProjectMenu';
import { Icon, Svg } from '../TopTabBar';
import {
  EDIT_LABEL, KIND_LABEL, STATE_LABEL, filterCatalog, loadCatalog, refKey, thumbUrl,
  type Catalog, type Editable, type Item, type Kind, type Query, type SortKey,
} from './catalog';
import { ChoiceDialog } from './ChoiceDialog';
import { newBriefMemory, type BriefMemory } from './brief';
import type { Combo } from './compose';
import { ExportPanel } from './ExportPanel';
import { RulesPanel } from './RulesPanel';
import { newRuleSet, type RuleSet } from './rules';
import { SelectionPanel } from './SelectionPanel';
import { useKit } from './useKit';
import { copyTheme, withUserThemes, type UserTheme } from './userThemes';
import {
  chooseTheme, dropPick, emptySelection, resolveSelection, togglePick,
  type Change, type Resolved, type Selection,
} from './selection';

/** 상세를 열 때만 정제 도구와 함께 읽는다 */
const SourcePreview = lazy(() => import('./SourcePreview').then((m) => ({ default: m.SourcePreview })));

/** 읽기가 이보다 길면 중단하고 다시 읽게 한다(S-10) */
const LOAD_LIMIT = 10000;

/** 조립 화면 안의 세 화면 */
const DESKS = [['design', '디자인 조립', '선택함'], ['rules', 'AI 규칙', 'AI 규칙'], ['export', '통합 내보내기', '통합 내보내기']] as const;
type Desk = (typeof DESKS)[number][0];
type View = Query & { detail: string | null; /** 조립 화면(선택함) */ bag: boolean; /** 조립 화면 안에서 보는 화면 */ desk: Desk; scroll: number; focus: string | null };
type Entry = { prev: string | null; next: string | null; view: View; detached?: boolean };
/** 계정 하나의 탐색 기록. App이 계정이 바뀔 때 새로 만든다. */
export type GalleryMemory = {
  entries: Map<string, Entry>; last: string | null; catalog: Catalog | null;
  /** 선택함·테마. 계정이 바뀌어 메모리를 새로 만들면 함께 버려진다(명세 §3.2-4) */
  selection: Selection;
  /** AI 요청 입력·복사본·통과한 조합(TPL-2b). 선택과 같은 수명이다 */
  brief: BriefMemory;
  /** AI 규칙에서 고른 값(TPL-3a). 선택과 같은 수명이다 */
  rules: RuleSet;
  /** 내 테마(TPL-3c). 고칠 때마다 새 배열로 바꾼다 */
  themes: UserTheme[];
};

export const newGalleryMemory = (): GalleryMemory => ({ entries: new Map(), last: null, catalog: null, selection: emptySelection(), brief: newBriefMemory(), rules: newRuleSet(), themes: [] });

const FIRST: View = {
  text: '', category: null, kinds: [], widths: [], states: [], editable: [], sort: 'rank',
  detail: null, bag: false, desk: 'design', scroll: 0, focus: null,
};
const NO_FILTER = { kinds: [], widths: [], states: [], editable: [] };

const newId = () => 'tpl-' + Math.random().toString(36).slice(2, 10);
const stampOf = (): unknown => window.history.state?.dyhTpl;
const stamped = (id: string) => ({ ...window.history.state, dyhPage: 'templates', dyhTpl: id });

/** 지금 브라우저 기록의 항목을 찾고, 없으면 마지막 모습으로 새로 시작한다. 두 번 불러도 같은 항목이다. */
function enter(memory: GalleryMemory) {
  const at = stampOf();
  if (typeof at === 'string' && memory.entries.has(at)) {
    memory.entries.get(at)!.detached = false;
    return at;
  }
  const id = newId();
  const view = (memory.last ? memory.entries.get(memory.last)?.view : undefined) ?? FIRST;
  memory.entries.set(id, { prev: null, next: null, view });
  window.history.replaceState(stamped(id), '');
  return id;
}

/** 브라우저 기록 슬롯이 템플릿 외 화면으로 덮어씌워지면 앞뒤 화살표에서 이 슬롯을 비운다. */
export function detachGalleryEntry(memory: GalleryMemory, id: unknown) {
  if (typeof id !== 'string') return;
  const entry = memory.entries.get(id);
  if (entry) entry.detached = true;
}

const SLOT_LABEL: Record<string, string> = { list: '목록', search: '검색' };

const ARROW = {
  back: <path d="M10 3 5 8l5 5" />,
  next: <path d="m6 3 5 5-5 5" />,
};

function Thumb({ item }: { item: Item }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="tpl-thumb">
      {item.thumbnailKey && !failed ? (
        <img src={thumbUrl(item.thumbnailKey)} alt="" onError={() => setFailed(true)} />
      ) : (
        <span>{item.kind === 'pattern' ? '설명 전용' : '미리보기 없음'}</span>
      )}
    </span>
  );
}

const meta = (i: Item) =>
  [i.author, KIND_LABEL[i.kind], i.widths?.join('·'), i.states && i.states.length + '상태'].filter(Boolean).join(' · ');

/** combo가 있으면 응답이 통과한 조합으로 조립한 화면을 가져온다(TPL-2c) */
export type ImportRequest = (item: Item, width: number, trigger: HTMLElement, combo?: Combo) => void;

type PickState = 'none' | 'picked' | 'needed';

function Detail({ item, all, headRef, onImport, pick, onPick }: {
  item: Item; all: Item[]; headRef: React.RefObject<HTMLHeadingElement | null>; onImport: ImportRequest;
  pick: PickState; onPick: () => void;
}) {
  // 설명 전용(동작)은 원본이 없어 미리보기·가져오기를 두지 않는다
  const framed = item.kind === 'screen' || item.kind === 'part';
  const [width, setWidth] = useState(item.widths?.[0] ?? 0);
  const [ready, setReady] = useState(false);
  const needs = item.requires.map((r) => all.find((i) => i.id === r.id)?.title).filter(Boolean);
  const titleOf = (r: { id: string }) => all.find((i) => i.id === r.id)?.title ?? r.id;
  const pattern = item.kind === 'pattern';
  const rows: [string, string | undefined][] = [
    ['제작자', item.author],
    ['사용 조건', item.license],
    ['종류', KIND_LABEL[item.kind]],
    ['분류', item.category],
    ['지원 폭', item.widths?.map((w) => w + 'px').join(', ')],
    ['상태', item.states?.map((s) => STATE_LABEL[s]).join(', ')],
    ['태그', item.tags.join(', ')],
    ['함께 필요', needs.join(', ')],
    ['테마', item.presetRefs?.map(titleOf).join(', ')],
    ['기본 테마', item.defaultPreset ? titleOf(item.defaultPreset) : undefined],
    ['슬롯', item.slots?.map((s) => (SLOT_LABEL[s.type] ?? s.type) + (s.required ? '(필수)' : '')).join(', ')],
    ['적용 대상', item.appliesTo?.map((t) => SLOT_LABEL[t] ?? t).join(', ')],
    ['언제', item.trigger],
    ['동작', item.behavior],
    ['상태 규칙', item.stateRules],
    ['접근성', item.accessibility],
  ];
  return (
    <article className="tpl-detail" data-layout-ignore="G1: 본문 세로 스크롤 아래로 이어지는 상세">
      <div className="tpl-detail-head">
        <h2 ref={headRef} tabIndex={-1} data-align-group="tpl-detail-head:center-y">{item.title}</h2>
        <button className="tpl-pick-toggle" aria-pressed={pick !== 'none'} aria-disabled={pick === 'needed'}
          data-align-group="tpl-detail-head:center-y" onClick={onPick}
          title={pick === 'needed' ? '다른 후보에 함께 필요해서 담겨 있어요' : undefined}>
          {pick === 'none' ? (pattern ? '조합에 추가' : '후보에 담기') : pick === 'needed' ? '✓ 함께 필요함' : pattern ? '✓ 조합에 추가됨' : '✓ 후보에 담음'}
        </button>
        {framed && (
          <button className="tpl-import" disabled={!ready} data-align-group="tpl-detail-head:center-y"
            onClick={(ev) => onImport(item, width, ev.currentTarget)}>
            {item.kind === 'part' ? '파츠로 추가' : '편집기로 가져오기'}
          </button>
        )}
      </div>
      <p>{item.summary}</p>
      {framed && (
        <Suspense fallback={<div className="tpl-preview" aria-busy="true"><p role="status">불러오는 중…</p></div>}>
          <SourcePreview item={item} width={width} onWidth={setWidth} onReady={setReady} />
        </Suspense>
      )}
      <dl>
        {rows.map(([name, value]) => value && (
          <React.Fragment key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </React.Fragment>
        ))}
      </dl>
    </article>
  );
}

export function Gallery({ memory, onHome, onImport }: {
  memory: GalleryMemory; onHome: () => void; onImport: ImportRequest;
}) {
  const [id, setId] = useState(() => enter(memory));
  const [, setTick] = useState(0);
  const entry = memory.entries.get(id)!;
  const view = entry.view;
  const [catalog, setCatalog] = useState(memory.catalog);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [panel, setPanel] = useState(false);
  /** AI 요청 창. 열 때 누른 버튼을 담아 두었다가 닫으면 초점을 돌려준다 */
  const [ask, setAsk] = useState<{ from: HTMLElement | null } | null>(null);
  /** 선택이 바뀌었을 때 스크린 리더에게 읽어 줄 문장(aria-live) */
  const [note, setNote] = useState('');
  const box = useRef<HTMLElement>(null),
    heading = useRef<HTMLHeadingElement>(null),
    results = useRef<HTMLParagraphElement>(null),
    filterTrigger = useRef<HTMLButtonElement>(null),
    filterPanel = useRef<HTMLDivElement>(null),
    cardRefs = useRef(new Map<string, HTMLButtonElement>()),
    moved = useRef(false);

  useEffect(() => {
    if (catalog) return;
    let live = true;
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), LOAD_LIMIT);
    setFailed(false);
    loadCatalog(stop.signal)
      .then((next) => {
        if (!live) return;
        // 일부가 빠진 목록은 남겨 두지 않아, 다시 들어오면 새로 읽는다
        memory.catalog = next.dropped ? null : next;
        setCatalog(next);
      })
      .catch(() => live && setFailed(true))
      .finally(() => clearTimeout(timer));
    return () => {
      live = false;
      clearTimeout(timer);
      stop.abort();
    };
  }, [attempt, catalog, memory]);

  useEffect(() => {
    const pop = () => {
      if (window.history.state?.dyhPage !== 'templates') return;
      moved.current = true;
      setPanel(false);
      setAsk(null);
      setId(enter(memory));
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, [memory]);

  useOutside(panel, [filterTrigger, filterPanel], () => setPanel(false));

  /** 내 테마를 더한 목록. 테마를 고치면 미리보기가 다시 만들어지도록 그때만 새로 만든다 */
  const all = useMemo(() => withUserThemes(catalog?.items ?? [], memory.themes), [catalog, memory.themes]);
  const detail = view.detail ? all.find((i) => i.id === view.detail) : undefined;
  const shown = filterCatalog(all, view);
  const total = filterCatalog(all, FIRST).length;
  const inDetail = !!detail;
  const inDesk = !detail && view.bag;
  const inBag = inDesk && view.desk === 'design';
  const selection = memory.selection;
  const resolved: Resolved = resolveSelection(selection, all);
  // 원본은 선택함을 열었을 때만 읽는다(카드는 메타와 축소 그림만, 명세 §3.1)
  const source = useKit(inBag ? [...resolved.picked, ...resolved.needed.map((n) => n.item)] : []);
  const neededKeys = new Set(resolved.needed.map((n) => refKey(n.item)));
  const pickOf = (i: Item): PickState =>
    selection.picks.some((r) => r.id === i.id && r.version === i.version) ? 'picked' : neededKeys.has(refKey(i)) ? 'needed' : 'none';
  const commit = (change: Change) => {
    memory.selection = change.sel;
    if (change.note) setNote(change.note);
    setTick((n) => n + 1);
  };

  // 항목이 바뀌면 그때의 스크롤과 초점을 돌려놓는다. 목록을 다 읽기 전에는 기다린다.
  useLayoutEffect(() => {
    memory.last = id;
    if (!catalog) return;
    if (box.current) box.current.scrollTop = view.scroll;
    if (!moved.current) return;
    moved.current = false;
    if (inDetail || inDesk) heading.current?.focus({ preventScroll: true });
    else if (view.focus) (cardRefs.current.get(view.focus) ?? results.current)?.focus({ preventScroll: true });
  }, [id, catalog]);

  /** 지금 항목만 고친다(검색·필터·정렬·스크롤) */
  function update(patch: Partial<View>) {
    entry.view = { ...entry.view, ...patch };
    setTick((n) => n + 1);
  }
  /** 새 기록을 쌓는다(상세·분류·경로) */
  function push(patch: Partial<View>) {
    const next = newId();
    memory.entries.set(next, { prev: id, next: null, view: { ...entry.view, ...patch } });
    entry.next = next;
    window.history.pushState(stamped(next), '');
    moved.current = true;
    setPanel(false);
    setId(next);
  }
  const chooseCategory = (category: string | null) => {
    if (inDetail || inDesk || view.category !== category) push({ category, detail: null, bag: false, scroll: 0, focus: null });
  };
  /** 경로의 분류: 바로 앞이 그 목록이면 뒤로 가고, 아니면 같은 조건의 목록을 쌓는다 */
  const toList = (category: string | null) => {
    const prev = entry.prev ? memory.entries.get(entry.prev)?.view : null;
    if ((inDetail || inDesk) && prev && !prev.detail && !prev.bag && prev.category === category) window.history.back();
    else chooseCategory(category);
  };
  const openItem = (item: Item) => {
    update({ focus: item.id, scroll: box.current?.scrollTop ?? entry.view.scroll });
    push({ detail: item.id, bag: false, scroll: 0 });
  };
  /** 조립 화면(디자인 조립 = 선택함, AI 규칙, 통합 내보내기). 이미 열려 있으면 그대로 둔다 */
  const openDesk = (desk: Desk) => {
    if (inDesk && view.desk === desk) return;
    update({ scroll: box.current?.scrollTop ?? entry.view.scroll });
    push({ bag: true, desk, detail: null, scroll: 0, focus: null });
  };
  /** 지금 목록에 내 테마를 더한 결과. 내 테마를 바꾼 직후의 선택 계산에 쓴다 */
  const listed = (themes: UserTheme[]) => withUserThemes(catalog?.items ?? [], themes);
  const copyOwnTheme = () => {
    const copy = resolved.theme && copyTheme(resolved.theme, memory.themes, memory.rules.custom.map((r) => r.id));
    if (!copy) return null;
    memory.themes = [...memory.themes, copy];
    const items = listed(memory.themes);
    commit(chooseTheme(selection, items.find((i) => i.id === copy.id)!, items));
    return copy.id;
  };
  /** 고른 내 테마의 값이 바뀌면 rev를 올려 그 전의 요청·응답을 버린다 */
  const editOwnTheme = (theme: UserTheme) => {
    memory.themes = memory.themes.map((t) => (t.id === theme.id ? theme : t));
    commit({ sel: { ...selection, rev: selection.rev + 1 }, note: '' });
  };
  const deleteOwnTheme = (id: string) => {
    const gone = memory.themes.find((t) => t.id === id);
    if (!gone) return;
    memory.themes = memory.themes.filter((t) => t.id !== id);
    commit({ sel: { ...selection, theme: { ...gone.base }, rev: selection.rev + 1 }, note: `${gone.title} 테마를 지웠어요` });
  };
  const reload = () => {
    memory.catalog = null;
    setCatalog(null);
    setFailed(false);
    setAttempt((n) => n + 1);
  };

  const categories = [...new Set(filterCatalog(all, FIRST).map((i) => i.category))];
  const filterCount = view.kinds.length + view.widths.length + view.states.length + view.editable.length;
  const group = <T extends string | number>(
    name: string, values: T[], label: (v: T) => string, chosen: T[], set: (next: T[]) => void,
  ) => (
    <fieldset>
      <legend>{name}</legend>
      {values.map((v) => (
        <label key={v}>
          <input
            type="checkbox"
            checked={chosen.includes(v)}
            onChange={() => set(chosen.includes(v) ? chosen.filter((x) => x !== v) : [...chosen, v])}
          />
          {label(v)}
        </label>
      ))}
    </fieldset>
  );

  return (
    <section
      ref={box}
      className="templates"
      aria-labelledby="templates-title"
      aria-busy={!catalog && !failed}
      data-canvas-keys="off"
      onScroll={(ev) => {
        if (catalog) entry.view = { ...entry.view, scroll: ev.currentTarget.scrollTop };
      }}
    >
      <div className="tpl-bar">
        <nav className="tpl-path" aria-label="템플릿 경로">
          <button className="tpl-arrow" aria-label="이전" title="이전"
            disabled={!entry.prev || !!memory.entries.get(entry.prev)?.detached}
            data-align-group="tpl-path:center-y" onClick={() => window.history.back()}>
            <Svg>{ARROW.back}</Svg>
          </button>
          <button className="tpl-arrow" aria-label="다음" title="다음"
            disabled={!entry.next || !!memory.entries.get(entry.next)?.detached}
            data-align-group="tpl-path:center-y" onClick={() => window.history.forward()}>
            <Svg>{ARROW.next}</Svg>
          </button>
          <ol data-align-group="tpl-path:center-y">
            <li>템플릿</li>
            <li>
              <button aria-current={!detail && !inDesk && !view.category ? 'page' : undefined} onClick={() => toList(null)}>
                전체
              </button>
            </li>
            {inDesk && <li aria-current="page"><span>{DESKS.find(([desk]) => desk === view.desk)![2]}</span></li>}
            {!inDesk && (detail?.category ?? view.category) && (
              <li>
                <button aria-current={!detail ? 'page' : undefined} onClick={() => toList(detail?.category ?? view.category)}>
                  {detail?.category ?? view.category}
                </button>
              </li>
            )}
            {detail && (
              <li aria-current="page">
                <span title={detail.title} data-layout-ignore="G3: 긴 템플릿 이름 한 줄 말줄임(전체 이름은 title)">
                  {detail.title}
                </span>
              </li>
            )}
          </ol>
        </nav>
        <div className="tpl-bar-end">
        <div role="search">
          <label className="home-search" data-align-group="tpl-path:center-y">
            <Svg small>{Icon.search}</Svg>
            <input type="search" aria-label="템플릿 검색" placeholder="템플릿 검색" value={view.text}
              onChange={(ev) => {
                if (inDetail || inDesk) push({ text: ev.target.value, detail: null, bag: false, scroll: 0, focus: null });
                else update({ text: ev.target.value });
                moved.current = false;
              }} />
          </label>
        </div>
          <button className="tpl-bag-chip" aria-current={inBag ? 'page' : undefined} data-align-group="tpl-path:center-y"
            aria-label={'선택함 ' + selection.picks.length + '개'} onClick={() => openDesk('design')}>
            선택함 <b>{selection.picks.length}</b>
          </button>
        </div>
      </div>
      <h1 id="templates-title" tabIndex={-1}>템플릿</h1>
      <p className="tpl-sr" aria-live="polite" aria-atomic="true">{note}</p>
      {catalog && inDesk && (
        <nav className="asm-tabs" aria-label="조립">
          {DESKS.map(([desk, label]) => (
            <button key={desk} aria-current={view.desk === desk ? 'page' : undefined} data-align-group="asm-tabs:center-y,height"
              onClick={() => openDesk(desk)}>
              {label}
            </button>
          ))}
        </nav>
      )}

      {failed ? (
        <div className="home-empty" role="alert">
          <p>템플릿을 열 수 없어요</p>
          <button onClick={reload}>다시 읽기</button>
        </div>
      ) : !catalog ? (
        <>
          <p className="tpl-count" role="status">불러오는 중…</p>
          <ul className="tpl-grid" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <li key={n} className="tpl-card tpl-skeleton">
                <span className="tpl-thumb" />
                <span className="tpl-text"><i /><i /></span>
              </li>
            ))}
          </ul>
        </>
      ) : detail ? (
        <Detail key={detail.id} item={detail} all={all} headRef={heading} onImport={onImport}
          pick={pickOf(detail)} onPick={() => commit(togglePick(selection, detail, all))} />
      ) : inDesk && view.desk === 'rules' ? (
        <RulesPanel set={memory.rules} selection={selection} theme={resolved.theme} items={all} userThemes={memory.themes}
          catalogVersion={catalog.version} headRef={heading}
          onChange={(rules, text, sel = selection, themes = memory.themes) => {
            memory.rules = rules;
            memory.themes = themes;
            commit({ sel, note: text });
          }} />
      ) : inDesk && view.desk === 'export' ? (
        <ExportPanel set={memory.rules} selection={selection} themes={memory.themes} items={all} catalogVersion={catalog.version}
          headRef={heading} onNote={setNote} />
      ) : inBag ? (
        <SelectionPanel
          resolved={resolved}
          headRef={heading}
          onOpen={openItem}
          onRemove={(item) => commit(togglePick(selection, item, all))}
          onDropLost={(ref) => commit(dropPick(selection, ref, all))}
          onTheme={(theme) => commit(chooseTheme(selection, theme, all))}
          onFind={() => toList(null)}
          brief={memory.brief}
          onAsk={(from) => setAsk({ from })}
          rev={selection.rev}
          items={all}
          source={source}
          onImport={onImport}
          rules={memory.rules}
          catalogVersion={catalog.version}
          themes={memory.themes}
          onCopyTheme={copyOwnTheme}
          onEditTheme={editOwnTheme}
          onDeleteTheme={deleteOwnTheme}
        />
      ) : (
        <>
          {catalog.dropped > 0 && (
            <div className="home-banner" role="status">
              <span>열 수 없는 템플릿 {catalog.dropped}개를 뺐어요</span>
              <button onClick={reload}>다시 읽기</button>
            </div>
          )}
          {!total ? (
            <div className="home-empty">
              <p>아직 고를 수 있는 템플릿이 없어요</p>
              <button onClick={onHome}>최근 항목 보기</button>
            </div>
          ) : (
            <>
              <div className="tpl-tools">
                <div className="tpl-chips" role="group" aria-label="분류" data-align-group="tpl-tools:center-y">
                  {[null, ...categories].map((c) => (
                    <button key={c ?? ''} aria-pressed={view.category === c} onClick={() => chooseCategory(c)}>
                      {c ?? '전체'}
                    </button>
                  ))}
                </div>
                <div className="tpl-filter"
                  onKeyDown={(ev) => {
                    if (ev.key !== 'Escape' || !panel) return;
                    ev.stopPropagation();
                    setPanel(false);
                    filterTrigger.current?.focus();
                  }}>
                  <button ref={filterTrigger} className="home-sort" aria-expanded={panel} data-align-group="tpl-tools:center-y"
                    onClick={() => setPanel(!panel)}>
                    필터{filterCount > 0 && ' ' + filterCount}
                  </button>
                  {panel && (
                    <div ref={filterPanel} className="tpl-filter-panel" role="group" aria-label="필터 조건"
                      data-layout-ignore="G1 G2 G7a: 필터 버튼 아래 덮개, 체크는 28px 행(label) 전체가 누르는 자리">
                      {group<Kind>('종류', ['screen', 'part', 'pattern'], (v) => KIND_LABEL[v], view.kinds, (kinds) => update({ kinds }))}
                      {group<number>('폭', [...new Set(all.flatMap((i) => i.widths ?? []))].sort((a, b) => b - a),
                        (v) => v + 'px', view.widths, (widths) => update({ widths }))}
                      {group<string>('상태', Object.keys(STATE_LABEL), (v) => STATE_LABEL[v], view.states, (states) => update({ states }))}
                      {group<Editable>('편집', ['edit', 'text'], (v) => EDIT_LABEL[v], view.editable, (editable) => update({ editable }))}
                    </div>
                  )}
                </div>
                <select className="home-sort" aria-label="템플릿 정렬" value={view.sort} data-align-group="tpl-tools:center-y"
                  onChange={(ev) => update({ sort: ev.target.value as SortKey })}>
                  <option value="rank">추천순</option>
                  <option value="updated">최신순</option>
                  <option value="name">이름순</option>
                </select>
              </div>
              <p ref={results} className="tpl-count" tabIndex={-1} aria-live="polite">{shown.length}개</p>
          {shown.length === 0 ? (
            <div className="home-empty">
              <p>조건에 맞는 템플릿이 없어요</p>
              <button onClick={() => {
                update({ ...NO_FILTER, text: '', category: null });
                results.current?.focus();
              }}>
                조건 초기화
              </button>
            </div>
          ) : (
            <ul className="tpl-grid" aria-label="템플릿 목록" data-layout-ignore="G1: 본문 세로 스크롤 아래로 이어지는 목록">
              {shown.map((i) => (
                <li key={i.id} className="tpl-card" data-align-group="tpl-grid:top,bottom,width">
                  <button role="checkbox" className="tpl-pick" aria-checked={pickOf(i) !== 'none'}
                    aria-disabled={pickOf(i) === 'needed'} aria-label={i.title + (i.kind === 'pattern' ? ' 조합에 추가' : ' 후보에 담기')}
                    title={pickOf(i) === 'none' ? (i.kind === 'pattern' ? '조합에 추가' : '후보에 담기')
                      : pickOf(i) === 'needed' ? '다른 후보에 함께 필요해서 담겨 있어요' : '후보에서 빼기'}
                    onClick={() => commit(togglePick(selection, i, all))}>
                    {pickOf(i) === 'none' ? '+' : '✓'}
                  </button>
                  <button className="tpl-open"
                    ref={(el) => {
                      if (el) cardRefs.current.set(i.id, el);
                      else cardRefs.current.delete(i.id);
                    }}
                    title={i.title}
                    onClick={() => openItem(i)}
                  >
                    <Thumb item={i} />
                    <span className="tpl-text">
                      <span className="tpl-name" data-align-group="tpl-meta:left"
                        data-layout-ignore="G3: 카드 제목 한 줄 말줄임(전체 이름은 title)">
                        {i.title}
                      </span>
                      <span className="tpl-meta" data-layout-ignore="G3: 카드 정보 한 줄 말줄임(상세에서 전체 확인)">
                        {meta(i)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
            </>
          )}
        </>
      )}
      {ask && catalog && inBag && (
        <ChoiceDialog memory={memory.brief} resolved={resolved} selection={selection} items={all}
          catalogVersion={catalog.version} source={source} returnTo={ask.from} onClose={() => setAsk(null)}
          onChange={() => setTick((n) => n + 1)} />
      )}
    </section>
  );
}

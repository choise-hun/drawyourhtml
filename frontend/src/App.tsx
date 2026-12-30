import React, { useState, useRef, useEffect, useReducer, useCallback, useLayoutEffect, useMemo } from 'react';
import { drawNames, type DrawTool } from './canvas/drawing';
import { Editor } from './canvas/editor';
import { download, sceneFor, type ExportFrame } from './export/download';
import { ElementMenu } from './ElementMenu';
import { Inspector } from './Inspector';
import { Annotations } from './Annotations';
import { leavesOf } from './canvas/annotations';
import { ProjectSession, type CloudLogin, type SaveStatus } from './store/session';
import { AccountControl, CloudDialog } from './CloudControls';
import { cloudConfig } from './cloud/config';
import { createAuth, LOGIN_FAILED, PROVIDER_KEY, type Auth, type Provider } from './cloud/auth';
import { CloudApi, fetchMe, type SharingMember } from './cloud/api';
import { describe, recoverGate, syncClock, type ConflictTarget, type PartRow, type SyncStatus } from './cloud/sync';
import { StorageError, saveGate, type FrameKey, type Part } from './store/db';
import { EMPTY_PART, makePart, partName, place } from './store/parts';
import { restoreLeaves } from './store/serialize';
import { PartsPanel, PART_MIME } from './PartsPanel';
import { layerRows } from './canvas/groups.mjs';
import { glassGate } from './canvas/glass.mjs';
import type { Annotation, Board, Leaf } from './model';
import type { FrameAction, ImportedDocument } from './import/spec';
import {
  CompareDialog,
  PreviewLayer,
  Toast,
  compareGate,
  thumbnail,
  useTimer,
  type CompareCard,
} from './FrameViews';
import { PANEL_ID, Icon, Svg, TopTabBar, tabId } from './TopTabBar';
import { MenuButton, NAME_MAX, NameDialog, useOutside, type MenuEntry } from './ProjectMenu';
import { HomeView, type HomeItem } from './HomeView';
import { WorkspaceNav } from './templates/WorkspaceNav';
import { Gallery, detachGalleryEntry, newGalleryMemory } from './templates/Gallery';
import { ImportTarget, type Target } from './templates/ImportTarget';
import { SOURCE_INVALID, type Item } from './templates/catalog';
import type { Combo } from './templates/compose';
import { activeChoice, type Accepted } from './templates/brief';
import { HistoryPanel } from './HistoryPanel';
import { McpSettings } from './McpSettings';
import { ImplementationRequest, type McpRead } from './templates/ImplementationRequest';
import type { HandoffFrame, SavedImage } from './templates/handoff';

import { SharingDialog } from './SharingDialog';
import { InviteDialog } from './InviteDialog';
import { readInvite, rememberInvite, type InviteLink } from './cloud/inviteLink';
import { useCollaboration } from './cloud/useCollaboration';

// F8-3의 클라우드 호환 전에는 명세 경로를 테스트 앱에서만 연다.
const DEVICE_FILES = import.meta.env.MODE !== 'test' || new URLSearchParams(location.search).get('deviceFiles') === '1';
const LINK_RETURN = 'dyh:file-return';
const LINK_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type FileLink = { projectId: string; documentId: string };
type LinkState = 'loading' | 'login' | 'missing' | 'failed';
function fileLink(params = new URLSearchParams(location.search)) {
  if (!params.has('projectId') && !params.has('documentId')) return null;
  const projectId = params.get('projectId') ?? '', documentId = params.get('documentId') ?? '';
  return LINK_UUID.test(projectId) && LINK_UUID.test(documentId) &&
    params.getAll('projectId').length === 1 && params.getAll('documentId').length === 1
    ? { projectId: projectId.toLowerCase(), documentId: documentId.toLowerCase() } : 'invalid';
}
function linkQuery(link: FileLink) {
  return new URLSearchParams({ projectId: link.projectId, documentId: link.documentId }).toString();
}
function linkOwner(link: FileLink, account?: string) {
  try {
    const key = 'dyh:file-owner:' + linkQuery(link);
    if (account) sessionStorage.setItem(key, account);
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
/** 템플릿 화면의 기록 표시: 주소는 최근 항목과 같으므로 뒤로·앞으로가 이 값으로 화면을 고른다(주소에는 남기지 않는다). */
const atTemplates = () => window.history.state?.dyhPage === 'templates';
function writeFileUrl(link: FileLink | null, replace = false, templates = false) {
  const url = new URL(location.href);
  url.searchParams.delete('projectId');
  url.searchParams.delete('documentId');
  if (link) {
    url.searchParams.set('projectId', link.projectId);
    url.searchParams.set('documentId', link.documentId);
  }
  const state = { ...window.history.state, dyhPage: templates ? 'templates' : undefined };
  // 새 기록에는 템플릿 탐색 항목 ID를 넘기지 않는다(그 앞 기록이 템플릿이 아니다)
  if (url.href !== location.href && !replace) delete state.dyhTpl;
  if (url.href !== location.href) window.history[replace ? 'replaceState' : 'pushState'](state, '', url);
  else if (atTemplates() !== templates) window.history.replaceState(state, '', url);
}
function restoreFileReturn() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return;
  try {
    const saved = sessionStorage.getItem(LINK_RETURN);
    sessionStorage.removeItem(LINK_RETURN);
    if (!saved || fileLink(params)) return;
    const link = fileLink(new URLSearchParams(saved));
    if (link && link !== 'invalid') writeFileUrl(link, true);
  } catch {
    // 브라우저가 세션 저장소를 허용하지 않으면 현재 주소로 시작한다.
  }
}

const SAVE_LABEL: Record<Exclude<SaveStatus, 'off'>, string> = {
  saved: '저장됨',
  pending: '저장 중…',
  saving: '저장 중…',
  error: '저장 실패',
  conflict: '저장 충돌',
};
/** 클라우드 프로젝트 표찰(F5-3 §4.2). 로컬 상태가 error·conflict면 기존 문구가 우선한다. */
const SYNC_LABEL: Record<Exclude<SyncStatus, 'local'>, string> = {
  synced: '저장됨 · 동기화됨',
  syncing: '동기화 중…',
  error: '동기화하지 못했어요',
  offline: '오프라인 · 이 기기에 저장됨',
  conflict: '충돌 · 확인하기',
  expired: '클라우드 연결 끊김',
};
/** 충돌 창(F5-4 §9) */
type Conflict = { target: ConflictTarget; busy: boolean; error: string };
const UPLOAD_ASKED = 'dyh:uploadAsked:';
// F6-3 첫 실행 안내 플래그(이 브라우저·계정별). 저장소가 막혀도 앱은 계속 돈다
const MCP_INTRO = 'dyh:mcpIntro:';
function readIntro(userId: string) {
  try {
    return !!localStorage.getItem(MCP_INTRO + userId);
  } catch {
    return true;
  }
}
function writeIntro(userId: string) {
  try {
    localStorage.setItem(MCP_INTRO + userId, '1');
  } catch {
    // 저장 실패: 다음에 다시 안내될 수 있다
  }
}
/** SKILL.md 주소: API 주소(`…/api/v1`)의 출처 + `/SKILL.md` */
function skillUrlOf() {
  const base = cloudConfig()?.apiBase ?? '';
  return base.replace(/\/api\/v1$/, '') + '/SKILL.md';
}
/** MCP 주소: API 주소(`…/api/v1`)의 출처 + `/mcp` (MCP-2 D7) */
function mcpUrlOf() {
  const base = cloudConfig()?.apiBase ?? '';
  return base.replace(/\/api\/v1$/, '') + '/mcp';
}
const LOGOUT_WARN = '클라우드에 아직 올라가지 않은 변경이 있어요. 7일 안에 다시 로그인하면 이어서 올려요.';
type Upload =
  | { phase: 'ask'; ids: string[] }
  | { phase: 'run'; ids: string[]; at: number }
  | { phase: 'done'; text: string }
  | { phase: 'logout' };
/** 후보 탭 방향키(WAI-ARIA APG 탭, S-08): 좌우는 순환, Home·End는 처음·끝 */
function nextTab(key: string, index: number, count: number) {
  if (key === 'ArrowRight') return (index + 1) % count;
  if (key === 'ArrowLeft') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return -1;
}
/** 파츠 이름(프로젝트 이름은 앱 안 이름 창, F6-1 D8) */
function askName(question: string, initial: string) {
  const name = prompt(question, initial)?.trim().slice(0, NAME_MAX);
  return name || null;
}
function partError(err: unknown) {
  if (err instanceof StorageError) return err.message;
  const text = err instanceof Error ? err.message : String(err);
  return text === EMPTY_PART ? text : '파츠 등록에 실패했어요: ' + text;
}
type Tab = 'layers' | 'parts';
const TABS: Tab[] = ['layers', 'parts'];
/** 토스트 표시 시간(F4-3 §1, 약 3.5초) */
const TOAST_MS = 3500;
type Compare = { seq: number; title: string; documentId: string; cards: CompareCard[] };
/** F6-1 열린 탭(D2): 프로젝트 ID 배열, 최대 8개 */
const TABS_KEY = 'dyh:openTabs';
const TAB_MAX = 8;
const WIDTHS = [390, 768, 1280, 1440, 1920];
type View = 'home' | 'templates' | 'editor';
type Page = Exclude<View, 'editor'>;
type NameAsk = {
  kind: 'create' | 'rename';
  id?: string;
  title: string;
  initial: string;
  returnTo: HTMLElement | null;
  /** 연 계정: 계정이 바뀌면 창을 숨긴다(§4.1) */
  account: string;
};
/** 저장된 열린 탭. 키가 없거나 손상됐으면 null(기존 최근 프로젝트로 시작). */
function readTabs(): string[] | null {
  try {
    const raw = localStorage.getItem(TABS_KEY);
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
}
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** 보이는 클라우드 프로젝트 중 하나라도 동기화가 끝나지 않았는가(E22) */
function cloudDirty(ps: ProjectSession) {
  const cloud = ps.cloud;
  return (
    !!cloud &&
    ps.projects.some((p) => {
      const st = cloud.sync.status(p.id);
      return st !== 'local' && st !== 'synced';
    })
  );
}

/** 충돌 창 설명: 프레임/문서 이름 + 서버 편집자(AI는 `AI`, 없으면 생략) + 미반영 안내 */
function conflictBody(c: ConflictTarget, title: string | undefined, doc: { variants: { id: string; label: string; stateIds: string[]; stateLabels: string[] }[] } | null) {
  let what = '이 문서';
  if (c.key && c.key.variantId !== 'single') {
    const v = doc?.variants.find((x) => x.id === c.key!.variantId);
    const state = v?.stateLabels[v.stateIds.indexOf(c.key.stateId)] || c.key.stateId;
    what = `'${v?.label ?? c.key.variantId} · ${state}' 화면`;
  } else if (c.key) what = '이 화면';
  const d = c.info?.detail;
  const who = d?.source === 'ai' ? 'AI' : d?.updatedBy?.displayName;
  return (
    `${title ? `‘${title}’ · ` : ''}${what}이 다른 기기에서${who ? ` ${who}님에 의해` : ''} 먼저 바뀌었어요. ` +
    '이 기기의 변경은 아직 클라우드에 반영되지 않았어요.'
  );
}

function candidateName({ id, label }: { id: string; label: string }) {
  const prefix = id + ' · ';
  return label.startsWith(prefix) ? label : prefix + label;
}

function ZoomControl({ editor, enabled }: { editor: Editor | null; enabled: boolean }) {
  const [editing, setEditing] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const timer = useTimer();
  const dirty = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (!editing && restoreFocus.current) button.current?.focus();
    restoreFocus.current = false;
  }, [editing]);
  const percent = Math.round((editor?.canvas.getZoom() ?? 1) * 100);
  const common = { className: 'tb-zoom', 'data-align-group': 'tbRow:center-y@1150' };
  function finish(input: HTMLInputElement, enter: boolean) {
    if (dirty.current) {
      const match = /^(\d+)%?$/.exec(input.value.trim());
      const n = Number(match?.[1]);
      if (!match || n < 10 || n > 400) {
        setInvalid(true);
        if (enter) return;
        timer.set(() => setInvalid(false), 3000);
      } else {
        editor?.zoomAt(n / 100);
        setInvalid(false);
      }
    }
    dirty.current = false;
    setEditing(false);
    restoreFocus.current = enter;
  }
  return <>
    {editing && enabled ? (
      <input {...common} aria-label="배율 (%)" inputMode="numeric" autoFocus
        defaultValue={percent + '%'} aria-invalid={invalid}
        onFocus={ev => ev.currentTarget.select()}
        onChange={() => { dirty.current = true; setInvalid(false); }}
        onBlur={ev => finish(ev.currentTarget, false)}
        onKeyDown={ev => {
          ev.stopPropagation();
          if (ev.nativeEvent.isComposing || ev.keyCode === 229) return;
          if (ev.key === 'Escape' || ev.key === 'Enter') {
            ev.preventDefault();
            if (ev.key === 'Escape') {
              dirty.current = false;
              setInvalid(false);
            }
            finish(ev.currentTarget, true);
          }
        }} />
    ) : (
      <button {...common} ref={button} title="배율 직접 입력" disabled={!enabled}
        onKeyDown={ev => {
          if (ev.key === 'Escape' && editor?.tool === 'zoom') editor.setTool('select');
        }}
        onClick={() => { timer.clear(); setInvalid(false); dirty.current = false; setEditing(true); }}>
        <output>{editor?.board ? percent + '%' : '—'}</output>
      </button>
    )}
    {invalid && <span role="alert" className="zoom-error">10~400 사이의 정수를 입력하세요</span>}
  </>;
}

export function App() {
  const [invite, setInvite] = useState<InviteLink | null>(readInvite);
  const [inviteFailed, setInviteFailed] = useState(false);
  const inviteFlow = useRef(!!invite);
  const inviteFragment = useRef<(() => void) | null>(null);
  const [sharing, setSharing] = useState<{ pid: string; api: CloudApi; home: boolean; trigger: HTMLElement | null } | null>(null);
  const [shareCache, setShareCache] = useState<Record<string, { members: SharingMember[]; expires: number }>>({});
  const [inline, setInline] = useState<{
    id: string;
    value: string;
    x: number;
    y: number;
    width: number;
    size: number;
  } | null>(null);
  const [layers, setLayers] = useState(true),
    [width, setWidth] = useState(1440);
  /** 접힌 그룹 행 id (기본은 펼침) */
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [tab, setTab] = useState<Tab>('layers'),
    [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState(false),
    [saving, setSaving] = useState(false);
  const [error, setError] = useState(''),
    [warnings, setWarnings] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null),
    stage = useRef<HTMLElement>(null),
    file = useRef<HTMLInputElement>(null);
  const editor = useRef<Editor | null>(null),
    session = useRef<ProjectSession | null>(null),
    pending = useRef<AbortController | null>(null),
    partJob = useRef<AbortController | null>(null),
    partsSettled = useRef(0),
    exportLock = useRef(false),
    dropJob = useRef<AbortController | null>(null),
    conflictButton = useRef<HTMLButtonElement>(null),
    dropGen = useRef(0),
    dropsSettled = useRef(0),
    settled = useRef(0);
  // F4-1 테스트 모드 훅 `importDocument`의 결과(변환만, 저장소에 쓰지 않음). 사용자 파일 선택·드롭은 F4-2부터 `open()`이 문서를 교체한다.
  const docJob = useRef<AbortController | null>(null),
    docLatest = useRef<ImportedDocument | null>(null),
    docsSettled = useRef(0);
  // F4-3 보기: 미리보기는 그 문서 ID에 묶인 세션 상태(문서가 바뀌면 렌더 때 편집으로 정규화). 동작·비교는 요청 순번으로 늦은 결과를 버린다.
  const [preview, setPreview] = useState<string | null>(null),
    // F6-2 버전 이력 패널(시안 A). 활성 프로젝트가 클라우드일 때만 보인다(렌더 때 정규화).
    [history, setHistory] = useState(false),
    [toast, setToast] = useState(''),
    [compare, setCompare] = useState<Compare | null>(null);
  const actionSeq = useRef(0),
    compareSeq = useRef(0),
    compareSettled = useRef(0),
    previewFrame = useRef<HTMLDivElement>(null),
    compareButton = useRef<HTMLButtonElement>(null);
  const toastTimer = useTimer();
  // F5-3 클라우드: 인증·API는 앱 수명 동안 하나. 올리기 창·로그아웃 확인은 같은 모달 자리를 쓴다.
  const auth = useRef<Auth | null>(null);
  const [loginOpen, setLoginOpen] = useState(false),
    [upload, setUpload] = useState<Upload | null>(null),
    [uploading, setUploading] = useState(false),
    [conflict, setConflict] = useState<Conflict | null>(null),
    // F6-3 §5.2: `MCP AI 설정` 창(계정 메뉴) / 이 PC 첫 실행 안내(예외 7)
    [mcp, setMcp] = useState<{ mode: 'settings' | 'intro'; userId: string } | null>(null);
  // TPL-1d `AI 구현 요청` 창: 연 때의 계정·파일·프레임에만 유효하다(렌더 때 정규화).
  const [request, setRequest] = useState<{ key: string; trigger: HTMLElement; marked?: boolean } | null>(null);
  const conflictJob = useRef<AbortController | null>(null);
  const [linkState, setLinkState] = useState<LinkState | null>(() => fileLink() ? 'loading' : null);
  const retryLink = useRef<() => void>(() => undefined);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  // F6-1: Home/편집기 화면과 열린 탭. 탭은 화면 상태일 뿐 프로젝트 데이터와 별개다(닫아도 데이터 유지).
  const [view, setView] = useState<View>('editor'),
    [tabs, setTabs] = useState<string[]>([]),
    [tabsReady, setTabsReady] = useState(false),
    [nameAsk, setNameAsk] = useState<NameAsk | null>(null),
    /** 저장 실패로 멈춘 이동(오류 알림의 `다시 시도`) */
    [stuckPage, setStuckPage] = useState<Page | null>(null),
    /** 사이드바 검색어: 최근 항목의 프로젝트명만 찾는다 */
    [query, setQuery] = useState('');
  /** TPL-1c: 템플릿을 넣을 대상을 고르는 중. 계정이 바뀌거나 템플릿을 떠나면 버린다. */
  const [importing, setImporting] = useState<
    { item: Item; width: number; combo?: Combo; account: string; trigger: HTMLElement; busy: boolean; error: string } | null
  >(null);
  const templateJob = useRef<AbortController | null>(null);
  const templateLinks = useRef(new Map<string, {
    projectId: string; shared: boolean; choice: Accepted; mode: Combo['mode'];
  }>());
  const navSearch = useRef<HTMLInputElement>(null),
    /** 화면 이동이 끝나면 새 화면 제목으로 초점을 옮긴다 */
    focusTitle = useRef(false);
  /** 마지막으로 활성화한 순서(상한 초과 시 가장 오래 비활성인 탭을 닫는다) */
  const used = useRef(new Map<string, number>()),
    clock = useRef(0),
    /** 화면 이동 요청 순번: 더 새 이동이 있으면 늦게 끝난 이동은 화면을 바꾸지 않는다 */
    navSeq = useRef(0),
    viewRef = useRef<View>('editor'),
    tabsRef = useRef<string[]>([]),
    shortcut = useRef<(ev: KeyboardEvent) => void>(() => undefined);
  const sideHead = useRef<HTMLDivElement>(null);
  const [filePicker, setFilePicker] = useState<{ key: string; status: 'loading' | 'ready' | 'opening' | 'error' } | null>(null);
  const filePickerJob = useRef(0);
  const emptyFileProject = useRef('');
  const fileTrigger = useRef<HTMLButtonElement>(null),
    filePanel = useRef<HTMLDivElement>(null);
  viewRef.current = view;
  tabsRef.current = tabs;
  function touch(id: string) {
    used.current.set(id, ++clock.current);
  }
  /** 탭을 더한다. 8개를 넘으면 새 탭이 아닌 것 중 가장 오래 비활성인 탭을 목록에서 닫는다(D2). */
  function withTab(list: string[], id: string) {
    if (list.includes(id)) return list;
    const next = [...list, id];
    while (next.length > TAB_MAX) {
      let old = -1;
      next.forEach((x, i) => {
        if (x !== id && (old < 0 || (used.current.get(x) ?? 0) < (used.current.get(next[old]) ?? 0))) old = i;
      });
      next.splice(old, 1);
    }
    return next;
  }
  useEffect(() => {
    const e = new Editor(canvas.current!, stage.current!, refresh);
    editor.current = e;
    e.onGroupText = (n, x, y, z) =>
      setInline({
        id: n.id,
        value: n.text!.content,
        x,
        y,
        width: n.bbox.w * z,
        size: n.text!.fontSize * z,
      });
    const s = new ProjectSession(e, refresh, setError, () => {
      // 프로젝트를 바꾸면 진행 중인 가져오기·파츠 등록·드롭 결과가 새 프로젝트에 쓰이지 않게 취소한다.
      pending.current?.abort();
      pending.current = null;
      setBusy(false);
      docJob.current?.abort();
      docJob.current = null;
      partJob.current?.abort();
      partJob.current = null;
      setRegistering(false);
      dropGen.current++;
      dropJob.current?.abort();
      dropJob.current = null;
      // 대상 프로젝트가 바뀌면 충돌 창의 대기 중인 읽기도 취소하고 닫는다.
      conflictJob.current?.abort();
      conflictJob.current = null;
      setConflict(null);
      setInline(null);
      setWarnings(false);
      // 프로젝트를 바꾸면 편집 모드로 연다(F4-3 §1). 진행 중인 동작·비교 결과도 버린다.
      actionSeq.current++;
      compareSeq.current++;
      setToast('');
      setPreview(null);
      setCompare(null);
      e.setReadonly(false);
    }, DEVICE_FILES);
    session.current = s;
    e.onChange = () => s.changed();
    e.onGlassError = setError;
    restoreFileReturn();
    if (fileLink()) setLinkState('loading');
    const config = cloudConfig();
    const a = createAuth(config, (token) => fetchMe(config!.apiBase, token));
    auth.current = a;
    const loginOf = (): CloudLogin | null => {
      const st = a.state;
      if (!config || (st.status !== 'signed-in' && st.status !== 'expired')) return null;
      const user = st.user;
      const api = new CloudApi(config.apiBase, {
        token: () => a.token(user.id),
        refresh: () => a.refresh(user.id),
        expire: () => a.expire(user.id),
      });
      return { user, api };
    };
    /**
     * F6-3 첫 실행(기획 §4.0-1 ①②③): 로그인 상태에서 이 브라우저에 `dyh:mcpIntro:<userId>` 플래그가 없고 T2가 비었으면 1회 연다.
     * 늦게 온 응답이 다른 계정에 열리지 않게 응답 때 같은 계정인지 다시 본다. 실패하면 조용히 넘어간다(다음 로그인 때 다시 확인).
     */
    const introFor = async (login: CloudLogin | null) => {
      if (!login || readIntro(login.user.id)) return;
      try {
        const list = await login.api.listTokens();
        if (!list.length && s.cloud?.user.id === login.user.id && !readIntro(login.user.id)) setMcp((open) => open ?? { mode: 'intro', userId: login.user.id });
      } catch {
        // 오프라인·만료: 안내를 건너뛴다
      }
    };
    // 로그인 상태와 세션 연결을 맞춘다(E18). 부팅이 끝나기 전 변화는 부팅 뒤 한 번에 맞춘다.
    let booted = false;
    let requestedUser: string | null = null;
    const followLink = async () => {
      const target = fileLink();
      if (!target) {
        setLinkState(null);
        return;
      }
      const seq = ++navSeq.current;
      const cloud = s.cloud;
      const owner = target === 'invalid' ? null : linkOwner(target);
      if (target === 'invalid' || (cloud && owner && owner !== cloud.user.id)) {
        setLinkState('missing');
        setView('home');
        s.park();
        return;
      }
      if (!cloud || a.state.status === 'expired') {
        setLinkState(config ? 'login' : 'failed');
        setView('home');
        s.park();
        return;
      }
      setLinkState('loading');
      const result = await s.openCloudFile(target.projectId, target.documentId);
      if (seq !== navSeq.current || cloud !== s.cloud || result === 'cancelled') return;
      if (result === 'opened') {
        linkOwner(target, cloud.user.id);
        touch(target.projectId);
        setTabs((old) => withTab(old, target.projectId));
        setView('editor');
        setLinkState(null);
      } else {
        setLinkState(result);
        setView('home');
        s.park();
      }
    };
    retryLink.current = () => void followLink();
    const pop = () => {
      // 뒤로·앞으로는 진행 중인 템플릿 가져오기를 취소한다(커밋 뒤에는 만든 파일을 그대로 둔다)
      closeImport();
      s.cancelOpen();
      // 템플릿 안의 뒤로·앞으로는 Gallery가 맡는다
      if (!fileLink() && atTemplates() && viewRef.current === 'templates') return;
      if (fileLink()) void followLink();
      else {
        const seq = ++navSeq.current;
        finishFileEdit();
        void s.leave().then((ok) => {
          if (ok && seq === navSeq.current) {
            setLinkState(null);
            setView(atTemplates() ? 'templates' : 'home');
          }
        });
      }
    };
    window.addEventListener('popstate', pop);
    const newInvite = () => inviteFragment.current?.();
    window.addEventListener('hashchange', newInvite);
    const reconcile = async () => {
      const login = loginOf();
      const userId = login?.user.id ?? null;
      if (userId !== requestedUser) {
        requestedUser = userId;
        const seq = ++navSeq.current;
        if (fileLink()) setLinkState('loading');
        setUpload(null);
        setHistory(false);
        setMcp((open) => open?.mode === 'settings' ? open : null);
        await s.setCloud(login);
        if (seq !== navSeq.current) return;
        if (fileLink()) await followLink();
        else if (!inviteFlow.current) void introFor(s.cloud && s.cloud.user.id === userId ? s.cloud : null);
      }
      if (!inviteFlow.current && !fileLink() && userId && userId === requestedUser && s.cloud?.user.id === userId) void askUpload(s);
    };
    const unsubscribe = a.subscribe(() => {
      const text = a.takeError();
      if (text) setError(text);
      if (booted) void reconcile();
      refresh();
    });
    void s
      .boot(a.restore().then(loginOf))
      .then(() => {
        requestedUser = s.cloud?.user.id ?? null;
        booted = true;
        if (!inviteFlow.current && !fileLink()) void introFor(s.cloud);
        // 열린 탭 복원(§4.1): 중복·무효·다른 계정 ID를 빼고 8개까지. 비었으면 Home, 최근 프로젝트가 탭에 있으면 그 탭.
        const saved = readTabs();
        const visible = new Set(s.projects.map((p) => p.id));
        const active = s.active?.id;
        if (inviteFlow.current) {
          setView('home');
          s.park();
          setTabs((saved ?? []).filter((id) => visible.has(id)).slice(0, TAB_MAX));
        } else if (fileLink()) {
          setTabs((saved ?? []).filter((id) => visible.has(id)).slice(0, TAB_MAX));
          void followLink();
        } else if (saved === null) {
          if (active) {
            touch(active);
            setTabs([active]);
          }
        } else {
          const list = [...new Set(saved)].filter((id) => visible.has(id)).slice(0, TAB_MAX);
          list.forEach(touch);
          setTabs(list);
          if (!list.length) {
            setView('home');
            s.park();
          } else if (!active || !list.includes(active)) {
            setView('home');
            s.park();
            const seq = ++navSeq.current;
            void s.enter(list[0]).then((ok) => {
              if (ok && seq === navSeq.current) {
                touch(list[0]);
                setView('editor');
              }
            });
          } else touch(active);
        }
        setTabsReady(true);
        const text = a.takeError();
        if (text) setError(text);
        return reconcile();
      });
    // 자동 저장이 따라잡지 못한 변경이 있거나 클라우드에 아직 반영되지 않은 프로젝트가 있으면 떠나기를 확인한다(E22).
    const leave = (event: BeforeUnloadEvent) => {
      const unsaved = s.unsaved || cloudDirty(s);
      void s.flush();
      if (unsaved) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    const hide = () => {
      if (document.visibilityState === 'hidden') void s.flush();
    };
    // F6-3 E5: 창이 다시 보이면 소유자의 활성 프로젝트를 갱신한다(최소 간격 5초).
    const back = () => {
      if (document.visibilityState !== 'visible') return;
      if (viewRef.current !== 'editor') void s.refreshList();
      else void s.refreshOnReturn();
    };
    // 원격 프로젝트를 받는 중 Esc는 대기 중인 읽기를 취소한다(§9).
    const escape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && s.opening) s.cancelOpen();
    };
    // 내보내기 단축키(§3.3): 조건은 렌더마다 새로 만든 `shortcut`이 본다.
    const exportKey = (ev: KeyboardEvent) => shortcut.current(ev);
    window.addEventListener('beforeunload', leave);
    window.addEventListener('keydown', escape);
    window.addEventListener('keydown', exportKey);
    document.addEventListener('visibilitychange', hide);
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    const glassHeld: (() => void)[] = [];
    const docHeld: ((fail: boolean) => void)[] = [];
    const saveHeld: ((fail: boolean) => void)[] = [];
    const compareHeld: ((fail: boolean) => void)[] = [];
    if (import.meta.env.MODE === 'test')
      Object.assign(window, {
        __DYH_TEST__: {
          getScene: () =>
            e.board ? sceneFor(e.board, e.nodes, e.groupList()) : null,
          getCanvasJSON: () => e.canvas.toObject(),
          annotations: () => e.annotations,
          // Finished imports, including cancelled ones: lets E2E wait for a late result.
          importsSettled: () => settled.current,
          // Finished autosaves (success or failure) and project operations.
          savesSettled: () => s.savesSettled,
          saveStatus: () => s.status,
          projectsIdle: () => s.idle().then(() => s.active?.id ?? null),
          // Finished part registrations, including cancelled and failed ones.
          partsSettled: () => partsSettled.current,
          // Finished part drops onto the canvas, including discarded ones.
          dropsSettled: () => dropsSettled.current,
          // F3-3 글래스 흐림: 끝난 요청 수(버린 것·실패 포함)·리프별 상태, 생성 완료를 붙잡았다 순서대로 풀기
          glassSettled: () => e.glassSettled,
          glassStatus: (id: string) => e.glassStatus(id),
          holdGlass: () => {
            glassGate.wait = () =>
              new Promise<void>((r) => glassHeld.push(r));
          },
          releaseGlass: (newestFirst = false) => {
            glassGate.wait = null;
            const all = glassHeld.splice(0);
            for (const r of newestFirst ? all.reverse() : all) r();
            return all.length;
          },
          heldGlass: () => glassHeld.length,
          // F4-1: 표준 문서 변환 진입점. 새 요청·프로젝트 전환이 이전 요청을 취소하고, 소유 요청만 결과를 남긴다.
          importDocument: async (input: File, w: number) => {
            docJob.current?.abort();
            const job = new AbortController();
            docJob.current = job;
            try {
              const { importDocument } = await import('./import/read');
              const { summarize } = await import('./import/spec');
              job.signal.throwIfAborted();
              const doc = await importDocument(input, w, job.signal);
              job.signal.throwIfAborted();
              docLatest.current = doc;
              return summarize(doc);
            } catch (err) {
              if (job.signal.aborted) return { aborted: true };
              return {
                error:
                  '가져오기에 실패했어요: ' +
                  (err instanceof Error ? err.message : String(err)),
              };
            } finally {
              docsSettled.current++;
              if (docJob.current === job) docJob.current = null;
            }
          },
          documentResult: async () => {
            const { summarize } = await import('./import/spec');
            return docLatest.current && summarize(docLatest.current);
          },
          documentPixel: async (
            v: string,
            st: string,
            layer: 'background' | 'overlay',
            x: number,
            y: number
          ) =>
            (await import('./import/spec')).pixelAt(docLatest.current, v, st, layer, x, y),
          documentsSettled: () => docsSettled.current,
          activeTemplateLink: () => s.doc ? templateLinks.current.get(s.doc.documentId) ?? null : null,
          // 다음 프레임 촬영 count개를 붙잡았다가 풀기(뒤 요청은 그대로 지나감). fail이면 붙잡힌 프레임을 실패시킨다.
          holdDocument: async (count = 1) => {
            const gate = (await import('./import/spec')).specGate;
            let left = count;
            gate.wait = () => {
              if (--left <= 0) gate.wait = null;
              return new Promise<void>((resolve, reject) =>
                docHeld.push((fail) => (fail ? reject(Error('지연 실패')) : resolve()))
              );
            };
          },
          releaseDocument: async (fail = false) => {
            (await import('./import/spec')).specGate.wait = null;
            const all = docHeld.splice(0);
            for (const r of all) r(fail);
            return all.length;
          },
          heldDocument: () => docHeld.length,
          // F4-2: 문서·활성 프레임·리비전·전환 단계 요약, 프레임 저장 시작을 붙잡았다 풀기(fail이면 그 저장 실패)
          frameState: () => s.frameState(),
          // 편집기 배경(오버레이면 합성 결과)의 아트보드 좌표 픽셀
          boardPixel: (x: number, y: number) => {
            const b = e.board;
            if (!b) return null;
            const k = b.background.width / b.artboard.width;
            return Array.from(
              b.background.getContext('2d')!.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data
            );
          },
          saveDelay: (ms: number) => {
            s.delay = ms;
          },
          holdSave: (count = 1) => {
            let left = count;
            saveGate.wait = () => {
              if (--left <= 0) saveGate.wait = null;
              return new Promise<void>((resolve, reject) =>
                saveHeld.push((fail) => (fail ? reject(Error('지연 실패')) : resolve()))
              );
            };
          },
          releaseSave: (fail = false) => {
            saveGate.wait = null;
            const all = saveHeld.splice(0);
            for (const r of all) r(fail);
            return all.length;
          },
          heldSave: () => saveHeld.length,
          // F4-3: 보기 모드·편집기 읽기 전용, 현재 프레임 메타, 비교 카드 렌더를 후보별로 붙잡았다 풀기(오래된 것부터 count개)
          viewState: () => ({
            mode: e.readonly ? 'preview' : 'edit',
            zoom: e.canvas.getZoom(),
            offset: e.canvas.viewportTransform.slice(4),
            undo: e.canUndo,
            // 미리보기 맞춤 완료: 캔버스가 무대 크기로 바뀐 뒤 아트보드가 가운데(패널 접힘 → ResizeObserver 재맞춤 이후)
            centered:
              !!e.board &&
              e.canvas.width === stage.current?.clientWidth &&
              Math.abs(
                e.canvas.viewportTransform[4] -
                  (e.canvas.width - e.board.artboard.width * e.canvas.getZoom()) / 2
              ) < 0.5,
          }),
          frameMeta: () => s.frameMeta,
          compareSettled: () => compareSettled.current,
          holdCompare: (ids: string[]) => {
            compareGate.wait = (id) =>
              ids.includes(id)
                ? new Promise<void>((resolve, reject) =>
                    compareHeld.push((fail) => (fail ? reject(Error('지연 실패')) : resolve()))
                  )
                : Promise.resolve();
          },
          releaseCompare: (fail = false, count = Infinity) => {
            const all = compareHeld.splice(0, count);
            if (!compareHeld.length) compareGate.wait = null;
            for (const r of all) r(fail);
            return all.length;
          },
          heldCompare: () => compareHeld.length,
          // F5-3 클라우드: 지금 프로젝트의 동기화 상태·끝난 반영 시도 수·인증 상태, 시계 주입(E2 7일)
          cloudStatus: () =>
            s.cloud && s.active ? s.cloud.sync.status(s.active.id) : 'local',
          syncSettled: () => s.cloud?.sync.settled ?? 0,
          activeCloudDocumentRevision: () =>
            s.doc && 'serverDocumentRevision' in s.doc ? s.doc.serverDocumentRevision : null,
          // F6-2: 이력 미리보기 중인 revision(없으면 null)
          historyState: () => (s.historyView ? { revision: s.historyView.revision } : null),
          authStatus: () => a.state.status,
          setNow: (ms: number) => {
            s.now = () => ms;
          },
          // F5-4: 드롭다운 항목, 재시도 간격 단위(시간 주입), 복구 사본 쓰기 실패 주입, 대기 중인 재시도
          listing: () => s.listing,
          retryUnit: (msUnit: number) => {
            syncClock.unit = msUnit;
          },
          failRecover: (on: boolean) => {
            recoverGate.fail = on;
          },
          pendingRetries: () => s.cloud?.sync.pendingRetries() ?? [],
          partRows: () => s.partRows.map(({ id, name, cached }) => ({ id, name, cached })),
          activeProject: () => s.active?.id ?? null,
          // F6-1: 화면(Home/편집기)·열린 탭(화면에 보이는 순서)·끝난 썸네일 작업 수
          homeState: () => ({ view: viewRef.current, tabs: tabsRef.current }),
          thumbsSettled: () => s.thumbsSettled,
          projectList: () =>
            s.projects.map(({ id, name, updatedAt, thumbnailDataUrl }) => ({
              id,
              name,
              updatedAt,
              thumb: thumbnailDataUrl ? thumbnailDataUrl.length : 0,
            })),
          getParts: () =>
            s.parts.map((p) => ({
              id: p.id,
              name: p.name,
              sourceKind: p.sourceKind,
              width: p.width,
              height: p.height,
              nodes: p.nodes,
              thumbnailDataUrl: p.thumbnailDataUrl,
            })),
        },
      });
    refresh();
    return () => {
      unsubscribe();
      actionSeq.current++;
      compareSeq.current++;
      pending.current?.abort();
      docJob.current?.abort();
      partJob.current?.abort();
      dropGen.current++;
      s.dispose();
      e.dispose();
      window.removeEventListener('beforeunload', leave);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('keydown', exportKey);
      document.removeEventListener('visibilitychange', hide);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
      window.removeEventListener('popstate', pop);
      window.removeEventListener('hashchange', newInvite);
      navSeq.current++;
      dropJob.current?.abort();
      conflictJob.current?.abort();
    };
  }, []);
  const e = editor.current,
    s = session.current,
    board = e?.board;
  function selectPanel(next: Tab) {
    if (next === tab) return;
    setTab(next);
    if (next === 'parts') void s?.refreshParts();
  }
  // F4-2 시안 전환 줄: 표준 문서일 때만. 전환 중에는 후보·상태·편집과 충돌하는 동작(가져오기·내보내기·프로젝트)을 잠근다.
  const doc = s?.doc?.kind === 'spec' ? s.doc : null,
    frame = doc ? s!.frameKey : null,
    switching = s?.switching ?? null;
  // 렌더 때 정규화: 미리보기는 지금 표준 문서에서만 유효하다.
  const previewing = !!doc && preview === doc.documentId,
    viewLocked = !!switching || busy || !!s?.busy;
  useEffect(() => {
    // 문서가 바뀌어 미리보기가 무효가 되면 편집기 읽기 전용도 푼다(가져오기·프로젝트 전환은 미리 풀지만 안전망).
    // 이력 미리보기(F6-2)는 세션이 읽기 전용을 켜고 끈다.
    if (!previewing && !s?.historyView) e?.setReadonly(!!s?.readOnlyProject);
  });
  useEffect(() => {
    // 비교 모달을 연 동안 문서가 바뀌면 캡처를 버리고 닫는다.
    if (compare && compare.documentId !== s?.doc?.documentId) closeCompare();
  });
  /** 진행 중인 goto·토스트를 버린다(모드·문서·프레임 전환, 비교 열기, 새 동작). */
  function dropActions() {
    actionSeq.current++;
    toastTimer.clear();
    setToast('');
  }
  /** 이력 패널을 닫고 미리보기 캔버스를 거둔다(미리보기·비교는 지금 편집 상태를 본다) */
  function closeHistory() {
    s?.endHistoryPreview();
    setHistory(false);
  }
  function enterPreview() {
    if (!e || !s || !doc || viewLocked || previewing || compare) return;
    closeHistory();
    // 진행 중인 글자 편집을 먼저 확정한다(blur → update). 캔버스 글자 편집은 편집기가 확정한다.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && active.classList.contains('inline-edit')) active.blur();
    setInline(null);
    e.setReadonly(true);
    dropActions();
    setPreview(doc.documentId);
  }
  /** 미리보기 → 편집. 보고 있던 후보·상태를 그대로 편집하고 활성 키를 한 번 저장한다(R11). */
  async function exitPreview() {
    if (!e || !s || !previewing || viewLocked || compare) return;
    dropActions();
    if (!(await s.persistActive())) return;
    e.setReadonly(false);
    setPreview(null);
  }
  /** 문서를 바꾸기 전(가져오기): 저장 없이 편집 모드로 되돌린다. */
  function resetView() {
    dropActions();
    compareSeq.current++;
    setCompare(null);
    setPreview(null);
    e?.setReadonly(false);
  }
  function showToast(text: string) {
    setToast(text);
    toastTimer.set(() => setToast(''), TOAST_MS);
  }
  /**
   * 미리보기 동작 하나(F4-3 §1 표). 유효한 다른 상태 goto면 먼저 전환하고(활성 키 저장 없음) 프레임 컨테이너로 포커스,
   * 그다음 토스트. 전환 실패·취소·더 새 동작이 있으면 토스트를 생략한다. 없는 goto·자기 상태는 이동 없이 토스트만.
   */
  async function runAction(action: FrameAction) {
    if (!s || !doc || !previewing || viewLocked) return;
    const key = s.frameKey;
    if (!key) return;
    dropActions();
    const seq = actionSeq.current;
    const states = doc.variants.find((v) => v.id === key.variantId)?.stateIds ?? [];
    if (action.goto && action.goto !== key.stateId && states.includes(action.goto)) {
      const ok = await s.switchFrame(key.variantId, action.goto, false);
      if (seq !== actionSeq.current || !ok) return;
      // 새 프레임 이름이 그려진 뒤 포커스를 옮긴다.
      await new Promise((r) => requestAnimationFrame(r));
      if (seq !== actionSeq.current) return;
      previewFrame.current?.focus();
    }
    if (action.toast) showToast(action.toast);
  }
  function closeCompare() {
    compareSeq.current++;
    setCompare(null);
    // 닫으면 원래 비교 버튼으로 포커스를 돌려준다(S-15).
    requestAnimationFrame(() => compareButton.current?.focus());
  }
  /**
   * 후보 비교(F4-3 §2). 열 때 문서·상태·현재 후보와 편집기 최신 내용을 캡처한다. 나머지 후보는 한 읽기 트랜잭션에서
   * 읽어 카드별로 그린다(저장 없음). 카드 실패는 그 카드에만, 닫기·재열기 뒤 늦은 결과는 버린다.
   */
  async function openCompare() {
    if (!s || !e || !doc || !frame || viewLocked || compare) return;
    closeHistory();
    dropActions();
    dropGen.current++; // 진행 중인 파츠 놓기가 모달 뒤에서 편집기에 삽입되지 않게 무효화한다
    const seq = ++compareSeq.current;
    const { stateId, variantId: current } = frame;
    const here = doc.variants.find((v) => v.id === current);
    const label = here?.stateLabels[here.stateIds.indexOf(stateId)] || stateId;
    const cards: CompareCard[] = doc.variants.map((v) => ({
      variantId: v.id,
      name: candidateName(v),
      current: v.id === current,
      status: v.stateIds.includes(stateId) ? 'loading' : 'missing',
    }));
    setCompare({ seq, title: '후보 비교 · ' + label, documentId: doc.documentId, cards });
    const set = (id: string, patch: Partial<CompareCard>) => {
      if (compareSeq.current !== seq) return;
      setCompare((c) =>
        c && c.seq === seq
          ? { ...c, cards: c.cards.map((x) => (x.variantId === id ? { ...x, ...patch } : x)) }
          : c
      );
    };
    const draw = async (id: string, load: () => Promise<{ board: Board; nodes: Leaf[] }>) => {
      try {
        const { board: b, nodes } = await load();
        await compareGate.wait?.(id);
        if (compareSeq.current !== seq) return;
        const src = await thumbnail(b, nodes);
        set(id, { status: 'ready', src });
      } catch {
        set(id, { status: 'error' });
      } finally {
        compareSettled.current++;
      }
    };
    const jobs: Promise<void>[] = [];
    const board0 = e.board,
      nodes0 = e.nodes;
    if (here?.stateIds.includes(stateId))
      jobs.push(
        draw(current, async () => {
          if (!board0) throw Error('비어 있는 프레임이에요.');
          return { board: board0, nodes: nodes0 };
        })
      );
    try {
      const sources = await s.compareSources(stateId, current);
      if (compareSeq.current === seq) for (const src of sources) jobs.push(draw(src.variantId, src.load));
    } catch {
      for (const c of cards) if (!c.current && c.status === 'loading') set(c.variantId, { status: 'error' });
    }
    await Promise.all(jobs);
  }
  async function goFrame(variantId: FrameKey['variantId'], stateId: string, focus = false) {
    if (!s || busy) return;
    if (previewing) dropActions();
    // 미리보기 중 이동은 메모리에만 둔다(활성 키 저장 없음, R11).
    const ok = await s.switchFrame(variantId, stateId, !previewing);
    // 키보드로 고른 경우 반영이 끝난 뒤에만 새 탭으로 포커스를 옮긴다(실패면 지금 탭에 남는다).
    if (ok && focus)
      document.getElementById('candidate-tab-' + s.frameKey?.variantId)?.focus();
  }
  /** 후보 탭 선택. 명세 §2.2: 현재 후보 재선택은 무동작(비기본 상태 A/modal에서도 default로 가지 않는다). */
  function pickCandidate(variantId: FrameKey['variantId'], focus = false) {
    if (s?.frameKey?.variantId === variantId) return;
    void goFrame(variantId, 'default', focus);
  }
  async function open(input?: File) {
    // 이력 미리보기 중에는 문서를 바꾸지 않는다(편집·저장 0, F6-2 §5.1).
    if (!input || !e || !s || s.historyView || s.readOnlyProject) return;
    const multi = s.deviceFiles;
    const context = multi ? s.fileContext() : null;
    if (multi && (pending.current || s.busy || s.switching)) return;
    // 부팅 복구·프로젝트 전환이 끝난 뒤에 가져온다(복구 결과가 가져온 내용을 덮지 않게).
    await s.idle();
    if (multi && (s.fileContext() !== context || pending.current || s.busy || s.switching)) return;
    if (multi) finishFileEdit();
    if (!multi && e.board && !confirm('현재 편집 내용이 사라집니다. 계속할까요?')) return;
    // 문서 교체는 편집 모드로 연다(F4-3 §1).
    resetView();
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    setWarnings(false);
    try {
      // F4-2: 일반 HTML은 한 장, 표준 HTML(dyh-spec v1)은 모든 프레임을 준비한 뒤 문서를 통째로 바꾼다.
      const { importDocument } = await import('./import/read');
      request.signal.throwIfAborted();
      const doc = await importDocument(input, width, request.signal);
      request.signal.throwIfAborted();
      // 교체 실패(저장소 오류·충돌)는 세션이 알린다. 실패하면 기존 프레임 전체가 그대로 남는다.
      if (multi) {
        if (s.fileContext() === context && await s.addImportedDocument(doc, request.signal)) {
          if (pending.current === request) {
            syncFileUrl(s);
            closeFilePicker(true);
          }
        }
      } else await s.replaceDocument(doc, request.signal);
    } catch (err) {
      if (!request.signal.aborted && (!multi || s.fileContext() === context))
        setError(
          (multi ? '시안 파일을 가져오지 못했어요: ' : '가져오기에 실패했어요: ') +
            (err instanceof Error ? err.message : String(err))
        );
    } finally {
      settled.current++;
      if (pending.current === request) {
        setBusy(false);
        pending.current = null;
      }
    }
  }
  /** 파츠 등록 한 건. 취소·전환 뒤 도착한 결과는 저장하지 않는다(불변식 2). */
  async function registerPart(
    build: (signal: AbortSignal, projectId: string) => Promise<Part>
  ) {
    if (!s?.active || partJob.current) return;
    const projectId = s.active.id;
    const job = new AbortController();
    partJob.current = job;
    setRegistering(true);
    setError('');
    try {
      const part = await build(job.signal, projectId);
      job.signal.throwIfAborted();
      await s.addPart(part);
    } catch (err) {
      if (!job.signal.aborted) setError(partError(err));
    } finally {
      partsSettled.current++;
      if (partJob.current === job) {
        partJob.current = null;
        setRegistering(false);
      }
    }
  }
  function registerHtml(input: File) {
    void registerPart(async (signal, projectId) => {
      const { importFile } = await import('./import/read');
      signal.throwIfAborted();
      // F1-2 격리 변환기(sandboxDocument + withSandbox)를 그대로 쓴다: 스크립트 없음·외부 요청 0.
      const data = await importFile(input, width, signal);
      signal.throwIfAborted();
      return makePart(projectId, partName(input.name), 'html', data.original);
    });
  }
  function saveSelection() {
    if (!e) return;
    const ids = e.ids;
    const leaves = e.nodes.filter((n) => ids.includes(n.id));
    if (!leaves.length) return;
    const first = leaves[0];
    const name = askName(
      '파츠 이름',
      leaves.length === 1
        ? (first.text?.content.trim() || first.name).slice(0, NAME_MAX)
        : '선택 요소 ' + leaves.length + '개'
    );
    if (!name) return;
    void registerPart(async (_signal, projectId) =>
      makePart(projectId, name, 'selection', leaves)
    );
  }
  /**
   * 파츠를 캔버스에 놓는다(F2-3). 이미지 해석이 비동기라 그사이 보드가 바뀌면
   * (프로젝트 전환·새 가져오기·비우기) 늦게 끝난 결과를 버린다(불변식 2).
   */
  async function dropPart(id: string, clientX: number, clientY: number) {
    const gen = dropGen.current;
    const target = e?.board,
      epoch = e?.epoch,
      projectId = s?.active?.id,
      frameKey = s?.frameKey;
    dropJob.current?.abort();
    const job = new AbortController();
    dropJob.current = job;
    try {
      const row = s?.partRows.find((p) => p.id === id);
      if (!e || !s || !row || s.busy || s.switching || busy || e.readonly) return;
      if (!target) {
        setError('파츠를 놓으려면 먼저 HTML 파일을 가져와 주세요.');
        return;
      }
      const at = e.scenePoint(clientX, clientY);
      // 기기에 없는 원격 파츠는 놓을 때 받는다(R14 → R12, §8). 받는 사이 프로젝트·프레임·드롭 순번이 바뀌면 버린다.
      const part = await s.partFor(id, job.signal);
      if (!part || job.signal.aborted || dropGen.current !== gen || s.active?.id !== projectId) return;
      const fk = s.frameKey;
      if ((fk?.variantId ?? null) !== (frameKey?.variantId ?? null) || (fk?.stateId ?? null) !== (frameKey?.stateId ?? null)) return;
      const leaves = await restoreLeaves(part.nodes);
      // 같은 보드로 돌아온 경우(A→B→A)도 세대(epoch)로 구별해 늦은 결과를 버린다.
      if (
        e.board !== target ||
        e.epoch !== epoch ||
        e.locked ||
        e.readonly ||
        dropGen.current !== gen ||
        s?.busy
      )
        return;
      e.insert(place(leaves, part.width, part.height, at));
    } catch (err) {
      if (e && e.board === target && dropGen.current === gen && !s?.busy && !job.signal.aborted)
        setError(
          '파츠를 놓지 못했어요: ' + (err instanceof Error && err.name === 'CloudError' ? describe(err) : err instanceof Error ? err.message : String(err))
        );
    } finally {
      if (dropJob.current === job) dropJob.current = null;
      dropsSettled.current++;
    }
  }
  /** 충돌 창 열기: 지금 차단 대상을 읽는다(문서 우선, 활성 프레임 → 첫 차단 프레임) */
  async function openConflict() {
    if (!s || conflict) return;
    const scope = s.fileContext();
    const target = await s.conflictTarget();
    if (target && scope === s.fileContext() && s.active?.id === target.projectId) setConflict({ target, busy: false, error: '' });
  }
  function closeConflict() {
    conflictJob.current?.abort();
    conflictJob.current = null;
    setConflict(null);
    // 닫으면 호출 버튼(없으면 현재 표찰)으로 포커스를 돌려준다(S-15).
    requestAnimationFrame(() => (conflictButton.current ?? document.querySelector<HTMLElement>('.save-state'))?.focus());
  }
  async function resolve(choice: 'latest' | 'overwrite') {
    if (!s || !conflict || conflict.busy) return;
    conflictJob.current?.abort();
    const job = new AbortController();
    conflictJob.current = job;
    setConflict({ ...conflict, busy: true, error: '' });
    try {
      const out = await s.resolveConflict(conflict.target, choice, job.signal);
      if (job.signal.aborted) return;
      if (out === 'conflict') {
        // 다시 경쟁했다: 새 대상으로 창을 남겨 재선택을 기다린다(자동 재시도 없음).
        const next = await s.conflictTarget();
        if (job.signal.aborted) return;
        if (next) setConflict({ target: next, busy: false, error: '그 사이 다른 기기에서 또 바뀌었어요. 다시 골라 주세요.' });
        else closeConflict();
        return;
      }
      closeConflict();
    } catch (err) {
      if (job.signal.aborted) return;
      setConflict((c) => c && { ...c, busy: false, error: describe(err) });
    } finally {
      if (conflictJob.current === job) conflictJob.current = null;
    }
  }
  function deletePart(part: PartRow) {
    if (!s || !confirm(`'${part.name}' 파츠를 삭제할까요?`)) return;
    s.removePart(part.id).catch((err) => setError(partError(err)));
  }
  function stopPart() {
    partJob.current?.abort();
    partJob.current = null;
    setRegistering(false);
  }
  /** 로그인 직후 이 사용자로 처음이고 올릴 대상이 있으면 올리기 창을 연다(E13, 자동 업로드 없음). */
  async function askUpload(ps: ProjectSession) {
    const cloud = ps.cloud;
    if (!cloud || cloud.sync.stopped) return;
    try {
      if (localStorage.getItem(UPLOAD_ASKED + cloud.user.id)) return;
    } catch {
      return;
    }
    const ids = (await ps.uploadCandidates()).map((p) => p.id);
    if (ids.length && ps.cloud === cloud && !cloud.sync.stopped) setUpload((u) => u ?? { phase: 'ask', ids });
  }
  function rememberAsked() {
    try {
      if (s?.cloud) localStorage.setItem(UPLOAD_ASKED + s.cloud.user.id, '1');
    } catch {
      // 기억하지 못하면 다음 로그인 때 한 번 더 묻는다.
    }
  }
  /** 올리기(E14·E15). `dialog`면 창에 진행·결과를, 아니면 프로젝트 줄 버튼 잠금과 오류 알림을 쓴다. */
  async function runUpload(ids: string[], dialog: boolean) {
    const cloud = s?.cloud;
    if (!s || !cloud || uploading) return;
    setUploading(true);
    if (dialog) setUpload({ phase: 'run', ids, at: 1 });
    try {
      const result = await s.upload(ids, (at) => {
        if (dialog && !cloud.sync.stopped) setUpload({ phase: 'run', ids, at });
      });
      if (cloud.sync.stopped) return;
      if (!result) {
        if (dialog) setUpload(null);
        return;
      }
      const parts = [
        ...(result.stop ? [result.stop.message] : []),
        ...result.skipped.map((x) =>
          x.code === 'PAYLOAD_TOO_LARGE'
            ? `'${x.projectName}'은 너무 커서 올리지 못했어요.`
            : `'${x.projectName}'은 올리지 못했어요.`
        ),
      ];
      const text =
        result.stop || result.skipped.length
          ? [...parts, `${result.total}개 중 ${result.uploaded}개를 올렸어요.`].join(' ')
          : `${result.uploaded}개를 클라우드에 올렸어요.`;
      if (dialog) setUpload({ phase: 'done', text });
      else if (result.stop || result.skipped.length) setError(parts.join(' '));
    } catch (err) {
      const text = describe(err);
      if (dialog) setUpload({ phase: 'done', text });
      else setError(text);
    } finally {
      setUploading(false);
    }
  }
  async function signIn(provider: Provider) {
    try {
      await s?.flush();
      const link = fileLink();
      try {
        if (link && link !== 'invalid') sessionStorage.setItem(LINK_RETURN, linkQuery(link));
        else sessionStorage.removeItem(LINK_RETURN);
      } catch {
        // 저장소에 접근할 수 없는 환경에서도 로그인 자체는 허용한다.
      }
      await auth.current?.signIn(provider);
    } catch {
      setError(LOGIN_FAILED);
    }
  }
  function relogin() {
    let provider: Provider = 'google';
    try {
      const last = localStorage.getItem(PROVIDER_KEY);
      if (last === 'google' || last === 'github') provider = last;
    } catch {
      // 기본 제공자로 간다.
    }
    void signIn(provider);
  }
  /** 로그아웃: 아직 올라가지 않은 변경이 있으면 먼저 확인한다(E22). */
  function signOut() {
    if (s && (s.unsaved || cloudDirty(s))) setUpload({ phase: 'logout' });
    else void auth.current?.signOut();
  }
  // ---------- F6-1 화면 이동(§4.1): 세션 명령이 지금 계정·최신 요청에서 성공했을 때만 화면·탭을 함께 바꾼다 ----------
  const homeButton = () => document.querySelector<HTMLElement>('.tabbar [aria-label="홈"]');
  function syncFileUrl(ps: ProjectSession) {
    const projectId = ps.active?.id, documentId = ps.doc?.documentId;
    const link = ps.linkOf(projectId);
    if (projectId && documentId && link && LINK_UUID.test(documentId) && ps.isPublishedDocument) {
      const target = { projectId, documentId };
      linkOwner(target, link.userId);
      writeFileUrl(target);
    } else writeFileUrl(null);
  }
  function dismissFileLink() {
    navSeq.current++;
    session.current?.cancelOpen();
    session.current?.park();
    writeFileUrl(null, true);
    setView('home');
    setLinkState(null);
  }
  /**
   * 최근 항목·템플릿으로 나간다: 지금 편집을 flush하고(실패면 편집기 유지) 잠금을 내려놓는다. 진입 때 R1을 다시 읽는다.
   * 진행 중에는 세션의 `busy`가 재진입을 막는다.
   */
  async function goPage(page: Page, toTitle = true) {
    const ps = session.current;
    if (!ps || viewRef.current === page || ps.busy || ps.switching) return;
    if (stuckPage) {
      setStuckPage(null);
      setError('');
    }
    const seq = ++navSeq.current;
    finishFileEdit();
    const ok = await ps.leave();
    if (seq !== navSeq.current) return;
    if (!ok) {
      // 저장 충돌은 다시 써도 풀리지 않으므로 기존 충돌 안내만 둔다.
      if (ps.status === 'error') setStuckPage(page);
      return;
    }
    if (viewRef.current === 'templates' && page !== 'templates')
      detachGalleryEntry(galleryMemory, window.history.state?.dyhTpl);
    focusTitle.current = toTitle;
    setView(page);
    writeFileUrl(null, false, page === 'templates');
    if (ps.cloud) void ps.refreshList();
  }
  // ---------- TPL-1c 템플릿 가져오기(명세 §6.1): 원본 준비 → 대상 진입 → 권한 재확인 → 새 파일·파츠 추가 ----------
  function closeImport() {
    templateJob.current?.abort();
    templateJob.current = null;
    setImporting(null);
  }
  async function runImport(target: Target) {
    const ps = session.current, request = importing;
    if (!ps || !request || templateJob.current || ps.busy || ps.switching) return;
    const job = new AbortController();
    templateJob.current = job;
    const cloud = ps.cloud;
    let seq = navSeq.current;
    /** 이 요청이 아직 최신이다: 취소·다른 이동·계정 교체가 없다 */
    const live = () => !job.signal.aborted && seq === navSeq.current && cloud === ps.cloud;
    const unavailable = '편집 가능한 프로젝트를 선택해 주세요';
    let touched = false, done = false;
    setError('');
    setImporting((v) => v && { ...v, busy: true, error: '' });
    try {
      // 정제·렌더 도구는 가져올 때만 읽는다(주 번들에 넣지 않는다)
      const { prepareTemplate } = await import('./templates/importTemplate');
      const prepared = await prepareTemplate(request.item, request.width, job.signal, request.combo);
      if (!live()) return;
      seq = ++navSeq.current;
      touched = true;
      const id = 'id' in target ? target.id : await ps.create(target.name);
      if (!live()) return;
      if (!id) throw Error('프로젝트를 만들지 못했어요. 다시 시도해 주세요.');
      const entered = await ps.enter(id);
      if (!live()) return;
      if (!entered || !ps.canWriteProject(id) || ps.collaborationBlocked || ps.historyView || ps.heldDraft ||
        ps.status === 'conflict' || (ps.linkOf(id) && ps.cloud?.sync.status(id, ps.doc?.documentId) === 'conflict'))
        throw Error(unavailable);
      if (prepared.kind === 'part') {
        const part = makePart(id, request.item.title, 'html', prepared.leaves);
        await ps.addPart(part, job.signal);
        done = ps.parts.some((p) => p.id === part.id);
        if (done) ps.notice = `‘${part.name}’ 파츠를 추가했어요. 파츠 목록에서 캔버스로 끌어 놓을 수 있어요.`;
      } else {
        // 파일을 더할 수 없으면 멈춘다. 기존 문서 교체로 넘어가지 않는다.
        if (!ps.deviceFiles) throw Error(unavailable);
        const previous = ps.doc?.documentId;
        const choice = request.combo && activeChoice(galleryMemory.brief, galleryMemory.selection.rev);
        done = await ps.addImportedDocument(prepared.document, job.signal);
        // 커밋 뒤 이동한 경우에도 저장은 성공할 수 있다. 기존 파일에는 연결하지 않는다.
        const file = ps.doc;
        if (live() && done && request.combo && choice && file?.projectId === id && file.documentId !== previous) {
          const role = ps.linkOf(id)?.role;
          templateLinks.current.set(file.documentId, {
            projectId: id, shared: !!role && role !== 'owner', choice, mode: request.combo.mode,
          });
        }
      }
      if (!live()) return;
      if (!done) throw Error('저장하지 못했어요. 저장 공간이나 저장 충돌을 확인해 주세요.');
      touch(id);
      setTabs((t) => withTab(t, id));
      if (prepared.kind === 'part') setTab('parts');
      detachGalleryEntry(galleryMemory, window.history.state?.dyhTpl);
      syncFileUrl(ps);
      focusTitle.current = false;
      setImporting(null);
      setView('editor');
      requestAnimationFrame(() => document.getElementById(tabId(id))?.focus());
    } catch (err) {
      if (!live()) return;
      const text = err instanceof Error ? err.message : String(err);
      setImporting((v) => v && { ...v, busy: false, error: text === SOURCE_INVALID ? '템플릿을 열 수 없어요. 다시 시도해 주세요.' : text });
    } finally {
      if (templateJob.current === job) templateJob.current = null;
      // 가져오지 못했고 다른 이동이 없었으면 열었던 편집 잠금을 내려놓고 템플릿에 남는다
      if (touched && !done && seq === navSeq.current && viewRef.current === 'templates') void ps.leave();
    }
  }
  /** 사이드바 `편집기`: 마지막으로 쓴 열린 프로젝트를 다시 연다. 없으면 최근 항목에서 고르게 한다. */
  function goEditor() {
    const last = [...shownTabs].sort((a, b) => (used.current.get(b) ?? 0) - (used.current.get(a) ?? 0))[0];
    if (last) void openTab(last);
    else void goPage('home');
  }
  /** 사이드바에서 열린 프로젝트로: 탭과 같은 경로로 열고, 누른 항목이 사라지므로 초점을 선택된 탭에 둔다. */
  async function openTab(id: string) {
    const ps = session.current;
    if (!ps || ps.busy || ps.switching) return;
    if (await enterProject(id)) requestAnimationFrame(() => document.getElementById(tabId(id))?.focus());
  }
  /** 탭·카드로 편집기에 들어간다. 이미 열린 탭이면 탭을 새로 만들지 않고 활성화만. */
  async function enterProject(id: string, seq = ++navSeq.current) {
    const ps = session.current;
    finishFileEdit();
    if (!ps || !(await ps.enter(id)) || seq !== navSeq.current) return false;
    touch(id);
    setTabs((t) => withTab(t, id));
    syncFileUrl(ps);
    setView('editor');
    return true;
  }
  function selectTab(id: string) {
    const ps = session.current;
    if (!ps || ps.busy || ps.switching) return;
    if (viewRef.current === 'editor' && ps.active?.id === id) return;
    void enterProject(id);
  }
  /**
   * 탭 닫기(목록에서만, 데이터 유지). 편집 중인 탭이면 오른쪽 → 왼쪽 인접 탭을 열고 없으면 Home. 인접 탭이 안 열리면 그대로 둔다.
   * 닫은 뒤 초점은 인접 탭(없으면 Home 버튼)으로 간다.
   */
  async function closeTab(id: string) {
    const ps = session.current;
    if (!ps) return;
    const list = tabsRef.current.filter((x) => ps.projects.some((p) => p.id === x));
    const i = list.indexOf(id);
    if (i < 0) return;
    const neighbor = list[i + 1] ?? list[i - 1] ?? null;
    const refocus = () =>
      requestAnimationFrame(() => (neighbor ? document.getElementById(tabId(neighbor)) : homeButton())?.focus());
    if (!(viewRef.current === 'editor' && ps.active?.id === id)) {
      setTabs((t) => t.filter((x) => x !== id));
      refocus();
      return;
    }
    if (ps.busy || ps.switching) return;
    const seq = ++navSeq.current;
    if (neighbor) {
      if (!(await enterProject(neighbor, seq))) return;
    } else {
      finishFileEdit();
      if (!(await ps.leave()) || seq !== navSeq.current) return;
      setView('home');
      writeFileUrl(null);
      if (ps.cloud) void ps.refreshList();
    }
    setTabs((t) => t.filter((x) => x !== id));
    refocus();
  }
  /**
   * Home 카드 열기(§3.5). 원격 전용은 Home에 머문 채 받고(카드 안 진행·실패·Esc 취소), 설치하고 실제로 연 뒤에만 탭·편집기를 바꾼다.
   */
  async function openItem(id: string) {
    const ps = session.current;
    if (!ps || ps.busy) return;
    const item = ps.listing.find((x) => x.id === id);
    if (!item || item.kind === 'blocked') return;
    const seq = ++navSeq.current,
      cloud = ps.cloud;
    if (item.kind === 'remote') {
      await ps.openRemote(id);
      if (seq !== navSeq.current || cloud !== ps.cloud || ps.active?.id !== id) return;
    }
    await enterProject(id, seq);
  }
  function newProject() {
    const ps = session.current;
    if (!ps || ps.busy || ps.switching) return;
    setNameAsk({
      kind: 'create',
      title: '새 프로젝트',
      initial: '새 프로젝트 ' + (ps.projects.length + 1),
      returnTo: document.activeElement as HTMLElement | null,
      account: ps.cloud?.user.id ?? '',
    });
  }
  function renameProject(id: string, returnTo: HTMLElement | null) {
    const ps = session.current;
    const p = ps?.projects.find((x) => x.id === id);
    if (!ps || !p || ps.busy || ps.switching) return;
    setNameAsk({ kind: 'rename', id, title: '이름 변경', initial: p.name, returnTo, account: ps.cloud?.user.id ?? '' });
  }
  /** 이름 창 확인: 실패 문구(없으면 '')를 돌려주면 창에 남는다. 성공이면 null. */
  async function submitName(ask: NameAsk, name: string): Promise<string | null> {
    const ps = session.current;
    if (!ps) return '';
    if (ask.kind === 'rename') {
      const p = ps.projects.find((x) => x.id === ask.id);
      if (!p) return '프로젝트를 찾을 수 없어요.';
      if (p.name === name) return null;
      const out = await ps.renameById(p.id, name);
      return out.ok ? null : out.error;
    }
    const seq = ++navSeq.current;
    const id = await ps.create(name);
    if (!id) return '프로젝트를 만들지 못했어요. 다시 시도해 주세요.';
    if (seq === navSeq.current) await enterProject(id, seq);
    return null;
  }
  /** 삭제(확인 후). 편집 중인 프로젝트면 오른쪽 → 왼쪽 인접 탭, 없으면 Home. Home에서는 그 카드·탭만 사라진다. */
  async function deleteProject(id: string) {
    const ps = session.current;
    const p = ps?.projects.find((x) => x.id === id);
    if (!ps || !p || ps.busy || ps.switching || ps.projects.length < 2) return;
    let parts = 0;
    try {
      parts = await ps.countParts(id);
    } catch {
      // 개수를 못 세도 확인 문구만 달라질 뿐 삭제 판단은 사용자에게 맡긴다.
    }
    if (
      !ps.projects.some((x) => x.id === id) ||
      !confirm(
        `'${p.name}' 프로젝트를 삭제할까요?\n이 프로젝트의 파츠 ${parts}개와 저장된 작업이 함께 삭제됩니다.` +
          (ps.linkOf(id) ? '\n클라우드에서도 삭제돼요.' : '')
      )
    )
      return;
    const editing = viewRef.current === 'editor' && ps.active?.id === id;
    const list = tabsRef.current.filter((x) => ps.projects.some((q) => q.id === x));
    const at = list.indexOf(id);
    const next = editing && at >= 0 ? (list[at + 1] ?? list[at - 1] ?? null) : null;
    const seq = ++navSeq.current;
    const out = await ps.removeById(id, next);
    if (!out.ok) {
      if (out.error) setError(out.error);
      return;
    }
    setTabs((t) => t.filter((x) => x !== id));
    if (!editing || seq !== navSeq.current) return;
    if (next && ps.active?.id === next) touch(next);
    else if (!next) {
      // 남은 탭이 없으면 Home으로 간다(세션은 최근 프로젝트를 열어 두고 잠금을 내려놓는다).
      if (!(await ps.leave())) ps.park();
      if (seq === navSeq.current) setView('home');
    }
  }
  function uploadOne(id: string) {
    rememberAsked();
    void runUpload([id], false);
  }
  function toggleGroup(id: string) {
    setFolded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  function layerButton(ed: Editor, n: Leaf, pressed: boolean, child = false) {
    return (
      <button
        key={n.id}
        className={child ? 'layer in' : 'layer'}
        title={n.name}
        data-layout-ignore="G3: 레이어 행 높이 고정을 위한 한 줄 말줄임(전체 이름은 title)"
        aria-pressed={pressed}
        onClick={() => ed.select([n.id])}
      >
        {n.name}
      </button>
    );
  }
  /** 저장 표찰 + 필요하면 [다시 시도]·[다시 로그인](F5-3 §4.1·§4.2) */
  function saveBadge(ps: ProjectSession) {
    const id = ps.active?.id;
    const sync: SyncStatus = ps.cloud && id && ps.linkOf(id) ? ps.cloud.sync.status(id, ps.doc?.documentId) : 'local';
    if (ps.heldDraft && ps.linkOf(id)?.role !== 'viewer')
      return <button ref={conflictButton} className="save-state" data-align-group="tbRow:center-y@1150"
        onClick={() => void openConflict()}>보류한 변경 확인</button>;
    if (ps.readOnlyProject)
      return <span className="save-state" role="status" data-align-group="tbRow:center-y@1150">보기 전용이에요</span>;
    const local = ps.status as Exclude<SaveStatus, 'off'>;
    // 로컬 저장 실패·충돌이 우선. 아니면 동기화 상태(로컬 저장 대기 중이면 동기화 중…)
    const useSync = sync !== 'local' && local !== 'error' && local !== 'conflict';
    const text = !useSync
      ? SAVE_LABEL[local]
      : sync === 'synced' && local !== 'saved'
        ? SYNC_LABEL.syncing
        : SYNC_LABEL[sync];
    if (useSync && sync === 'conflict')
      // 클라우드 프레임/문서 차단: 표찰 자리의 버튼이 충돌 창을 연다(§9).
      return (
        <button
          ref={conflictButton}
          className="save-state conflict"
          aria-haspopup="dialog"
          data-align-group="tbRow:center-y@1150"
          onClick={() => void openConflict()}
        >
          {text}
        </button>
      );
    return (
      <>
        <span
          className="save-state"
          role="status"
          tabIndex={-1}
          title={sync === 'error' || sync === 'offline' ? ps.cloud!.sync.errorText(id!, ps.doc?.documentId) || undefined : undefined}
          data-align-group="tbRow:center-y@1150"
        >
          {text}
        </span>
        {useSync && (sync === 'error' || sync === 'offline') && (
          <button data-align-group="tbRow:center-y@1150" onClick={() => ps.cloud?.sync.retry(id!)}>
            다시 시도
          </button>
        )}
        {useSync && sync === 'expired' && (
          <button data-align-group="tbRow:center-y@1150" onClick={relogin}>
            다시 로그인
          </button>
        )}
      </>
    );
  }
  /** 지금 프레임의 PNG+JSON을 저장하고 그 장면을 돌려준다. 그 사이 화면이 바뀌었으면 저장하지 않고 null. */
  async function exportSnapshot(alive: () => boolean, requests: Annotation[] = []) {
    if (!board || !e || busy || compare || exportLock.current || s?.collaborationBlocked) return null;
    // 진입 시 한 스냅샷(보드·리프·그룹·프레임)을 캡처한다: 내보내는 동안 화면이 바뀌어도 ID와 PNG가 섞이지 않는다.
    const nodes = e.nodes,
      groups = e.groupList(),
      meta = s?.frameMeta;
    const frameMeta: ExportFrame | undefined =
      meta && meta.variantId !== 'single'
        ? {
            variantId: meta.variantId,
            stateId: meta.stateId,
            kind: meta.kind,
            baseStateId: meta.baseStateId,
          }
        : undefined;
    const context = s?.deviceFiles ? s.fileContext() : null;
    const epoch = e.epoch;
    exportLock.current = true;
    setSaving(true);
    setError('');
    try {
      return await download(board, nodes, groups, frameMeta, () => alive() && !s?.collaborationBlocked &&
        (!context || s?.fileContext() === context && e.epoch === epoch && (!s.linkOf(s.active?.id) ||
          s.linkOf(s.active?.id)?.role === 'owner' || auth.current?.state.status === 'signed-in' &&
          auth.current.state.user.id === s.cloud?.user.id)),
        requests.length ? { frame: requestFrame(), requests } : undefined) ?? null;
    } catch (err) {
      if (!context || (s?.fileContext() === context && e.epoch === epoch)) throw err;
      return null;
    } finally {
      exportLock.current = false;
      setSaving(false);
    }
  }
  async function save() {
    try {
      await exportSnapshot(() => true);
    } catch (err) {
      setError('내보내기에 실패했어요: ' + String(err));
    }
  }
  async function saveForRequest(alive: () => boolean, requests: Annotation[]): Promise<SavedImage | null> {
    const epoch = e?.epoch,
      annotations = e?.annotations;
    const scene = await exportSnapshot(
      () => alive() && e?.epoch === epoch && e?.annotations === annotations, requests);
    return scene && { ...scene.image, exportedAt: scene.exportedAt };
  }
  /** MCP로 읽게 할 대상(명세 §6.2): 게시·동기화가 끝난 지금 프레임만. */
  async function readMcpTarget(refresh: boolean): Promise<McpRead> {
    const unpublished = { blocked: '클라우드에 올려 동기화한 파일만 MCP로 읽을 수 있어요' };
    if (!s?.cloud) return unpublished;
    if (refresh && !(await s.refreshHistoryTarget())) {
      return { blocked: '최신 동기화 상태를 확인하지 못했어요. 다시 확인해 주세요' };
    }
    const target = await s.historyTarget();
    if (!target) return unpublished;
    const sync = s.cloud.sync.status(target.projectId, target.documentId);
    if (sync === 'offline') return { blocked: '오프라인이에요. 연결한 뒤 다시 확인해 주세요' };
    if (sync === 'expired') return { blocked: '다시 로그인한 뒤 확인해 주세요' };
    if (sync === 'conflict') return { blocked: '충돌을 먼저 해결해 주세요' };
    if (target.dirty || sync !== 'synced') return { blocked: '동기화 후 다시 확인해 주세요' };
    return { target };
  }
  // ---------- 렌더 때 정규화(F6-1 §4.1): 탭·이름 창은 지금 계정의 보이는 프로젝트로만 본다 ----------
  const account = s?.cloud?.user.id ?? '';
  const shownTabs = s ? tabs.filter((id) => s.projects.some((p) => p.id === id) &&
    (!s.linkOf(id) || s.linkOf(id)?.role === 'owner' || auth.current?.state.status === 'signed-in' &&
      auth.current.state.user.id === account)) : [];
  // 편집기 밖 경계: 숨은 캔버스의 inert·드롭·단축키·상단 상태를 모두 이 값으로 막는다. 안내 창은 최근 항목 위에 뜬다.
  const nonEditor = view !== 'editor' || !!linkState || !!invite || inviteFailed || !!s?.revokedActive;
  const templates = view === 'templates' && !linkState && !invite && !inviteFailed && !s?.revokedActive;
  const home = nonEditor && !templates;
  const active = s?.active ?? null;
  const signedIn = auth.current?.state.status === 'signed-in' && auth.current.state.user.id === account;
  const cloudApi = signedIn ? s?.cloud?.api ?? null : null;
  const shareTarget = sharing && cloudApi === sharing.api && !templates && nonEditor === sharing.home &&
    (nonEditor ? s?.listing.find((item) => item.id === sharing.pid && item.kind !== 'blocked' && item.kind !== 'device') :
      active?.id === sharing.pid && s?.linkOf(sharing.pid) && active);
  const visibleShare = shareTarget ? sharing : null;
  const pid = nonEditor ? visibleShare?.pid ?? null : active && s?.linkOf(active.id) ? active.id : null;
  const ownerEditor = !nonEditor && s?.linkOf(pid ?? undefined)?.role === 'owner';
  const collaboration = useCollaboration(cloudApi, pid, nonEditor ? '' : s?.fileContext() + '/' +
    (s?.frameKey?.variantId ?? '') + '/' + (s?.frameKey?.stateId ?? ''), ownerEditor, (signal, lock) =>
      s && pid ? s.checkCollaboration(pid, signal, lock) : Promise.resolve(false));
  const collaborationBlocked = !!s?.collaborationBlocked ||
    !!(active && s?.linkOf(active.id) && s.linkOf(active.id)?.role !== 'owner' && !cloudApi);
  const [galleryEpoch, resetGallery] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    if (!s?.revokedActive) return;
    templateLinks.current.clear();
    resetGallery();
    const denied = s.revokedActive;
    s.revokedActive = null;
    ++navSeq.current;
    setTabs((list) => list.filter((id) => id !== denied));
    setHistory(false);
    setSharing(null);
    setNameAsk(null);
    setView('home');
    writeFileUrl(null);
    s.park();
  }, [s, s?.revokedActive]);
  useLayoutEffect(() => {
    if (sharing && (!shareTarget || !cloudApi || !nonEditor && collaborationBlocked)) setSharing(null);
  }, [sharing, shareTarget, cloudApi, nonEditor, collaborationBlocked]);
  useLayoutEffect(() => { setShareCache({}); }, [cloudApi]);
  // 검색어는 탐색하는 동안만 유지한다. 편집기에 들어가거나 계정이 바뀌면 비운다.
  useLayoutEffect(() => setQuery(''), [account, nonEditor]);
  // 템플릿 검색·필터 기록도 계정이 바뀌면 버린다
  const galleryMemory = useMemo(newGalleryMemory, [account, galleryEpoch]);
  useLayoutEffect(() => { templateLinks.current.clear(); }, [account]);
  useLayoutEffect(() => {
    // 비활성 프로젝트의 접근 철회도 프로젝트 목록에 반영된다.
    if (!s) return;
    for (const [fileId, link] of templateLinks.current) {
      if (s.projects.some((p) => p.id === link.projectId)) continue;
      if (link.shared) {
        templateLinks.current.clear();
        resetGallery();
        return;
      }
      templateLinks.current.delete(fileId);
    }
  });
  // 계정 교체·권한 철회·파일 링크처럼 템플릿을 떠나면 대상 창과 대기 중인 가져오기를 버린다
  useLayoutEffect(() => closeImport(), [account, templates, galleryEpoch]);
  const importShown = templates && importing?.account === account ? importing : null;
  const importTargets = !importShown || !s ? [] : s.projects
    .filter((p) => s.canWriteProject(p.id) && (!s.linkOf(p.id) || s.linkOf(p.id)?.role === 'owner' || signedIn))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((p) => ({ id: p.id, name: p.name, cloud: !!s.linkOf(p.id) }));
  useLayoutEffect(() => {
    if (focusTitle.current && view !== 'editor')
      document.getElementById(view + '-title')?.focus({ preventScroll: view === 'templates' });
    focusTitle.current = false;
  }, [view]);
  useEffect(() => {
    const deadlines = Object.values(shareCache).map((entry) => entry.expires);
    if (!deadlines.length) return;
    const timer = setTimeout(() => setShareCache((cache) =>
      Object.fromEntries(Object.entries(cache).filter(([, entry]) => entry.expires > Date.now()))),
    Math.max(0, Math.min(...deadlines) - Date.now()));
    return () => clearTimeout(timer);
  }, [shareCache]);
  const cacheMembers = useCallback((members: SharingMember[]) => {
    if (!visibleShare) return;
    setShareCache((cache) => {
      const next = { ...cache };
      if (members.length > 1) next[visibleShare.pid] = { members: members.filter((person) => person.role !== 'owner'), expires: Date.now() + 30000 };
      else delete next[visibleShare.pid];
      return next;
    });
  }, [visibleShare]);
  const missingShare = useCallback(() => {
    setSharing(null);
    setError('찾을 수 없는 프로젝트예요');
    void session.current?.refreshList();
  }, []);
  function openShare(pid: string, trigger: HTMLElement | null) {
    if (cloudApi) setSharing({ pid, api: cloudApi, home: nonEditor, trigger });
  }
  function clearInvite(failed = false) {
    inviteFlow.current = failed;
    rememberInvite(null);
    setInvite(null);
    setInviteFailed(failed);
    setView('home');
  }
  inviteFragment.current = () => {
    if (!location.hash.startsWith('#invite=')) return;
    const next = readInvite();
    if (!next) return;
    inviteFlow.current = true;
    setInviteFailed(false);
    setInvite(next);
    setSharing(null);
    setLinkState(null);
    void goPage('home', false);
  };
  const authState = auth.current?.state;
  const inviteAccount = authState?.status === 'signed-in' || authState?.status === 'expired' ? authState.user.id : null;
  useLayoutEffect(() => {
    if (!invite) return;
    if (invite.userId && ((inviteAccount && invite.userId !== inviteAccount) || tabsReady && authState?.status === 'signed-out')) {
      clearInvite();
    } else if (!invite.userId && inviteAccount) {
      const bound = { ...invite, userId: inviteAccount };
      rememberInvite(bound);
      setInvite(bound);
    }
  }, [invite, inviteAccount, authState?.status, tabsReady]);
  useEffect(() => {
    if (!invite) return;
    const timer = setTimeout(() => clearInvite(true), Math.max(0, invite.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [invite]);
  useEffect(() => {
    if (nonEditor || !pid || !s) return;
    const offline = () => s.markAccessPending(pid);
    if (!navigator.onLine) offline();
    window.addEventListener('offline', offline);
    return () => window.removeEventListener('offline', offline);
  }, [nonEditor, pid, s]);
  const fileKey = !nonEditor && active && s?.deviceFiles ? JSON.stringify([account, active.id]) : '';
  const picker = fileKey && filePicker?.key === fileKey ? filePicker : null;
  const activeFile = s?.documents.find((row) => row.documentId === s.doc?.documentId);
  function closeFilePicker(focus = false) {
    filePickerJob.current++;
    setFilePicker(null);
    if (focus) fileTrigger.current?.focus();
  }
  useOutside(!!picker, [fileTrigger, filePanel], () => closeFilePicker());
  async function showFilePicker() {
    if (!s || !active || !fileKey || viewLocked || s.historyView) return;
    if (picker) {
      closeFilePicker();
      return;
    }
    const job = ++filePickerJob.current;
    setFilePicker({ key: fileKey, status: 'loading' });
    try {
      const rows = await s.readDocuments(active.id);
      if (job !== filePickerJob.current) return;
      if (!rows) closeFilePicker();
      else setFilePicker({ key: fileKey, status: 'ready' });
    } catch {
      if (job === filePickerJob.current) setFilePicker({ key: fileKey, status: 'error' });
    }
  }
  /** 진행 중인 글자 편집을 확정한다. 파일·화면을 옮기기 전에 불러야 마지막 입력이 저장에 들어간다. */
  function finishFileEdit() {
    const input = document.activeElement;
    if (input instanceof HTMLInputElement && input.classList.contains('inline-edit')) input.blur();
    editor.current?.finishText();
  }
  useEffect(() => {
    filePickerJob.current++;
    setFilePicker(null);
  }, [fileKey]);
  useEffect(() => {
    if (!fileKey || s?.doc || !s?.linkOf(active?.id)) {
      emptyFileProject.current = '';
      return;
    }
    if (!viewLocked && emptyFileProject.current !== fileKey) {
      emptyFileProject.current = fileKey;
      void showFilePicker();
    }
  });
  async function pickFile(documentId: string) {
    if (!s || !active || !picker || viewLocked) return;
    finishFileEdit();
    const job = ++filePickerJob.current;
    setFilePicker({ key: fileKey, status: 'opening' });
    setError('');
    const ok = await s.openDocument(active.id, documentId);
    if (job !== filePickerJob.current) return;
    if (ok) {
      syncFileUrl(s);
      closeFilePicker(true);
    }
    else setFilePicker({ key: fileKey, status: 'error' });
  }
  const selectedTab = !nonEditor && active && shownTabs.includes(active.id) ? active.id : null;
  const navLocked = !!s?.busy || !!switching;
  // 저장 실패가 풀렸거나 다른 화면이면 이후의 다른 오류에 이동 안내를 붙이지 않는다.
  const retryPage = !nonEditor && s?.status === 'error' ? stuckPage : null;
  // F6-2: 이력 패널은 클라우드 프로젝트·편집 모드에서만. 미리보기 중에는 내보내기·가져오기·놓기를 막는다.
  const historyView = s?.historyView ?? null;
  const zoomLoading = viewLocked || !!s?.opening || collaborationBlocked;
  const zoomEnabled = !!board && !zoomLoading && !previewing && !historyView && !compare;
  useLayoutEffect(() => {
    if (!e) return;
    e.viewLoading = zoomLoading;
    e.readonlyPreview = previewing || !!historyView || !!compare;
  }, [e, zoomLoading, previewing, historyView, compare]);
  const cloudState = s?.cloud && active ? s.cloud.sync.status(active.id, s.doc?.documentId) : 'local';
  const drawEnabled = zoomEnabled && !s?.readOnlyProject && (!active || !s?.linkOf(active.id) ||
    (s.cloud?.user.drawingVersion === 1 && !['offline','conflict','expired','error'].includes(cloudState)));
  const markEnabled = drawEnabled && (!active || !s?.linkOf(active.id) || s.cloud?.user.annotationVersion === 1);
  useLayoutEffect(() => {
    // 연결이 끊겨 도구만 막히면 적던 글을 먼저 확정한다. 쓰기 권한을 잃은 때는 남기지 않는다.
    if (!(drawEnabled && markEnabled) && zoomEnabled && !s?.readOnlyProject) e?.finishWriting();
    e?.allowDrawing(drawEnabled);
    e?.allowAnnotating(markEnabled);
    e?.concealMarks(previewing || !!compare);
  }, [e, drawEnabled, markEnabled, previewing, compare]);
  const historyShown = history && !collaborationBlocked && !nonEditor && !previewing && !!active && !!s?.cloud && !!s.linkOf(active.id);
  const exportOff = collaborationBlocked || !board || busy || saving || !!switching || !!compare || !!historyView;
  const shownAsk = nameAsk && nameAsk.account === account ? nameAsk : null;
  // AI 구현 요청은 편집할 수 있는 지금 프레임에서만 만든다(명세 §6.2). 내보내는 중(`saving`)에는 창을 닫지 않는다.
  const requestKey = [account, active?.id, s?.doc?.documentId, s?.frameKey?.variantId, s?.frameKey?.stateId].join('/');
  const requestAllowed = !!board && !nonEditor && !collaborationBlocked && !historyView && !compare && !previewing &&
    !s?.readOnlyProject;
  const inkMode = e?.tool === 'mark' && markEnabled ? 'mark' : e?.tool === 'draw' && drawEnabled ? 'draw' : undefined;
  const inkLabel = inkMode === 'mark' ? 'AI에게만 표시' : '시안에 추가';
  const requestShown = requestAllowed && request?.key === requestKey ? request : null;
  useLayoutEffect(() => {
    if (request && !requestShown) setRequest(null);
  }, [request, requestShown]);
  const requestFrame = (): HandoffFrame => {
    const meta = s?.frameMeta;
    const variant = doc?.variants.find((v) => v.id === meta?.variantId);
    return {
      fileName: board!.source.fileName,
      width: board!.artboard.width,
      height: board!.artboard.height,
      state: meta && meta.variantId !== 'single' ? {
        variantId: meta.variantId,
        stateId: meta.stateId,
        candidateLabel: variant?.label ?? meta.variantId,
        stateLabel: variant?.stateLabels[variant.stateIds.indexOf(meta.stateId)] || meta.stateId,
        kind: meta.kind,
        baseStateId: meta.baseStateId,
      } : null,
    };
  };
  // 저장할 키: 렌더마다 같은 값이면 쓰지 않는다.
  const tabsKey = shownTabs.join('\n');
  useEffect(() => {
    if (!tabsReady) return;
    try {
      localStorage.setItem(TABS_KEY, JSON.stringify(tabsKey ? tabsKey.split('\n') : []));
    } catch {
      // 저장 못 해도 이 세션에서는 탭을 그대로 쓴다.
    }
  }, [tabsReady, tabsKey]);
  useEffect(() => {
    // 편집기에 열린 프로젝트는 탭에 있어야 한다(외부 삭제 정리·계정 전환으로 다른 프로젝트가 열린 경우 포함).
    if (tabsReady && !nonEditor && active && !tabs.includes(active.id)) {
      touch(active.id);
      setTabs((t) => withTab(t, active.id));
    }
  });
  useEffect(() => {
    // Home·템플릿에서는 캔버스 단축키를 받지 않는다(편집기 키 처리기가 `data-canvas-keys=off` 조상을 건너뛴다).
    if (!nonEditor) return;
    document.body.dataset.canvasKeys = 'off';
    return () => {
      delete document.body.dataset.canvasKeys;
    };
  }, [nonEditor]);
  shortcut.current = (ev) => {
    // Ctrl/Cmd+Shift+E 내보내기: 편집기에서, 메뉴·창·입력 칸·IME 조합 밖에서만. 처리하면 기본 동작을 막는다.
    if (!(ev.ctrlKey || ev.metaKey) || !ev.shiftKey || ev.altKey || ev.code !== 'KeyE') return;
    if (ev.isComposing || nonEditor || shownAsk || upload || conflict || compare || requestShown) return;
    const t = ev.target as HTMLElement | null;
    if (t?.closest?.('input,textarea,select,[contenteditable=true],[role=menu],[role=dialog]')) return;
    ev.preventDefault();
    if (!exportOff) void save();
  };
  const menuEntries: MenuEntry[] =
    !s || !active
      ? []
      : [
          {
            type: 'item',
            label: 'HTML 가져오기…',
            disabled: !!switching || s.busy || busy || !!historyView || s.readOnlyProject,
            onSelect: () => file.current?.click(),
          },
          {
            type: 'radio',
            label: '렌더 폭',
            hint: width + 'px',
            options: WIDTHS.map((v) => ({ label: v + 'px', checked: v === width, onSelect: () => setWidth(v) })),
          },
          {
            type: 'item',
            label: '내보내기…',
            hint: IS_MAC ? '⌘⇧E' : 'Ctrl+Shift+E',
            disabled: exportOff,
            onSelect: () => void save(),
          },
          { type: 'separator' },
          ...(s.cloud && !s.linkOf(active.id)
            ? [
                {
                  type: 'item' as const,
                  label: uploading ? '올리는 중…' : '클라우드에 올리기',
                  disabled: s.busy || !!switching || uploading,
                  onSelect: () => uploadOne(active.id),
                },
                { type: 'separator' as const },
              ]
            : []),
          // F6-2 §5.1: F6-1 D3 예약 자리(클라우드 묶음, 관리 묶음 위). 클라우드에 연결된 프로젝트만
          ...(s.cloud && s.linkOf(active.id)
            ? [
                ...(cloudApi ? [{
                  type: 'item' as const,
                  label: '공유…',
                  onSelect: () => openShare(active.id, document.activeElement as HTMLElement | null),
                }] : []),
                {
                  type: 'item' as const,
                  label: '버전 이력 보기',
                  disabled:
                    cloudState === 'offline' || cloudState === 'conflict' || cloudState === 'expired' ||
                    previewing || !!compare || !!switching || s.busy,
                  title:
                    cloudState === 'offline'
                      ? '오프라인이라 이력을 볼 수 없어요'
                      : cloudState === 'conflict'
                        ? '충돌을 먼저 해결해 주세요'
                        : cloudState === 'expired'
                          ? '다시 로그인해 주세요'
                          : previewing || compare
                            ? '미리보기·비교를 닫은 뒤 열 수 있어요'
                            : undefined,
                  onSelect: () => setHistory(true),
                },
                { type: 'separator' as const },
              ]
            : []),
          {
            type: 'item',
            label: '이름 변경',
            disabled: s.busy || !!switching || s.readOnlyProject,
            onSelect: () => renameProject(active.id, document.activeElement as HTMLElement | null),
          },
          {
            type: 'item',
            label: '프로젝트 삭제',
            disabled: s.busy || !!switching || s.projects.length < 2 || !s.canDeleteProject(active.id),
            title: s.projects.length < 2 ? '마지막 프로젝트는 삭제할 수 없어요' : undefined,
            onSelect: () => void deleteProject(active.id),
          },
        ];
  const where = active ? (s?.linkOf(active.id) ? '클라우드' : '이 기기') : '';
  const fileName = board?.source.fileName;
  function togglePanel(open: boolean) {
    setLayers(open);
    // 접기·펴기 버튼이 바뀌므로 반대쪽 버튼으로 초점을 옮긴다.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>((open ? '.side-head' : '.float-btns') + ' [aria-label="좌측 패널"]')?.focus()
    );
  }
  const openTabs = shownTabs.map((id) => ({
    id,
    name: s!.projects.find((p) => p.id === id)!.name,
    cloud: !!s!.linkOf(id),
  }));
  const homeItems: HomeItem[] = [];
  if (s && home) {
    const remote = new Map((s.cloud?.sync.remote ?? []).map((r) => [r.id, r]));
    for (const l of s.listing) {
      if (l.kind !== 'device' && !cloudApi && (s.linkOf(l.id)?.role ?? remote.get(l.id)?.role) !== 'owner') continue;
      const p = s.projects.find((x) => x.id === l.id),
        r = remote.get(l.id);
      homeItems.push({
        id: l.id,
        name: l.name,
        kind: l.kind,
        createdAt: p?.createdAt ?? Date.parse(r?.createdAt ?? ''),
        updatedAt: p?.updatedAt ?? Date.parse(r?.updatedAt ?? ''),
        thumb: s.showProjectThumbnail(l.id) ? p?.thumbnailDataUrl : undefined,
        share: !!cloudApi && (l.kind === 'cloud' || l.kind === 'remote'),
        readOnly: !s.canWriteProject(l.id) || r?.role === 'viewer',
        canDelete: s.canDeleteProject(l.id),
        initials: cloudApi && s.canShowSharingSummary(l.id) && (shareCache[l.id]?.expires ?? 0) > Date.now() ? shareCache[l.id]?.members.slice(0, 3).map((person) =>
          Array.from(person.displayName.trim())[0]?.toUpperCase() ?? '공') : undefined,
        memberCount: shareCache[l.id]?.members.length,
      });
    }
  }
  const mcpAuth = auth.current?.state;
  const mcpApi = mcp && mcpAuth?.status === 'signed-in' && mcpAuth.user.id === mcp.userId &&
    s?.cloud?.user.id === mcp.userId ? s.cloud.api : null;
  const mcpDialog = mcp && (
    <McpSettings
      key={mcpApi ? mcp.userId : 'mcp-signed-out'}
      api={mcpApi}
      mcpUrl={mcpUrlOf()}
      skillUrl={skillUrlOf()}
      onClose={() => {
        writeIntro(mcp.userId);
        setMcp(null);
        document.querySelector<HTMLElement>('.account-avatar')?.focus();
      }}
    />
  );
  return (
    <main>
      <div className="mobile">데스크톱(폭 1150px 이상)에서 열어 주세요</div>
      <div
        className={'desktop' + (doc && !nonEditor ? ' has-frames' : '') + (nonEditor ? ' at-home' : '') + (collaborationBlocked ? ' collaboration-locked' : '') + (fileKey ? ' has-design-files' : '')}
        onDragOver={(ev) => {
          ev.preventDefault();
          // Home·템플릿에서는 파일·파츠를 받지 않는다(§4.1). 파츠는 캔버스 위에서만 놓을 수 있다.
          if (nonEditor) ev.dataTransfer.dropEffect = 'none';
          else if (ev.dataTransfer.types.includes(PART_MIME))
            ev.dataTransfer.dropEffect = stage.current?.contains(ev.target as Node)
              ? 'copy'
              : 'none';
        }}
        onDrop={(ev) => {
          ev.preventDefault();
          if (nonEditor || collaborationBlocked || s?.historyView || s?.readOnlyProject) return;
          if (ev.dataTransfer.types.includes(PART_MIME)) {
            const id = ev.dataTransfer.getData(PART_MIME);
            if (id && stage.current?.contains(ev.target as Node))
              void dropPart(id, ev.clientX, ev.clientY);
            return;
          }
          if (ev.dataTransfer.files.length > 0)
            void open(ev.dataTransfer.files[0]);
        }}
      >
        <TopTabBar
          tabs={openTabs}
          selected={selectedTab}
          home={home}
          locked={navLocked}
          onHome={() => void goPage('home')}
          onSelect={selectTab}
          onClose={(id) => void closeTab(id)}
          onNew={newProject}
        >
          {!nonEditor && !collaborationBlocked && !!board?.warnings.length && (
            <button
              className="tb-chip"
              aria-expanded={warnings}
              data-align-group="tbRow:center-y@1150"
              onClick={() => setWarnings(!warnings)}
            >
              경고 {board.warnings.length}
            </button>
          )}
          {!nonEditor && !collaborationBlocked && s && (s.status !== 'off' || s.readOnlyProject) && saveBadge(s)}
          {!nonEditor && (
            <ZoomControl key={String(zoomEnabled)} editor={zoomLoading ? null : e} enabled={zoomEnabled} />
          )}
          {auth.current && (
            <AccountControl
              state={auth.current.state}
              open={loginOpen}
              setOpen={setLoginOpen}
              onSignIn={signIn}
              onSignOut={signOut}
              onMcp={() => {
                if (s?.cloud) setMcp({ mode: 'settings', userId: s.cloud.user.id });
              }}
            />
          )}
        </TopTabBar>
        {s?.notice && (
          <div className="notice" role="status">
            {s.notice}{' '}
            <button
              onClick={() => {
                s.notice = '';
                refresh();
              }}
            >
              닫기
            </button>
          </div>
        )}
        {error && (
          <div className="notice" role="alert">
            {retryPage && '저장하지 못해 이동하지 않았어요. '}
            {error}{' '}
            {retryPage && (
              <button disabled={navLocked} onClick={() => void goPage(retryPage)}>
                다시 시도
              </button>
            )}{' '}
            <button
              onClick={() => {
                setError('');
                setStuckPage(null);
              }}
            >
              닫기
            </button>
          </div>
        )}
        <input
          type="file"
          hidden
          ref={file}
          accept=".html,.htm"
          onChange={(ev) => {
            void open(ev.target.files?.[0]);
            ev.target.value = '';
          }}
        />
        {s && (
          <WorkspaceNav
            view={templates ? 'templates' : home ? 'home' : 'editor'}
            projects={openTabs}
            current={selectedTab}
            locked={navLocked}
            query={query}
            searchRef={navSearch}
            onQuery={setQuery}
            onHome={(toTitle) => void goPage('home', toTitle)}
            onTemplates={() => void goPage('templates')}
            onEditor={goEditor}
            onProject={(id) => void openTab(id)}
          />
        )}
        <div
          className="editor-area"
          role="tabpanel"
          id={PANEL_ID}
          aria-labelledby={selectedTab ? tabId(selectedTab) : undefined}
          inert={nonEditor || !!linkState || collaborationBlocked}
        >
        {fileKey && s && (
          <div
            className="design-bar"
            data-canvas-keys="off"
            onKeyDown={(ev) => {
              if (ev.key !== 'Escape' || !picker) return;
              ev.stopPropagation();
              closeFilePicker(true);
            }}
          >
            <button
              ref={fileTrigger}
              className="design-trigger"
              type="button"
              aria-label={'시안 파일 목록' + (activeFile ? ' · ' + activeFile.title : '')}
              title={activeFile?.title}
              aria-expanded={!!picker}
              aria-controls={picker ? 'design-files' : undefined}
              aria-disabled={viewLocked || undefined}
              data-align-group="design-picker:right"
              onClick={() => void showFilePicker()}
            >
              <span data-layout-ignore="G3: 파일명 한 줄 말줄임(전체 이름은 버튼 이름)">{activeFile?.title ?? '시안 파일'}</span>
              <Svg small>{Icon.down}</Svg>
            </button>
            {picker && (
              <div ref={filePanel} id="design-files"
                role="navigation"
                aria-label="시안 파일"
                data-align-group="design-picker:right"
                data-layout-ignore="G1: 상단 버튼 아래로 열리는 파일 목록 팝오버"
              >
                <strong data-align-group="design-files:left">시안 파일</strong>
                {picker.status === 'loading' || picker.status === 'opening' ? (
                  <p role="status" data-align-group="design-files:left">시안 파일을 불러오는 중…</p>
                ) : picker.status === 'error' && (
                  <p role="alert" data-align-group="design-files:left">시안 파일을 열지 못했어요. 다시 선택해 주세요.</p>
                )}
                {s.documents.length === 0 && picker.status === 'ready' && (
                  <p data-align-group="design-files:left">아직 시안 파일이 없어요</p>
                )}
                {s.documents.map((row) => (
                  <button
                    key={row.documentId}
                    className="design-file"
                    type="button"
                    aria-current={row.documentId === s.doc?.documentId ? 'true' : undefined}
                    aria-disabled={viewLocked || picker.status === 'opening' || undefined}
                    data-align-group="design-files:left"
                    onClick={() => void pickFile(row.documentId)}
                  >
                    <span>{row.title}</span>
                    <time dateTime={new Date(row.updatedAt).toISOString()}>
                      {new Date(row.updatedAt).toLocaleString('ko-KR')}
                    </time>
                  </button>
                ))}
                {!s.readOnlyProject && <button
                  className="primary design-import"
                  type="button"
                  disabled={viewLocked}
                  data-align-group="design-files:left"
                  onClick={() => file.current?.click()}
                >HTML 가져오기</button>}
              </div>
            )}
          </div>
        )}
        {doc && frame && s && (
          <div className="frames" data-canvas-keys="off">
            <div
              className="candidates"
              role="tablist"
              aria-label="후보"
              data-align-group="frames:center-y@1150"
            >
              {doc.variants.map((v, i) => {
                const selected = v.id === frame.variantId,
                  name = candidateName(v);
                return (
                  <button
                    key={v.id}
                    role="tab"
                    id={'candidate-tab-' + v.id}
                    aria-selected={selected}
                    aria-controls={'candidate-panel-' + v.id}
                    aria-disabled={!!switching || busy || undefined}
                    aria-label={v.recommended ? name + ' (추천)' : name}
                    title={name}
                    tabIndex={selected ? 0 : -1}
                    data-layout-ignore="G3: 긴 후보 라벨은 탭 폭 제한 후 말줄임(전체 이름은 aria-label·title)"
                    onClick={() => pickCandidate(v.id)}
                    onKeyDown={(ev) => {
                      const to = nextTab(ev.key, i, doc.variants.length);
                      if (to < 0) return;
                      // 캔버스 단축키(방향키 이동)로 새지 않게 막는다. 방향키 선택도 같은 flush를 거친다.
                      ev.preventDefault();
                      pickCandidate(doc.variants[to].id, true);
                    }}
                  >
                    <span className="candidate-name">{name}</span>
                    {v.recommended && (
                      <span className="badge" aria-hidden="true">
                        추천
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <label className="frame-state" data-align-group="frames:center-y@1150">
              <span>상태</span>
              <select
                value={frame.stateId}
                aria-disabled={!!switching || busy || undefined}
                onChange={(ev) => {
                  if (!switching) void goFrame(frame.variantId, ev.target.value);
                }}
              >
                {(() => {
                  const v = doc.variants.find((x) => x.id === frame.variantId);
                  return v?.stateIds.map((id, k) => (
                    <option key={id} value={id}>
                      {v.stateLabels[k] || id}
                    </option>
                  ));
                })()}
              </select>
            </label>
            <span className="frame-status" role="status">
              {switching
                ? switching.phase === 'saving'
                  ? '저장 중…'
                  : '불러오는 중…'
                : ''}
            </span>
            {s.status === 'error' && !switching && (
              <span className="frame-error">
                저장하지 못했어요
                <button onClick={() => void s.retry()}>다시 시도</button>
              </span>
            )}
            {s.status === 'conflict' && (
              <span className="frame-error">다른 탭에서 먼저 저장했어요</span>
            )}
            <span className="spacer" />
            <div
              className="views"
              role="group"
              aria-label="보기 도구"
              data-align-group="frames:center-y@1150"
            >
              <button aria-pressed={!previewing} disabled={viewLocked} onClick={exitPreview}>
                편집
              </button>
              <button aria-pressed={previewing} disabled={viewLocked} onClick={enterPreview}>
                미리보기
              </button>
              <button
                ref={compareButton}
                disabled={viewLocked || !!compare || !board}
                onClick={() => void openCompare()}
              >
                비교
              </button>
            </div>
          </div>
        )}
        {warnings && !!board?.warnings.length && (
          <div className="notice">
            <ul>
              {board?.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
            <button onClick={() => setWarnings(false)}>닫기</button>
          </div>
        )}
        <div
          className="workspace"
          {...(doc && frame
            ? {
                role: 'tabpanel',
                id: 'candidate-panel-' + frame.variantId,
                'aria-labelledby': 'candidate-tab-' + frame.variantId,
              }
            : {})}
        >
          {layers && !previewing && (
            <aside
              className="layers"
              data-align-group="panels:top"
              data-layout-ignore="G1: 사이드바 내부 세로 스크롤 영역(overflow: auto)"
            >
              {active && (
                <div className="side-head" key={account} ref={sideHead}>
                  <div className="side-row">
                    <span
                      className="side-title"
                      title={active.name}
                      data-align-group="sideHead:center-y@1150;sideLeft:left"
                      data-layout-ignore="G3: 사이드바 폭 안 프로젝트 이름 말줄임(전체 이름은 title)"
                    >
                      {active.name}
                    </span>
                    <MenuButton
                      label="프로젝트 메뉴"
                      menuLabel="프로젝트 메뉴"
                      className="tb-icon"
                      alignGroup="sideHead:center-y@1150"
                      anchor={sideHead}
                      entries={menuEntries}
                    >
                      <Svg small>{Icon.down}</Svg>
                    </MenuButton>
                    <button
                      className="tb-icon"
                      aria-label="좌측 패널"
                      title="좌측 패널 접기"
                      aria-expanded={true}
                      data-align-group="sideHead:center-y@1150"
                      onClick={() => togglePanel(false)}
                    >
                      <Svg>{Icon.panel}</Svg>
                    </button>
                  </div>
                  <div
                    className="side-sub"
                    title={fileName || undefined}
                    data-align-group="sideLeft:left"
                    data-layout-ignore="G3: 파일명 한 줄 말줄임(전체 이름은 title)"
                  >
                    {where}
                    {fileName && ' · ' + fileName}
                  </div>
                </div>
              )}
              <div className="tabs" role="tablist" aria-label="좌측 패널">
                {TABS.map((t, i) => (
                  <button
                    key={t}
                    role="tab"
                    id={'tab-' + t}
                    aria-selected={tab === t}
                    aria-controls={'panel-' + t}
                    tabIndex={tab === t ? 0 : -1}
                    onClick={() => selectPanel(t)}
                    onKeyDown={(ev) => {
                      // WAI-ARIA APG 탭: 좌우 화살표로 옆 탭으로 이동·선택한다.
                      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
                      ev.preventDefault();
                      const next = TABS[(i + 1) % TABS.length];
                      selectPanel(next);
                      document.getElementById('tab-' + next)?.focus();
                    }}
                  >
                    {t === 'layers' ? '레이어' : `파츠 (${s?.parts.length ?? 0})`}
                  </button>
                ))}
              </div>
              {tab === 'layers' ? (
                <div role="tabpanel" id="panel-layers" aria-labelledby="tab-layers">
                  {e &&
                    layerRows(e.nodes).map((row) => {
                      if (row.type === 'leaf')
                        return layerButton(e, row.node, e.ids.includes(row.node.id));
                      // 한 단계 그룹 행(FR-GRP-02): 이름 = 묶음 선택, ▾/▸ = 자식 접기·펴기(S-26 펼침 버튼).
                      const name = e.groupName(row.id),
                        open = !folded.has(row.id),
                        members = row.children.map((n) => n.id),
                        whole = members.every((id) => e.ids.includes(id));
                      return (
                        <div key={row.id} className="layer-group">
                          <div className="group-row">
                            <button
                              className="caret"
                              aria-label={name + ' 하위 요소'}
                              aria-expanded={open}
                              aria-controls={'kids-' + row.id}
                              onClick={() => toggleGroup(row.id)}
                            >
                              {open ? '▾' : '▸'}
                            </button>
                            <button
                              className="group-name"
                              title={name}
                              data-layout-ignore="G3: 레이어 행 높이 고정을 위한 한 줄 말줄임(전체 이름은 title)"
                              aria-pressed={whole}
                              onClick={() => e.select(members)}
                            >
                              {name}
                            </button>
                          </div>
                          <div
                            id={'kids-' + row.id}
                            role="group"
                            aria-label={name}
                            hidden={!open}
                          >
                            {row.children.map((n) =>
                              layerButton(e, n, !whole && e.ids.includes(n.id), true)
                            )}
                          </div>
                        </div>
                      );
                    })}
                  {board && <p className="locked">배경 · 잠김</p>}
                </div>
              ) : (
                <PartsPanel
                  key={s?.active?.id ?? ''}
                  parts={s?.partRows ?? []}
                  thumbs={s?.thumbs}
                  remote={s?.partsState ?? null}
                  onThumb={(id) => s?.loadThumb(id)}
                  onRetry={() => void s?.refreshParts()}
                  ready={!!s && s.status !== 'off' && !s.busy && !switching && !s.readOnlyProject && !!s.active}
                  off={!!s && s.status === 'off' && !s.busy}
                  registering={registering}
                  hasSelection={!!e?.ids.length}
                  onRegisterHtml={registerHtml}
                  onSaveSelection={saveSelection}
                  onCancel={stopPart}
                  onDelete={deletePart}
                />
              )}
            </aside>
          )}
          <section
            className="stage"
            ref={stage}
            data-align-group={historyView || s?.collaborationUpdate ? 'stageCol:left,right' : undefined}
          >
            <canvas ref={canvas} />
            {e && drawEnabled && !nonEditor && (
              <ElementMenu key={account + '/' + e.epoch + '/' + e.tool} editor={e} />
            )}
            {s?.collaborationUpdate && !historyView && (
              <div className="history-band collaboration-band" data-align-group="stageCol:left,right">
                <span role={s.collaborationError ? 'alert' : 'status'}>{s.collaborationError || '새 저장'}</span>
                <button disabled={s.collaborationLoading || !!switching || !!compare || previewing}
                  onClick={() => void s.applyCollaborationUpdate()}>
                  {s.collaborationLoading ? '불러오는 중…' : s.collaborationError ? '다시 시도' : '새 내용 보기'}
                </button>
              </div>
            )}
            {historyView && (
              <div className="history-band" data-align-group="stageCol:left,right" role="status">
                <b>미리보기</b>
                <span>REV {historyView.revision} · 편집 잠금</span>
                <span className="history-esc">ESC로 닫기</span>
              </div>
            )}
            {!layers && !previewing && active && (
              <div className="float-btns" data-canvas-keys="off">
                <button
                  className="float-btn"
                  aria-label="좌측 패널"
                  title="좌측 패널 펴기"
                  aria-expanded={false}
                  data-align-group="floatBtns:top,height"
                  onClick={() => togglePanel(true)}
                >
                  <Svg>{Icon.panel}</Svg>
                </button>
                <MenuButton
                  key={account}
                  label={'프로젝트 메뉴: ' + active.name}
                  menuLabel="프로젝트 메뉴"
                  className="float-btn name"
                  alignGroup="floatBtns:top,height"
                  entries={menuEntries}
                >
                  <span className="float-name" data-layout-ignore="G3: 플로팅 버튼 최대 폭 안 이름 말줄임(전체 이름은 aria-label)">{active.name}</span>
                  <Svg small>{Icon.down}</Svg>
                </MenuButton>
              </div>
            )}
            {previewing && e && s && doc && frame && (
              <>
                <PreviewLayer
                  editor={e}
                  actions={s.frameMeta?.actions ?? []}
                  label={(() => {
                    const v = doc.variants.find((x) => x.id === frame.variantId);
                    const st = v?.stateLabels[v.stateIds.indexOf(frame.stateId)] || frame.stateId;
                    return (v?.label ?? frame.variantId) + ' · ' + st;
                  })()}
                  frameRef={previewFrame}
                  onAction={(a) => void runAction(a)}
                />
                <Toast text={toast} />
              </>
            )}
            {/* 미리보기 프레임 뒤에 두어 Tab 순서가 프레임 동작 → 내보내기가 되게 한다 */}
            {previewing && (
              <button className="primary main export-float" disabled={exportOff} onClick={save}>
                내보내기
              </button>
            )}
            {inline && !previewing && (
              <input
                className="inline-edit"
                aria-label="캔버스 글자"
                autoFocus
                defaultValue={inline.value}
                style={{
                  left: inline.x,
                  top: inline.y,
                  width: Math.max(64, inline.width),
                  fontSize: inline.size,
                }}
                onBlur={(ev) => {
                  const n = e?.nodes.find((n) => n.id === inline.id);
                  if (n?.text && ev.target.value !== n.text.content)
                    e?.update(n.id, {
                      text: { ...n.text, content: ev.target.value },
                    });
                  setInline(null);
                }}
                onKeyDown={(ev) => {
                  if (ev.key === 'Enter') ev.currentTarget.blur();
                  if (ev.key === 'Escape') {
                    ev.currentTarget.value = inline.value;
                    ev.currentTarget.blur();
                  }
                }}
              />
            )}
            {(!board || busy) && (
              <div className="empty">
                <h1>
                  {busy
                    ? '가져오는 중…'
                    : s?.busy
                      ? '프로젝트를 여는 중…'
                      : s?.readOnlyProject ? '아직 시안 파일이 없어요' : 'HTML 파일을 끌어 놓거나 선택'}
                </h1>
                {(busy || s?.busy || !s?.readOnlyProject) && <p>
                  {busy
                    ? '배경과 편집할 객체를 분리하고 있어요.'
                    : s?.busy
                      ? '저장된 작업을 불러오고 있어요.'
                      : '.html 또는 .htm · 최대 5MB'}
                </p>}
                {busy ? (
                  <button
                    onClick={() => {
                      pending.current?.abort();
                      pending.current = null;
                      setBusy(false);
                    }}
                  >
                    가져오기 취소
                  </button>
                ) : !s?.readOnlyProject && (
                  <button
                    className="primary"
                    onClick={() => file.current?.click()}
                  >
                    HTML 파일 선택
                  </button>
                )}
              </div>
            )}
            {!previewing && inkMode && (
                <nav className="drawing-tools" role="toolbar" aria-label={inkLabel} data-align-group="drawBars:center-x@1150">
                  <span>{inkLabel}</span>
                  {(Object.keys(drawNames) as DrawTool[]).map(tool =>
                    <button key={tool} data-align-group="drawTools:center-y@1150"
                      title={drawNames[tool]} aria-pressed={e?.drawTool === tool}
                      onClick={() => e?.chooseDrawing(tool, inkMode)}>{drawNames[tool]}</button>)}
                </nav>
            )}
            {!previewing && (
              <nav role="toolbar" aria-label="편집 도구" data-align-group={inkMode ? 'drawBars:center-x@1150' : undefined}>
                <button
                  data-align-group="editTools:center-y@1150"
                  aria-label="선택"
                  title="선택 (V)"
                  aria-pressed={e?.tool === 'select'}
                  onClick={() => e?.setTool('select')}
                >
                  <svg aria-hidden="true" viewBox="0 0 16 16">
                    <path d="M3.5 2.5l8.5 5.2-3.7 1.1-1.6 3.7z" />
                  </svg>
                  V
                </button>
                <button
                  data-align-group="editTools:center-y@1150"
                  aria-label="마스킹"
                  title="마스킹 (M)"
                  disabled={s?.readOnlyProject}
                  aria-pressed={e?.tool === 'mask'}
                  onClick={() => e?.setTool('mask')}
                >
                  <svg aria-hidden="true" viewBox="0 0 16 16">
                    <path d="M2.5 3.5h11v9h-11z" />
                  </svg>
                  M
                </button>
                <button
                  data-align-group="editTools:center-y@1150"
                  aria-label="이동"
                  title="이동 (Space)"
                  aria-pressed={e?.tool === 'pan'}
                  onClick={() => e?.setTool('pan')}
                >
                  <svg aria-hidden="true" viewBox="0 0 16 16">
                    <path d="M8 2v12M2 8h12M8 2l-2 2m2-2 2 2" />
                  </svg>
                </button>
                <button
                  data-align-group="editTools:center-y@1150"
                  aria-label="돋보기"
                  title="좌클릭 확대 · 우클릭 축소"
                  disabled={!zoomEnabled}
                  aria-pressed={e?.tool === 'zoom'}
                  onClick={ev => {
                    e?.setTool('zoom');
                    if (ev.detail) ev.currentTarget.blur();
                  }}
                >
                  <svg aria-hidden="true" viewBox="0 0 24 24">
                    <path d="M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0M15 15l6 6M7 10h6M10 7v6" />
                  </svg>
                  돋보기
                </button>
                <button data-align-group="editTools:center-y@1150" aria-label="그리기"
                  title={drawEnabled ? '시안에 추가' : '편집 가능한 시안과 그리기를 지원하는 저장소가 필요해요'}
                  disabled={!drawEnabled} aria-pressed={e?.tool === 'draw'}
                  onClick={() => e?.chooseDrawing('rect')}>그리기</button>
                <button data-align-group="editTools:center-y@1150" aria-label="AI 표시"
                  title={markEnabled ? 'AI에게만 표시' : '편집 가능한 시안과 AI 표시를 지원하는 저장소가 필요해요'}
                  disabled={!markEnabled} aria-pressed={e?.tool === 'mark'}
                  onClick={() => e?.chooseDrawing('rect', 'mark')}>AI 표시</button>
                <button
                  data-align-group="editTools:center-y@1150"
                  aria-label="맨 앞으로"
                  title="맨 앞으로"
                  disabled={s?.readOnlyProject || !e?.ids.length}
                  onClick={() => e?.reorder(true, true)}
                >
                  <svg aria-hidden="true" viewBox="0 0 16 16">
                    <path d="M2.5 5.5h7v7h-7zM6.5 5V2.5h7v7H10" />
                  </svg>
                </button>
                <button
                  data-align-group="editTools:center-y@1150"
                  aria-label="실행 취소"
                  disabled={!e?.canUndo}
                  onClick={() => e?.undo()}
                >
                  ↶
                </button>
                <button
                  data-align-group="editTools:center-y@1150"
                  aria-label="다시 실행"
                  disabled={!e?.canRedo}
                  onClick={() => e?.undo(true)}
                >
                  ↷
                </button>
                <button data-align-group="editTools:center-y@1150" disabled={!board || zoomLoading} onClick={() => e?.fit()}>폭 맞춤</button>
              </nav>
            )}
          </section>
          {historyShown && s && active && (
            <HistoryPanel
              session={s}
              targetKey={active.id + '|' + (s.doc?.documentId ?? '') + '|' + (s.frameKey ? s.frameKey.variantId + '/' + s.frameKey.stateId : '')}
              sync={cloudState}
              waiting={s.unsaved || cloudState === 'syncing'}
              onClose={() => {
                setHistory(false);
                document.querySelector<HTMLElement>('.side-head [aria-label="프로젝트 메뉴"]')?.focus();
              }}
              onRelogin={relogin}
            />
          )}
          {!previewing && !historyShown && (
            <aside
              className="properties"
              data-align-group="panels:top"
              data-layout-ignore="G1: 사이드바 내부 세로 스크롤 영역(overflow: auto)"
            >
              <div className="export-head">
                <div className="export-row" data-align-group="xCol:left,right">
                  <button className="primary main" disabled={exportOff} onClick={save}>
                    내보내기
                  </button>
                  <button
                    className="impl-open"
                    disabled={exportOff || viewLocked || !!s?.readOnlyProject}
                    onClick={(ev) => setRequest({ key: requestKey, trigger: ev.currentTarget })}
                  >
                    AI 구현 요청
                  </button>
                </div>
              </div>
              {(e?.tool !== 'mark' || e.ids.length > 0) && <div className="section-title">속성</div>}
              <div data-align-group="xCol:left,right">
                {(e?.tool !== 'mark' || e.ids.length > 0) && <Inspector editor={e} />}
                {e && board && (e.tool === 'mark' || e.annotations.length > 0) && (
                  <Annotations editor={e} shared={!!active && !!s?.linkOf(active.id)}
                    canRequest={!exportOff && !viewLocked && !s?.readOnlyProject}
                    onRequest={(trigger) => setRequest({ key: requestKey, trigger, marked: true })} />
                )}
              </div>
            </aside>
          )}
        </div>
        {/* 선택되지 않은 후보 탭이 가리키는 빈 패널(탭 패턴의 aria-controls 대상, 시안과 같은 구조) */}
        {doc &&
          frame &&
          doc.variants
            .filter((v) => v.id !== frame.variantId)
            .map((v) => (
              <div
                key={v.id}
                role="tabpanel"
                id={'candidate-panel-' + v.id}
                aria-labelledby={'candidate-tab-' + v.id}
                hidden
              />
            ))}
        </div>
        {templates && <Gallery key={account + '/' + galleryEpoch} memory={galleryMemory} onHome={() => void goPage('home')}
          onImport={(item, width, trigger, combo) => setImporting({ item, width, combo, account, trigger, busy: false, error: '' })} />}
        {importShown && s && (
          <ImportTarget item={importShown.item} width={importShown.width} projects={importTargets}
            suggested={'새 프로젝트 ' + (s.projects.length + 1)} busy={importShown.busy} error={importShown.error}
            returnTo={importShown.trigger} onPick={(target) => void runImport(target)} onClose={closeImport} />
        )}
        {home && s && (
          <HomeView
            key={account}
            items={homeItems}
            signedIn={!!s.cloud}
            listFailed={s.listState === 'error'}
            opening={s.opening}
            failed={s.openFailed ? { id: s.openFailed, error: s.openError } : null}
            locked={s.busy}
            canDelete={s.projects.length > 1}
            uploading={uploading}
            query={query}
            onResetQuery={() => {
              setQuery('');
              navSearch.current?.focus();
            }}
            onNew={newProject}
            onOpen={(id) => void openItem(id)}
            onRename={renameProject}
            onUpload={uploadOne}
            onDelete={(id) => void deleteProject(id)}
            onRetryList={() => void s.refreshList()}
            onShare={openShare}
          />
        )}
        {!nonEditor && collaborationBlocked && (
          <section className="collaboration-offline" role="status">
            <h2>프로젝트 연결이 끊겼어요</h2>
            <p>접근 권한을 확인할 때까지 프로젝트 보기를 잠갔어요.</p>
            <button onClick={() => {
              if (pid && s?.cloud) void s.checkCollaboration(pid, s.cloud.sync.signal, true);
            }}>다시 시도</button>
          </section>
        )}
        {visibleShare && shareTarget && cloudApi && (nonEditor || !collaborationBlocked) && (
          <SharingDialog key={visibleShare.pid} api={cloudApi} pid={visibleShare.pid} userId={account}
            name={shareTarget.name} pulse={collaboration?.pulse ?? 0} presence={collaboration?.presence ?? null}
            connecting={collaboration?.state === 'connecting'}
            returnTo={visibleShare.trigger} close={() => setSharing(null)} onMembers={cacheMembers} onMissing={missingShare} />
        )}
        {(invite || inviteFailed) && (
          <InviteDialog invite={invite} failed={inviteFailed} api={invite?.userId === account ? cloudApi : null}
            login={signIn} close={() => clearInvite()} terminal={() => clearInvite(true)}
            accepted={async (signal) => {
              const ok = await s?.refreshList(signal);
              if (ok && !signal.aborted) clearInvite();
              return !!ok;
            }} />
        )}
        {shownAsk && (
          <NameDialog
            title={shownAsk.title}
            initial={shownAsk.initial}
            submitLabel={shownAsk.kind === 'create' ? '만들기' : '변경'}
            returnTo={shownAsk.returnTo}
            onSubmit={(name) => submitName(shownAsk, name)}
            onClose={() => setNameAsk(null)}
          />
        )}
        {compare && (
          <CompareDialog title={compare.title} cards={compare.cards} onClose={closeCompare} />
        )}
        {requestShown && e && (
          <ImplementationRequest key={requestShown.key} frame={requestFrame()} version={e.epoch}
            syncKey={cloudState + '/' + s?.status} annotations={e.annotations} initial={!!requestShown.marked}
            preview={(requests) => thumbnail(e.board!, [...e.nodes, ...requests.flatMap(leavesOf)])}
            onSaveFiles={saveForRequest} readMcp={readMcpTarget} returnTo={requestShown.trigger}
            onClose={() => setRequest(null)} />
        )}
        {linkState && (
          <CloudDialog
            title={linkState === 'login' ? '로그인하고 시안 파일 열기'
              : linkState === 'missing' ? '시안 파일을 찾을 수 없어요'
              : linkState === 'loading' ? '시안 파일을 불러오는 중…' : '시안 파일을 열지 못했어요'}
            body=""
            onEscape={dismissFileLink}
            actions={[
              ...(linkState === 'login' ? [
                { label: 'Google로 계속', onClick: () => void signIn('google') },
                { label: 'GitHub로 계속', onClick: () => void signIn('github') },
              ] : linkState === 'failed' ? [{ label: '다시 시도', onClick: () => retryLink.current() }] : []),
              { label: '홈으로 이동', onClick: dismissFileLink },
            ]}
          />
        )}
        {conflict && s && !nonEditor && !collaborationBlocked && (
          <CloudDialog
            title="다른 기기에서 먼저 바뀌었어요"
            body={conflictBody(conflict.target, activeFile?.title, s.doc)}
            busy={conflict.busy}
            error={conflict.error}
            onEscape={closeConflict}
            actions={[
              {
                label: '최신 내용 불러오기 (내 변경은 사본으로 보관)',
                primary: true,
                onClick: () => void resolve('latest'),
              },
              // 덮어쓰기는 프레임 충돌에서만(문서 충돌에는 버튼 없음).
              ...(conflict.target.key
                ? [{ label: '내 변경으로 덮어쓰기', onClick: () => void resolve('overwrite') }]
                : []),
              { label: '나중에 결정', onClick: closeConflict },
            ]}
          />
        )}
        {mcp?.mode === 'intro' && mcpApi && !upload && mcpDialog}
        {upload?.phase === 'logout' && (
          <CloudDialog
            title="로그아웃할까요?"
            body={LOGOUT_WARN}
            onEscape={() => setUpload(null)}
            actions={[
              {
                label: '로그아웃',
                primary: true,
                onClick: () => {
                  setUpload(null);
                  void auth.current?.signOut();
                },
              },
              { label: '취소', onClick: () => setUpload(null) },
            ]}
          />
        )}
        {upload && upload.phase !== 'logout' && (
          <CloudDialog
            title={
              upload.phase === 'done'
                ? '클라우드에 올리기'
                : `이 기기의 프로젝트 ${upload.ids.length}개를 클라우드에 올릴까요?`
            }
            body={
              upload.phase === 'ask'
                ? '올리지 않으면 이 기기에만 남아요. 나중에 프로젝트 메뉴에서 올릴 수 있어요.'
                : upload.phase === 'run'
                  ? `올리는 중… (${upload.at}/${upload.ids.length})`
                  : upload.text
            }
            busy={upload.phase === 'run'}
            onEscape={() => {
              if (upload.phase === 'ask') rememberAsked();
              setUpload(null);
            }}
            actions={
              upload.phase === 'done'
                ? [{ label: '닫기', primary: true, onClick: () => setUpload(null) }]
                : [
                    {
                      label: '올리기',
                      primary: true,
                      onClick: () => {
                        rememberAsked();
                        void runUpload(upload.ids, true);
                      },
                    },
                    {
                      label: '지금은 안 올려요',
                      onClick: () => {
                        rememberAsked();
                        setUpload(null);
                      },
                    },
                  ]
            }
          />
        )}
      </div>
      {mcp?.mode === 'settings' && mcpDialog}
    </main>
  );
}

import React, { useState, useRef, useEffect, useReducer } from 'react';
import { Editor } from './canvas/editor';
import { download, sceneFor, type ExportFrame } from './export/download';
import { Inspector } from './Inspector';
import { ProjectSession, type CloudLogin, type SaveStatus } from './store/session';
import { AccountControl, CloudDialog } from './CloudControls';
import { cloudConfig } from './cloud/config';
import { createAuth, LOGIN_FAILED, PROVIDER_KEY, type Auth, type Provider } from './cloud/auth';
import { CloudApi, fetchMe } from './cloud/api';
import { describe, recoverGate, syncClock, type ConflictTarget, type PartRow, type SyncStatus } from './cloud/sync';
import { StorageError, saveGate, type FrameKey, type Part } from './store/db';
import { EMPTY_PART, makePart, partName, place } from './store/parts';
import { restoreLeaves } from './store/serialize';
import { PartsPanel, PART_MIME } from './PartsPanel';
import { layerRows } from './canvas/groups.mjs';
import { glassGate } from './canvas/glass.mjs';
import type { Board, Leaf } from './model';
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
const NAME_MAX = 40;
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
function conflictBody(c: ConflictTarget, doc: { variants: { id: string; label: string; stateIds: string[]; stateLabels: string[] }[] } | null) {
  let what = '이 문서';
  if (c.key && c.key.variantId !== 'single') {
    const v = doc?.variants.find((x) => x.id === c.key!.variantId);
    const state = v?.stateLabels[v.stateIds.indexOf(c.key.stateId)] || c.key.stateId;
    what = `'${v?.label ?? c.key.variantId} · ${state}' 화면`;
  } else if (c.key) what = '이 화면';
  const d = c.info?.detail;
  const who = d?.source === 'ai' ? 'AI' : d?.updatedBy?.displayName;
  return (
    `${what}이 다른 기기에서${who ? ` ${who}님에 의해` : ''} 먼저 바뀌었어요. ` +
    '이 기기의 변경은 아직 클라우드에 반영되지 않았어요.'
  );
}

function candidateName({ id, label }: { id: string; label: string }) {
  const prefix = id + ' · ';
  return label.startsWith(prefix) ? label : prefix + label;
}

export function App() {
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
    [conflict, setConflict] = useState<Conflict | null>(null);
  const conflictJob = useRef<AbortController | null>(null);
  const [, refresh] = useReducer((n: number) => n + 1, 0);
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
    });
    session.current = s;
    e.onChange = () => s.changed();
    e.onGlassError = setError;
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
    // 로그인 상태와 세션 연결을 맞춘다(E18). 부팅이 끝나기 전 변화는 부팅 뒤 한 번에 맞춘다.
    let booted = false;
    let requestedUser: string | null = null;
    const reconcile = async () => {
      const login = loginOf();
      const userId = login?.user.id ?? null;
      if (userId !== requestedUser) {
        requestedUser = userId;
        setUpload(null);
        await s.setCloud(login);
      }
      if (userId && userId === requestedUser && s.cloud?.user.id === userId) void askUpload(s);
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
    // 원격 프로젝트를 받는 중 Esc는 대기 중인 읽기를 취소한다(§9).
    const escape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && s.opening) s.cancelOpen();
    };
    window.addEventListener('beforeunload', leave);
    window.addEventListener('keydown', escape);
    document.addEventListener('visibilitychange', hide);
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
      document.removeEventListener('visibilitychange', hide);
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
    if (!previewing && e?.readonly) e.setReadonly(false);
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
  function enterPreview() {
    if (!e || !s || !doc || viewLocked || previewing || compare) return;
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
    if (!input || !e || !s) return;
    // 부팅 복구·프로젝트 전환이 끝난 뒤에 가져온다(복구 결과가 가져온 내용을 덮지 않게).
    await s.idle();
    if (e.board && !confirm('현재 편집 내용이 사라집니다. 계속할까요?')) return;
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
      await s.replaceDocument(doc, request.signal);
    } catch (err) {
      if (!request.signal.aborted)
        setError(
          '가져오기에 실패했어요: ' +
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
    const target = await s.conflictTarget();
    if (target && s.active?.id === target.projectId) setConflict({ target, busy: false, error: '' });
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
  function newProject() {
    if (!s) return;
    const name = askName('새 프로젝트 이름', '새 프로젝트 ' + (s.projects.length + 1));
    if (name) void s.create(name);
  }
  function renameProject() {
    if (!s?.active) return;
    const name = askName('프로젝트 이름', s.active.name);
    if (name && name !== s.active.name) void s.rename(name);
  }
  async function deleteProject() {
    if (!s?.active || s.projects.length < 2) return;
    const { id, name } = s.active;
    let parts = 0;
    try {
      parts = await s.countParts();
    } catch {
      // 개수를 못 세도 확인 문구만 달라질 뿐 삭제 판단은 사용자에게 맡긴다.
    }
    if (
      s.active?.id === id &&
      confirm(
        `'${name}' 프로젝트를 삭제할까요?\n이 프로젝트의 파츠 ${parts}개와 저장된 작업이 함께 삭제됩니다.` +
          (s.linkOf(id) ? '\n클라우드에서도 삭제돼요.' : '')
      )
    )
      void s.remove();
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
    const sync: SyncStatus = ps.cloud && id && ps.linkOf(id) ? ps.cloud.sync.status(id) : 'local';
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
          data-align-group="header:center-y@1150"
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
          title={sync === 'error' || sync === 'offline' ? ps.cloud!.sync.errorText(id!) || undefined : undefined}
          data-align-group="header:center-y@1150"
        >
          {text}
        </span>
        {useSync && (sync === 'error' || sync === 'offline') && (
          <button data-align-group="header:center-y@1150" onClick={() => ps.cloud?.sync.retry(id!)}>
            다시 시도
          </button>
        )}
        {useSync && sync === 'expired' && (
          <button data-align-group="header:center-y@1150" onClick={relogin}>
            다시 로그인
          </button>
        )}
      </>
    );
  }
  async function save() {
    if (!board || !e || busy || compare || exportLock.current) return;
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
    exportLock.current = true;
    setSaving(true);
    setError('');
    try {
      await download(board, nodes, groups, frameMeta);
    } catch (err) {
      setError('내보내기에 실패했어요: ' + String(err));
    } finally {
      exportLock.current = false;
      setSaving(false);
    }
  }
  return (
    <main>
      <div className="mobile">데스크톱(폭 1150px 이상)에서 열어 주세요</div>
      <div
        className={doc ? 'desktop has-frames' : 'desktop'}
        onDragOver={(ev) => {
          ev.preventDefault();
          // 파츠는 캔버스 위에서만 놓을 수 있다(파일은 화면 어디에 놓아도 가져온다).
          if (ev.dataTransfer.types.includes(PART_MIME))
            ev.dataTransfer.dropEffect = stage.current?.contains(ev.target as Node)
              ? 'copy'
              : 'none';
        }}
        onDrop={(ev) => {
          ev.preventDefault();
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
        <header>
          <button
            aria-label="레이어 패널"
            aria-expanded={layers}
            onClick={() => setLayers(!layers)}
          >
            ◧
          </button>
          {!!s?.projects.length && (
            <div className="project" role="group" aria-label="프로젝트 관리">
              <select
                aria-label="프로젝트"
                value={s.active?.id ?? ''}
                disabled={s.busy || !!switching}
                // 드롭다운을 열 때마다 서버 목록을 다시 읽는다(실시간 폴링 없음, §5-1).
                onMouseDown={() => s.cloud && s.listState !== 'loading' && void s.refreshList()}
                onKeyDown={(ev) => {
                  if ((ev.key === 'ArrowDown' || ev.key === ' ' || ev.key === 'Enter') && s.cloud && s.listState !== 'loading')
                    void s.refreshList();
                }}
                onChange={(ev) => {
                  const id = ev.target.value;
                  const item = s.listing.find((x) => x.id === id);
                  if (item?.kind === 'remote') void s.openRemote(id);
                  else {
                    if (s.opening) s.cancelOpen();
                    void s.switchTo(id);
                  }
                }}
              >
                {s.listing.map((p) => (
                  <option key={p.id} value={p.id} disabled={p.kind === 'blocked'}>
                    {!s.cloud
                      ? p.name
                      : p.kind === 'device'
                        ? p.name + ' · 이 기기'
                        : p.kind === 'remote'
                          ? p.name + ' · 클라우드'
                          : p.kind === 'blocked'
                            ? p.name + ' · 클라우드(이 기기의 다른 프로젝트와 겹쳐 열 수 없어요)'
                            : p.name}
                  </option>
                ))}
              </select>
              <button
                aria-label="새 프로젝트"
                title="새 프로젝트"
                disabled={s.busy || !!switching}
                onClick={newProject}
              >
                +
              </button>
              <button
                title="프로젝트 이름 바꾸기"
                disabled={s.busy || !!switching || !s.active}
                onClick={renameProject}
              >
                이름
              </button>
              <button
                title={
                  s.projects.length < 2
                    ? '마지막 프로젝트는 삭제할 수 없어요'
                    : '프로젝트 삭제'
                }
                disabled={s.busy || !!switching || !s.active || s.projects.length < 2}
                onClick={() => void deleteProject()}
              >
                삭제
              </button>
              {s.cloud && s.active && !s.linkOf(s.active.id) && (
                <button
                  title="클라우드에 올리기"
                  disabled={s.busy || !!switching || uploading}
                  onClick={() => {
                    rememberAsked();
                    void runUpload([s.active!.id], false);
                  }}
                >
                  {uploading ? '올리는 중…' : '올리기'}
                </button>
              )}
              {s.cloud && (s.opening || s.openFailed || s.listState !== 'idle') && (
                <span className="project-status" role="status">
                  {s.opening ? (
                    '프로젝트를 불러오는 중…'
                  ) : s.openFailed ? (
                    <>
                      <span title={s.openError || undefined}>프로젝트를 열지 못했어요</span>
                      <button onClick={() => s.openFailed && void s.openRemote(s.openFailed)}>다시 시도</button>
                    </>
                  ) : s.listState === 'loading' ? (
                    '클라우드 프로젝트 불러오는 중…'
                  ) : (
                    <>
                      클라우드 프로젝트를 불러오지 못했어요
                      <button onClick={() => void s.refreshList()}>다시 시도</button>
                    </>
                  )}
                </span>
              )}
              <span className="crumb" aria-hidden="true">
                /
              </span>
            </div>
          )}
          <span
            className="filename"
            title={board?.source.fileName}
            data-layout-ignore="G3: 상단 바 한 줄 유지를 위한 파일명 말줄임(전체 이름은 title)"
          >
            {board?.source.fileName || 'Draw your HTML'}
          </span>
          <select
            aria-label="렌더 폭"
            value={width}
            onChange={(ev) => setWidth(+ev.target.value)}
          >
            {[390, 768, 1280, 1440, 1920].map((v) => (
              <option key={v} value={v}>
                {v}px
              </option>
            ))}
          </select>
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
          <button disabled={!!switching} onClick={() => file.current?.click()}>
            가져오기
          </button>
          <span className="spacer" />
          {!!board?.warnings.length && (
            <button
              aria-expanded={warnings}
              onClick={() => setWarnings(!warnings)}
            >
              경고 {board.warnings.length}
            </button>
          )}
          {s && s.status !== 'off' && saveBadge(s)}
          {auth.current && (
            <AccountControl
              state={auth.current.state}
              open={loginOpen}
              setOpen={setLoginOpen}
              onSignIn={signIn}
              onSignOut={signOut}
            />
          )}
          <output>{Math.round((e?.canvas.getZoom() || 1) * 100)}%</output>
          <button
            className="primary"
            data-align-group="header:center-y@1150"
            disabled={!board || busy || saving || !!switching || !!compare}
            onClick={save}
          >
            내보내기
          </button>
        </header>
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
            {error} <button onClick={() => setError('')}>닫기</button>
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
                  ready={!!s && s.status !== 'off' && !s.busy && !switching && !!s.active}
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
          <section className="stage" ref={stage}>
            <canvas ref={canvas} />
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
                      : 'HTML 파일을 끌어 놓거나 선택'}
                </h1>
                <p>
                  {busy
                    ? '배경과 편집할 객체를 분리하고 있어요.'
                    : s?.busy
                      ? '저장된 작업을 불러오고 있어요.'
                      : '.html 또는 .htm · 최대 5MB'}
                </p>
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
                ) : (
                  <button
                    className="primary"
                    onClick={() => file.current?.click()}
                  >
                    HTML 파일 선택
                  </button>
                )}
              </div>
            )}
            {!previewing && (
              <nav role="toolbar" aria-label="편집 도구">
                <button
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
                  aria-label="마스킹"
                  title="마스킹 (M)"
                  aria-pressed={e?.tool === 'mask'}
                  onClick={() => e?.setTool('mask')}
                >
                  <svg aria-hidden="true" viewBox="0 0 16 16">
                    <path d="M2.5 3.5h11v9h-11z" />
                  </svg>
                  M
                </button>
                <button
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
                  aria-label="맨 앞으로"
                  title="맨 앞으로"
                  disabled={!e?.ids.length}
                  onClick={() => e?.reorder(true, true)}
                >
                  <svg aria-hidden="true" viewBox="0 0 16 16">
                    <path d="M2.5 5.5h7v7h-7zM6.5 5V2.5h7v7H10" />
                  </svg>
                </button>
                <button
                  aria-label="실행 취소"
                  disabled={!e?.canUndo}
                  onClick={() => e?.undo()}
                >
                  ↶
                </button>
                <button
                  aria-label="다시 실행"
                  disabled={!e?.canRedo}
                  onClick={() => e?.undo(true)}
                >
                  ↷
                </button>
                <button onClick={() => e?.fit()}>폭 맞춤</button>
              </nav>
            )}
          </section>
          {!previewing && (
            <aside
              className="properties"
              data-align-group="panels:top"
              data-layout-ignore="G1: 사이드바 내부 세로 스크롤 영역(overflow: auto)"
            >
              <div className="section-title">속성</div>
              <Inspector editor={e} />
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
        {compare && (
          <CompareDialog title={compare.title} cards={compare.cards} onClose={closeCompare} />
        )}
        {conflict && s && (
          <CloudDialog
            title="다른 기기에서 먼저 바뀌었어요"
            body={conflictBody(conflict.target, s.doc)}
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
    </main>
  );
}

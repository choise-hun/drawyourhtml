// F6-2 버전 이력 패널(명세 §5.1, 시안 후보 A — 오른쪽 패널, 미리보기는 캔버스).
// - 대상은 지금 활성 클라우드 프레임 하나(R17). 프레임·프로젝트가 바뀌면 목록을 다시 읽고 늦은 응답은 버린다(요청 순번, 불변식 2).
// - 행을 고르면 세션이 그 revision(R18)을 캔버스에 읽기 전용으로 띄운다. `현재`·닫기·Esc는 보관한 편집 상태로 돌아간다.
// - 복원(R19)은 확인 창 없이(직전 상태가 이력에 남아 되돌릴 수 있음). 연타는 한 번만, 응답이 사라지면 같은 saveId·base로 다시 보낸다.
// - 예외 문구는 시안 `#except` 그대로.
import React, { useEffect, useRef, useState } from 'react';
import { CloudError, type HistoryList } from './cloud/api';
import { describe } from './cloud/sync';
import { sameHistoryTarget, type HistoryTarget, type ProjectSession } from './store/session';
import { Icon, Svg } from './TopTabBar';

const RESTORED = '복원했어요. 복원 전 상태는 이력에 남아 있어요.';
const NOTICE_MS = 2600;

type ListState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; target: HistoryTarget; data: HistoryList };
type RestoreState = 'idle' | 'restoring' | 'dirty' | 'conflict' | 'lost' | 'error';
/** 보낸 복원 요청(응답 유실 뒤 같은 saveId·base로 다시 보낸다) */
type Sent = { target: HistoryTarget; revision: number; saveId: string; base: number | null };

const pad = (n: number) => String(n).padStart(2, '0');
export function absoluteTime(iso: string) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function relativeTime(iso: string, now = Date.now()) {
  const d = new Date(iso),
    diff = Math.max(0, now - d.getTime());
  if (diff < 60_000) return '방금';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}분 전`;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (d.getTime() >= today.getTime()) return `${Math.floor(diff / 3_600_000)}시간 전`;
  if (d.getTime() >= today.getTime() - 86_400_000) return '어제';
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
}

export function HistoryPanel({
  session: s,
  targetKey,
  sync,
  waiting,
  onClose,
  onRelogin,
}: {
  session: ProjectSession;
  /** 활성 프로젝트·문서·프레임 키. 바뀌면 목록을 다시 읽는다 */
  targetKey: string;
  /** 활성 프로젝트의 반영 상태(오프라인·충돌·로그인 만료 장면) */
  sync: 'synced' | 'syncing' | 'offline' | 'error' | 'conflict' | 'expired' | 'local';
  /** 로컬 저장·서버 반영이 아직 끝나지 않음(복원 대기 안내) */
  waiting: boolean;
  onClose: () => void;
  onRelogin: () => void;
}) {
  const [list, setList] = useState<ListState>({ kind: 'loading' }),
    [selected, setSelected] = useState<number | null>(null),
    [previewing, setPreviewing] = useState(false),
    [previewError, setPreviewError] = useState(false),
    [restore, setRestore] = useState<RestoreState>('idle'),
    [errorText, setErrorText] = useState(''),
    [notice, setNotice] = useState('');
  const listSeq = useRef(0),
    listCtl = useRef<AbortController | null>(null),
    previewSeq = useRef(0),
    previewCtl = useRef<AbortController | null>(null),
    restoreCtl = useRef<AbortController | null>(null),
    sent = useRef<Sent | null>(null),
    restoring = useRef(false),
    noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    closeBtn = useRef<HTMLButtonElement>(null);
  const offline = sync === 'offline',
    expired = sync === 'expired';

  /** R17 다시 읽기. 더 새 요청이 있으면 늦은 응답을 버린다 */
  async function load() {
    const seq = ++listSeq.current;
    listCtl.current?.abort();
    const ctl = new AbortController();
    listCtl.current = ctl;
    setList({ kind: 'loading' });
    try {
      const target = await s.historyTarget();
      if (seq !== listSeq.current) return;
      if (!target) throw new Error('클라우드 프레임이 아니에요.');
      const data = await s.loadHistory(target, ctl.signal);
      if (seq !== listSeq.current || ctl.signal.aborted) return;
      setList({ kind: 'ready', target, data });
    } catch (err) {
      if (seq !== listSeq.current || ctl.signal.aborted || (err as Error)?.name === 'AbortError') return;
      setList({ kind: 'error' });
    }
  }

  /** 미리보기 거두기(편집 상태 복귀) */
  function backToCurrent() {
    previewSeq.current++;
    previewCtl.current?.abort();
    setPreviewing(false);
    setPreviewError(false);
    setSelected(null);
    s.endHistoryPreview();
  }

  // 대상이 바뀌거나 다시 연결되면 처음부터. 오프라인·만료 중에는 읽지 않는다.
  useEffect(() => {
    sent.current = null;
    restoring.current = false;
    restoreCtl.current?.abort();
    setRestore('idle');
    setSelected(null);
    setPreviewing(false);
    setPreviewError(false);
    previewSeq.current++;
    previewCtl.current?.abort();
    if (offline || expired) {
      listSeq.current++;
      listCtl.current?.abort();
      return;
    }
    void load();
    // 대상·연결 상태가 바뀔 때만 다시 읽는다.
  }, [targetKey, offline, expired]);

  useEffect(() => {
    closeBtn.current?.focus();
    return () => {
      listSeq.current++;
      previewSeq.current++;
      listCtl.current?.abort();
      previewCtl.current?.abort();
      restoreCtl.current?.abort();
      clearTimeout(noticeTimer.current);
      s.endHistoryPreview();
    };
  }, [s]);

  // Esc: 패널 닫기(메뉴·창·입력 칸 안의 Esc는 그쪽이 처리한다)
  const close = useRef(onClose);
  close.current = () => {
    backToCurrent();
    onClose();
  };
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.defaultPrevented || restoring.current) return;
      const t = ev.target as HTMLElement | null;
      if (t?.closest?.('input,textarea,select,[contenteditable=true],[role=menu],[role=dialog]')) return;
      ev.preventDefault();
      close.current();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  async function pick(revision: number | null) {
    if (restoring.current || list.kind !== 'ready') return;
    setRestore((r) => (r === 'conflict' || r === 'lost' || r === 'error' ? 'idle' : r));
    if (revision === null || revision === list.data.current.revision) return backToCurrent();
    const seq = ++previewSeq.current;
    previewCtl.current?.abort();
    const ctl = new AbortController();
    previewCtl.current = ctl;
    setSelected(revision);
    setPreviewing(true);
    setPreviewError(false);
    try {
      const ok = await s.previewHistory(list.target, revision, ctl.signal);
      if (seq !== previewSeq.current) return;
      if (!ok) {
        setSelected(null);
        setPreviewError(true);
      }
    } catch (err) {
      if (seq !== previewSeq.current || (err as Error)?.name === 'AbortError') return;
      setSelected(null);
      setPreviewError(true);
      s.endHistoryPreview();
    } finally {
      if (seq === previewSeq.current) setPreviewing(false);
    }
  }

  async function run() {
    if (restoring.current || list.kind !== 'ready' || selected === null) return;
    restoring.current = true;
    const target = list.target,
      revision = selected;
    // 응답을 못 받은 같은 요청이면 같은 saveId·base로(서버 재생), 아니면 새 요청
    const prev = sent.current;
    const req: Sent =
      prev && prev.revision === revision && sameHistoryTarget(prev.target, target)
        ? prev
        : { target, revision, saveId: crypto.randomUUID(), base: null };
    sent.current = req;
    previewSeq.current++;
    previewCtl.current?.abort();
    restoreCtl.current?.abort();
    const ctl = new AbortController();
    restoreCtl.current = ctl;
    setRestore('restoring');
    setNotice('');
    try {
      const out = await s.restoreHistory(target, revision, req, ctl.signal);
      if (ctl.signal.aborted) return;
      if (!out.ok) {
        sent.current = null;
        setSelected(null);
        setRestore('dirty');
        return;
      }
      sent.current = null;
      setSelected(null);
      setRestore('idle');
      setNotice(RESTORED);
      clearTimeout(noticeTimer.current);
      noticeTimer.current = setTimeout(() => setNotice(''), NOTICE_MS);
      void load();
    } catch (err) {
      if (ctl.signal.aborted || (err as Error)?.name === 'AbortError') return;
      setSelected(null);
      if (err instanceof CloudError && (err.code === 'REVISION_CONFLICT' || err.code === 'DOCUMENT_REPLACED')) {
        sent.current = null;
        setRestore('conflict');
      } else if (err instanceof CloudError && (err.status === 0 || err.status >= 500)) {
        // 서버가 커밋했는지 모른다: 같은 요청(saveId·base)을 남겨 둔다. 같은 행을 다시 고르면 재생된다.
        setSelected(revision);
        setRestore('lost');
      } else {
        sent.current = null;
        setErrorText(err instanceof CloudError ? describe(err) : (err as Error)?.message || String(err));
        setRestore('error');
      }
    } finally {
      if (restoreCtl.current === ctl) restoring.current = false;
    }
  }

  async function latest() {
    setRestore('idle');
    backToCurrent();
    await s.refreshHistoryTarget();
    void load();
  }

  const me = s.cloud?.user.id;
  const who = (u: { id: string; displayName: string } | null) => (!u ? '알 수 없음' : u.id === me ? '나' : u.displayName);
  const busy = restore === 'restoring';

  let body: React.ReactNode;
  if (expired)
    body = (
      <div className="history-state">
        <p>로그인이 만료됐어요.</p>
        <button onClick={onRelogin}>다시 로그인</button>
      </div>
    );
  else if (offline)
    body = (
      <div className="history-state">
        <p>오프라인이라 이력을 볼 수 없어요.</p>
        <p className="history-sub">연결되면 자동으로 다시 불러와요.</p>
      </div>
    );
  else if (list.kind === 'loading') body = <div className="history-state" role="status">이력을 불러오는 중…</div>;
  else if (list.kind === 'error')
    body = (
      <div className="history-state">
        <p>이력을 불러오지 못했어요.</p>
        <button onClick={() => void load()}>다시 시도</button>
      </div>
    );
  else {
    const { current, items } = list.data;
    const rows = [
      { revision: current.revision, at: current.updatedAt, by: current.updatedBy, source: current.source, isCurrent: true },
      ...items.map((h) => ({ revision: h.revision, at: h.createdAt, by: h.author, source: h.source, isCurrent: false })),
    ];
    body = (
      <>
        <div className="history-rows" role="list" aria-label="버전 목록">
          {rows.map((r) => {
            // 시안 A: 아무것도 고르지 않았을 때 `현재` 행은 강조하지 않는다(표찰로 구분).
            const on = !r.isCurrent && selected === r.revision;
            return (
              <div role="listitem" key={r.revision}>
                <button
                  className="history-row"
                  data-align-group="histRow:left,right"
                  aria-pressed={on}
                  aria-current={r.isCurrent ? 'true' : undefined}
                  title={absoluteTime(r.at)}
                  disabled={busy}
                  onClick={() => void pick(r.isCurrent ? null : r.revision)}
                >
                  <span className="history-text" data-align-group="histText:left">
                    <b>
                      {relativeTime(r.at)} · {who(r.by)}
                    </b>
                    <span>REV {r.revision}</span>
                  </span>
                  {r.source === 'ai' && <span className="history-tag ai">AI</span>}
                  {r.isCurrent && <span className="history-tag current">현재</span>}
                </button>
              </div>
            );
          })}
        </div>
        {!items.length && (
          <div className="history-state">
            <p>아직 이력이 없어요</p>
            <p className="history-sub">저장할 때마다 이전 상태가 이곳에 쌓여요.</p>
          </div>
        )}
        {previewError && (
          <p className="history-note" role="alert">
            이 버전을 불러오지 못했어요. 다시 골라 주세요.
          </p>
        )}
      </>
    );
  }

  const ready = list.kind === 'ready' && !offline && !expired;
  const blockedBySave = waiting || restore === 'dirty';
  let foot: React.ReactNode = null;
  if (!expired) {
    if (restore === 'conflict')
      foot = (
        <>
          <p className="history-note strong" role="alert">
            다른 곳에서 먼저 바뀌었어요. 최신 상태를 불러온 뒤 다시 시도해 주세요.
          </p>
          <button className="history-latest" data-align-group="histText:left" onClick={() => void latest()}>
            최신 상태 불러오기
          </button>
        </>
      );
    else {
      const note = busy
        ? '복원 중에는 목록·버튼이 잠겨요.'
        : blockedBySave && ready
          ? '먼저 저장이 끝나야 해요. 잠시만 기다려 주세요.'
          : restore === 'lost'
            ? '복원 결과를 확인하지 못했어요. 다시 누르면 같은 요청으로 확인해요.'
            : restore === 'error'
              ? errorText
              : notice || '복원해도 지금 상태는 이력에 남아요.';
      foot = (
        <>
          <button
            className="primary history-restore"
            data-align-group="histText:left"
            disabled={s.readOnlyProject || !ready || busy || previewing || selected === null || (waiting && restore !== 'lost')}
            onClick={() => void run()}
          >
            {busy ? '복원 중…' : '이 버전으로 복원'}
          </button>
          <p
            className={'history-note' + ((blockedBySave && ready) || restore === 'lost' || restore === 'error' ? ' strong' : '')}
            role="status"
          >
            {note}
          </p>
        </>
      );
    }
  }

  return (
    <aside className="history" data-align-group="panels:top" aria-label="버전 이력">
      <div className="history-head">
        <h2>버전 이력</h2>
        <button ref={closeBtn} className="tb-icon" aria-label="닫기" disabled={busy} onClick={() => close.current()}>
          <Svg>{Icon.close}</Svg>
        </button>
      </div>
      <p className="history-sub history-count">
        이 프레임{list.kind === 'ready' ? ` · 최근 ${list.data.items.length + 1}개` : ''}
      </p>
      <div className="history-list">{body}</div>
      {foot && <div className="history-foot">{foot}</div>}
    </aside>
  );
}

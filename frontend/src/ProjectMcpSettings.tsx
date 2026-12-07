import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  CloudError, type CloudApi, type ProjectDto, type ProjectMcpConnection, type ProjectMcpStatus
} from './cloud/api';
import { absoluteTime } from './HistoryPanel';

const CLIENTS = ['Codex', 'Claude Code', 'Cursor', 'Gemini'] as const;
type Client = (typeof CLIENTS)[number];
type Screen = 'choose' | 'setup' | 'waiting' | 'connections' | 'expired' | 'unavailable' | 'revoke' | 'revoked';
const BODY = 'projectMcpBody:left,right';
const TARGET = 'projectMcpTarget:left';
const ACTIONS = 'projectMcpActions:left';
const UNAVAILABLE = '프로젝트가 삭제됐거나 접근 권한이 바뀌었어요.';
const TITLES: Record<Screen, string> = {
  choose: 'MCP AI 설정',
  setup: '프로젝트에 AI 연결',
  expired: '프로젝트에 AI 연결',
  waiting: '클라이언트에서 연결하기',
  connections: '프로젝트 AI 연결',
  unavailable: '연결을 사용할 수 없어요',
  revoke: '연결을 폐기할까요?',
  revoked: '연결을 폐기했어요',
};

function projectMcpAlias(connectionId: string) {
  return 'dyh-' + connectionId.slice(0, 8).toLowerCase();
}

function issueError(err: unknown) {
  if (err instanceof CloudError) {
    if (err.code === 'RATE_LIMITED') return '발급 요청이 많아요. 잠시 뒤 다시 시도하세요.';
    if (err.code === 'TOKEN_LIMIT') return '연결과 개인 토큰은 합쳐서 10개까지 만들 수 있어요. 안 쓰는 토큰을 폐기하세요.';
  }
  return '프롬프트를 준비하지 못했어요. 연결을 확인하고 다시 시도하세요.';
}

export function ProjectMcpSettings({ api, onClose, onAccount }: {
  api: CloudApi | null;
  onClose: () => void;
  onAccount: () => void;
}) {
  const [screen, setScreen] = useState<Screen>('choose');
  const [projects, setProjects] = useState<ProjectDto[] | null>(null);
  const [connections, setConnections] = useState<ProjectMcpConnection[]>([]);
  const [target, setTarget] = useState<ProjectDto | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const [nameError, setNameError] = useState('');
  const [preparedId, setPreparedId] = useState<string | null>(null);
  const [client, setClient] = useState<Client>('Codex');
  const [trace, setTrace] = useState<{ id: string; projectId: string | null } | null>(null);
  const [waiting, setWaiting] = useState<ProjectMcpStatus['state']>('pending');
  const [fallback, setFallback] = useState('');
  const [privateTicket, setPrivateTicket] = useState('');
  const [codexSetup, setCodexSetup] = useState<{ id: string; mcpUrl: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [revoking, setRevoking] = useState<ProjectMcpConnection | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const scope = useRef<AbortController | null>(null);
  const locked = useRef(false);
  const pendingSecret = useRef<string | null>(null);
  const checkNow = useRef<(() => void) | null>(null);
  const returnFocus = useRef<string | null>(null);
  const fromConnections = useRef(false);

  function renew() {
    scope.current?.abort();
    const next = new AbortController();
    scope.current = next;
    locked.current = false;
    pendingSecret.current = null;
    setTrace(null);
    setFallback('');
    setPrivateTicket('');
    setCodexSetup(null);
    setBusy(false);
    setError('');
    return next;
  }

  useLayoutEffect(() => () => { scope.current?.abort(); }, []);

  useEffect(() => {
    if (!api) return;
    const request = new AbortController();
    void Promise.all([api.listProjects(request.signal), api.listProjectMcpConnections(request.signal)]).then(
      ([projects, connections]) => {
        if (request.signal.aborted) return;
        setProjects(projects);
        setConnections(connections);
      },
      () => {
        if (!request.signal.aborted) setError('프로젝트를 불러오지 못했어요. 연결을 확인하고 다시 시도하세요.');
      }
    );
    return () => request.abort();
  }, [api, reload]);

  const loggedOut = !api;
  const title = loggedOut ? '로그인이 필요해요' :
    newName !== null && (screen === 'setup' || screen === 'expired') ? '새 프로젝트에 AI 연결' : TITLES[screen];

  useLayoutEffect(() => {
    const previous = returnFocus.current && document.getElementById(returnFocus.current);
    if (previous) {
      previous.focus();
      returnFocus.current = null;
    } else if (!dialog.current?.contains(document.activeElement) || screen !== 'choose') {
      heading.current?.focus();
    }
  }, [screen, title, projects]);

  useEffect(() => {
    if (!api || !trace || !scope.current) return;
    const { signal } = scope.current;
    const { id, projectId } = trace;
    let active = true;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const valid = () => active && !signal.aborted;
    const stopWaiting = () => {
      active = false;
      pendingSecret.current = null;
      setFallback('');
      setTrace(null);
      setBusy(false);
    };
    const check = async () => {
      if (!valid() || running) return;
      clearTimeout(timer);
      running = true;
      try {
        const status = await api.getProjectMcpStatus(id, signal);
        if (!valid()) return;
        if (status.connectionId !== id ||
          (status.connection && (status.connection.connectionId !== id ||
            (projectId !== null && status.connection.state !== 'unavailable' && status.connection.projectId !== projectId)))) {
          setError('연결 상태를 확인하지 못했어요. 다시 확인하세요.');
          return;
        }
        setError('');
        if (status.state === 'pending') return;
        pendingSecret.current = null;
        setPrivateTicket('');
        if (client !== 'Codex') setFallback('');
        if (status.state === 'awaiting_client') {
          setWaiting('awaiting_client');
          return;
        }
        if (status.state === 'connected' && status.connection?.projectId) {
          const current = await api.getProject(status.connection.projectId, signal);
          if (!valid()) return;
          setTarget(current);
          setNewName(null);
        } else if (status.state === 'connected' && status.connection?.state === 'unprovisioned') {
          setPreparedId(id);
        } else if (status.state === 'connected') {
          setError('연결 상태를 확인하지 못했어요. 다시 확인하세요.');
          return;
        }
        stopWaiting();
        const connection = status.connection;
        if (connection) setConnections((rows) => [connection, ...rows.filter((row) => row.connectionId !== id)]);
        if (status.state === 'unavailable') {
          setTarget(null);
          setScreen('unavailable');
        } else {
          if (status.state === 'revoked') setConnections((rows) => rows.filter((row) => row.connectionId !== id));
          setScreen(status.state === 'connected' ? 'connections' : status.state);
        }
      } catch (err) {
        if (!valid()) return;
        if (err instanceof CloudError && err.status === 404) {
          stopWaiting();
          setTarget(null);
          setScreen('unavailable');
        } else setError('연결 상태를 확인하지 못했어요. 다시 확인하세요.');
      } finally {
        running = false;
        if (valid()) timer = setTimeout(() => void check(), 10_000);
      }
    };
    checkNow.current = () => void check();
    void check();
    return () => {
      active = false;
      clearTimeout(timer);
      checkNow.current = null;
    };
  }, [api, trace, client]);

  function choose() {
    renew();
    returnFocus.current = target ? 'mcp-project-' + target.id : 'mcp-project-new';
    setNewName(null);
    setNameError('');
    setPreparedId(null);
    setScreen('choose');
    setTarget(null);
    setProjects(null);
    setReload((n) => n + 1);
  }

  function selectProject(project: ProjectDto) {
    renew();
    setTarget(project);
    setClient('Codex');
    fromConnections.current = false;
    setScreen(connections.some((row) => row.projectId === project.id) ? 'connections' : 'setup');
  }

  function setup() {
    renew();
    fromConnections.current = screen === 'connections';
    setScreen('setup');
  }

  function goBack() {
    if (screen === 'waiting') {
      renew();
      returnFocus.current = 'project-mcp-copy';
      setScreen('setup');
    } else if ((screen === 'setup' || screen === 'expired') && fromConnections.current) {
      renew();
      returnFocus.current = 'project-mcp-new';
      setScreen('connections');
    } else choose();
  }

  async function issue() {
    if (!api || target?.role === 'viewer' || locked.current) return;
    const projectName = newName?.trim();
    if (newName !== null && (!projectName || [...projectName].length > 100)) {
      setNameError(projectName ? '프로젝트 이름은 100자까지 입력하세요.' : '프로젝트 이름을 입력하세요.');
      document.getElementById('project-mcp-name')?.focus();
      return;
    }
    const request = target ? target.id
      : projectName ? { mode: 'new' as const, projectName } : null;
    if (!request) return;
    const { signal } = renew();
    locked.current = true;
    setBusy(true);
    setScreen('setup');
    try {
      const ticket = await api.createProjectMcpTicket(request, signal);
      if (signal.aborted) return;
      const id = ticket.connectionId;
      const alias = projectMcpAlias(id);
      const check = target
        ? `연결 ID가 ${id}, 프로젝트 ID가 ${target.id}, state가 bound인지 확인해 줘.`
        : `연결 ID가 ${id}이고 state가 unprovisioned인지 확인해 줘.`;
      const prompt = client === 'Codex'
        ? `drawyourhtml 프로젝트 MCP(${ticket.mcpUrl}, 서버 별칭은 ${alias})의 get_project_context({})를 호출해 ${check} ` +
          '등록 시 12자리 별칭을 사용했다면 그 별칭으로 확인해 줘.'
        : `drawyourhtml 프로젝트 MCP를 ${client}에 연결해 줘. 절차는 ${ticket.skillUrl}을 따라. ` +
          `서버 별칭은 ${alias}, ${target ? "프로젝트 ID는 " + target.id : "첫 게시 때 프로젝트를 생성하고"}, 연결 ID는 ${id}, 연결 티켓은 ${ticket.ticket}(5분 안에 1회만 유효)이야. ` +
          (target ? 'get_project_context에서 연결 ID와 프로젝트 ID가 일치하는지 확인해 줘.' : 'get_project_context에서 연결 ID가 일치하는지 확인해 줘.');
      if (client === 'Codex') {
        setCodexSetup({ id, mcpUrl: ticket.mcpUrl });
        setPrivateTicket(ticket.ticket);
      }
      pendingSecret.current = id;
      setWaiting('pending');
      setTrace({ id, projectId: target?.id ?? null });
      setScreen('waiting');
      try {
        await navigator.clipboard.writeText(prompt);
      } catch {
        if (!signal.aborted && pendingSecret.current === id) setFallback(prompt);
      }
    } catch (err) {
      if (signal.aborted) return;
      if (err instanceof CloudError && err.status === 404) {
        setTarget(null);
        setScreen('unavailable');
      } else if (err instanceof CloudError && err.code === 'READ_ONLY' && target) {
        setTarget({ ...target, role: 'viewer' });
      } else setError(issueError(err));
    } finally {
      if (!signal.aborted) {
        locked.current = false;
        setBusy(false);
      }
    }
  }

  function confirm(row: ProjectMcpConnection) {
    renew();
    setRevoking(row);
    setScreen('revoke');
  }

  function cancelRevoke() {
    if (locked.current) return;
    if (revoking) returnFocus.current = 'mcp-revoke-' + revoking.connectionId;
    renew();
    setRevoking(null);
    setScreen(target || preparedId ? 'connections' : 'choose');
  }

  async function revoke() {
    if (!api || !revoking || locked.current) return;
    const { signal } = renew();
    locked.current = true;
    setBusy(true);
    try {
      await api.revokeToken(revoking.tokenId, signal);
      if (signal.aborted) return;
      setConnections((rows) => rows.filter((row) => row.connectionId !== revoking.connectionId));
      setRevoking(null);
      setTarget(null);
      setScreen('revoked');
      if (target) {
        try {
          const current = await api.getProject(target.id, signal);
          if (!signal.aborted) setTarget(current);
        } catch (err) {
          if (!signal.aborted && !(err instanceof CloudError && err.status === 404)) {
            setError('프로젝트 접근을 확인하지 못했어요. 설정을 다시 열어 주세요.');
          }
        }
      }
    } catch {
      if (!signal.aborted) setError('연결을 폐기하지 못했어요. 다시 시도하세요.');
    } finally {
      if (!signal.aborted) {
        locked.current = false;
        setBusy(false);
      }
    }
  }

  function keys(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (screen === 'revoke' && !loggedOut) cancelRevoke();
      else onClose();
    }
    if (event.key !== 'Tab') return;
    const items = [...(dialog.current?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea, details > summary:first-of-type',
    ) ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    if (items.length) items[event.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length].focus();
  }

  const readOnly = target?.role === 'viewer';
  const close = <button onClick={onClose}>닫기</button>;
  const back = <button onClick={goBack}>뒤로</button>;
  const actions = (children: React.ReactNode) => (
    <div className="project-mcp-actions" data-align-group={BODY}>
      <div className="project-mcp-buttons" data-align-group={ACTIONS}>{children}</div>
    </div>
  );
  const rows = (items: ProjectMcpConnection[]) => items.length > 0 && (
    <ul className="project-mcp-list" data-align-group={BODY}>
      {items.map((row) => (
        <li key={row.connectionId} className="project-mcp-row">
          <div>
            <strong>{row.name}</strong>
            {screen === 'choose' && row.state === 'unprovisioned' && <span>{row.projectName} · 첫 시안 게시 대기</span>}
            <span>{row.state === 'unavailable' ? '연결을 사용할 수 없어요' : row.connectedAt ? '연결됨' : '클라이언트 연결 대기'}</span>
            {items.some((other) => other !== row && other.name === row.name) && <time dateTime={row.createdAt}>{absoluteTime(row.createdAt)}</time>}
          </div>
          <button id={'mcp-revoke-' + row.connectionId} aria-label={row.name + ' 연결 폐기'} onClick={() => confirm(row)}>연결 폐기</button>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="cloud-backdrop">
      <div ref={dialog} className="cloud-dialog project-mcp-dialog" role="dialog" aria-modal="true"
        aria-labelledby="project-mcp-title" onKeyDown={keys}>
        <h2 ref={heading} id="project-mcp-title" tabIndex={-1} data-align-group={BODY}>{title}</h2>
        {loggedOut ? (
          <>
            <p data-align-group={BODY}>프로젝트에 AI를 연결하려면 로그인해 주세요.</p>
            {actions(close)}
          </>
        ) : (
          <>
            {screen === 'choose' && (
              <>
                <p data-align-group={BODY}>어느 프로젝트에 AI를 연결할까요?</p>
                {!projects && !error && <p role="status" data-align-group={BODY}>프로젝트를 불러오는 중…</p>}
                {projects && (
                  <ul className="project-mcp-list" data-align-group={BODY}>
                    <li><button className="primary project-mcp-choice" id="mcp-project-new" onClick={() => {
                      renew(); setTarget(null); setNewName(''); setNameError(''); setClient('Codex');
                      fromConnections.current = false; setScreen('setup');
                    }}>+ 새 프로젝트 연결</button></li>
                    {projects.map((project) => (
                      <li key={project.id}>
                        <button className="project-mcp-choice" id={'mcp-project-' + project.id} onClick={() => selectProject(project)}>
                          <strong>{project.name}</strong>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {projects?.length === 0 && <p data-align-group={BODY}>아직 클라우드 프로젝트가 없어요.</p>}
                {rows(connections.filter(row => row.state === 'unprovisioned'))}
                {connections.some((row) => row.state === 'unavailable') && rows(connections.filter((row) => row.state === 'unavailable'))}
                {error && <p role="alert" data-align-group={BODY}>{error}</p>}
                {actions(<>
                  {error && <button onClick={() => { setError(''); setReload((n) => n + 1); }}>다시 시도</button>}
                  {close}
                  <button onClick={onAccount}>개인 토큰 관리</button>
                </>)}
              </>
            )}
            {target && screen !== 'revoked' && (
              <div className="project-mcp-target" data-align-group={BODY}>
                <span data-align-group={TARGET}>연결 대상</span>
                <strong data-align-group={TARGET}>{target.name}</strong>
                <span data-align-group={TARGET}>{readOnly ? '이 프로젝트의 시안 파일을 읽을 수 있어요.' : '이 프로젝트의 시안 파일을 읽고 수정할 수 있어요.'}</span>
              </div>
            )}
            {(screen === 'setup' || screen === 'expired') && (target || newName !== null) && (
              <>
                {newName !== null && <>
                  <label className="project-mcp-select" data-align-group={BODY}>프로젝트 이름
                    <input id="project-mcp-name" value={newName} aria-invalid={!!nameError} disabled={busy}
                      onChange={event => { renew(); setNewName(event.target.value); setNameError(''); }} />
                  </label>
                  {nameError && <p role="alert" data-align-group={BODY}>{nameError}</p>}
                  <p data-align-group={BODY}>AI가 첫 시안 파일을 게시할 때 프로젝트가 만들어져요.</p>
                </>}
                {readOnly && <div className="project-mcp-info" data-align-group={BODY}>
                  <strong>시안 보기 권한이 있어요</strong>
                  <p>AI 연결을 만들려면 이 프로젝트의 편집 권한이 필요해요.</p>
                </div>}
                <label className="project-mcp-select" data-align-group={BODY}>
                  AI 클라이언트
                  <select value={client} disabled={readOnly} onChange={(event) => {
                    renew();
                    const selected = CLIENTS.find((value) => value === event.currentTarget.value);
                    if (selected) setClient(selected);
                  }}>
                    {CLIENTS.map((option) => <option key={option}>{option}</option>)}
                  </select>
                </label>
                {screen === 'expired' && <p role="status" data-align-group={BODY}>셋업 프롬프트가 만료됐어요. 새 프롬프트를 복사하세요.</p>}
                {busy && <p role="status" data-align-group={BODY}>셋업 프롬프트를 준비하고 있어요.</p>}
                {error && <p role="alert" data-align-group={BODY}>{error}</p>}
                {actions(<>
                  <button id="project-mcp-copy" className="primary" disabled={busy || readOnly} onClick={() => void issue()}>
                    {busy ? '준비 중…' : error ? '다시 시도' : screen === 'expired' ? '새 프롬프트 복사' : '셋업 프롬프트 복사'}
                  </button>
                  {back}
                </>)}
              </>
            )}
            {screen === 'waiting' && (
              <>
                <div className="project-mcp-info" role="status" data-align-group={BODY}>
                  <strong>클라이언트 연결 대기</strong>
                  <p>{client === 'Codex'
                    ? waiting === 'awaiting_client'
                      ? '티켓을 교환했어요. 기존 토큰으로 등록한 뒤 Codex를 완전히 종료하고 다시 시작하세요.'
                      : '로컬 터미널에서 티켓을 교환하세요. 복사된 프롬프트는 재시작 후 새 대화에서 사용하세요.'
                    : waiting === 'awaiting_client' ? '클라이언트 연결을 확인하고 있어요.' :
                    `복사한 프롬프트를 ${client}에 5분 안에 붙여넣으세요. 프롬프트는 한 번 사용할 수 있어요.`}</p>
                </div>
                {codexSetup && <div className="project-mcp-info" data-align-group={BODY}>
                  <p>연결 ID <code>{codexSetup.id}</code></p>
                  <p>서버 주소 <code>{codexSetup.mcpUrl}</code></p>
                  <p>저장소의 <code>scripts/codex-project-mcp.swift</code>와 <code>개발산출물/명세/MCP-1_구현명세.md</code>의 절차를 사용하세요.</p>
                  {privateTicket && <details>
                    <summary>로컬 터미널에 입력할 티켓 보기</summary>
                    <p>터미널의 숨김 입력에 티켓만 붙여넣으세요. 티켓은 5분 동안 한 번 사용할 수 있어요.</p>
                    <code>{privateTicket}</code>
                  </details>}
                </div>}
                {fallback && <label className="mcp-fallback" data-align-group={BODY}>
                  <span>복사가 막혀 있어요. 아래 글을 직접 복사해 AI 클라이언트에 붙여넣으세요.</span>
                  <textarea rows={3} readOnly value={fallback} onFocus={(event) => event.currentTarget.select()} />
                </label>}
                {error && <p role="alert" data-align-group={BODY}>{error}</p>}
                {actions(<>
                  <button onClick={() => checkNow.current?.()}>연결 확인</button>
                  {back}
                </>)}
              </>
            )}
            {newName !== null && (screen === 'connections' || screen === 'waiting') && <div className="project-mcp-target" data-align-group={BODY}>
              <strong data-align-group={TARGET}>{newName.trim()}</strong>
              <span data-align-group={TARGET}>{screen === 'connections' ? '첫 시안 게시 대기' : '첫 시안과 함께 만들 프로젝트'}</span>
            </div>}
            {screen === 'connections' && (target || preparedId) && (
              <>
                {rows(connections.filter((row) => target ? row.projectId === target.id : row.connectionId === preparedId))}
                {actions(<>
                  {target && !readOnly && <button id="project-mcp-new" onClick={setup}>새 연결 준비</button>}
                  {back}
                  {close}
                </>)}
              </>
            )}
            {screen === 'unavailable' && (
              <>
                <p role="status" data-align-group={BODY}>{UNAVAILABLE}</p>
                {actions(<><button onClick={choose}>프로젝트 다시 선택</button>{close}</>)}
              </>
            )}
            {screen === 'revoke' && revoking && (
              <>
                <div className="project-mcp-info" data-align-group={BODY}>
                  <strong>{revoking.name}</strong>
                  <p>{revoking.state === 'unprovisioned' ? '이 연결로 첫 시안을 게시할 수 없게 돼요.' : '이 연결의 시안 읽기·수정 권한이 사라져요.'}</p>
                </div>
                {error && <p role="alert" data-align-group={BODY}>{error}</p>}
                {actions(<>
                  <button className="primary" disabled={busy} onClick={() => void revoke()}>
                    {busy ? '폐기 중…' : '폐기 확인'}
                  </button>
                  <button disabled={busy} onClick={cancelRevoke}>취소</button>
                </>)}
              </>
            )}
            {screen === 'revoked' && (
              <>
                {error && <p role="alert" data-align-group={BODY}>{error}</p>}
                {actions(<>
                  {target && !readOnly && <button id="project-mcp-new" onClick={setup}>새 연결 준비</button>}
                  {close}
                </>)}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

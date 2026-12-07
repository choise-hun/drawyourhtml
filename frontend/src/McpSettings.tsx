// F6-3 `MCP AI 설정` 창과 이 PC 첫 실행 안내(F6-2 명세 §5.2, F5 시안 정할 것 5-D·예외 5·7).
// - 복사: T4 티켓 → 셋업 프롬프트를 클립보드로. 5분 안 재클릭은 같은 프롬프트(새 티켓 0), 클립보드가 막히면 선택 상자.
// - 연결 확인: 창이 열려 있는 동안 T2를 10초 간격으로 다시 읽어 복사 뒤 만든 토큰의 lastUsedAt이 생기면 "연결됨 ✓".
//   창을 닫으면 멈추고 늦은 응답은 버린다(불변식 2).
// - 수동 토큰 원문은 이 컴포넌트 상태에만 두고 창이 닫히면(언마운트) 사라진다.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CloudError, type CloudApi, type McpTicket, type McpToken } from './cloud/api';
import { absoluteTime, relativeTime } from './HistoryPanel';
import { ProjectMcpSettings } from './ProjectMcpSettings';

const POLL_MS = 10_000;
type Client = 'Claude Code' | 'Codex' | 'Cursor' | 'Gemini';
const CLIENTS: Client[] = ['Claude Code', 'Codex', 'Cursor', 'Gemini'];

/** 앱이 복사하는 셋업 프롬프트(명세 §3.5). [client]가 있으면 그 클라이언트에 등록하도록 한 줄 덧붙인다 */
export function setupPrompt(t: Pick<McpTicket, 'ticket' | 'skillUrl'>, client?: Client) {
  const base = `drawyourhtml MCP를 연결해 줘. 절차는 ${t.skillUrl}을 따르고, 연결 티켓은 ${t.ticket}(5분 안에 1회만 유효)이야.`;
  return client ? `${base} 대상 클라이언트는 ${client}야.` : base;
}

function failText(err: unknown) {
  if (err instanceof CloudError) {
    if (err.code === 'TOKEN_LIMIT') return '토큰은 10개까지 만들 수 있어요. 안 쓰는 토큰을 폐기해 주세요.';
    if (err.code === 'RATE_LIMITED') return '잠시 뒤 다시 시도해 주세요.';
    if (err.status === 0) return '인터넷 연결을 확인해 주세요.';
    if (err.status === 401) return '로그인이 만료됐어요. 다시 로그인해 주세요.';
    return err.message;
  }
  return '처리하지 못했어요. 다시 시도해 주세요.';
}

type SettingsProps = {
  api: CloudApi | null;
  intro: boolean;
  skillUrl: string;
  onClose: (how: 'close' | 'skipped') => void;
};

export function McpSettings({ api, intro, skillUrl, onClose }: SettingsProps) {
  const [account, setAccount] = useState(intro);
  if (account && api) {
    return <AccountMcpSettings api={api} intro={intro} skillUrl={skillUrl} onClose={onClose}
      onProjects={() => setAccount(false)} />;
  }
  return <ProjectMcpSettings api={api} onClose={() => onClose('close')} onAccount={() => setAccount(true)} />;
}

function AccountMcpSettings({
  api, intro, skillUrl, onClose, onProjects
}: Omit<SettingsProps, 'api'> & { api: CloudApi; onProjects: () => void }) {
  const [mode, setMode] = useState<'intro' | 'settings'>(intro ? 'intro' : 'settings');
  const [tokens, setTokens] = useState<McpToken[] | null>(null);
  const [listError, setListError] = useState('');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [copying, setCopying] = useState(false);
  const [ticket, setTicket] = useState<McpTicket | null>(null);
  /**
   * 새 티켓을 복사할 때 이미 있던 토큰 id. 그 뒤 새로 생긴 토큰이 쓰이면(lastUsedAt) 연결됨 —
   * 서버·브라우저 시계 차이와 무관하게 판정한다
   */
  const [known, setKnown] = useState<Set<string> | null>(null);
  const [fallback, setFallback] = useState('');
  const [menu, setMenu] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [manual, setManual] = useState<'closed' | 'form' | 'busy'>('closed');
  const [name, setName] = useState('');
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null);
  const [revoking, setRevoking] = useState<McpToken | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null),
    box = useRef<HTMLDivElement>(null),
    copyLock = useRef(false),
    listSeq = useRef(0),
    alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      listSeq.current++;
    };
  }, []);
  useEffect(() => {
    heading.current?.focus();
  }, [mode]);

  /** T2 다시 읽기. 늦게 온 응답·닫힌 뒤 응답은 버린다 */
  const load = useCallback(async () => {
    const seq = ++listSeq.current;
    try {
      const list = await api.listTokens();
      if (!alive.current || seq !== listSeq.current) return;
      setTokens(list);
      setListError('');
    } catch (err) {
      if (!alive.current || seq !== listSeq.current) return;
      setListError(failText(err));
    }
    if (alive.current) setNow(Date.now());
  }, [api]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(tick);
    };
  }, [load]);

  const latest = (tokens ?? [])
    .filter((t) => t.lastUsedAt)
    .sort((a, b) => Date.parse(b.lastUsedAt!) - Date.parse(a.lastUsedAt!))[0];
  const connected = known !== null && (tokens ?? []).some((t) => t.lastUsedAt && !known.has(t.id));
  const expired = !!ticket && !connected && now >= Date.parse(ticket.expiresAt);

  async function copyText(text: string, done: string) {
    try {
      await navigator.clipboard.writeText(text);
      setFallback('');
      setToast(done);
    } catch {
      // 클립보드가 막힌 환경(권한·비보안 출처): 직접 복사할 수 있게 글을 보여 준다(§9-4)
      setFallback(text);
      setToast('');
    }
  }

  /** 기준 토큰 목록을 먼저 확보한 뒤 새 셋업 티켓을 발급한다 */
  async function issueTicket(): Promise<McpTicket | null> {
    let base = tokens;
    if (base === null) {
      base = await api.listTokens();
      if (!alive.current) return null;
      setTokens(base);
      setListError('');
    }
    const t = await api.createTicket();
    if (!alive.current) return null;
    setTicket(t);
    setKnown(new Set(base.map((x) => x.id)));
    return t;
  }

  /** 5분 안 재클릭은 같은 티켓(시안 연타 기본값). 만료됐으면 새 티켓 */
  async function copy(client?: Client) {
    setMenu(false);
    if (copyLock.current) return;
    copyLock.current = true;
    setCopying(true);
    setError('');
    try {
      let t: McpTicket | null = ticket;
      if (!t || Date.now() >= Date.parse(t.expiresAt)) {
        t = await issueTicket();
        if (!t) return;
      }
      await copyText(
        setupPrompt(t, client),
        client
          ? `복사했어요 · 5분 안에 ${client}에 붙여넣으세요(1회용)`
          : '복사했어요 · 5분 안에 AI 에이전트에 붙여넣으세요(1회용)'
      );
      if (alive.current) setMode('settings');
    } catch (err) {
      if (alive.current) setError(failText(err));
    } finally {
      copyLock.current = false;
      if (alive.current) setCopying(false);
    }
  }

  function openSkill() {
    setMenu(false);
    window.open(skillUrl, '_blank', 'noopener,noreferrer');
  }

  async function createManual() {
    const v = name.trim();
    const n = [...v].length;
    if (n < 1 || n > 60) return setError('이름은 1~60자로 적어 주세요.');
    setManual('busy');
    setError('');
    try {
      const c = await api.createToken(v);
      if (!alive.current) return;
      setCreated({ name: c.name, token: c.token });
      setManual('closed');
      setName('');
      void load();
    } catch (err) {
      if (!alive.current) return;
      setError(failText(err));
      setManual('form');
    }
  }

  async function revoke() {
    if (!revoking || revokeBusy) return;
    setRevokeBusy(true);
    try {
      await api.revokeToken(revoking.id);
      if (!alive.current) return;
      setRevoking(null);
      setToast('토큰을 폐기했어요');
      await load();
    } catch (err) {
      if (alive.current) setError(failText(err));
    } finally {
      if (alive.current) setRevokeBusy(false);
    }
  }

  const close = (how: 'close' | 'skipped') => {
    if (revokeBusy) return;
    onClose(how);
  };

  const keys = (ev: React.KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      if (menu) return setMenu(false);
      if (revoking) return revokeBusy ? undefined : setRevoking(null);
      return close('close');
    }
    if (ev.key !== 'Tab') return;
    // 창 안에서만 돈다(S-03)
    const items = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea, [role=menuitem]')];
    if (!items.length) return ev.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = ev.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
    ev.preventDefault();
    items[next].focus();
  };

  // 첫 실행 안내에서는 본문 왼쪽선에 맞추고, 단계 목록(li) 안에서는 번호만큼 들여 써지므로 배치 약속에서 뺀다
  const splitAt = (group?: string) => (
    <div className="mcp-split" data-align-group={group}>
      <button className="primary" disabled={copying} onClick={() => void copy()}>
        {copying ? '처리 중…' : 'Copy setup prompt'}
      </button>
      <button
        className="primary"
        aria-haspopup="menu"
        aria-expanded={menu}
        aria-controls="mcp-openin"
        disabled={copying}
        onClick={() => setMenu(!menu)}
      >
        OPEN IN ▾
      </button>
      {menu && (
        <ul className="mcp-menu" role="menu" id="mcp-openin" aria-label="OPEN IN" data-layout-ignore="G1: 버튼 아래로 열리는 메뉴">
          {CLIENTS.map((c) => (
            <li role="none" key={c}>
              <button role="menuitem" onClick={() => void copy(c)}>
                {c}
              </button>
            </li>
          ))}
          <li role="none">
            <button role="menuitem" onClick={openSkill}>
              View SKILL.md
            </button>
          </li>
        </ul>
      )}
    </div>
  );

  const status = (
    <>
      {toast && (
        <p className="mcp-toast" role="status">
          {toast}
        </p>
      )}
      {fallback && (
        <label className="mcp-fallback">
          <span>복사가 막혀 있어요. 아래 글을 직접 복사해 AI 에이전트에 붙여넣으세요.</span>
          <textarea readOnly value={fallback} rows={3} onFocus={(e) => e.currentTarget.select()} />
        </label>
      )}
      {error && (
        <p className="cloud-dialog-error" role="alert">
          {error}
        </p>
      )}
    </>
  );

  return (
    <div className="cloud-backdrop">
      <div
        ref={box}
        className="cloud-dialog mcp-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-title"
       
        onKeyDown={keys}
      >
        {mode === 'intro' ? (
          <>
            <h2 id="mcp-title" tabIndex={-1} ref={heading} data-align-group="mcpBody:left">
              AI와 연결해 볼까요?
            </h2>
            <p data-align-group="mcpBody:left">
              이 PC에는 아직 연결된 AI가 없어요. 프롬프트를 복사해 Claude Code·Codex·Cursor·Gemini에 붙여넣으면 스스로 설정해요.
            </p>
            {splitAt('mcpBody:left')}
            {status}
            <div className="mcp-row" data-align-group="mcpBody:left">
              <button onClick={() => close('skipped')}>건너뛰기</button>
              <span className="mcp-muted">나중에 프로필 아이콘 → MCP AI 설정에서 열 수 있어요.</span>
            </div>
          </>
        ) : (
          <>
            <div className="mcp-head" data-align-group="mcpBody:left;mcpWide:left,right">
              <h2 id="mcp-title" tabIndex={-1} ref={heading}>
                MCP AI 설정
              </h2>
              <button className="mcp-x" aria-label="닫기" onClick={() => close('close')}>
                ✕
              </button>
            </div>
            <button className="mcp-link" data-align-group="mcpBody:left" onClick={onProjects}>
              프로젝트 AI 연결
            </button>
            <p className="mcp-state" data-align-group="mcpBody:left">
              {latest
                ? `${latest.name} 연결됨 · ${relativeTime(latest.lastUsedAt!, now)}`
                : tokens === null && !listError
                  ? '연결 상태를 확인하는 중…'
                  : '이 PC에 연결된 AI 없음'}
            </p>
            {expired ? (
              <div className="mcp-expired" data-align-group="mcpBody:left">
                <p className="mcp-warn" role="alert">
                  연결이 안 됐어요 · 프롬프트가 만료됐어요 (5분 지남)
                </p>
                <div className="mcp-col">
                  <button
                    className="primary"
                    disabled={copying}
                    onClick={() => void copyFresh()}
                  >
                    새 프롬프트 복사
                  </button>
                  <button onClick={() => setManual('form')}>토큰을 직접 만들기</button>
                </div>
              </div>
            ) : (
              <ol className="mcp-steps" data-align-group="mcpBody:left">
                <li>
                  프롬프트 복사
                  {splitAt()}
                </li>
                <li>AI 에이전트에 붙여넣기 (스스로 MCP 등록·검증)</li>
                <li>{connected ? '연결됨 ✓' : known ? '연결 확인 — 대기 중…' : '연결 확인'}</li>
              </ol>
            )}
            {status}
            <h3 className="mcp-sec" data-align-group="mcpBody:left">
              연결된 토큰
            </h3>
            {listError ? (
              <p className="mcp-muted" role="alert" data-align-group="mcpBody:left">
                {listError} <button onClick={() => void load()}>다시 시도</button>
              </p>
            ) : tokens === null ? (
              <p className="mcp-muted" data-align-group="mcpBody:left">
                불러오는 중…
              </p>
            ) : tokens.length === 0 ? (
              <p className="mcp-muted" data-align-group="mcpBody:left">
                아직 만든 토큰이 없어요
              </p>
            ) : (
              <ul className="mcp-tokens" aria-label="연결된 토큰" data-align-group="mcpBody:left;mcpWide:left,right">
                {tokens.map((t) => (
                  <li key={t.id} className="mcp-token">
                    <span className="mcp-token-name" title={`dyh_pat_${t.tokenHint}… · 만든 때 ${absoluteTime(t.createdAt)}`}>
                      {t.name}
                    </span>
                    <span className="mcp-muted" title={t.lastUsedAt ? absoluteTime(t.lastUsedAt) : undefined}>
                      {t.lastUsedAt ? relativeTime(t.lastUsedAt, now) : '아직 안 씀'}
                    </span>
                    <button onClick={() => setRevoking(t)} aria-label={`${t.name} 토큰 폐기`}>
                      폐기
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {created && (
              <div className="mcp-created" data-align-group="mcpBody:left;mcpWide:left,right">
                <p>
                  <b>{created.name}</b> 토큰이에요. 다시 볼 수 없어요. 채팅·저장소에 붙여넣지 말고 AI 클라이언트 설정에만 넣으세요.
                </p>
                <div className="mcp-row">
                  <input readOnly aria-label="새 토큰" value={created.token} onFocus={(e) => e.currentTarget.select()} />
                  <button onClick={() => void copyText(created.token, '토큰을 복사했어요')}>복사</button>
                </div>
              </div>
            )}
            {manual === 'closed' ? (
              <button className="mcp-link" data-align-group="mcpBody:left" onClick={() => setManual('form')}>
                토큰 직접 만들기(수동)
              </button>
            ) : (
              <form
                className="mcp-row"
                data-align-group="mcpBody:left"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (manual !== 'busy') void createManual();
                }}
              >
                <input
                  autoFocus
                  aria-label="토큰 이름"
                  placeholder="예: Claude Code · 노트북"
                  maxLength={60}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
                <button className="primary" type="submit" disabled={manual === 'busy'}>
                  {manual === 'busy' ? '만드는 중…' : '만들기'}
                </button>
                <button type="button" disabled={manual === 'busy'} onClick={() => setManual('closed')}>
                  취소
                </button>
              </form>
            )}
          </>
        )}
        {revoking && (
          <div className="mcp-confirm" role="alertdialog" aria-labelledby="mcp-revoke-title" aria-describedby="mcp-revoke-body">
            <b id="mcp-revoke-title">{revoking.name} 토큰을 폐기할까요?</b>
            <p id="mcp-revoke-body">이 토큰을 쓰는 AI 연결이 끊겨요. 되돌릴 수 없어요.</p>
            <div className="mcp-row">
              <button className="primary" autoFocus disabled={revokeBusy} onClick={() => void revoke()}>
                {revokeBusy ? '폐기 중…' : '폐기'}
              </button>
              <button disabled={revokeBusy} onClick={() => setRevoking(null)}>
                취소
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  /** 만료 화면의 `새 프롬프트 복사`: 지난 티켓을 쓰지 않고 새로 받는다 */
  async function copyFresh() {
    if (copyLock.current) return;
    copyLock.current = true;
    setCopying(true);
    setError('');
    try {
      const t = await issueTicket();
      if (!t) return;
      await copyText(setupPrompt(t), '복사했어요 · 5분 안에 AI 에이전트에 붙여넣으세요(1회용)');
    } catch (err) {
      if (alive.current) setError(failText(err));
    } finally {
      copyLock.current = false;
      if (alive.current) setCopying(false);
    }
  }
}

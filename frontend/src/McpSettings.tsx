// MCP-2 계정 단위 단일 MCP 서버(`drawyourhtml`) 설정 창(명세 §5·§5.1).
// - 토큰 원문은 컴포넌트 상태에만 두고 창 닫힘(언마운트) 시 소멸한다.
// - 주기 폴링 없음: 창 열림·토큰 생성/폐기 직후·창 focus 복귀 때 T2 재조회(요청 순번 가드).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CloudError, type CloudApi, type McpToken } from './cloud/api';
import { absoluteTime, relativeTime } from './HistoryPanel';

export type McpClient = 'Claude Code' | 'Codex' | 'Antigravity' | 'Cursor';
export const MCP_CLIENTS: readonly McpClient[] = ['Claude Code', 'Codex', 'Antigravity', 'Cursor'];

export function clientSnippet(client: McpClient, mcpUrl: string, token: string): string {
  switch (client) {
    case 'Claude Code':
      return `claude mcp add --transport http --scope user drawyourhtml ${mcpUrl} --header "Authorization: Bearer ${token}"`;
    case 'Codex':
      return `[mcp_servers.drawyourhtml]\nurl = "${mcpUrl}"\nhttp_headers = { "Authorization" = "Bearer ${token}" }`;
    case 'Antigravity':
      return `agy mcp add --type http -H "Authorization: Bearer ${token}" drawyourhtml ${mcpUrl}`;
    case 'Cursor':
      return `"drawyourhtml": {\n  "url": "${mcpUrl}",\n  "headers": {\n    "Authorization": "Bearer ${token}"\n  }\n}`;
  }
}

export function antigravityJsonSnippet(mcpUrl: string, token: string): string {
  return `"drawyourhtml": {\n  "serverUrl": "${mcpUrl}",\n  "headers": {\n    "Authorization": "Bearer ${token}"\n  }\n}`;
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
  mcpUrl: string;
  skillUrl: string;
  onClose: () => void;
};

type CreatedState = { id: string; name: string; token: string };

export function McpSettings({ api, mcpUrl, skillUrl, onClose }: SettingsProps) {
  const [tokens, setTokens] = useState<McpToken[] | null>(null);
  const [listError, setListError] = useState('');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [fallback, setFallback] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedState | null>(null);
  const [client, setClient] = useState<McpClient>('Claude Code');
  const [revoking, setRevoking] = useState<McpToken | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [railOverflow, setRailOverflow] = useState(false);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  const heading = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const confirmBox = useRef<HTMLDivElement>(null);
  const confirmHeading = useRef<HTMLParagraphElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const fallbackRef = useRef<HTMLTextAreaElement>(null);
  const createLock = useRef(false);
  const listRequest = useRef<AbortController | null>(null);
  const copySeq = useRef(0);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!revoking) heading.current?.focus();
  }, [revoking]);

  /** 새 조회가 시작되거나 창이 닫히면 이전 T2와 인증 재시도를 취소한다. */
  const load = useCallback(async () => {
    if (!api) return;
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    try {
      const list = await api.listTokens(request.signal);
      if (request.signal.aborted) return;
      setTokens(list);
      setListError('');
      setNow(Date.now());
    } catch (err) {
      if (request.signal.aborted) return;
      setListError(failText(err));
    }
  }, [api]);

  useEffect(() => {
    if (!api) return;
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      listRequest.current?.abort();
    };
  }, [api, load]);

  useEffect(() => {
    if (fallback && !revoking && fallbackRef.current) {
      fallbackRef.current.focus();
      fallbackRef.current.select();
    }
  }, [fallback, revoking]);

  const updateRail = useCallback(() => {
    const el = tabsRef.current;
    if (!el?.parentElement) return;
    setRailOverflow(el.scrollWidth > el.parentElement.clientWidth + 1);
    setCanLeft(el.scrollLeft > 1);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  useEffect(() => {
    if (!created) {
      setRailOverflow(false);
      setCanLeft(false);
      setCanRight(false);
      return;
    }
    updateRail();
    const el = tabsRef.current;
    if (!el) return;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateRail) : null;
    ro?.observe(el);
    window.addEventListener('resize', updateRail);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateRail);
    };
  }, [created, updateRail]);

  const latest = (tokens ?? [])
    .filter((t) => t.lastUsedAt)
    .sort((a, b) => Date.parse(b.lastUsedAt!) - Date.parse(a.lastUsedAt!))[0];

  const stateLine = !api
    ? ''
    : latest
      ? `연결됨 · ${latest.name} (${relativeTime(latest.lastUsedAt!, now)})`
      : tokens === null && !listError
        ? '연결 상태를 확인하는 중…'
        : tokens && tokens.length > 0
          ? '토큰 발급됨 · 클라이언트에서 첫 호출 대기 중'
          : '연결된 AI 클라이언트가 없어요';

  async function copyText(text: string, done: string) {
    const seq = ++copySeq.current;
    try {
      await navigator.clipboard.writeText(text);
      if (!alive.current || seq !== copySeq.current) return;
      setFallback('');
      setToast(done);
    } catch {
      if (!alive.current || seq !== copySeq.current) return;
      setFallback(text);
      setToast('');
    }
  }

  async function createToken() {
    if (!api || createLock.current) return;
    const trimmed = name.trim();
    const len = [...trimmed].length;
    if (len < 1 || len > 60) {
      setError('이름은 1~60자로 적어 주세요.');
      return;
    }
    createLock.current = true;
    heading.current?.focus();
    setCreating(true);
    setError('');
    setToast('');
    setFallback('');
    try {
      const c = await api.createToken(trimmed);
      if (!alive.current) return;
      setCreated({ id: c.id, name: c.name, token: c.token });
      setClient('Claude Code');
      setName('');
      void load();
    } catch (err) {
      if (!alive.current) return;
      setError(failText(err));
    } finally {
      createLock.current = false;
      if (alive.current) setCreating(false);
    }
  }

  async function revoke() {
    if (!api || !revoking || revokeBusy) return;
    confirmHeading.current?.focus();
    setRevokeBusy(true);
    setError('');
    try {
      const targetId = revoking.id;
      await api.revokeToken(targetId);
      if (!alive.current) return;
      setRevoking(null);
      if (created?.id === targetId) {
        copySeq.current++;
        setCreated(null);
        setFallback('');
      }
      setToast('토큰을 폐기했어요');
      void load();
    } catch (err) {
      if (alive.current) setError(failText(err));
    } finally {
      if (alive.current) setRevokeBusy(false);
    }
  }

  const close = () => {
    if (revokeBusy) return;
    onClose();
  };

  const cancelRevoke = () => {
    if (revokeBusy) return;
    setRevoking(null);
    setError('');
  };

  const onDialogKeyDown = (ev: React.KeyboardEvent) => {
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      if (revoking) return cancelRevoke();
      return close();
    }
    if (ev.key !== 'Tab') return;
    const selector = 'button:not(:disabled):not([tabindex="-1"]), a[href], input:not(:disabled), textarea:not(:disabled), pre[tabindex="0"]';
    const scope = confirmBox.current ?? box.current!;
    const items = [...scope.querySelectorAll<HTMLElement>(selector)];
    if (!items.length) return ev.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = ev.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
    ev.preventDefault();
    items[next].focus();
  };

  const onTabKeyDown = (ev: React.KeyboardEvent, idx: number) => {
    let nextIdx = -1;
    if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % MCP_CLIENTS.length;
    else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + MCP_CLIENTS.length) % MCP_CLIENTS.length;
    else if (ev.key === 'Home') nextIdx = 0;
    else if (ev.key === 'End') nextIdx = MCP_CLIENTS.length - 1;
    if (nextIdx === -1) return;
    ev.preventDefault();
    ev.stopPropagation();
    const nextClient = MCP_CLIENTS[nextIdx];
    setClient(nextClient);
    const tabEl = box.current?.querySelector<HTMLElement>(`#mcp-tab-${nextIdx}`);
    tabEl?.focus();
    tabEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const scrollTabs = (dir: -1 | 1) => {
    const el = tabsRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth, behavior: 'smooth' });
  };

  const activeIdx = MCP_CLIENTS.indexOf(client);
  const snippet = created ? clientSnippet(client, mcpUrl, created.token) : '';
  const agyJson = created ? antigravityJsonSnippet(mcpUrl, created.token) : '';

  return (
    <div className="cloud-backdrop">
      <div
        ref={box}
        className="cloud-dialog mcp-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-title"
        onKeyDown={onDialogKeyDown}
      >
        <div className="mcp-content" inert={!!revoking}>
          <div className="mcp-head" data-align-group="mcpBody:left;mcpWide:left,right">
            <h2 id="mcp-title" tabIndex={-1} ref={heading}>
              MCP AI 설정
            </h2>
            <button type="button" className="mcp-x" aria-label="닫기" onClick={close}>
              ✕
            </button>
          </div>

          {!api ? (
            <div className="mcp-signed-out" data-align-group="mcpBody:left;mcpWide:left,right">
              <p className="mcp-muted">로그인하면 AI 클라이언트를 연결할 수 있어요</p>
              <div className="mcp-row">
                <button type="button" className="primary" onClick={close}>
                  닫기
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="mcp-subhead" data-align-group="mcpBody:left;mcpWide:left,right">
                <p className="mcp-state">{stateLine}</p>
                <a className="mcp-skill-link" href={skillUrl} target="_blank" rel="noopener noreferrer">
                  SKILL.md 보기
                </a>
              </div>

              {!created ? (
                <section className="mcp-section" aria-label="토큰 발급" data-align-group="mcpBody:left;mcpWide:left,right">
                  <form
                    className="mcp-create-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void createToken();
                    }}
                  >
                    <input
                      aria-label="토큰 이름"
                      placeholder="예: Claude Code · 노트북"
                      maxLength={60}
                      value={name}
                      disabled={creating}
                      onChange={(e) => setName(e.target.value)}
                    />
                    <button className="primary" type="submit" disabled={creating}>
                      {creating ? '만드는 중…' : '토큰 만들기'}
                    </button>
                  </form>
                </section>
              ) : (
                <section className="mcp-created" aria-label="클라이언트 등록" data-align-group="mcpBody:left;mcpWide:left,right">
                  <p className="mcp-created-warn" role="note">
                    <b>{created.name}</b> 토큰은 지금 한 번만 보여요. 창을 닫으면 다시 볼 수 없어요. 채팅·저장소에 붙여넣지 말고 아래 클라이언트 설정에만 넣으세요.
                  </p>

                  <div className="mcp-tabs-wrap">
                    {railOverflow && (
                      <button
                        type="button"
                        className="mcp-rail-btn"
                        aria-label="이전 클라이언트"
                        aria-disabled={!canLeft}
                        onClick={() => canLeft && scrollTabs(-1)}
                      >
                        ‹
                      </button>
                    )}
                    <div
                      ref={tabsRef}
                      className="mcp-tabs"
                      role="tablist"
                      aria-label="AI 클라이언트"
                      onScroll={updateRail}
                    >
                      {MCP_CLIENTS.map((c, idx) => (
                        <button
                          key={c}
                          id={`mcp-tab-${idx}`}
                          type="button"
                          role="tab"
                          aria-selected={client === c}
                          aria-controls={`mcp-panel-${idx}`}
                          tabIndex={client === c ? 0 : -1}
                          className={client === c ? 'mcp-tab is-active' : 'mcp-tab'}
                          onClick={() => setClient(c)}
                          onKeyDown={(e) => onTabKeyDown(e, idx)}
                        >
                          {c}
                        </button>
                      ))}
                    </div>
                    {railOverflow && (
                      <button
                        type="button"
                        className="mcp-rail-btn"
                        aria-label="다음 클라이언트"
                        aria-disabled={!canRight}
                        onClick={() => canRight && scrollTabs(1)}
                      >
                        ›
                      </button>
                    )}
                  </div>

                  <div
                    id={`mcp-panel-${activeIdx}`}
                    role="tabpanel"
                    aria-labelledby={`mcp-tab-${activeIdx}`}
                    className="mcp-panel"
                  >
                    {client === 'Claude Code' && (
                      <p className="mcp-hint">터미널에서 아래 명령을 실행하세요.</p>
                    )}
                    {client === 'Codex' && (
                      <p className="mcp-hint">
                        <code>~/.codex/config.toml</code>에 추가하고 앱·CLI를 재실행하세요. 같은 이름 표가 이미 있으면 그 표를 교체하세요.
                      </p>
                    )}
                    {client === 'Antigravity' && (
                      <p className="mcp-hint">터미널에서 아래 명령을 실행하세요.</p>
                    )}
                    {client === 'Cursor' && (
                      <p className="mcp-hint">
                        <code>~/.cursor/mcp.json</code>의 <code>mcpServers</code>에 추가하세요.
                      </p>
                    )}

                    <pre className="mcp-code" tabIndex={0}>
                      <code>{snippet}</code>
                    </pre>

                    <div className="mcp-actions">
                      <button
                        type="button"
                        className="primary"
                        onClick={() => void copyText(snippet, `${client} 설정을 복사했어요`)}
                      >
                        복사
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyText(created.token, '토큰을 복사했어요')}
                      >
                        토큰만 따로 복사
                      </button>
                    </div>

                    {client === 'Antigravity' && (
                      <div className="mcp-alt">
                        <p className="mcp-hint">
                          또는 <code>~/.gemini/config/mcp_config.json</code>의 <code>mcpServers</code>에 아래 JSON을 추가하세요.
                        </p>
                        <pre className="mcp-code" tabIndex={0}>
                          <code>{agyJson}</code>
                        </pre>
                        <div className="mcp-actions">
                          <button
                            type="button"
                            onClick={() => void copyText(agyJson, 'Antigravity JSON을 복사했어요')}
                          >
                            JSON 복사
                          </button>
                        </div>
                      </div>
                    )}

                    <p className="mcp-verify">
                      등록한 뒤 AI 클라이언트에서 &ldquo;drawyourhtml 프로젝트 목록 보여줘&rdquo;라고 물어 연결을 확인하세요.
                    </p>
                  </div>
                </section>
              )}

              {toast && (
                <p className="mcp-toast" role="status" data-align-group="mcpBody:left">
                  {toast}
                </p>
              )}
              {fallback && (
                <label className="mcp-fallback" data-align-group="mcpBody:left;mcpWide:left,right">
                  <span>복사가 막혀 있어요. 아래 내용을 직접 복사해 주세요.</span>
                  <textarea
                    ref={fallbackRef}
                    readOnly
                    aria-label="직접 복사할 내용"
                    value={fallback}
                    rows={4}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                </label>
              )}
              {error && !revoking && (
                <p className="cloud-dialog-error" role="alert" data-align-group="mcpBody:left">
                  {error}
                </p>
              )}

              <h3 className="mcp-sec" data-align-group="mcpBody:left">
                발급한 토큰
              </h3>
              {listError ? (
                <div className="mcp-row" role="alert" data-align-group="mcpBody:left">
                  <span className="mcp-muted">{listError}</span>
                  <button type="button" onClick={() => void load()}>
                    다시 시도
                  </button>
                </div>
              ) : tokens === null ? (
                <p className="mcp-muted" data-align-group="mcpBody:left">
                  불러오는 중…
                </p>
              ) : tokens.length === 0 ? (
                <p className="mcp-muted" data-align-group="mcpBody:left">
                  발급한 토큰이 없어요
                </p>
              ) : (
                <ul className="mcp-tokens" aria-label="발급한 토큰" data-align-group="mcpBody:left;mcpWide:left,right">
                  {tokens.map((t) => (
                    <li key={t.id} className="mcp-token">
                      <div className="mcp-token-info">
                        <span className="mcp-token-name">{t.name}</span>
                        <span className="mcp-token-meta">
                          <code>dyh_pat_{t.tokenHint}…</code> · 생성 {absoluteTime(t.createdAt)} ·{' '}
                          {t.lastUsedAt ? `최근 사용 ${relativeTime(t.lastUsedAt, now)}` : '아직 사용 안 함'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setError('');
                          setRevoking(t);
                        }}
                        aria-label={`${t.name} 토큰 폐기`}
                      >
                        폐기
                      </button>
                    </li>
                  ))}
                </ul>
              )}

            </>
          )}
        </div>
        {revoking && (
          <div
            ref={confirmBox}
            className="mcp-confirm"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="mcp-revoke-title"
            aria-describedby="mcp-revoke-body"
          >
            <p id="mcp-revoke-title" className="mcp-confirm-title" tabIndex={-1} ref={confirmHeading}>
              {revoking.name} 토큰을 폐기할까요?
            </p>
            <p id="mcp-revoke-body">이 토큰으로 등록한 AI는 바로 연결이 끊겨요.</p>
            {error && <p className="cloud-dialog-error" role="alert">{error}</p>}
            <div className="mcp-row">
              <button type="button" autoFocus disabled={revokeBusy} onClick={cancelRevoke}>
                취소
              </button>
              <button
                type="button"
                className="primary"
                disabled={revokeBusy}
                onClick={() => void revoke()}
              >
                {revokeBusy ? '폐기 중…' : '폐기'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

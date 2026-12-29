import React from 'react';
import type { Root } from 'react-dom/client';
import { AUTH_STORAGE_KEY, loadSdk, type SdkClient } from './cloud/auth';
import { fetchMe } from './cloud/api';
import { cloudConfig } from './cloud/config';
import './OAuthConsent.css';

const pending = 'dyh-consent';
const callbacks = new Set(['localone://auth-callback', 'https://localone.choisehun-service.cloud/login']);
const align = 'consent:left,right';
const messages = {
  login: ['Google 로그인으로 이동 중…', '로그인하면 이 화면으로 돌아와 사용할 계정을 확인할 수 있어요.'],
  wait: ['요청을 확인하고 있어요', '잠시만 기다려 주세요.'],
  cancel: ['동의를 취소했어요', 'libproject로 돌아갑니다.'],
  done: ['동의했어요', 'libproject로 돌아갑니다.'],
  back: ['libproject로 돌아갑니다', '이 계정으로 이미 동의했어요.'],
  expired: ['요청이 만료됐어요', 'libproject에서 로그인을 다시 시작해 주세요.'],
  invalid: ['올바른 요청이 아니에요', 'libproject에서 로그인을 다시 시작해 주세요.'],
  offline: ['연결할 수 없어요', '인터넷 연결을 확인한 뒤 다시 시도해 주세요.'],
  blocked: [
    '이동을 중단했어요',
    '허용된 복귀 주소가 아니에요. 이 창을 닫고 libproject에서 다시 시작해 주세요.',
  ],
  denied: ['로그인을 취소했어요', '계속하려면 Google로 다시 로그인해 주세요.'],
  changed: ['계정이 바뀌었어요', '현재 로그인한 계정을 다시 확인해 주세요.'],
};
type Screen = keyof typeof messages | 'account' | 'decision';
type Action = 'approve' | 'deny';
type Account = { subject: string; email: string };

// URL 정규화 전에 쿼리 앞의 원문을 비교한다. 첫 동의 응답은 조회한 주소로만 돌아간다.
function allowed(value: unknown, action: Action | undefined, requested: string | undefined): value is string {
  if (typeof value !== 'string' || /[#\s\\]/.test(value)) return false;
  const base = value.split('?', 1)[0];
  if (!callbacks.has(base) || (action && base !== requested)) return false;
  const query = new URL(value).searchParams;
  const field = action === 'deny' ? 'error' : 'code';
  return (
    query.getAll(field).length === 1 &&
    !!query.get(field) &&
    !query.has(field === 'error' ? 'code' : 'error') &&
    (action !== 'deny' || query.get('error') === 'access_denied')
  );
}

export function mountConsent(root: Root, params: URLSearchParams) {
  document.title = '로그인과 동의 · Draw your HTML';
  const config = cloudConfig();
  let client: SdkClient['auth'] | undefined;
  let account: Account | undefined;
  let id = '';
  let sequence = 0;
  let request: AbortController | undefined;
  let ended = false;
  let requestedCallback: string | undefined;

  function invalidate() {
    sequence++;
    request?.abort();
    request = undefined;
  }
  function finish(screen: Screen) {
    invalidate();
    ended = true;
    try {
      sessionStorage.removeItem(pending);
    } catch {
      screen = 'invalid';
    }
    show(screen);
  }
  function show(screen: Screen, name = '') {
    const ticket = ++sequence;
    // 이전 화면의 버튼, 연타, 계정 변경 전 응답은 다시 실행하지 않는다.
    function run(task: (turn: number) => Promise<void>) {
      if (ticket !== sequence || ended) return;
      show('wait');
      const turn = sequence;
      void task(turn).catch(() => {
        if (turn === sequence) show('offline');
      });
    }
    const decision = screen === 'decision';
    const [title, body] = decision
      ? [name + '에 정보를 제공할까요?', '로그인에 사용할 이메일 주소를 ' + name + '에 전달합니다.']
      : screen === 'account'
        ? ['이 계정으로 계속할까요?', '이미 동의한 앱이면 바로 돌아갑니다.']
        : messages[screen];
    const button = (label: string, task: (turn: number) => Promise<void>, alt = false) => (
      <button
        className={alt ? 'alt' : 'primary'}
        data-align-group={decision ? 'decision:top,height' : undefined}
        onClick={() => run(task)}
      >
        {label}
      </button>
    );
    root.render(
      <main className="consent">
        <div className="brand">Draw your HTML</div>
        <h1
          key={screen}
          tabIndex={-1}
          ref={(node) => {
            node?.focus();
          }}
          data-align-group={align}
        >
          {title}
        </h1>
        {(screen === 'account' || decision) && account && (
          <div className="who" data-align-group={align}>
            <span aria-hidden="true">{Array.from(account.email)[0].toUpperCase()}</span>
            <div>
              <small>현재 계정</small>
              <bdi>{account.email}</bdi>
            </div>
          </div>
        )}
        <p data-align-group={align}>{body}</p>
        <div className="actions" data-align-group={align}>
          {screen === 'account' && (
            <>
              {button('계속하기', (turn) => authorize(turn))}
              <p>다른 계정을 사용하면 이 브라우저의 drawyourhtml에서도 로그아웃돼요.</p>
              {button('다른 계정 사용', switchUser, true)}
            </>
          )}
          {decision && (
            <div className="choices">
              {button('취소', (turn) => authorize(turn, 'deny'), true)}
              {button('허용', (turn) => authorize(turn, 'approve'))}
            </div>
          )}
          {screen === 'wait' && (
            <button disabled className="primary">
              확인 중…
            </button>
          )}
          {screen === 'denied' && button('Google로 계속', login)}
          {screen === 'changed' && button('계정 확인', restore)}
          {screen === 'offline' && button('다시 시도', restore)}
        </div>
      </main>,
    );
  }

  function changed() {
    invalidate();
    account = undefined;
    show('changed');
  }
  async function login(turn: number) {
    if (!client || turn !== sequence) return;
    show('login');
    const attempt = sequence;
    try {
      const { error } = await client.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: location.origin + location.pathname,
          queryParams: { prompt: 'select_account' },
        },
      });
      if (error && attempt === sequence) show('offline');
    } catch {
      if (attempt === sequence) show('offline');
    }
  }
  async function current(turn: number) {
    const { data, error } = await client!.getSession();
    if (turn !== sequence) return null;
    if (error) throw Error('session');
    if (!data.session || data.session.user.id !== account?.subject) {
      changed();
      return null;
    }
    return data.session;
  }
  async function switchUser(turn: number) {
    if (!(await current(turn)) || turn !== sequence) return;
    account = undefined;
    const { error } = await client!.signOut({ scope: 'local' });
    if (error) throw Error('logout');
    await login(turn);
  }
  async function restore(turn: number, code?: string, flowId?: string) {
    if (!config) return finish('invalid');
    if (!client) {
      const sdk = await loadSdk();
      if (turn !== sequence) return;
      client = sdk.createClient(config.authUrl, config.publishableKey, {
        auth: {
          storageKey: AUTH_STORAGE_KEY,
          flowType: 'pkce',
          detectSessionInUrl: false,
          persistSession: true,
          autoRefreshToken: true,
        },
      }).auth;
    }
    if (params.has('error') || params.has('error_description')) {
      params.delete('error');
      params.delete('error_description');
      return show('denied');
    }
    const { data, error } = code
      ? await client.exchangeCodeForSession(code, flowId ? { flowId } : undefined)
      : await client.getSession();
    if (turn !== sequence) return;
    if (error || !data.session) {
      if (code) return show('denied');
      if (error) throw Error('session');
      return login(turn);
    }
    const user = await fetchMe(config.apiBase, data.session.access_token).catch((error) => {
      if (turn === sequence && error?.status === 401) show('denied');
      throw error;
    });
    if (turn !== sequence) return;
    if (!user.email) return finish('invalid');
    account = { subject: data.session.user.id, email: user.email };
    if ((await current(turn)) && turn === sequence) show('account');
  }

  async function authorize(turn: number, action?: Action) {
    const session = await current(turn);
    if (!session || !config || turn !== sequence) return;
    request = new AbortController();
    const response = await fetch(
      config.authUrl.replace(/\/+$/, '') + '/auth/v1/oauth/authorizations/' + id + (action ? '/consent' : ''),
      {
        method: action ? 'POST' : 'GET',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        headers: {
          apikey: config.publishableKey,
          Authorization: 'Bearer ' + session.access_token,
          'Content-Type': 'application/json',
        },
        body: action ? JSON.stringify({ action }) : undefined,
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
      },
    );
    if (turn !== sequence) return;
    if (response.status === 404 || response.status === 410) return finish('expired');
    if (response.status >= 500 || response.status === 429) return show('offline');
    if (!response.ok) return finish('invalid');
    const result = await response.json();
    if (!(await current(turn)) || turn !== sequence) return;
    if (action || result?.redirect_url !== undefined) {
      const target = result?.redirect_url;
      if (!allowed(target, action, requestedCallback)) return finish('blocked');
      finish(action === 'deny' ? 'cancel' : action ? 'done' : 'back');
      if (import.meta.env.MODE === 'test') {
        Object.assign(window, { __fakeReturn: target });
      } else location.replace(target);
      return;
    }
    if (!result || typeof result !== 'object') return finish('invalid');
    if (!callbacks.has(result.redirect_uri)) return finish('blocked');
    if (
      result.authorization_id !== id ||
      result.user?.id !== session.user.id ||
      result.scope !== 'email' ||
      typeof result.client?.name !== 'string' ||
      !result.client.name.trim()
    )
      return finish('invalid');
    requestedCallback = result.redirect_uri;
    show('decision', result.client.name);
  }

  window.addEventListener('storage', (event) => {
    if (ended || (event.key !== AUTH_STORAGE_KEY && event.key !== null)) return;
    try {
      if (account && event.newValue && JSON.parse(event.newValue).user?.id === account.subject) return;
    } catch {
      return changed();
    }
    changed();
  });
  window.addEventListener('pagehide', invalidate);
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload();
  });
  try {
    const ids = params.getAll('authorization_id');
    const callbackOrReload =
      params.has('code') ||
      params.has('error') ||
      params.has('error_description') ||
      (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type === 'reload';
    id = ids.length ? ids[0] : callbackOrReload ? sessionStorage.getItem(pending) || '' : '';
    if (
      (params.has('code') && !params.get('code')) ||
      ids.length > 1 ||
      !/^[A-Za-z0-9]{32}$/.test(id) ||
      (ids.length && params.has('code')) ||
      params.getAll('code').length > 1
    )
      return finish('invalid');
    sessionStorage.setItem(pending, id);
  } catch {
    return finish('invalid');
  }
  show('wait');
  const turn = sequence;
  void restore(turn, params.get('code') || undefined, params.get('sb_flow_id') || undefined).catch(() => {
    if (turn === sequence) show('offline');
  });
}

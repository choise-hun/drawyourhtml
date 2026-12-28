// 테스트 모드 전용 인증 대역(F5-3 E21). `auth.ts`가 MODE==='test'일 때만 동적 import한다 — 운영 번들에 들어가면 안 된다.
// Supabase SDK에서 쓰는 부분만 같은 모양으로 흉내 낸다. 토큰은 `fake:<사용자>:<번호>`(가짜 서버가 해석).
// - 로그인: 주소에 `?code=fake-<제공자>`를 붙여 다시 연다. `localStorage['dyh-fake-user']`가 사용자(기본 u1),
//   `localStorage['dyh-fake-login'] = 'fail'`이면 `?error=access_denied`로 돌아온다.
import type { SdkClient } from './auth';

type Stored = { access_token: string; refresh_token: string; n: number; user: { id: string } };

export function createClient(_url: string, _key: string, opts: { auth: { storageKey: string } }): SdkClient {
  const key = opts.auth.storageKey;
  const listeners = new Set<(event: string, session: Stored | null) => void>();
  const read = (): Stored | null => {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch {
      return null;
    }
  };
  const write = (s: Stored | null) => {
    if (s) localStorage.setItem(key, JSON.stringify(s));
    else localStorage.removeItem(key);
  };
  const make = (user: string, n: number): Stored => ({
    access_token: `fake:${user}:${n}`,
    refresh_token: `refresh:${user}:${n}`,
    n,
    user: { id: user },
  });
  // detectSessionInUrl: 첫 getSession 전에 콜백 코드를 교환한다(1회).
  const exchange = (async () => {
    const url = new URL(location.href);
    const code = url.searchParams.get('code');
    if (code?.startsWith('fake-')) write(make(localStorage.getItem('dyh-fake-user') || 'u1', 1));
  })();
  const emit = (event: string, s: Stored | null) => {
    for (const fn of listeners) fn(event, s);
  };
  return {
    auth: {
      async exchangeCodeForSession(code) {
        if (!code.startsWith('fake-')) return { data: { session: null }, error: Error('invalid') };
        write(make(localStorage.getItem('dyh-fake-user') || 'u1', 1));
        return { data: { session: read() }, error: null };
      },
      async getSession() {
        await exchange;
        return { data: { session: read() }, error: null };
      },
      async refreshSession() {
        const s = read();
        if (!s) return { data: { session: null }, error: Error('no session') };
        const next = make(s.user.id, s.n + 1);
        write(next);
        emit('TOKEN_REFRESHED', next);
        return { data: { session: next }, error: null };
      },
      async signInWithOAuth({ provider, options }) {
        const fail = localStorage.getItem('dyh-fake-login') === 'fail';
        location.assign(options.redirectTo + (fail ? '?error=access_denied' : '?code=fake-' + provider));
        return { error: null };
      },
      async signOut() {
        write(null);
        emit('SIGNED_OUT', null);
        return { error: null };
      },
      onAuthStateChange(cb) {
        listeners.add(cb);
        return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
      },
    },
  };
}

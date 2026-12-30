// 로그인(F5-3 E3·E4·E5·E18). Supabase SDK는 동적 import로만 읽는다: 로그인 버튼·저장된 세션·주소의 `code=` 중
// 하나가 있을 때만 로드한다(비로그인 사용자의 외부 요청 0, FR-CLD-01). 테스트 모드는 같은 모양의 대역을 읽는다(E21).
import type { CloudConfig } from './config';

export type CloudUser = { drawingVersion?: 1; annotationVersion?: 1; id: string; email: string; displayName: string };
export type AuthState =
  | { status: 'off' }
  | { status: 'signed-out' }
  | { status: 'loading' }
  | { status: 'signed-in'; user: CloudUser }
  | { status: 'expired'; user: CloudUser };
export type Provider = 'google' | 'github';
export const AUTH_STORAGE_KEY = 'dyh-auth';
export const PROVIDER_KEY = 'dyh:lastProvider';
export const LOGIN_FAILED = '로그인하지 못했어요. 다시 시도해 주세요.';

export interface Auth {
  readonly state: AuthState;
  restore(): Promise<void>;
  signIn(provider: Provider): Promise<void>;
  signOut(): Promise<void>;
  token(userId?: string): Promise<string | null>;
  refresh(userId?: string): Promise<string | null>;
  expire(userId?: string): void;
  subscribe(fn: (s: AuthState) => void): () => void;
  /** 마지막 로그인 실패 문구를 꺼낸다(한 번만). 없으면 빈 문자열 */
  takeError(): string;
}

type Session = { access_token: string; user: { id: string } } | null;
type SessionResult = Promise<{ data: { session: Session }; error: unknown }>;
/** 이 모듈이 쓰는 SDK 부분(대역과 같은 모양) */
export type SdkClient = {
  auth: {
    getSession(): SessionResult;
    exchangeCodeForSession(code: string, options?: { flowId: string }): SessionResult;
    refreshSession(): SessionResult;
    signInWithOAuth(o: { provider: Provider; options: { redirectTo: string; queryParams?: Record<string, string> } }): Promise<{ error: unknown }>;
    signOut(o?: { scope?: 'local' | 'global' | 'others' }): Promise<{ error: unknown }>;
    onAuthStateChange(cb: (event: string, session: Session) => void): unknown;
  };
};
type SdkModule = { createClient(url: string, key: string, opts: object): SdkClient };

export async function loadSdk(): Promise<SdkModule> {
  // 빌드 때 MODE가 상수로 바뀌어 운영 번들에는 대역이, 테스트 번들에는 SDK가 들어가지 않는다.
  if (import.meta.env.MODE === 'test') return (await import('./fakeAuth')) as SdkModule;
  return (await import('@supabase/supabase-js')) as unknown as SdkModule;
}

function stored() {
  try {
    return !!localStorage.getItem(AUTH_STORAGE_KEY);
  } catch {
    return false;
  }
}

/** 콜백 주소의 일회용 값(`code`·`sb_flow_id`·오류)을 기록에서 지운다. */
function cleanUrl() {
  const url = new URL(location.href);
  let dirty = false;
  for (const k of ['code', 'sb_flow_id', 'error', 'error_code', 'error_description', 'state'])
    if (url.searchParams.has(k)) {
      url.searchParams.delete(k);
      dirty = true;
    }
  if (dirty) history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

class SupabaseAuth implements Auth {
  state: AuthState;
  private client: Promise<SdkClient> | null = null;
  private listeners = new Set<(s: AuthState) => void>();
  private error = '';
  private seq = 0;
  // SDK의 사용자 ID와 /me의 프로젝트 사용자 ID는 각자의 출처에서 확인한다.
  private subject: string | null = null;

  constructor(
    private config: CloudConfig | null,
    private loadMe: (token: string) => Promise<CloudUser>
  ) {
    this.state = config ? { status: 'signed-out' } : { status: 'off' };
    if (config)
      // 다른 탭의 로그인·로그아웃(저장된 세션 키 생김·사라짐)
      window.addEventListener('storage', (ev) => {
        if (ev.key !== AUTH_STORAGE_KEY) return;
        if (!stored()) this.dropped();
        else void this.resume(false);
      });
  }

  private set(s: AuthState) {
    this.state = s;
    for (const fn of this.listeners) fn(s);
  }
  private sdk() {
    const config = this.config!;
    this.client ??= loadSdk().then((m) => {
      const client = m.createClient(config.authUrl, config.publishableKey, {
        auth: {
          flowType: 'pkce',
          detectSessionInUrl: true,
          persistSession: true,
          autoRefreshToken: true,
          storageKey: AUTH_STORAGE_KEY,
        },
      });
      // SDK 콜백 안에서 다른 SDK 호출을 기다리면 교착될 수 있어 다음 차례로 미룬다(Supabase 문서 권고).
      client.auth.onAuthStateChange((event, session) =>
        setTimeout(() => {
          if (event === 'SIGNED_OUT' && !stored()) this.dropped();
          else if (
            event === 'SIGNED_IN' && session && this.state.status !== 'loading' &&
            (this.state.status !== 'signed-in' || session.user.id !== this.subject)
          ) void this.resume(false);
        })
      );
      return client;
    });
    this.client.catch(() => (this.client = null));
    return this.client;
  }
  private dropped() {
    this.seq++;
    this.subject = null;
    if (this.state.status !== 'off' && this.state.status !== 'signed-out') this.set({ status: 'signed-out' });
  }
  /** 저장된 세션으로 사용자 정보를 받아 로그인 상태가 된다. `fresh`(방금 콜백)면 실패 때 세션을 지운다. */
  private async resume(fresh: boolean) {
    const seq = ++this.seq;
    const before = this.state;
    if (before.status === 'signed-out') this.set({ status: 'loading' });
    try {
      const client = await this.sdk();
      const { data } = await client.auth.getSession();
      if (fresh) cleanUrl();
      if (seq !== this.seq) return;
      const session = data.session;
      if (!session) throw Error('no session');
      const token = session.access_token;
      if (!fresh && before.status === 'signed-in' && session.user.id === this.subject) return;
      let user: CloudUser;
      try {
        user = await this.loadMe(token);
      } catch (err) {
        // 네트워크 실패만 세션을 남긴다(다음 실행에 다시 시도). 서버가 거절했거나 방금 로그인이면 지운다(E5).
        if (seq === this.seq && (fresh || (err as { status?: number })?.status !== 0)) {
          const current = (await client.auth.getSession()).data.session;
          if (seq === this.seq && current?.access_token === token) await client.auth.signOut({ scope: 'local' });
        }
        throw err;
      }
      if (seq === this.seq) {
        const current = (await client.auth.getSession()).data.session;
        if (seq !== this.seq || current?.user.id !== session.user.id) return;
        this.subject = session.user.id;
        this.set({ status: 'signed-in', user });
      }
    } catch {
      if (seq !== this.seq) return;
      if (fresh || before.status !== 'expired') this.error = LOGIN_FAILED;
      if (before.status === 'expired') this.set(before);
      else this.dropped();
    }
  }

  async restore() {
    if (!this.config) return;
    const params = new URL(location.href).searchParams;
    if (params.has('error') || params.has('error_description')) {
      this.error = LOGIN_FAILED;
      cleanUrl();
    }
    const code = params.has('code');
    if (!code && !stored()) return;
    await this.resume(code);
  }
  async signIn(provider: Provider) {
    if (!this.config) return;
    try {
      localStorage.setItem(PROVIDER_KEY, provider);
    } catch {
      // 기억하지 못해도 [다시 로그인]이 팝오버를 연다.
    }
    const client = await this.sdk();
    const { error } = await client.auth.signInWithOAuth({
      provider,
      options: { redirectTo: location.origin + location.pathname },
    });
    if (error) throw error;
  }
  async signOut() {
    this.dropped();
    if (this.client) await (await this.client).auth.signOut({ scope: 'local' });
  }

  private belongsTo(session: Session, userId?: string): session is NonNullable<Session> {
    const state = this.state;
    return !!session && session.user.id === this.subject &&
      (state.status === 'signed-in' || state.status === 'expired') &&
      (userId === undefined || state.user.id === userId);
  }
  async token(userId?: string) {
    if (!this.client || !this.subject) return null;
    const { data } = await (await this.client).auth.getSession();
    return this.belongsTo(data.session, userId) ? data.session.access_token : null;
  }
  async refresh(userId?: string) {
    if (!this.client || !(await this.token(userId))) return null;
    const { data, error } = await (await this.client).auth.refreshSession();
    return !error && this.belongsTo(data.session, userId) ? data.session.access_token : null;
  }
  expire(userId?: string) {
    if (this.state.status === 'signed-in' && (userId === undefined || this.state.user.id === userId))
      this.set({ status: 'expired', user: this.state.user });
  }
  subscribe(fn: (s: AuthState) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  takeError() {
    const e = this.error;
    this.error = '';
    return e;
  }
}

export function createAuth(
  config: CloudConfig | null,
  loadMe: (token: string) => Promise<CloudUser>
): Auth {
  return new SupabaseAuth(config, loadMe);
}

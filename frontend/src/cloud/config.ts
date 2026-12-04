// 클라우드 기능 설정(F5-3 E20). 세 값 중 하나라도 없거나 SHA-256을 쓸 수 없는(비보안 출처) 환경이면 꺼진다.
// 키는 공개용(publishable)만 빌드에 넣는다.
export type CloudConfig = { apiBase: string; authUrl: string; publishableKey: string };

export function cloudConfig(): CloudConfig | null {
  const env = import.meta.env;
  const apiBase = env.VITE_DYH_API_BASE as string | undefined,
    authUrl = env.VITE_SUPABASE_URL as string | undefined,
    publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (!apiBase || !authUrl || !publishableKey) return null;
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  return { apiBase: apiBase.replace(/\/+$/, ''), authUrl, publishableKey };
}

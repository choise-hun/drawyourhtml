-- F5-1: 개인 액세스 토큰(PAT). 원문은 저장하지 않고 SHA-256만 둔다(C10). 발급·폐기 API는 F5-4
CREATE TABLE personal_access_tokens (
  id           UUID PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL DEFAULT '',
  token_hash   BYTEA NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  token_hint   TEXT NOT NULL,                     -- 원문 앞 4자(접두어 뒤). 목록 표시용
  scope        TEXT NOT NULL DEFAULT 'mcp' CHECK (scope IN ('mcp')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NULL,
  last_used_at TIMESTAMPTZ NULL,                  -- 60초 이상 지났을 때만 갱신(C12)
  revoked_at   TIMESTAMPTZ NULL
);
CREATE INDEX personal_access_tokens_user_idx ON personal_access_tokens(user_id);

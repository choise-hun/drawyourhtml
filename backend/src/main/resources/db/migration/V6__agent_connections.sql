-- F9-1: 기존 프로젝트에 귀속된 연결. 티켓과 PAT 원문은 저장하지 않는다.
ALTER TABLE setup_tickets
  ADD COLUMN connection_id UUID UNIQUE,
  ADD COLUMN project_id UUID REFERENCES projects(id) ON DELETE SET NULL;

ALTER TABLE personal_access_tokens
  DROP CONSTRAINT personal_access_tokens_scope_check,
  ADD CONSTRAINT personal_access_tokens_scope_check CHECK (scope IN ('mcp', 'mcp_project')),
  ADD CONSTRAINT personal_access_tokens_user_id_id_key UNIQUE (user_id, id);

CREATE TABLE agent_connections (
  id           UUID PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id     UUID NOT NULL UNIQUE,
  mode         TEXT NOT NULL CHECK (mode = 'existing'),
  project_id   UUID REFERENCES projects(id) ON DELETE SET NULL,
  bound_at     TIMESTAMPTZ NOT NULL,
  revoked_at   TIMESTAMPTZ,
  connected_at TIMESTAMPTZ,
  FOREIGN KEY (user_id, token_id) REFERENCES personal_access_tokens(user_id, id) ON DELETE CASCADE
);
CREATE INDEX agent_connections_user_bound_idx ON agent_connections(user_id, bound_at DESC, id ASC);

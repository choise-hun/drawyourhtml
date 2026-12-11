-- MCP-2a: 계정 단위 단일 MCP 서버(`drawyourhtml`)로 전환(MCP-2 명세 §3.6). V4·V6·V7은 고치지 않는다(Flyway 체크섬).
-- FK 의존 순서: agent_publish_assets → agent_publish_jobs → agent_connections → personal_access_tokens(user_id, id).

-- 1. 프로젝트 연결 기준 게시 큐. 진행 중이던 연결 게시 작업은 폐기한다(배포 공지 대상)
DROP TABLE agent_publish_assets;
DROP TABLE agent_publish_jobs;

-- 2. 프로젝트 PAT(`dyh_ppat_`). agent_connections는 FK ON DELETE CASCADE로 함께 지워진다
DELETE FROM personal_access_tokens WHERE scope = 'mcp_project';

-- 3. 프로젝트 연결·셋업 티켓
DROP TABLE agent_connections;
DROP TABLE setup_tickets;

-- 4. 토큰 범위를 계정 PAT 하나로 되돌리고, V6에서 연결 FK용으로 더한 고유 제약을 뺀다
ALTER TABLE personal_access_tokens
  DROP CONSTRAINT personal_access_tokens_scope_check,
  ADD CONSTRAINT personal_access_tokens_scope_check CHECK (scope IN ('mcp')),
  DROP CONSTRAINT personal_access_tokens_user_id_id_key;

-- 5. 사용자 키 게시 큐. 다른 사용자가 같은 operation_id를 써도 서로 보이지 않는다
CREATE TABLE agent_publish_jobs (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, operation_id UUID NOT NULL,
    request_hash BYTEA NOT NULL CHECK (octet_length(request_hash)=32),
    state TEXT NOT NULL CHECK (state IN ('queued','rendering','succeeded','cancelled','failed')),
    payload JSONB, result JSONB, attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 2),
    lease_until TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), terminal_at TIMESTAMPTZ,
    PRIMARY KEY (user_id,operation_id),
    CHECK ((state='rendering') = (lease_until IS NOT NULL)),
    CHECK ((state IN ('queued','rendering')) = (payload IS NOT NULL)),
    CHECK ((payload IS NULL) = (terminal_at IS NOT NULL))
);
CREATE INDEX agent_publish_pending ON agent_publish_jobs(created_at) WHERE payload IS NOT NULL;
CREATE INDEX agent_publish_expiry ON agent_publish_jobs(terminal_at) WHERE result IS NOT NULL;
CREATE INDEX agent_publish_user_active ON agent_publish_jobs(user_id) WHERE payload IS NOT NULL;

-- 6. 작업별 렌더 자산
CREATE TABLE agent_publish_assets (
    user_id UUID NOT NULL, operation_id UUID NOT NULL, attempt INTEGER NOT NULL,
    sha256 TEXT NOT NULL, mime TEXT NOT NULL, bytes BYTEA NOT NULL,
    PRIMARY KEY (user_id,operation_id,attempt,sha256),
    FOREIGN KEY (user_id,operation_id) REFERENCES agent_publish_jobs ON DELETE CASCADE
);

-- 7. frame_history.frame_meta(V7)는 복원 기능이 쓰므로 남긴다

-- F6-3: MCP 셋업 티켓(F6-2 명세 §3.2). 원문은 저장하지 않고 SHA-256만 둔다. 5분·1회(D9)
CREATE TABLE setup_tickets (
  ticket_hash BYTEA PRIMARY KEY CHECK (octet_length(ticket_hash) = 32),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ NULL
);
CREATE INDEX setup_tickets_user_idx ON setup_tickets(user_id, created_at);
-- 만료 1일 지난 행은 T4 호출 때 같은 사용자 것부터 지운다(별도 작업자 없음)

-- F5-1: 사용자 (Flyway schemas("dyh") → search_path dyh). public 스키마에는 아무것도 만들지 않는다(C13)
CREATE TABLE users (
  id           UUID PRIMARY KEY,                 -- Supabase JWT sub. 서버가 만들지 않는다
  email        TEXT NOT NULL DEFAULT '',          -- 바뀔 수 있어 UNIQUE 없음
  display_name TEXT NOT NULL DEFAULT '',          -- 첫 생성 때 displayNameHint(≤100자). 이후 덮지 않음
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

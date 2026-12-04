-- F5-2: 작업공간(프로젝트·멤버·문서·프레임·이력·이미지 자산·파츠) — 명세 §4.1. 스키마 dyh(C13)
ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free','unlimited'));   -- W21

CREATE TABLE projects (
  id                   UUID PRIMARY KEY,                    -- 클라이언트 UUID(W1)
  name                 TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  document_id          UUID NULL,                           -- 현재 문서(없으면 NULL)
  document_kind        TEXT NULL CHECK (document_kind IN ('single','spec')),
  spec_version         INT  NULL,
  document_variants    TEXT NOT NULL DEFAULT '[]',          -- variants JSON 문자열
  document_updated_at  TIMESTAMPTZ NULL,
  document_updated_by  UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  document_source      TEXT NULL CHECK (document_source IN ('user','ai')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE project_members (
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, user_id)
);
CREATE UNIQUE INDEX project_members_one_owner ON project_members(project_id) WHERE role = 'owner';
CREATE INDEX project_members_user_idx ON project_members(user_id);

CREATE TABLE frames (
  project_id     UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  document_id    UUID NOT NULL,
  variant_id     TEXT NOT NULL CHECK (variant_id IN ('single','A','B','C')),
  state_id       TEXT NOT NULL CHECK (state_id ~ '^[a-z0-9-]{1,64}$'),
  position       INT  NOT NULL,                             -- 응답 순서(후보 순 → stateIds 순)
  label          TEXT NOT NULL DEFAULT '',
  kind           TEXT NOT NULL CHECK (kind IN ('screen','overlay')),
  base_state_id  TEXT NULL,
  actions        TEXT NOT NULL DEFAULT '[]',
  content        BYTEA NOT NULL,                            -- 현재 본문 gzip(W15)
  content_bytes  INT  NOT NULL CHECK (content_bytes > 0),
  last_save_id   UUID NULL,                                 -- W9(문서 생성 직후 NULL)
  revision       BIGINT NOT NULL CHECK (revision >= 1),
  updated_at     TIMESTAMPTZ NOT NULL,
  updated_by     UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  source         TEXT NOT NULL CHECK (source IN ('user','ai')),
  PRIMARY KEY (project_id, document_id, variant_id, state_id)
);

CREATE TABLE frame_history (                               -- W12: 덮어쓰이기 직전 상태
  project_id    UUID NOT NULL,
  document_id   UUID NOT NULL,
  variant_id    TEXT NOT NULL,
  state_id      TEXT NOT NULL,
  revision      BIGINT NOT NULL,                            -- 스냅샷한 본문의 revision
  content       BYTEA NOT NULL,                             -- gzip(W15)
  content_bytes INT  NOT NULL CHECK (content_bytes > 0),
  source        TEXT NOT NULL CHECK (source IN ('user','ai')),   -- 그 본문을 쓴 쪽
  author_id     UUID NULL REFERENCES users(id) ON DELETE SET NULL, -- 그 본문을 쓴 사람
  created_at    TIMESTAMPTZ NOT NULL,                       -- 스냅샷 시각(W12 ② 간격 판정)
  PRIMARY KEY (project_id, document_id, variant_id, state_id, revision),
  FOREIGN KEY (project_id, document_id, variant_id, state_id)
    REFERENCES frames(project_id, document_id, variant_id, state_id) ON DELETE CASCADE
);

CREATE TABLE project_assets (
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sha256      TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  mime        TEXT NOT NULL CHECK (mime IN ('image/webp','image/png','image/svg+xml')),
  size_bytes  INT  NOT NULL CHECK (size_bytes BETWEEN 1 AND 16777216),
  bytes       BYTEA NOT NULL,
  created_by  UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, sha256)
);

CREATE TABLE project_parts (                                -- W22
  id               UUID PRIMARY KEY,                        -- 클라이언트 UUID
  project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name             TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  source_kind      TEXT NOT NULL CHECK (source_kind IN ('html','selection')),
  thumbnail_sha256 TEXT NOT NULL,
  width            INT  NOT NULL CHECK (width > 0),
  height           INT  NOT NULL CHECK (height > 0),
  nodes            BYTEA NOT NULL,                          -- gzip(W15)
  nodes_bytes      INT  NOT NULL CHECK (nodes_bytes > 0),
  created_by       UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id, thumbnail_sha256) REFERENCES project_assets(project_id, sha256)
);
CREATE INDEX project_parts_project_idx ON project_parts(project_id, created_at DESC);

ALTER TABLE setup_tickets ADD COLUMN project_mode TEXT, ADD COLUMN proposed_project_name TEXT;
UPDATE setup_tickets SET project_mode = 'existing' WHERE connection_id IS NOT NULL;
ALTER TABLE setup_tickets ADD CHECK (
    CASE WHEN connection_id IS NULL THEN project_mode IS NULL AND project_id IS NULL AND proposed_project_name IS NULL
         WHEN project_mode = 'existing' THEN proposed_project_name IS NULL
         WHEN project_mode = 'new' THEN project_id IS NULL AND proposed_project_name IS NOT NULL AND char_length(proposed_project_name) BETWEEN 1 AND 100
         ELSE FALSE END
);

ALTER TABLE agent_connections DROP CONSTRAINT agent_connections_mode_check,
    ALTER COLUMN bound_at DROP NOT NULL, ADD COLUMN created_at TIMESTAMPTZ,
    ADD COLUMN proposed_project_name TEXT;
UPDATE agent_connections SET created_at = bound_at;
ALTER TABLE agent_connections ALTER COLUMN created_at SET NOT NULL,
    ADD CHECK (mode IN ('existing','new')),
    ADD CHECK ((mode = 'existing' AND bound_at IS NOT NULL AND proposed_project_name IS NULL)
        OR (mode = 'new' AND proposed_project_name IS NOT NULL AND char_length(proposed_project_name) BETWEEN 1 AND 100)),
    ADD CHECK (project_id IS NULL OR bound_at IS NOT NULL);
CREATE INDEX agent_connections_user_created_idx ON agent_connections(user_id, created_at DESC, id);

ALTER TABLE frame_history ADD COLUMN frame_meta JSONB;
ALTER TABLE agent_connections ADD UNIQUE (id,user_id);
CREATE TABLE agent_publish_jobs (
    connection_id UUID NOT NULL, operation_id UUID NOT NULL, user_id UUID NOT NULL,
    request_hash BYTEA NOT NULL CHECK (octet_length(request_hash)=32),
    state TEXT NOT NULL CHECK (state IN ('queued','rendering','succeeded','cancelled','failed')),
    payload JSONB, result JSONB, attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 2),
    lease_until TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), terminal_at TIMESTAMPTZ,
    PRIMARY KEY (connection_id,operation_id),
    FOREIGN KEY (connection_id,user_id) REFERENCES agent_connections(id,user_id) ON DELETE CASCADE,
    CHECK ((state='rendering') = (lease_until IS NOT NULL)),
    CHECK ((state IN ('queued','rendering')) = (payload IS NOT NULL)),
    CHECK ((payload IS NULL) = (terminal_at IS NOT NULL))
);
CREATE INDEX agent_publish_pending ON agent_publish_jobs(created_at) WHERE payload IS NOT NULL;
CREATE INDEX agent_publish_expiry ON agent_publish_jobs(terminal_at) WHERE result IS NOT NULL;
CREATE TABLE agent_publish_assets (
    connection_id UUID NOT NULL, operation_id UUID NOT NULL, attempt INTEGER NOT NULL,
    sha256 TEXT NOT NULL, mime TEXT NOT NULL, bytes BYTEA NOT NULL,
    PRIMARY KEY (connection_id,operation_id,attempt,sha256),
    FOREIGN KEY (connection_id,operation_id) REFERENCES agent_publish_jobs ON DELETE CASCADE
);

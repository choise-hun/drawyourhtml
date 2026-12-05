-- Apply with V4 writers drained. Do not run a V4 writer after migration.
CREATE TABLE documents (
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    file_key TEXT NOT NULL CHECK (file_key ~ '^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$'),
    title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
    kind TEXT NOT NULL CHECK (kind IN ('single','spec')),
    spec_version INT,
    variants_json TEXT NOT NULL,
    revision BIGINT NOT NULL CHECK (revision >= 1),
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    source TEXT NOT NULL CHECK (source IN ('user','ai')),
    PRIMARY KEY (project_id,id),
    UNIQUE (project_id,file_key),
    CHECK ((kind = 'single' AND spec_version IS NULL AND variants_json::jsonb = '[]'::jsonb)
        OR (kind = 'spec' AND spec_version IS NOT DISTINCT FROM 1))
);
CREATE INDEX documents_page_idx ON documents(project_id, updated_at DESC, id ASC);

INSERT INTO documents (project_id,id,file_key,title,kind,spec_version,variants_json,revision,
                       created_at,updated_at,updated_by,source)
SELECT id,document_id,'legacy-' || document_id,name,document_kind,spec_version,document_variants,1,
       document_updated_at,document_updated_at,document_updated_by,document_source
FROM projects WHERE document_id IS NOT NULL;

-- Validating this FK rejects unmatched V4 frames and rolls back the migration.
ALTER TABLE frames ADD FOREIGN KEY (project_id,document_id) REFERENCES documents(project_id,id) ON DELETE CASCADE;
ALTER TABLE projects ADD FOREIGN KEY (id,document_id) REFERENCES documents(project_id,id);

CREATE TABLE document_operations (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    operation_id UUID NOT NULL,
    request_hash BYTEA NOT NULL CHECK (octet_length(request_hash) = 32),
    result_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id,project_id,operation_id)
);

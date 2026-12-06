ALTER TABLE project_members ADD COLUMN version UUID NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE project_invitations (
  id UUID PRIMARY KEY,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  inviter_id UUID NOT NULL REFERENCES users(id),
  email_normalized TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL CHECK (expires_at > created_at),
  revoked_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  accepted_by UUID REFERENCES users(id),
  key_id TEXT NOT NULL,
  CHECK (revoked_at IS NULL OR accepted_at IS NULL),
  CHECK ((accepted_at IS NULL) = (accepted_by IS NULL))
);

CREATE UNIQUE INDEX project_invitations_pending_email
  ON project_invitations(project_id, email_normalized)
  WHERE revoked_at IS NULL AND accepted_at IS NULL;
CREATE INDEX project_invitations_project ON project_invitations(project_id);

CREATE TABLE collaboration_invite_daily (
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_utc DATE NOT NULL,
  issued INT NOT NULL CHECK (issued BETWEEN 0 AND 20),
  PRIMARY KEY (owner_id, day_utc)
);

CREATE TABLE project_invitation_mail (
  invitation_id UUID PRIMARY KEY REFERENCES project_invitations(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  attempt_count INT NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  next_attempt_at TIMESTAMPTZ NOT NULL,
  lease_id UUID,
  lease_until TIMESTAMPTZ,
  first_attempt_at TIMESTAMPTZ,
  CHECK ((status = 'sending') = (lease_id IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK ((lease_id IS NULL) = (lease_until IS NULL))
);

CREATE INDEX project_invitation_mail_due ON project_invitation_mail(next_attempt_at, invitation_id)
  WHERE status IN ('queued', 'sending');

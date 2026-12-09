ALTER TABLE broadsheet_submissions
  ADD COLUMN IF NOT EXISTS approval_revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS approval_revoked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approval_revocation_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_broadsheets_approval_revoked
  ON broadsheet_submissions(approval_revoked_at)
  WHERE approval_revoked_at IS NOT NULL;

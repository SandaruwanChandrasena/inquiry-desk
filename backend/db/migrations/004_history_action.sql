-- What kind of action a history row is:
--   'status' = created or status changed (all old rows)
--   'edited' = customer details were corrected (status stays the same)
ALTER TABLE inquiry_history
  ADD COLUMN IF NOT EXISTS action TEXT NOT NULL DEFAULT 'status'
  CHECK (action IN ('status', 'edited'));
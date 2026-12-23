CREATE TABLE genie_threads (
  user_id UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  state JSONB NOT NULL DEFAULT '{}'::jsonb,
  active_turn UUID,
  lease_until TIMESTAMPTZ
);

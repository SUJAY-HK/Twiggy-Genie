ALTER TABLE auth_tokens
  DROP CONSTRAINT auth_tokens_kind_check,
  ADD CONSTRAINT auth_tokens_kind_check CHECK (kind IN ('session', 'eval', 'mcp'));

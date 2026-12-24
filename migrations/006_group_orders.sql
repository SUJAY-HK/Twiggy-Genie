CREATE TABLE group_orders (
  id UUID PRIMARY KEY,
  host_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  closed_at TIMESTAMPTZ,
  order_id UUID UNIQUE REFERENCES orders (id) ON DELETE SET NULL
);

CREATE TABLE group_members (
  group_id UUID NOT NULL REFERENCES group_orders (id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE group_items (
  group_id UUID NOT NULL,
  user_id UUID NOT NULL,
  dish_id TEXT NOT NULL REFERENCES dishes (id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  PRIMARY KEY (group_id, user_id, dish_id),
  FOREIGN KEY (group_id, user_id) REFERENCES group_members (group_id, user_id) ON DELETE CASCADE
);

CREATE TABLE group_invites (
  id UUID PRIMARY KEY,
  group_id UUID NOT NULL REFERENCES group_orders (id) ON DELETE CASCADE,
  invitee_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  response TEXT CHECK (response IN ('accepted', 'declined')),
  UNIQUE (group_id, invitee_id)
);

CREATE INDEX group_members_user_idx ON group_members (user_id);
CREATE INDEX group_invites_recipient_idx ON group_invites (invitee_id, expires_at);
ALTER TABLE order_previews ADD COLUMN group_order_id UUID REFERENCES group_orders (id) ON DELETE CASCADE;

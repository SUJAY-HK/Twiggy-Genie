CREATE TABLE carts (
  user_id UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  constraints JSONB NOT NULL
);

CREATE TABLE cart_items (
  user_id UUID NOT NULL REFERENCES carts (user_id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL REFERENCES dishes (id),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE order_previews (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users (id),
  cart_revision INTEGER NOT NULL CHECK (cart_revision > 0),
  quote JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  UNIQUE (user_id, id)
);

CREATE TABLE orders (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users (id),
  confirmation_id UUID NOT NULL UNIQUE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants (id),
  quote JSONB NOT NULL,
  placed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  cancelled_at TIMESTAMPTZ,
  FOREIGN KEY (user_id, confirmation_id) REFERENCES order_previews (user_id, id)
);

CREATE INDEX orders_user_id_idx ON orders (user_id);

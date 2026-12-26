CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE
);
CREATE TABLE accounts (
  actor_id uuid PRIMARY KEY REFERENCES actors,
  workspace_id uuid NOT NULL REFERENCES workspaces,
  username text NOT NULL,
  password_hash text,
  UNIQUE(workspace_id,username)
);
CREATE TABLE portal_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES accounts,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '12 hours'
);
CREATE INDEX session_expiry ON portal_sessions(expires_at);
CREATE TABLE access_links (
  digest text PRIMARY KEY,
  actor_id uuid NOT NULL UNIQUE REFERENCES accounts,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
ALTER TABLE orders ADD COLUMN store_group uuid;
UPDATE orders o SET store_group=a.store_group FROM actors a WHERE o.customer_id=a.id AND a.store_group IS NOT NULL;
CREATE INDEX workspace_orders ON orders(store_group,created_at DESC) WHERE store_group IS NOT NULL;
CREATE INDEX rider_history ON orders(rider_id,created_at DESC) WHERE rider_id IS NOT NULL;

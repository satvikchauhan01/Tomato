CREATE EXTENSION IF NOT EXISTS cube;
CREATE EXTENSION IF NOT EXISTS earthdistance;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

CREATE TABLE actors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN ('rider','customer','restaurant','admin')),
  lat float8 NOT NULL,
  lng float8 NOT NULL
);

CREATE TABLE riders (
  id uuid PRIMARY KEY REFERENCES actors,
  capacity int NOT NULL CHECK (capacity > 0),
  reserved int NOT NULL DEFAULT 0 CHECK (reserved BETWEEN 0 AND capacity)
);
CREATE TABLE positions (
  rider_id uuid PRIMARY KEY REFERENCES riders,
  lat float8 NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng float8 NOT NULL CHECK (lng BETWEEN -180 AND 180),
  seen_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX position_geo ON positions USING gist (ll_to_earth(lat,lng));

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES actors,
  restaurant_id uuid NOT NULL REFERENCES actors,
  rider_id uuid REFERENCES riders,
  idempotency_key text NOT NULL,
  fingerprint text NOT NULL,
  total int NOT NULL CHECK (total > 0),
  items jsonb,
  drop_lat float8 NOT NULL,
  drop_lng float8 NOT NULL,
  status text NOT NULL DEFAULT 'PLACED' CHECK
    (status IN ('PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED')),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  status_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  assigned_at timestamptz,
  UNIQUE(customer_id, idempotency_key),
  CHECK (paid_at IS NOT NULL OR status IN ('PLACED','CANCELLED')),
  CHECK (rider_id IS NOT NULL OR status NOT IN ('PICKED_UP','DELIVERED'))
);
CREATE INDEX orders_active_rider ON orders(rider_id) WHERE status IN ('READY','PICKED_UP');
CREATE INDEX orders_customer ON orders(customer_id, created_at DESC);
CREATE INDEX orders_open ON orders(status_at) WHERE status NOT IN ('CANCELLED','DELIVERED');

CREATE TABLE payments (
  event_id text PRIMARY KEY,
  order_id uuid UNIQUE NOT NULL REFERENCES orders,
  amount int NOT NULL CHECK (amount > 0),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE dispatch_jobs (
  order_id uuid PRIMARY KEY REFERENCES orders,
  run_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX jobs_due ON dispatch_jobs(run_at, order_id);

CREATE TABLE offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders,
  rider_id uuid NOT NULL REFERENCES riders,
  state text NOT NULL DEFAULT 'PENDING' CHECK
    (state IN ('PENDING','ACCEPTED','EXPIRED','CANCELLED','COMPLETED')),
  distance_m int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '30 seconds',
  accepted_at timestamptz
);
CREATE UNIQUE INDEX one_live_offer ON offers(order_id) WHERE state IN ('PENDING','ACCEPTED');
CREATE UNIQUE INDEX one_success ON offers(order_id) WHERE accepted_at IS NOT NULL;
CREATE INDEX rider_inbox ON offers(rider_id,expires_at) WHERE state = 'PENDING';
CREATE INDEX offer_history ON offers(order_id,rider_id,created_at DESC);

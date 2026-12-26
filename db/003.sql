-- Null groups are the ordinary API population. Browser demo fleets are isolated.
ALTER TABLE actors ADD COLUMN store_group uuid;
ALTER TABLE actors ADD COLUMN store_key text;
CREATE UNIQUE INDEX store_actors ON actors(store_group,store_key) WHERE store_group IS NOT NULL;
CREATE TABLE storefronts (
  key_hash text PRIMARY KEY,
  customer_id uuid NOT NULL UNIQUE REFERENCES actors(id)
);
ALTER TABLE orders ADD COLUMN delivery_note text;
CREATE INDEX kitchen_orders ON orders(restaurant_id,created_at DESC);

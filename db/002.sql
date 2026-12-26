ALTER TABLE offers ADD COLUMN surge boolean NOT NULL DEFAULT false;
CREATE INDEX offers_outstanding ON offers(order_id) WHERE state='PENDING';

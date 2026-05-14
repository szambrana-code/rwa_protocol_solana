-- Webhooks Web2 al comercio (Stripe-like): URL/secreto por compañía + reserva de item_id.
-- Ver docs/webhook-comercio-reserva-item.md

ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS webhook_url TEXT NULL,
  ADD COLUMN IF NOT EXISTS webhook_secret TEXT NULL;

CREATE TABLE IF NOT EXISTS item_id_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  item_id VARCHAR(255) NOT NULL,
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  payment_mode VARCHAR(32) NOT NULL,
  item_sale_id UUID NOT NULL REFERENCES item_sales (id) ON DELETE CASCADE,
  loan_id UUID NULL REFERENCES loans (id) ON DELETE SET NULL,
  buyer_wallet VARCHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
  UNIQUE (company_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_item_id_reservations_expires_at
  ON item_id_reservations (expires_at);

CREATE INDEX IF NOT EXISTS idx_item_id_reservations_item_sale
  ON item_id_reservations (item_sale_id);

CREATE INDEX IF NOT EXISTS idx_item_id_reservations_loan
  ON item_id_reservations (loan_id)
  WHERE loan_id IS NOT NULL;

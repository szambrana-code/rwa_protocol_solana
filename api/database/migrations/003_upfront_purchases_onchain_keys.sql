-- Campos alineados con datos de compra on-chain (wallets, ítem). `used_digest_pda` sigue siendo el PDA clave del flujo upfront.

ALTER TABLE upfront_purchases
  ADD COLUMN IF NOT EXISTS customer_wallet VARCHAR(64),
  ADD COLUMN IF NOT EXISTS buyer_wallet VARCHAR(64),
  ADD COLUMN IF NOT EXISTS item_id VARCHAR(64),
  ADD COLUMN IF NOT EXISTS item_mint VARCHAR(64),
  ADD COLUMN IF NOT EXISTS item_price_u64 VARCHAR(32);

UPDATE upfront_purchases up
SET
  item_id = LEFT(BTRIM(s.item_id::text), 64),
  item_price_u64 = (ROUND(s.total_price_token))::bigint::text
FROM item_sales s
WHERE s.id = up.item_sale_id;

UPDATE upfront_purchases
SET
  customer_wallet = COALESCE(customer_wallet, ''),
  buyer_wallet = COALESCE(buyer_wallet, ''),
  item_mint = COALESCE(item_mint, ''),
  item_id = COALESCE(NULLIF(BTRIM(item_id), ''), ''),
  item_price_u64 = COALESCE(NULLIF(BTRIM(item_price_u64), ''), '0');

ALTER TABLE upfront_purchases
  ALTER COLUMN customer_wallet SET NOT NULL,
  ALTER COLUMN buyer_wallet SET NOT NULL,
  ALTER COLUMN item_id SET NOT NULL,
  ALTER COLUMN item_mint SET NOT NULL,
  ALTER COLUMN item_price_u64 SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_upfront_purchases_customer_wallet ON upfront_purchases (customer_wallet);
CREATE INDEX IF NOT EXISTS idx_upfront_purchases_buyer_wallet ON upfront_purchases (buyer_wallet);

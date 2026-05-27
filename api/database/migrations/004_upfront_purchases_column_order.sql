-- Orden físico: wallets / ítem inmediatamente antes de created_at/updated_at.
-- Necesario tras 003 si ADD COLUMN dejó esas columnas al final de la tabla.

CREATE TABLE upfront_purchases__reorder (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_sale_id UUID NOT NULL REFERENCES item_sales (id) ON DELETE CASCADE,
    used_digest_pda VARCHAR(64) NOT NULL,
    digest_hex VARCHAR(128),
    nonce VARCHAR(32) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'tx_built',
    purchase_tx_signature VARCHAR(128),
    customer_wallet VARCHAR(64) NOT NULL,
    buyer_wallet VARCHAR(64) NOT NULL,
    item_id VARCHAR(64) NOT NULL,
    item_mint VARCHAR(64) NOT NULL,
    item_price_u64 VARCHAR(32) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    UNIQUE (item_sale_id)
);

INSERT INTO upfront_purchases__reorder (
    id,
    item_sale_id,
    used_digest_pda,
    digest_hex,
    nonce,
    status,
    purchase_tx_signature,
    customer_wallet,
    buyer_wallet,
    item_id,
    item_mint,
    item_price_u64,
    created_at,
    updated_at
)
SELECT
    id,
    item_sale_id,
    used_digest_pda,
    digest_hex,
    nonce,
    status,
    purchase_tx_signature,
    customer_wallet,
    buyer_wallet,
    item_id,
    item_mint,
    item_price_u64,
    created_at,
    updated_at
FROM upfront_purchases;

-- 001_initial_schema crea `accounts.upfront_purchase_id` → FK antes de esta migración
ALTER TABLE accounts DROP CONSTRAINT IF EXISTS accounts_upfront_purchase_id_fkey;

DROP TABLE upfront_purchases;

ALTER TABLE upfront_purchases__reorder RENAME TO upfront_purchases;

ALTER TABLE accounts
    ADD CONSTRAINT accounts_upfront_purchase_id_fkey
    FOREIGN KEY (upfront_purchase_id) REFERENCES upfront_purchases (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_upfront_purchases_status ON upfront_purchases (status);
CREATE INDEX IF NOT EXISTS idx_upfront_purchases_customer_wallet ON upfront_purchases (customer_wallet);
CREATE INDEX IF NOT EXISTS idx_upfront_purchases_buyer_wallet ON upfront_purchases (buyer_wallet);

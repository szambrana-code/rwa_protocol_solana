-- Núcleo alineado a rwa_protocol-ethereum/src/database/**/CRUD/*.ts
-- Mismos nombres de tabla y columnas; en Solana las columnas *_address guardan Program IDs Base58.
--
-- Migraciones versionadas: database/migrations/ (npm run migrate en api/).
-- Este archivo se mantiene como referencia / aplicación manual con psql.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS companies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    wallet_address VARCHAR(64) NOT NULL,
    jwt_secret VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    password VARCHAR(255) NOT NULL,
    api_key VARCHAR(255) NOT NULL,
    spread INTEGER NOT NULL DEFAULT 0,
    default_token VARCHAR(64) NOT NULL,
    default_network_id INTEGER NOT NULL,
    default_payment_mode VARCHAR(32) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'develop' CHECK (status IN ('develop', 'production', 'testing')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) NOT NULL,
    wallet_address VARCHAR(64) NOT NULL,
    company_id UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

CREATE TABLE IF NOT EXISTS deployments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    network_id INTEGER NOT NULL UNIQUE,
    master_address VARCHAR(64) NOT NULL,
    bnpl_address VARCHAR(64) NOT NULL,
    upfront_address VARCHAR(64) NOT NULL,
    authorization_address VARCHAR(64) NOT NULL,
    token_pool_address VARCHAR(64) NOT NULL,
    limits_address VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

CREATE TABLE IF NOT EXISTS item_sales (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    company_id UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
    type VARCHAR(32) NOT NULL,
    paid_amount_token DOUBLE PRECISION NOT NULL DEFAULT 0,
    initial_payment_token DOUBLE PRECISION NOT NULL DEFAULT 0,
    paid_date TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    total_price_token DOUBLE PRECISION NOT NULL,
    status VARCHAR(64) NOT NULL,
    item_id VARCHAR(255) NOT NULL,
    deployment_id UUID NOT NULL REFERENCES deployments (id) ON DELETE RESTRICT,
    current_payments INTEGER NOT NULL DEFAULT 0,
    expected_payments INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

CREATE INDEX IF NOT EXISTS idx_item_sales_item_company ON item_sales (item_id, company_id);

CREATE TABLE IF NOT EXISTS transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id UUID NOT NULL REFERENCES item_sales (id) ON DELETE CASCADE,
    network_id INTEGER NOT NULL,
    hash VARCHAR(128) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

CREATE INDEX IF NOT EXISTS idx_transactions_hash ON transactions (hash);
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_hash_unique ON transactions (hash);

-- BNPL (Fase 4): préstamos on-chain + firma de la compra v0 (paralelo a item_sales/transactions Ethereum)
CREATE TABLE IF NOT EXISTS loans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    deployment_id UUID NOT NULL REFERENCES deployments (id) ON DELETE RESTRICT,
    network_id INTEGER NOT NULL,
    loan_pda VARCHAR(64) NOT NULL,
    customer_wallet VARCHAR(64) NOT NULL,
    buyer_wallet VARCHAR(64) NOT NULL,
    item_id VARCHAR(64) NOT NULL,
    item_mint VARCHAR(64) NOT NULL,
    item_price_u64 VARCHAR(32) NOT NULL,
    nonce VARCHAR(32) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'tx_built',
    purchase_tx_signature VARCHAR(128),
    installments_remaining SMALLINT,
    unpayment_number SMALLINT,
    loan_completed_on_chain BOOLEAN NOT NULL DEFAULT FALSE,
    item_sale_id UUID REFERENCES item_sales (id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    UNIQUE (loan_pda, network_id)
);

CREATE INDEX IF NOT EXISTS idx_loans_item_sale_id ON loans (item_sale_id)
WHERE
    item_sale_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_loans_status ON loans (status);
CREATE INDEX IF NOT EXISTS idx_loans_company_id ON loans (company_id);
CREATE INDEX IF NOT EXISTS idx_loans_company_buyer ON loans (company_id, buyer_wallet);

CREATE TABLE IF NOT EXISTS loan_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    loan_id UUID NOT NULL REFERENCES loans (id) ON DELETE CASCADE,
    network_id INTEGER NOT NULL,
    hash VARCHAR(128) NOT NULL,
    tx_kind VARCHAR(32) NOT NULL DEFAULT 'bnpl_purchase_v0',
    created_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    UNIQUE (hash)
);

CREATE INDEX IF NOT EXISTS idx_loan_transactions_loan_id ON loan_transactions (loan_id);

-- Upfront (Fase 5): extensión de item_sales
CREATE TABLE IF NOT EXISTS upfront_purchases (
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

CREATE INDEX IF NOT EXISTS idx_upfront_purchases_status ON upfront_purchases (status);
CREATE INDEX IF NOT EXISTS idx_upfront_purchases_customer_wallet ON upfront_purchases (customer_wallet);
CREATE INDEX IF NOT EXISTS idx_upfront_purchases_buyer_wallet ON upfront_purchases (buyer_wallet);

-- Cuentas on-chain por compra (BNPL / upfront): PDAs, ATAs, programas, firmantes.
CREATE TABLE IF NOT EXISTS accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    flow VARCHAR(16) NOT NULL CHECK (flow IN ('bnpl', 'upfront')),
    network_id INTEGER NOT NULL,
    loan_id UUID REFERENCES loans (id) ON DELETE CASCADE,
    upfront_purchase_id UUID REFERENCES upfront_purchases (id) ON DELETE CASCADE,
    account_kind VARCHAR(80) NOT NULL,
    pubkey VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC'),
    CONSTRAINT accounts_exactly_one_parent CHECK (
        (loan_id IS NOT NULL AND upfront_purchase_id IS NULL)
        OR (loan_id IS NULL AND upfront_purchase_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_bnpl_loan_kind
    ON accounts (loan_id, account_kind)
    WHERE loan_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_upfront_kind
    ON accounts (upfront_purchase_id, account_kind)
    WHERE upfront_purchase_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_accounts_pubkey ON accounts (pubkey);
CREATE INDEX IF NOT EXISTS idx_accounts_flow_network ON accounts (flow, network_id);

-- Pubkey ALT BNPL activa por red (override de BNPL_PURCHASE_ALT_ADDRESS tras rotación automática).
CREATE TABLE IF NOT EXISTS bnpl_alt_pointers (
    network_id INTEGER PRIMARY KEY,
    alt_pubkey VARCHAR(64) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

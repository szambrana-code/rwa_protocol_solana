-- Núcleo alineado a rwa_protocol-ethereum/src/database/**/CRUD/*.ts
-- Mismos nombres de tabla y columnas; en Solana las columnas *_address guardan Program IDs Base58.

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

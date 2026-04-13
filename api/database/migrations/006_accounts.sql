-- Cuentas Solana implicadas en compras BNPL y upfront (PDAs, ATAs, programas, wallets).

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

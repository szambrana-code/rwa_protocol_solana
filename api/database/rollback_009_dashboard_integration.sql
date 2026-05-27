-- Ejecutar SOLO si aplicaste la migración 009_dashboard_integration_alignment.sql y quieres deshacerla.
-- psql "$DATABASE_URL" -f database/rollback_009_dashboard_integration.sql
--
-- Orden: triggers → columnas FK → tablas auxiliares → fila en api_schema_migrations

DROP TRIGGER IF EXISTS trg_transactions_sync_loan_id ON transactions;

DROP TRIGGER IF EXISTS trg_loans_dashboard_sync_ins ON loans;

DROP TRIGGER IF EXISTS trg_loans_dashboard_sync_upd ON loans;

DROP TRIGGER IF EXISTS trg_deployments_ensure_network ON deployments;

DROP TRIGGER IF EXISTS trg_deployments_games_collections ON deployments;

DROP TRIGGER IF EXISTS trg_companies_dashboard_integration ON companies;

DROP TRIGGER IF EXISTS trg_users_user_wallets_dashboard ON users;

DROP FUNCTION IF EXISTS transactions_sync_loan_id ();

DROP FUNCTION IF EXISTS loans_sync_dashboard_fields_from_item_sale ();

DROP FUNCTION IF EXISTS ensure_networks_from_deployments ();

DROP FUNCTION IF EXISTS ensure_games_collections_for_new_deployment ();

DROP FUNCTION IF EXISTS ensure_game_for_company ();

DROP FUNCTION IF EXISTS user_wallets_sync_from_user_insert ();

DROP INDEX IF EXISTS idx_transactions_loan_id;

DROP INDEX IF EXISTS idx_loans_game_id;

ALTER TABLE transactions DROP COLUMN IF EXISTS loan_id;

ALTER TABLE loans
DROP COLUMN IF EXISTS game_id,
DROP COLUMN IF EXISTS total_price_token,
DROP COLUMN IF EXISTS paid_amount_token,
DROP COLUMN IF EXISTS initial_payment_token,
DROP COLUMN IF EXISTS paid_date,
DROP COLUMN IF EXISTS portions_paid,
DROP COLUMN IF EXISTS collection_id,
DROP COLUMN IF EXISTS nft_id;

DROP TABLE IF EXISTS user_wallets;

DROP TABLE IF EXISTS games_collections;

DROP TABLE IF EXISTS games;

DROP TABLE IF EXISTS networks;

DELETE FROM api_schema_migrations
WHERE
    filename = '009_dashboard_integration_alignment.sql';

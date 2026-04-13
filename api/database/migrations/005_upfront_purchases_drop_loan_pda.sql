-- Elimina `loan_pda` de upfront (el PDA relevante sigue siendo `used_digest_pda`).

DROP INDEX IF EXISTS idx_upfront_purchases_loan_pda;

ALTER TABLE upfront_purchases DROP COLUMN IF EXISTS loan_pda;

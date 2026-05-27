-- Espejo on-chain de BnplLoan (cuotas / impagos / completado) para listeners y PaymentMonitor.
ALTER TABLE loans ADD COLUMN IF NOT EXISTS installments_remaining SMALLINT;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS unpayment_number SMALLINT;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS loan_completed_on_chain BOOLEAN NOT NULL DEFAULT FALSE;

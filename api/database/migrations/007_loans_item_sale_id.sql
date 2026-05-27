-- Enlaza préstamos BNPL con `item_sales` (type PNPL) para unificar el registro de ventas.
ALTER TABLE loans
ADD COLUMN IF NOT EXISTS item_sale_id UUID REFERENCES item_sales (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_loans_item_sale_id ON loans (item_sale_id)
WHERE
    item_sale_id IS NOT NULL;

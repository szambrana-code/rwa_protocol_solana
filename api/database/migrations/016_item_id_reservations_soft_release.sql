-- Conservar filas en item_id_reservations (histórico) en lugar de DELETE.
-- Solo puede haber una reserva "abierta" (released_at IS NULL) por (company_id, item_id).

ALTER TABLE item_id_reservations
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ NULL;

UPDATE item_id_reservations
SET released_at = expires_at
WHERE released_at IS NULL
  AND expires_at <= (now() AT TIME ZONE 'UTC');

ALTER TABLE item_id_reservations
  DROP CONSTRAINT IF EXISTS item_id_reservations_company_id_item_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_item_id_reservations_open_slot
  ON item_id_reservations (company_id, item_id)
  WHERE released_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_item_id_reservations_released_at
  ON item_id_reservations (released_at)
  WHERE released_at IS NOT NULL;

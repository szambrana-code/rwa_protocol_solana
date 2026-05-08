-- Renombra valores de status acordados:
--   confirmed → in_progress
--   completed → done
-- liquidated se mantiene.

UPDATE loans SET status = 'in_progress' WHERE status = 'confirmed';
UPDATE loans SET status = 'done' WHERE status = 'completed';

UPDATE item_sales SET status = 'in_progress' WHERE status = 'confirmed';

UPDATE upfront_purchases SET status = 'in_progress' WHERE status = 'confirmed';

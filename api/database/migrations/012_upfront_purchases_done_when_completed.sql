-- Compra upfront completada (HTTP confirm): estado done en lugar de in_progress.
UPDATE upfront_purchases SET status = 'done' WHERE status = 'in_progress';

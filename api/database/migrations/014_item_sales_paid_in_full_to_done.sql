-- Alinea ventas upfront completadas con el mismo valor que loans/upfront_purchases (`done`).
UPDATE item_sales SET status = 'done' WHERE status = 'paid_in_full';

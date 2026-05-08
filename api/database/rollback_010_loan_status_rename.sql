-- Revierte 010_loan_and_sale_status_rename.sql (solo valores ya migrados).

UPDATE loans SET status = 'completed' WHERE status = 'done';
UPDATE loans SET status = 'confirmed' WHERE status = 'in_progress';

UPDATE item_sales SET status = 'confirmed' WHERE status = 'in_progress';

UPDATE upfront_purchases SET status = 'confirmed' WHERE status = 'in_progress';

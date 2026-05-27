-- Revierte 014: solo filas que antes eran `paid_in_full` (compras UPFRONT completadas).
UPDATE item_sales SET status = 'paid_in_full' WHERE status = 'done' AND type = 'UPFRONT';

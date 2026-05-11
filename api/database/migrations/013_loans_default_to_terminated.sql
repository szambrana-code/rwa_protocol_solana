-- Renombra estado de liquidación en préstamos: default → terminated.
UPDATE loans SET status = 'terminated' WHERE status = 'default';

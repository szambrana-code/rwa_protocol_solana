-- Estado de préstamo liquidado por impago: liquidated → default.
UPDATE loans SET status = 'default' WHERE status = 'liquidated';

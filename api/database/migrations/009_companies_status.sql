-- Añade status a companies con default seguro y valores permitidos.
ALTER TABLE companies
ADD COLUMN IF NOT EXISTS status VARCHAR(16) NOT NULL DEFAULT 'develop';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'companies_status_check'
    ) THEN
        ALTER TABLE companies
        ADD CONSTRAINT companies_status_check
        CHECK (status IN ('develop', 'production', 'testing'));
    END IF;
END
$$;

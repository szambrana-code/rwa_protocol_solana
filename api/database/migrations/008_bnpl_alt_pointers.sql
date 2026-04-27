-- Puntero ALT BNPL por red: sustituye la pubkey de BNPL_PURCHASE_ALT_ADDRESS cuando la API rota la tabla.
-- Resolución: fila en bnpl_alt_pointers por network_id; si no hay fila, se usa la variable de entorno.

CREATE TABLE IF NOT EXISTS bnpl_alt_pointers (
    network_id INTEGER PRIMARY KEY,
    alt_pubkey VARCHAR(64) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

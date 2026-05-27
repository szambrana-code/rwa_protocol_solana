-- Despliegue devnet de ejemplo (Program IDs del README / tests del monorepo RWA).
-- Activa BlockchainEventService si ENABLE_BLOCKCHAIN_EVENTS=true y network_id coincide
-- con companies.default_network_id (suele ser 1 en convención interna devnet).
-- Idempotente: no inserta de nuevo si ya existe network_id = 1.

INSERT INTO deployments (
  network_id,
  master_address,
  bnpl_address,
  upfront_address,
  authorization_address,
  token_pool_address,
  limits_address
) VALUES (
  1,
  'Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH',
  '2HuQzZfPGK2fqkTyiMcVk9oxHXr1PCYBQnRBnq6nJqAh',
  'FVad2nFv7uuurZ9scbapFxqweaRELgXrDXMDNWQrcRVm',
  '4Pce7HVoMp6bnaN3HRuqZxRcRyDPRQDPBbiTvMJRMa27',
  'AWs9QDRPWWHXnCDNHjoZFuqudS8f7TN6tyDcNoJ2CZEc',
  'Cn2ihv4aLWDwKX9Z1R3FzJj5Vh2oJx4RWLzo5PeUgxgw'
)
ON CONFLICT (network_id) DO NOTHING;

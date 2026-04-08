import { getPool } from "../config/database";

export type LoanRow = {
  id: string;
  company_id: string;
  user_id: string;
  deployment_id: string;
  network_id: number;
  loan_pda: string;
  customer_wallet: string;
  buyer_wallet: string;
  item_id: string;
  item_mint: string;
  item_price_u64: string;
  nonce: string;
  status: string;
  purchase_tx_signature: string | null;
  installments_remaining: number | null;
  unpayment_number: number | null;
  loan_completed_on_chain: boolean;
  created_at: Date;
  updated_at: Date;
};

export async function insertLoan(row: {
  company_id: string;
  user_id: string;
  deployment_id: string;
  network_id: number;
  loan_pda: string;
  customer_wallet: string;
  buyer_wallet: string;
  item_id: string;
  item_mint: string;
  item_price_u64: string;
  nonce: string;
}): Promise<string> {
  const pool = getPool();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO loans (
      company_id, user_id, deployment_id, network_id, loan_pda,
      customer_wallet, buyer_wallet, item_id, item_mint, item_price_u64, nonce, status
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'tx_built')
    RETURNING id`,
    [
      row.company_id,
      row.user_id,
      row.deployment_id,
      row.network_id,
      row.loan_pda,
      row.customer_wallet,
      row.buyer_wallet,
      row.item_id,
      row.item_mint,
      row.item_price_u64,
      row.nonce,
    ]
  );
  return rows[0]!.id;
}

export async function getLoanByIdForCompany(
  loanId: string,
  companyId: string
): Promise<LoanRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    "SELECT * FROM loans WHERE id = $1 AND company_id = $2",
    [loanId, companyId]
  );
  return rows[0] ?? null;
}

/** Préstamos aún no confirmados on-chain (webhook/worker). */
export async function listLoansPendingOnChain(limit: number): Promise<LoanRow[]> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans
     WHERE status IN ('tx_built', 'submitted')
     ORDER BY created_at DESC
     LIMIT $1`,
    [limit]
  );
  return rows;
}

export async function insertLoanTransactionIfNew(
  loanId: string,
  networkId: number,
  hash: string,
  txKind = "bnpl_purchase_v0"
): Promise<boolean> {
  const pool = getPool();
  const r = await pool.query(
    `INSERT INTO loan_transactions (loan_id, network_id, hash, tx_kind)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (hash) DO NOTHING
     RETURNING id`,
    [loanId, networkId, hash, txKind]
  );
  return (r.rowCount ?? 0) > 0;
}

export async function markLoanConfirmed(
  loanId: string,
  signature: string
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE loans SET status = 'confirmed', purchase_tx_signature = $2, updated_at = (now() AT TIME ZONE 'UTC')
     WHERE id = $1 AND status <> 'confirmed'`,
    [loanId, signature]
  );
}

export async function markLoanSubmitted(
  loanId: string,
  signature: string
): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE loans SET status = 'submitted', purchase_tx_signature = $2, updated_at = (now() AT TIME ZONE 'UTC')
     WHERE id = $1`,
    [loanId, signature]
  );
}

export async function findLoanByLoanPdaAndStatuses(
  loanPda: string,
  statuses: string[]
): Promise<LoanRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans WHERE loan_pda = $1 AND status = ANY($2::text[]) ORDER BY created_at DESC LIMIT 1`,
    [loanPda, statuses]
  );
  return rows[0] ?? null;
}

/** Claves alineadas con eventos on-chain BNPL RWA (`customer_wallet`, `user` = buyer, `item_id`, mint). */
export async function findLoanByChainKeys(params: {
  customer_wallet: string;
  buyer_wallet: string;
  item_id: string;
  item_mint: string;
  network_id: number;
}): Promise<LoanRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans
     WHERE customer_wallet = $1 AND buyer_wallet = $2 AND item_id = $3 AND item_mint = $4 AND network_id = $5
     ORDER BY created_at DESC
     LIMIT 1`,
    [
      params.customer_wallet,
      params.buyer_wallet,
      params.item_id,
      params.item_mint,
      params.network_id,
    ]
  );
  return rows[0] ?? null;
}

export type LoanOnChainSnapshot = {
  installments_remaining: number;
  unpayment_number: number;
  loan_completed_on_chain: boolean;
};

/**
 * Persiste snapshot BnplLoan. Opcionalmente pasa `status` (p. ej. `completed`, `liquidated`).
 */
export async function updateLoanOnChainSnapshot(
  loanId: string,
  snap: LoanOnChainSnapshot,
  status?: string
): Promise<void> {
  const pool = getPool();
  if (status) {
    await pool.query(
      `UPDATE loans SET
        installments_remaining = $2,
        unpayment_number = $3,
        loan_completed_on_chain = $4,
        status = $5,
        updated_at = (now() AT TIME ZONE 'UTC')
       WHERE id = $1`,
      [
        loanId,
        snap.installments_remaining,
        snap.unpayment_number,
        snap.loan_completed_on_chain,
        status,
      ]
    );
    return;
  }
  await pool.query(
    `UPDATE loans SET
      installments_remaining = $2,
      unpayment_number = $3,
      loan_completed_on_chain = $4,
      status = CASE
        WHEN $4 = true AND status = 'confirmed' THEN 'completed'
        ELSE status
      END,
      updated_at = (now() AT TIME ZONE 'UTC')
     WHERE id = $1`,
    [
      loanId,
      snap.installments_remaining,
      snap.unpayment_number,
      snap.loan_completed_on_chain,
    ]
  );
}

/** Préstamos confirmados activos para sincronizar cuotas contra cuenta `BnplLoan` on-chain. */
export async function listConfirmedLoansForSync(limit: number): Promise<LoanRow[]> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans
     WHERE status = 'confirmed'
     ORDER BY updated_at ASC
     LIMIT $1`,
    [limit]
  );
  return rows;
}

export async function getLoanByIdAny(loanId: string): Promise<LoanRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>("SELECT * FROM loans WHERE id = $1", [
    loanId,
  ]);
  return rows[0] ?? null;
}

/**
 * Préstamos BNPL con compra ya confirmada on-chain (candidatos a cuotas).
 * El estado “cerrado” se filtra mejor leyendo `BnplLoan.completed` en cadena.
 */
export async function listConfirmedLoansByCompany(
  companyId: string
): Promise<LoanRow[]> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans
     WHERE company_id = $1 AND status = 'confirmed'
     ORDER BY created_at ASC`,
    [companyId]
  );
  return rows;
}

export async function listLoansByCompanyAndBuyer(
  companyId: string,
  buyerWallet: string,
  opts: { limit: number; offset: number }
): Promise<{ rows: LoanRow[]; total: number }> {
  const pool = getPool();
  const countR = await pool.query<{ c: string }>(
    `SELECT COUNT(*)::text AS c FROM loans WHERE company_id = $1 AND buyer_wallet = $2`,
    [companyId, buyerWallet]
  );
  const total = Number(countR.rows[0]?.c ?? 0);
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans WHERE company_id = $1 AND buyer_wallet = $2
     ORDER BY created_at DESC
     LIMIT $3 OFFSET $4`,
    [companyId, buyerWallet, opts.limit, opts.offset]
  );
  return { rows, total };
}

export type LoanTransactionRow = {
  id: string;
  loan_id: string;
  network_id: number;
  hash: string;
  tx_kind: string;
  created_at: Date;
};

/** Si companyId es null (JWT admin), no filtra por compañía. */
export async function listLoanTransactionsForLoan(
  loanId: string,
  companyId: string | null
): Promise<LoanTransactionRow[]> {
  const pool = getPool();
  if (companyId) {
    const { rows } = await pool.query<LoanTransactionRow>(
      `SELECT lt.id, lt.loan_id, lt.network_id, lt.hash, lt.tx_kind, lt.created_at
       FROM loan_transactions lt
       INNER JOIN loans l ON l.id = lt.loan_id
       WHERE lt.loan_id = $1 AND l.company_id = $2
       ORDER BY lt.created_at ASC`,
      [loanId, companyId]
    );
    return rows;
  }
  const { rows } = await pool.query<LoanTransactionRow>(
    `SELECT id, loan_id, network_id, hash, tx_kind, created_at
     FROM loan_transactions WHERE loan_id = $1 ORDER BY created_at ASC`,
    [loanId]
  );
  return rows;
}

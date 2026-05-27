import { getPool } from "../config/database";
import { HttpError } from "../middleware/errorHandler";

function isPgUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: string }).code === "23505"
  );
}

/** Alinea `item_sales` (PNPL) con el préstamo cuando pasa a `done` o `terminated`. */
async function syncItemSaleStatusFromLoan(loanId: string): Promise<void> {
  const pool = getPool();
  await pool.query(
    `UPDATE item_sales s SET status = l.status
     FROM loans l
     WHERE l.id = $1 AND s.id = l.item_sale_id AND l.status IN ('done', 'terminated')`,
    [loanId]
  );
}

/**
 * Columna `loans.status` (BNPL): antiguos `confirmed`→`in_progress`, `completed`→`done`, `liquidated`→`terminated`;
 * borrador `tx_built`; opcional `submitted`; `failed`/`cancelled` para reintentos; ver OpenAPI LoanRow.
 * El flujo upfront no usa `loans`.
 */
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
  item_sale_id: string | null;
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
  item_sale_id: string | null;
}): Promise<string> {
  const pool = getPool();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO loans (
      company_id, user_id, deployment_id, network_id, loan_pda,
      customer_wallet, buyer_wallet, item_id, item_mint, item_price_u64, nonce, status, item_sale_id
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'tx_built',$12)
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
      row.item_sale_id,
    ]
  );
  return rows[0]!.id;
}

export type LoanInsertRow = Parameters<typeof insertLoan>[0];

export async function findLoanByPdaAndNetwork(
  loanPda: string,
  networkId: number
): Promise<LoanRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans WHERE loan_pda = $1 AND network_id = $2`,
    [loanPda, networkId]
  );
  return rows[0] ?? null;
}

export async function findLoanByItemSaleForCompany(
  companyId: string,
  itemSaleId: string
): Promise<LoanRow | null> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans
     WHERE company_id = $1 AND item_sale_id = $2
     ORDER BY created_at DESC
     LIMIT 1`,
    [companyId, itemSaleId]
  );
  return rows[0] ?? null;
}

/** Mismas reglas que `insertOrRefreshPendingLoanForBuild` al reutilizar un préstamo borrador. */
export function assertLoanRowCompatibleForPendingBuild(
  existing: LoanRow,
  row: Omit<LoanInsertRow, "item_sale_id">
): void {
  if (existing.company_id !== row.company_id) {
    throw new HttpError(
      403,
      "El préstamo on-chain para este ítem pertenece a otra compañía.",
      "LOAN_COMPANY_MISMATCH"
    );
  }

  const samePdaKeys =
    existing.buyer_wallet === row.buyer_wallet &&
    existing.customer_wallet === row.customer_wallet &&
    existing.item_id === row.item_id;
  if (!samePdaKeys) {
    throw new HttpError(
      409,
      "Hay un préstamo registrado con el mismo PDA pero datos distintos (comprador, comercio o item_id).",
      "LOAN_ROW_MISMATCH"
    );
  }

  if (existing.loan_completed_on_chain) {
    throw new HttpError(
      409,
      "Este préstamo BNPL ya figura como completado en cadena.",
      "LOAN_ALREADY_COMPLETED"
    );
  }
  const closed = ["in_progress", "done", "terminated"];
  if (closed.includes(existing.status)) {
    throw new HttpError(
      409,
      "Ya existe un préstamo confirmado o cerrado para este comprador e ítem. Usa otro itemId o otro flujo.",
      "LOAN_ALREADY_CLOSED"
    );
  }
  if (existing.status === "submitted") {
    throw new HttpError(
      409,
      "Hay una transacción de compra ya enviada para este préstamo; espera la confirmación on-chain.",
      "LOAN_PENDING_SUBMITTED"
    );
  }

  if (existing.item_mint !== row.item_mint) {
    const canRefreshMint =
      existing.status === "tx_built" ||
      existing.status === "failed" ||
      existing.status === "cancelled";
    if (!canRefreshMint) {
      throw new HttpError(
        409,
        "Hay un préstamo con el mismo PDA pero otro mint en BD; no se puede sustituir el mint en estado " +
          `'${existing.status}'. Si solo cambió default_token tras preconfig, borra la fila draft o usa otro itemId.`,
        "LOAN_MINT_MISMATCH"
      );
    }
  }
}

/**
 * Inserta fila `loans` o, si ya existe (mismo loan_pda + network_id), actualiza el borrador
 * pendiente para devolver una nueva tx (mismo caso: stress / reintentos antes de firmar).
 * El PDA on-chain es (customer, buyer, item_id): no incluye mint ni nonce. Si la fila previa
 * tenía otro `item_mint` (p. ej. default_token desactualizado en BD) y el estado sigue siendo
 * borrador (`tx_built` / `failed` / `cancelled`), se alinea el mint y se regenera la tx.
 */
export async function insertOrRefreshPendingLoanForBuild(
  row: LoanInsertRow
): Promise<string> {
  try {
    return await insertLoan(row);
  } catch (e) {
    if (!isPgUniqueViolation(e)) throw e;
  }

  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans WHERE loan_pda = $1 AND network_id = $2`,
    [row.loan_pda, row.network_id]
  );
  const existing = rows[0];
  if (!existing) {
    throw new Error(
      "Violación de unicidad en loans sin fila existente; revisa loan_pda y network_id."
    );
  }

  assertLoanRowCompatibleForPendingBuild(existing, row);

  await pool.query(
    `UPDATE loans SET
      user_id = $2,
      deployment_id = $3,
      nonce = $4,
      item_price_u64 = $5,
      item_mint = $6,
      status = 'tx_built',
      purchase_tx_signature = NULL,
      item_sale_id = COALESCE(item_sale_id, $7::uuid),
      updated_at = (now() AT TIME ZONE 'UTC')
     WHERE id = $1`,
    [
      existing.id,
      row.user_id,
      row.deployment_id,
      row.nonce,
      row.item_price_u64,
      row.item_mint,
      row.item_sale_id,
    ]
  );
  return existing.id;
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
  const { rows } = await pool.query<{ network_id: number }>(
    `SELECT network_id FROM loans WHERE id = $1`,
    [loanId]
  );
  const networkId = rows[0]?.network_id;
  if (networkId != null && signature.trim() !== "") {
    await insertLoanTransactionIfNew(loanId, networkId, signature);
  }
  await pool.query(
    `UPDATE loans SET status = 'in_progress', purchase_tx_signature = $2, updated_at = (now() AT TIME ZONE 'UTC')
     WHERE id = $1 AND status <> 'in_progress'`,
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

/**
 * Claves alineadas con eventos on-chain BNPL RWA (`customer_wallet`, `user` = buyer, `item_id`, mint).
 * Si `item_mint` viene vacío (p. ej. `RwaPortionPaid`, `RwaUnpaymentRecorded`, `RwaLoanLiquidatedByUnpayment`
 * no llevan mint en el IDL), se resuelve solo por comercio + comprador + ítem + red — coherente con el PDA
 * del préstamo (no incluye mint en seeds).
 */
export async function findLoanByChainKeys(params: {
  customer_wallet: string;
  buyer_wallet: string;
  item_id: string;
  item_mint: string;
  network_id: number;
}): Promise<LoanRow | null> {
  const pool = getPool();
  const mint = (params.item_mint ?? "").trim();
  if (!mint) {
    const { rows } = await pool.query<LoanRow>(
      `SELECT * FROM loans
       WHERE customer_wallet = $1 AND buyer_wallet = $2 AND item_id = $3 AND network_id = $4
       ORDER BY created_at DESC
       LIMIT 1`,
      [params.customer_wallet, params.buyer_wallet, params.item_id, params.network_id]
    );
    return rows[0] ?? null;
  }
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans
     WHERE customer_wallet = $1 AND buyer_wallet = $2 AND item_id = $3 AND item_mint = $4 AND network_id = $5
     ORDER BY created_at DESC
     LIMIT 1`,
    [
      params.customer_wallet,
      params.buyer_wallet,
      params.item_id,
      mint,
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
 * Persiste snapshot BnplLoan. Opcionalmente pasa `status` (p. ej. `done`, `terminated`).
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
    await syncItemSaleStatusFromLoan(loanId);
    return;
  }
  await pool.query(
    `UPDATE loans SET
      installments_remaining = $2,
      unpayment_number = $3,
      loan_completed_on_chain = $4,
      status = CASE
        WHEN $4 = true AND status = 'in_progress' THEN 'done'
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
  await syncItemSaleStatusFromLoan(loanId);
}

/** Préstamos en curso (`in_progress`) para sincronizar cuotas contra cuenta `BnplLoan` on-chain. */
export async function listConfirmedLoansForSync(limit: number): Promise<LoanRow[]> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans
     WHERE status = 'in_progress'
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
 * Préstamos BNPL con compra ya abierta on-chain (`in_progress`, candidatos a cuotas).
 * El estado “cerrado” se filtra mejor leyendo `BnplLoan.completed` en cadena.
 */
export async function listConfirmedLoansByCompany(
  companyId: string
): Promise<LoanRow[]> {
  const pool = getPool();
  const { rows } = await pool.query<LoanRow>(
    `SELECT * FROM loans
     WHERE company_id = $1 AND status = 'in_progress'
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

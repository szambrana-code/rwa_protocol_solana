/* eslint-disable @typescript-eslint/no-explicit-any -- payloads de Anchor events */
import { PublicKey } from "@solana/web3.js";
import type { Program } from "@coral-xyz/anchor";
import {
  getBnplProgramForDeploymentRow,
  getUpfrontProgramForDeploymentRow,
  loadBnplProgramsFromDeployment,
} from "../config/bnpl-programs";
import {
  getDeploymentById,
  listAllDeployments,
  type DeploymentRow,
} from "../models/deployment.model";
import {
  findLoanByChainKeys,
  updateLoanOnChainSnapshot,
  type LoanOnChainSnapshot,
  type LoanRow,
} from "../models/loan.model";
import { findUpfrontItemSaleByBuyerItemDeployment } from "../models/item-sale.model";
import { BlockchainEventEmailService } from "./BlockchainEventEmail.service";
import { logger } from "../utils/logger";
import { PurchaseFlow, purchaseFlowInfo } from "../utils/purchase-flow-log";
import { createAssetDeletionEvent } from "./AssetDeletionEvent.service";
import { getUserEmailForNotification } from "../models/user.model";

const LOG = "[RWA API][BlockchainEvent]";

function pkField(ev: any, camel: string, snake: string): string {
  const v = ev[camel] ?? ev[snake];
  if (v instanceof PublicKey) return v.toBase58();
  if (v && typeof v.toBase58 === "function") return v.toBase58();
  if (v && typeof v.toString === "function") return v.toString();
  return String(v ?? "");
}

function itemIdStr(ev: any): string {
  const v = ev.itemId ?? ev.item_id;
  if (typeof v === "bigint") return v.toString();
  if (v && typeof v.toString === "function") return v.toString();
  return String(v ?? "");
}

function itemTokenStr(ev: any): string {
  return pkField(ev, "itemToken", "item_token");
}

/**
 * Escucha `merso_bnpl_rwa` y `merso_upfront_rwa` por cada fila de `deployments`.
 * BNPL RWA: préstamos, cuotas, impagos, liquidación (sin NFT/wrap).
 * Upfront: `ItemSold` y eventos admin / lecturas emitidos por el programa.
 */
export class BlockchainEventService {
  private static listeners: Array<{ unsubscribe: () => void }> = [];
  private static isListening = false;
  private static processedEvents = new Set<string>();

  private static rememberEvent(id: string): boolean {
    if (this.processedEvents.has(id)) {
      return false;
    }
    this.processedEvents.add(id);
    if (this.processedEvents.size > 12_000) {
      this.processedEvents.clear();
      logger.warn(`${LOG} Cola de deduplicación de eventos reiniciada (límite)`);
    }
    return true;
  }

  private static register(
    program: Program,
    eventName: string,
    handler: (event: any) => void | Promise<void>
  ): void {
    try {
      const listenerId = program.addEventListener(eventName as never, (event: any) => {
        void Promise.resolve(handler(event)).catch((err: unknown) => {
          logger.error(
            `${LOG} Error en handler ${eventName}`,
            err instanceof Error ? err : new Error(String(err))
          );
        });
      });
      this.listeners.push({
        unsubscribe: () => {
          try {
            program.removeEventListener(listenerId);
          } catch (e: unknown) {
            logger.warn(
              `${LOG} removeEventListener ${eventName}: ${
                e instanceof Error ? e.message : String(e)
              }`
            );
          }
        },
      });
    } catch (e: unknown) {
      logger.warn(
        `${LOG} No se registró el evento "${eventName}": ${
          e instanceof Error ? e.message : String(e)
        }`
      );
    }
  }

  private static deploymentAddresses(d: DeploymentRow) {
    return {
      master_address: d.master_address,
      authorization_address: d.authorization_address,
      bnpl_address: d.bnpl_address,
      limits_address: d.limits_address,
      token_pool_address: d.token_pool_address,
    };
  }

  /** Lee `BnplLoan` on-chain (cuotas, impagos, completado) — misma fuente que `PaymentMonitorService`. */
  private static async fetchBnplLoanSnapshotFromChain(
    loan: LoanRow
  ): Promise<LoanOnChainSnapshot | null> {
    const dep = await getDeploymentById(loan.deployment_id);
    if (!dep) {
      return null;
    }
    try {
      const program = getBnplProgramForDeploymentRow(dep);
      const pda = new PublicKey(loan.loan_pda);
      const acc: any = await (program.account as any).bnplLoan.fetch(pda);
      return {
        installments_remaining: Number(
          acc.installmentsRemaining ?? acc.installments_remaining
        ),
        unpayment_number: Number(acc.unpaymentNumber ?? acc.unpayment_number),
        loan_completed_on_chain: Boolean(acc.completed),
      };
    } catch (e: unknown) {
      logger.debug(`${LOG} fetchBnplLoanSnapshotFromChain falló`, {
        loan_id: loan.id,
        loan_pda: loan.loan_pda,
        err: e instanceof Error ? e.message : String(e),
      });
      return null;
    }
  }

  /**
   * @returns true si hay listeners WebSocket activos; false si se omitió (p. ej. deployments vacía).
   */
  static async startListening(): Promise<boolean> {
    if (this.isListening) {
      logger.warn(`${LOG} Ya está escuchando eventos`);
      return true;
    }

    const deployments = await listAllDeployments();
    if (deployments.length === 0) {
      logger.warn(
        `${LOG} ENABLE_BLOCKCHAIN_EVENTS está activo pero la tabla deployments no tiene filas: ` +
          `no hay suscripción WebSocket Anchor (comportamiento esperado hasta poblar la tabla). ` +
          `Ejecuta el INSERT de api/README.md § deployments, o la migración 002_seed_deployments_devnet.sql, ` +
          `asegurando network_id = companies.default_network_id. ` +
          `Para silenciar el intento: ENABLE_BLOCKCHAIN_EVENTS=false.`
      );
      return false;
    }

    logger.info(
      `${LOG} Iniciando escucha on-chain (${deployments.length} despliegue(s)) — merso_bnpl_rwa + merso_limits_rwa + merso_upfront_rwa`
    );

    for (const dep of deployments) {
      const bundle = loadBnplProgramsFromDeployment(this.deploymentAddresses(dep));
      const program = bundle.bnpl;
      const limitsProgram = bundle.limits;
      const networkId = dep.network_id;

      this.register(limitsProgram, "customerAddedToBnpl", (ev) => {
        logger.info(`${LOG} customerAddedToBnpl`, {
          event_type: "customer_added_to_bnpl",
          customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
          merso_bnpl: pkField(ev, "mersoBnpl", "merso_bnpl"),
          network_id: networkId,
        });
      });

      this.register(program, "bnplInitialized", (ev) => {
        logger.info(`${LOG} bnplInitialized`, {
          event_type: "bnpl_initialized",
          authority: pkField(ev, "authority", "authority"),
          limitsProgram: pkField(ev, "limitsProgram", "limits_program"),
          poolProgram: pkField(ev, "poolProgram", "pool_program"),
          network_id: networkId,
        });
      });

      this.register(program, "newCustomerAdded", (ev) => {
        logger.info(`${LOG} newCustomerAdded`, {
          event_type: "new_customer_added",
          customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
          first_item_mint: pkField(ev, "firstItemMint", "first_item_mint"),
          network_id: networkId,
        });
      });

      this.register(program, "bnplPurchaseOpened", async (ev) => {
        const customer = pkField(ev, "customerWallet", "customer_wallet");
        const buyer = pkField(ev, "user", "user");
        const itemId = itemIdStr(ev);
        const mint = itemTokenStr(ev);
        const id = `${networkId}|bnplPurchaseOpened|${customer}|${buyer}|${itemId}|${mint}`;
        if (!this.rememberEvent(id)) {
          logger.debug(`${LOG} bnplPurchaseOpened duplicado: ${id}`);
          return;
        }
        const loan = await findLoanByChainKeys({
          customer_wallet: customer,
          buyer_wallet: buyer,
          item_id: itemId,
          item_mint: mint,
          network_id: networkId,
        });
        logger.info(`${LOG} bnplPurchaseOpened`, {
          event_type: "bnpl_purchase_opened",
          purchase_flow: PurchaseFlow.BNPL,
          flow_step: "onchain_open_bnpl",
          loan_db_id: loan?.id ?? null,
          customer_wallet: customer,
          buyer_wallet: buyer,
          item_id: itemId,
          item_mint: mint,
          item_price: String(ev.itemPrice ?? ev.item_price ?? ""),
          split_payment: String(ev.splitPayment ?? ev.split_payment ?? ""),
          network_id: networkId,
        });
        if (!loan) {
          logger.warn(`${LOG} bnplPurchaseOpened: préstamo no encontrado en BD`, {
            purchase_flow: PurchaseFlow.BNPL,
            flow_step: "onchain_open_bnpl_no_db_row",
            customer_wallet: customer,
            buyer_wallet: buyer,
            item_id: itemId,
          });
        }
        // Correo de compra (EN): solo POST /merso-bnpl-confirm (modal iframe), no aquí.
      });

      this.register(program, "bnplPoolLegCompleted", (ev) => {
        logger.info(`${LOG} bnplPoolLegCompleted`, {
          event_type: "bnpl_pool_leg_completed",
          purchase_flow: PurchaseFlow.BNPL,
          flow_step: "onchain_pool_leg_completed",
          customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
          buyer_wallet: pkField(ev, "user", "user"),
          item_id: itemIdStr(ev),
          item_mint: itemTokenStr(ev),
          down_payment_to_pool: String(
            ev.downPaymentToPool ?? ev.down_payment_to_pool ?? ""
          ),
          merchant_payout_from_pool: String(
            ev.merchantPayoutFromPool ?? ev.merchant_payout_from_pool ?? ""
          ),
          network_id: networkId,
        });
      });

      this.register(program, "paymentAuthorityDelegated", (ev) => {
        logger.info(`${LOG} paymentAuthorityDelegated`, {
          event_type: "payment_authority_delegated",
          purchase_flow: PurchaseFlow.BNPL,
          flow_step: "onchain_payment_authority_delegated",
          customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
          buyer_wallet: pkField(ev, "user", "user"),
          item_id: itemIdStr(ev),
          item_mint: itemTokenStr(ev),
          total_amount_delegated: String(
            ev.totalAmountDelegated ?? ev.total_amount_delegated ?? ""
          ),
          network_id: networkId,
        });
      });

      this.register(program, "rwaPortionPaid", async (ev) => {
        const customer = pkField(ev, "customerWallet", "customer_wallet");
        const buyer = pkField(ev, "user", "user");
        const itemId = itemIdStr(ev);
        const mint = itemTokenStr(ev);
        const inst = Number(ev.installmentsRemaining ?? ev.installments_remaining ?? 0);
        const id = `${networkId}|rwaPortionPaid|${customer}|${buyer}|${itemId}|${mint}|${inst}`;
        if (!this.rememberEvent(id)) {
          return;
        }
        const loan = await findLoanByChainKeys({
          customer_wallet: customer,
          buyer_wallet: buyer,
          item_id: itemId,
          item_mint: mint,
          network_id: networkId,
        });
        logger.info(`${LOG} rwaPortionPaid`, {
          event_type: "rwa_portion_paid",
          purchase_flow: PurchaseFlow.BNPL_PORTION,
          flow_step: "onchain_portion_paid",
          loan_db_id: loan?.id ?? null,
          customer_wallet: customer,
          buyer_wallet: buyer,
          item_id: itemId,
          item_mint: mint,
          installments_remaining: inst,
          pool_vault: pkField(ev, "poolVault", "pool_vault"),
          network_id: networkId,
        });
        if (!loan) {
          logger.warn(`${LOG} rwaPortionPaid: préstamo no encontrado en BD`, {
            purchase_flow: PurchaseFlow.BNPL_PORTION,
            flow_step: "portion_paid_no_db_row",
            customer_wallet: customer,
            buyer_wallet: buyer,
            item_id: itemId,
            network_id: networkId,
          });
          return;
        }
        const fromChain = await BlockchainEventService.fetchBnplLoanSnapshotFromChain(
          loan
        );
        const snap: LoanOnChainSnapshot = fromChain ?? {
          installments_remaining: inst,
          unpayment_number: loan.unpayment_number ?? 0,
          loan_completed_on_chain: inst === 0 || Boolean(loan.loan_completed_on_chain),
        };
        await updateLoanOnChainSnapshot(loan.id, snap);
        purchaseFlowInfo(
          "Cuota/impago/completado sincronizado en BD (evento + lectura BnplLoan)",
          PurchaseFlow.BNPL_PORTION,
          "db_installments_synced_from_event",
          {
            loan_id: loan.id,
            loan_pda: loan.loan_pda,
            installments_remaining: snap.installments_remaining,
            unpayment_number: snap.unpayment_number,
            loan_completed_on_chain: snap.loan_completed_on_chain,
            snapshot_source: fromChain ? "chain" : "event_fallback",
          }
        );
        BlockchainEventEmailService.notifyBnplPortionPaid(loan, snap);
      });

      this.register(program, "rwaUnpaymentRecorded", async (ev) => {
        const customer = pkField(ev, "customerWallet", "customer_wallet");
        const buyer = pkField(ev, "user", "user");
        const itemId = itemIdStr(ev);
        const mint = itemTokenStr(ev);
        const un = Number(ev.unpaymentNumber ?? ev.unpayment_number ?? 0);
        const id = `${networkId}|rwaUnpaymentRecorded|${customer}|${buyer}|${itemId}|${mint}|${un}`;
        if (!this.rememberEvent(id)) {
          return;
        }
        logger.warn(`${LOG} rwaUnpaymentRecorded`, {
          event_type: "rwa_unpayment_recorded",
          customer_wallet: customer,
          buyer_wallet: buyer,
          item_id: itemId,
          item_mint: mint,
          unpayment_number: un,
          network_id: networkId,
        });
        const loan = await findLoanByChainKeys({
          customer_wallet: customer,
          buyer_wallet: buyer,
          item_id: itemId,
          item_mint: mint,
          network_id: networkId,
        });
        if (!loan) {
          logger.warn(`${LOG} rwaUnpaymentRecorded: préstamo no encontrado en BD`, {
            purchase_flow: PurchaseFlow.BNPL_PORTION,
            flow_step: "unpayment_no_db_row",
            customer_wallet: customer,
            buyer_wallet: buyer,
            item_id: itemId,
            network_id: networkId,
          });
          return;
        }
        const fromChain = await BlockchainEventService.fetchBnplLoanSnapshotFromChain(
          loan
        );
        const snap: LoanOnChainSnapshot = fromChain ?? {
          installments_remaining: loan.installments_remaining ?? 0,
          unpayment_number: un,
          loan_completed_on_chain: Boolean(loan.loan_completed_on_chain),
        };
        await updateLoanOnChainSnapshot(loan.id, snap);
        BlockchainEventEmailService.notifyBnplUnpaymentRecorded(loan);
      });

      this.register(program, "rwaLoanLiquidatedByUnpayment", async (ev) => {
        const customer = pkField(ev, "customerWallet", "customer_wallet");
        const buyer = pkField(ev, "user", "user");
        const itemId = itemIdStr(ev);
        const mint = itemTokenStr(ev);
        const un = Number(ev.unpaymentNumber ?? ev.unpayment_number ?? 0);
        const id = `${networkId}|rwaLoanLiquidatedByUnpayment|${customer}|${buyer}|${itemId}|${mint}`;
        if (!this.rememberEvent(id)) {
          return;
        }
        logger.error(
          `${LOG} rwaLoanLiquidatedByUnpayment`,
          new Error("liquidación on-chain por impago"),
          {
            event_type: "rwa_loan_liquidated",
            customer_wallet: customer,
            buyer_wallet: buyer,
            item_id: itemId,
            item_mint: mint,
            unpayment_number: un,
            network_id: networkId,
          }
        );
        const loan = await findLoanByChainKeys({
          customer_wallet: customer,
          buyer_wallet: buyer,
          item_id: itemId,
          item_mint: mint,
          network_id: networkId,
        });
        if (!loan) {
          logger.warn(
            `${LOG} rwaLoanLiquidatedByUnpayment: préstamo no encontrado en BD`,
            {
              purchase_flow: PurchaseFlow.BNPL_PORTION,
              flow_step: "liquidation_no_db_row",
              customer_wallet: customer,
              buyer_wallet: buyer,
              item_id: itemId,
              network_id: networkId,
            }
          );
          return;
        }
        const fromChain = await BlockchainEventService.fetchBnplLoanSnapshotFromChain(
          loan
        );
        const snap: LoanOnChainSnapshot = fromChain ?? {
          installments_remaining: loan.installments_remaining ?? 0,
          unpayment_number: un,
          loan_completed_on_chain: true,
        };
        await updateLoanOnChainSnapshot(loan.id, snap, "terminated");

        const userEmail = await getUserEmailForNotification(
          loan.company_id,
          loan.user_id
        );
        await createAssetDeletionEvent(
          loan.company_id,
          userEmail ?? "",
          loan.user_id,
          loan.item_id,
          String(loan.item_id)
        );
        BlockchainEventEmailService.notifyBnplLoanLiquidated(loan);
      });

      this.register(program, "bnplPauseSet", (ev) => {
        logger.info(`${LOG} bnplPauseSet`, {
          event_type: "bnpl_pause_set",
          stopped: Boolean(ev.stopped),
          network_id: networkId,
        });
      });

      this.register(program, "customerAllowedMintAdded", (ev) => {
        logger.info(`${LOG} customerAllowedMintAdded`, {
          event_type: "customer_allowed_mint_added",
          customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
          mint: pkField(ev, "mint", "mint"),
          network_id: networkId,
        });
      });

      this.register(program, "customerAllowedMintRemoved", (ev) => {
        logger.info(`${LOG} customerAllowedMintRemoved`, {
          event_type: "customer_allowed_mint_removed",
          customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
          mint: pkField(ev, "mint", "mint"),
          network_id: networkId,
        });
      });

      this.register(program, "customerFeeSet", (ev) => {
        logger.info(`${LOG} customerFeeSet`, {
          event_type: "customer_fee_set",
          customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
          fee_bps_1000: Number(ev.feeBps1000 ?? ev.fee_bps_1000 ?? 0),
          network_id: networkId,
        });
      });

      this.attachUpfrontListeners(dep);
    }

    this.isListening = true;
    logger.info(
      `${LOG} Escucha activa: BNPL + limits (p. ej. customerAddedToBnpl) + upfront (ItemSold, admin, lecturas CPI)`
    );
    return true;
  }

  /** Eventos del programa `merso_upfront_rwa` (distintos de BNPL aunque compartan nombre en Rust). */
  private static attachUpfrontListeners(dep: DeploymentRow): void {
    const upfrontProgram = getUpfrontProgramForDeploymentRow(dep);
    const networkId = dep.network_id;
    const deploymentId = dep.id;

    this.register(upfrontProgram, "upfrontInitialized", (ev) => {
      logger.info(`${LOG} upfrontInitialized`, {
        event_type: "upfront_initialized",
        authority: pkField(ev, "authority", "authority"),
        merso_treasury: pkField(ev, "mersoTreasury", "merso_treasury"),
        network_id: networkId,
      });
    });

    this.register(upfrontProgram, "newCustomerAdded", (ev) => {
      logger.info(`${LOG} upfront newCustomerAdded`, {
        event_type: "upfront_new_customer_added",
        customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
        fee_bps_1000: Number(ev.feeBps1000 ?? ev.fee_bps_1000 ?? 0),
        network_id: networkId,
      });
    });

    this.register(upfrontProgram, "customerPayoutWalletUpdated", (ev) => {
      logger.info(`${LOG} customerPayoutWalletUpdated`, {
        event_type: "upfront_customer_payout_wallet_updated",
        customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
        new_payout_wallet: pkField(ev, "newPayoutWallet", "new_payout_wallet"),
        network_id: networkId,
      });
    });

    this.register(upfrontProgram, "customerFeeUpdated", (ev) => {
      logger.info(`${LOG} customerFeeUpdated`, {
        event_type: "upfront_customer_fee_updated",
        customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
        fee_bps_1000: Number(ev.feeBps1000 ?? ev.fee_bps_1000 ?? 0),
        network_id: networkId,
      });
    });

    this.register(upfrontProgram, "itemSold", async (ev) => {
      const customer = pkField(ev, "customerWallet", "customer_wallet");
      const buyer = pkField(ev, "userAddress", "user_address");
      const itemId = itemIdStr(ev);
      const price = String(ev.itemPrice ?? ev.item_price ?? "");
      const dedupeId = `${networkId}|upfrontItemSold|${customer}|${buyer}|${itemId}|${price}`;
      if (!this.rememberEvent(dedupeId)) {
        return;
      }
      logger.info(`${LOG} itemSold`, {
        event_type: "upfront_item_sold",
        purchase_flow: PurchaseFlow.UPFRONT,
        flow_step: "onchain_item_sold",
        customer_wallet: customer,
        buyer_wallet: buyer,
        item_id: itemId,
        item_price: price,
        network_id: networkId,
      });
      try {
        const sale = await findUpfrontItemSaleByBuyerItemDeployment({
          item_id: itemId,
          buyer_wallet: buyer,
          deployment_id: deploymentId,
        });
        if (!sale) {
          logger.debug(
            `${LOG} itemSold: sin fila item_sales coincidente (webhook Helius / confirm pueden enlazar después)`
          );
        } else {
          logger.info(`${LOG} itemSold correlacionado con item_sales`, {
            event_type: "upfront_item_sold_matched",
            purchase_flow: PurchaseFlow.UPFRONT,
            flow_step: "onchain_item_sold_db_matched",
            item_sale_id: sale.id,
            item_sale_status: sale.status,
            network_id: networkId,
          });
          // Correo de compra (EN): solo POST /merso-upfront-confirm (modal iframe), no aquí.
        }
      } catch (e: unknown) {
        logger.warn(
          `${LOG} itemSold: error buscando item_sales: ${
            e instanceof Error ? e.message : String(e)
          }`
        );
      }
    });

    this.register(upfrontProgram, "upfrontPauseSet", (ev) => {
      logger.info(`${LOG} upfrontPauseSet`, {
        event_type: "upfront_pause_set",
        stopped: Boolean(ev.stopped),
        network_id: networkId,
      });
    });

    this.register(upfrontProgram, "customerPayoutWalletRead", (ev) => {
      logger.debug(`${LOG} customerPayoutWalletRead`, {
        event_type: "upfront_customer_payout_wallet_read",
        customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
        payout_wallet: pkField(ev, "payoutWallet", "payout_wallet"),
        network_id: networkId,
      });
    });

    this.register(upfrontProgram, "customerFeeRead", (ev) => {
      logger.debug(`${LOG} customerFeeRead`, {
        event_type: "upfront_customer_fee_read",
        customer_wallet: pkField(ev, "customerWallet", "customer_wallet"),
        fee_bps_1000: Number(ev.feeBps1000 ?? ev.fee_bps_1000 ?? 0),
        network_id: networkId,
      });
    });

    this.register(upfrontProgram, "authorizationProgramRead", (ev) => {
      logger.debug(`${LOG} authorizationProgramRead`, {
        event_type: "upfront_authorization_program_read",
        authorization_program: pkField(
          ev,
          "authorizationProgram",
          "authorization_program"
        ),
        network_id: networkId,
      });
    });

    this.register(upfrontProgram, "mersoTreasuryRead", (ev) => {
      logger.debug(`${LOG} mersoTreasuryRead`, {
        event_type: "upfront_merso_treasury_read",
        merso_treasury: pkField(ev, "mersoTreasury", "merso_treasury"),
        network_id: networkId,
      });
    });
  }

  static stopListening(): void {
    if (!this.isListening) {
      return;
    }
    logger.info(`${LOG} Deteniendo escucha de eventos…`);
    for (const l of this.listeners) {
      try {
        l.unsubscribe();
      } catch (e: unknown) {
        logger.warn(
          `${LOG} Error al desuscribir: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }
    this.listeners = [];
    this.isListening = false;
    logger.info(`${LOG} Escucha detenida`);
  }

  static isActive(): boolean {
    return this.isListening;
  }

  static clearProcessedEvents(): void {
    this.processedEvents.clear();
  }
}

/** Eventos Anchor registrados para `merso_bnpl_rwa` (mantener alineado con `register` en esta clase). */
export const BLOCKCHAIN_LISTENER_EVENTS_BNPL: readonly string[] = [
  "bnplInitialized",
  "newCustomerAdded",
  "bnplPurchaseOpened",
  "bnplPoolLegCompleted",
  "paymentAuthorityDelegated",
  "rwaPortionPaid",
  "rwaUnpaymentRecorded",
  "rwaLoanLiquidatedByUnpayment",
  "bnplPauseSet",
  "customerAllowedMintAdded",
  "customerAllowedMintRemoved",
  "customerFeeSet",
];

/** Eventos Anchor registrados para `merso_upfront_rwa` (mantener alineado con `attachUpfrontListeners`). */
export const BLOCKCHAIN_LISTENER_EVENTS_UPFRONT: readonly string[] = [
  "upfrontInitialized",
  "newCustomerAdded",
  "customerPayoutWalletUpdated",
  "customerFeeUpdated",
  "itemSold",
  "upfrontPauseSet",
  "customerPayoutWalletRead",
  "customerFeeRead",
  "authorizationProgramRead",
  "mersoTreasuryRead",
];

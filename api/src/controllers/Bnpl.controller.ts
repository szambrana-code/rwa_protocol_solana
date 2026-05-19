import type { Request, Response } from "express";
import { PublicKey } from "@solana/web3.js";
import { getCompanyById } from "../models/company.model";
import { getUserEmailForNotification } from "../models/user.model";
import { HttpError } from "../middleware/errorHandler";
import {
  BnplPurchaseService,
  bnplWsolTwoStepUxFromRequest,
} from "../services/BnplPurchase.service";
import { PurchaseReconciliationService } from "../services/PurchaseReconciliation.service";
import { UpfrontConfirmationService } from "../services/UpfrontConfirmation.service";
import { UpfrontPurchaseService } from "../services/UpfrontPurchase.service";
import { WsolWrapPrepareService } from "../services/WsolWrapPrepare.service";
import { logger } from "../utils/logger";
import {
  PurchaseFlow,
  type PurchaseFlowTag,
  purchaseFlowInfo,
  purchaseFlowWarn,
} from "../utils/purchase-flow-log";
import { EmailService } from "../services/Email.service";
import { getLoanByIdForCompany } from "../models/loan.model";
import { getItemSaleByIdForCompany } from "../models/item-sale.model";
import { isWrappedNativeSolMint } from "../utils/native-sol-wrap";
import { loadMersoPurchaseBuildContext } from "./merso-purchase-load-context";
import { MerchantReservationW2Service } from "../services/MerchantReservationW2.service";

export class BnplController {
  static async mersoBuyItem(req: Request, res: Response): Promise<void> {
    const companyId = req.companyId;
    if (!companyId) {
      res.status(403).json({ error: "Se requiere token de compañía" });
      return;
    }

    let purchaseFlowForErrors: PurchaseFlowTag = PurchaseFlow.BNPL;

    try {
      const ctx = await loadMersoPurchaseBuildContext({
        companyId,
        body: req.body as Record<string, unknown>,
      });
      purchaseFlowForErrors = ctx.purchaseFlowForErrors;

      await MerchantReservationW2Service.assertNoActiveReservationOrThrow(
        companyId,
        String(ctx.itemIdBn)
      );

      purchaseFlowInfo(
        "POST /merso-buy-item aceptado; armando transacción",
        purchaseFlowForErrors,
        "http_request",
        {
          company_id: companyId,
          payment_mode: ctx.isUpfront ? "UPFRONT" : "PNPL",
          item_id: String(ctx.itemIdBn),
          user_address: ctx.buyerPk.toBase58(),
        }
      );

      if (ctx.isUpfront) {
        const result = await UpfrontPurchaseService.buildUpfrontPurchaseTransaction({
          companyId,
          userId: ctx.userId,
          deploymentId: ctx.deployment.id,
          networkId: ctx.deployment.network_id,
          deployment: {
            master_address: ctx.deployment.master_address,
            authorization_address: ctx.deployment.authorization_address,
            upfront_address: ctx.deployment.upfront_address,
          },
          buyerWallet: ctx.buyerPk,
          customerWallet: ctx.customerWallet,
          itemId: ctx.itemIdBn,
          itemMint: ctx.itemMint,
          itemPrice: ctx.itemPriceBn,
          nonce: ctx.nonceBn,
        });
        await MerchantReservationW2Service.insertReservationAfterBuyItemSuccess({
          companyId,
          ctx,
          itemSaleId: result.itemSaleId,
          loanId: null,
          paymentMode: "UPFRONT",
        });
        res.json({
          success: true,
          paymentMode: "UPFRONT",
          itemSaleId: result.itemSaleId,
          upfrontPurchaseId: result.upfrontPurchaseId,
          usedDigestPda: result.usedDigestPda,
          transactionBase64: result.transactionBase64,
          blockhash: result.blockhash,
          lastValidBlockHeight: result.lastValidBlockHeight,
          digestHex: result.digestHex,
          recommendedSkipPreflight: result.didAutoExtendAlt ?? false,
          ...ctx.itemDisplayFields,
          upfrontPaymentSummaryUiLabel: ctx.upfrontPaymentSummaryUiLabel,
          ...(ctx.nativeSolToken2022WalletHintEs
            ? { nativeSolToken2022WalletHintEs: ctx.nativeSolToken2022WalletHintEs }
            : {}),
          message:
            "Firma con la wallet del comprador (userAddress) y envía la tx; luego POST /merso-upfront-confirm con itemSaleId y signature.", //TODO: response message to english
        });
        /*{
          const to = await getUserEmailForNotification(companyId, ctx.userId);
          if (to) {
            void EmailService.sendUpfrontPrepareSign({
              toEmail: to,
              companyName: ctx.company.name,
              itemSaleId: result.itemSaleId,
              itemId: String(ctx.itemIdBn),
            }).catch((e) =>
              logger.error(
                "email upfront prepare",
                e instanceof Error ? e : new Error(String(e)),
                { item_sale_id: result.itemSaleId }
              )
            );
          }
        }*/
        return;
      }

      purchaseFlowInfo(
        "Modo PNPL: delegando build v0+ALT",
        PurchaseFlow.BNPL,
        "http_build_bnpl",
        {
          company_id: companyId,
          item_id: String(ctx.itemIdBn),
        }
      );

      const result = await BnplPurchaseService.buildPurchaseTransactionV0({
        companyId,
        userId: ctx.userId,
        deploymentId: ctx.deployment.id,
        networkId: ctx.deployment.network_id,
        deployment: {
          master_address: ctx.deployment.master_address,
          authorization_address: ctx.deployment.authorization_address,
          bnpl_address: ctx.deployment.bnpl_address,
          limits_address: ctx.deployment.limits_address,
          token_pool_address: ctx.deployment.token_pool_address,
        },
        buyerWallet: ctx.buyerPk,
        customerWallet: ctx.customerWallet,
        itemId: ctx.itemIdBn,
        itemMint: ctx.itemMint,
        itemPrice: ctx.itemPriceBn,
        nonce: ctx.nonceBn,
        tokenProgram: ctx.tokenProgram,
      });

      await MerchantReservationW2Service.insertReservationAfterBuyItemSuccess({
        companyId,
        ctx,
        itemSaleId: result.itemSaleId,
        loanId: result.loanId,
        paymentMode: "PNPL",
      });
      res.json({
        success: true,
        paymentMode: "PNPL",
        loanId: result.loanId,
        itemSaleId: result.itemSaleId,
        loanPda: result.loanPda,
        usedDigestPda: result.usedDigestPda,
        transactionBase64: result.transactionBase64,
        blockhash: result.blockhash,
        lastValidBlockHeight: result.lastValidBlockHeight,
        digestHex: result.digestHex,
        recommendedSkipPreflight: Boolean(result.didAutoExtendAlt),
        ...ctx.itemDisplayFields,
        ...ctx.bnplPlanDisplayFields,
        ...(ctx.nativeSolToken2022WalletHintEs
          ? { nativeSolToken2022WalletHintEs: ctx.nativeSolToken2022WalletHintEs }
          : {}),
        message:
          "Firma con la wallet del comprador (userAddress) y envía la tx; luego POST /merso-bnpl-confirm con loanId y signature.", //TODO: response message to english
      });
      /*{
        const to = await getUserEmailForNotification(companyId, ctx.userId);
        if (to) {
          void EmailService.sendBnplPrepareSign({
            toEmail: to,
            companyName: ctx.company.name,
            loanPda: result.loanPda,
            loanId: result.loanId,
            itemId: String(ctx.itemIdBn),
          }).catch((e) =>
            logger.error(
              "email bnpl prepare",
              e instanceof Error ? e : new Error(String(e)),
              { loan_id: result.loanId }
            )
          );
        }
      }*/
    } catch (err) {
      if (err instanceof HttpError) {
        purchaseFlowWarn(
          "POST /merso-buy-item rechazado (HttpError)",
          purchaseFlowForErrors,
          "http_error",
          {
            status: err.statusCode,
            code: err.code,
            message: err.message,
            company_id: companyId,
          }
        );
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      logger.error(
        "mersoBuyItem",
        err instanceof Error ? err : new Error(String(err)),
        { company_id: companyId }
      );
      const expose = process.env.RWA_EXPOSE_PURCHASE_ERRORS === "1";
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({
        error: "Failed to build purchase",
        ...(expose ? { detail: message } : {}),
      });
    }
  }

  /**
   * Flujo en dos fases solo para **mint WSOL** (legacy o Token-2022): `phase=wrap` prepara SOL→ATA;
   * `phase=buy` arma la compra (UPFRONT sin wrap en tx; PNPL por defecto sin wrap y ATA = itemPrice).
   * Modo dos pasos PNPL+WSOL (`BNPL_WSOL_TWO_STEP_UX` o `bnplWsolTwoStepUx` en JSON):
   * `phase=wrap` → hasta itemPrice/2; `phase=wrap_topup` → hasta itemPrice completo (solo SOL nativo→ATA);
   * `phase=buy` → BNPL **sin** wrap nativo (solo SPL/programa; requiere ATA ya a itemPrice).
   * Otros mints SPL: usar siempre `POST /merso-buy-item`.
   *
   * Especificación operativa: `docs/backend-merso-prepare-wsol-purchase.md`.
   */
  static async mersoPrepareWsolPurchase(req: Request, res: Response): Promise<void> {
    const companyId = req.companyId;
    if (!companyId) {
      res.status(403).json({ error: "Se requiere token de compañía" });
      return;
    }

    const phaseRaw = String((req.body as Record<string, unknown>).phase ?? "")
      .trim()
      .toLowerCase();
    if (phaseRaw !== "wrap" && phaseRaw !== "wrap_topup" && phaseRaw !== "buy") {
      res.status(400).json({
        error: 'Campo "phase" obligatorio: "wrap", "wrap_topup" o "buy".',
        code: "WSOL_PHASE_INVALID",
      });
      return;
    }

    let purchaseFlowForErrors: PurchaseFlowTag = PurchaseFlow.BNPL;

    try {
      const ctx = await loadMersoPurchaseBuildContext({
        companyId,
        body: req.body as Record<string, unknown>,
      });
      purchaseFlowForErrors = ctx.purchaseFlowForErrors;

      if (!isWrappedNativeSolMint(ctx.itemMint)) {
        throw new HttpError(
          422,
          "Este endpoint solo aplica cuando el mint de pago es WSOL (SOL nativo wrapped). Para otros tokens usa POST /merso-buy-item.",
          "MERSO_WSOL_PHASED_MINT_NOT_WSOL"
        );
      }

      if (phaseRaw === "wrap") {
        const twoStepUx = bnplWsolTwoStepUxFromRequest(
          (req.body ?? {}) as Record<string, unknown>
        );
        const needWrapLamports =
          ctx.isUpfront || !twoStepUx ? ctx.itemPriceBn : ctx.itemPriceBn / 2n;
        const wrapResult =
          await WsolWrapPrepareService.buildWrapNativeToWsolTransaction({
            buyerWallet: ctx.buyerPk,
            wsolMint: ctx.itemMint,
            needAtLeastWsolLamports: needWrapLamports,
          });
        purchaseFlowInfo(
          "POST /merso-prepare-wsol-purchase phase=wrap",
          purchaseFlowForErrors,
          "wsol_phased_wrap",
          {
            company_id: companyId,
            wrap_needed: wrapResult.wrapNeeded,
            item_id: String(ctx.itemIdBn),
            wsol_two_step_ux: !ctx.isUpfront && twoStepUx,
          }
        );
        const wrapNextStepBnpl = twoStepUx
          ? "Firma si wrapNeeded (hasta itemPrice/2). Luego phase=wrap_topup hasta itemPrice completo si hace falta; después phase=buy (solo BNPL, sin SOL nativo en esa firma)."
          : "Firma si wrapNeeded. La API pide WSOL en el ATA = itemPrice (100 %) para que la tx BNPL única (deposit+forward) no falle; el 50 % al pool va en phase=buy. Luego POST …/merso-prepare-wsol-purchase phase=buy con el mismo cuerpo.";
        const wrapNextStepUpfront =
          "Firma si wrapNeeded. Luego POST /merso-prepare-wsol-purchase con phase=buy y el mismo cuerpo (itemId, itemPrice, userAddress, paymentMode, tokenAddress, nonce).";
        res.json({
          success: true,
          wsolPhasedPurchase: true,
          phase: "wrap",
          paymentMode: ctx.isUpfront ? "UPFRONT" : "PNPL",
          nextStep: ctx.isUpfront ? wrapNextStepUpfront : wrapNextStepBnpl,
          bnplWsolTwoStepUxActive: !ctx.isUpfront && twoStepUx,
          ...wrapResult,
          ...ctx.itemDisplayFields,
        });
        return;
      }

      if (phaseRaw === "wrap_topup") {
        if (ctx.isUpfront) {
          throw new HttpError(
            400,
            'phase=wrap_topup solo aplica a PNPL (paymentMode "PNPL").',
            "WSOL_WRAP_TOPUP_UPFRONT_INVALID"
          );
        }
        const twoStepUxTop = bnplWsolTwoStepUxFromRequest(
          (req.body ?? {}) as Record<string, unknown>
        );
        if (!twoStepUxTop) {
          throw new HttpError(
            400,
            "phase=wrap_topup requiere modo dos pasos: envía bnplWsolTwoStepUx: true o activa BNPL_WSOL_TWO_STEP_UX en el servidor.",
            "WSOL_WRAP_TOPUP_TWO_STEP_REQUIRED"
          );
        }
        const wrapTopResult =
          await WsolWrapPrepareService.buildWrapNativeToWsolTransaction({
            buyerWallet: ctx.buyerPk,
            wsolMint: ctx.itemMint,
            needAtLeastWsolLamports: ctx.itemPriceBn,
          });
        purchaseFlowInfo(
          "POST /merso-prepare-wsol-purchase phase=wrap_topup",
          purchaseFlowForErrors,
          "wsol_phased_wrap_topup",
          {
            company_id: companyId,
            wrap_needed: wrapTopResult.wrapNeeded,
            item_id: String(ctx.itemIdBn),
          }
        );
        res.json({
          success: true,
          wsolPhasedPurchase: true,
          phase: "wrap_topup",
          paymentMode: "PNPL",
          nextStep:
            "Firma si wrapNeeded. Luego POST …/merso-prepare-wsol-purchase phase=buy (mismo cuerpo). La firma de compra no incluye SOL nativo→ATA.",
          bnplWsolTwoStepUxActive: true,
          ...wrapTopResult,
          ...ctx.itemDisplayFields,
        });
        return;
      }

      purchaseFlowInfo(
        "POST /merso-prepare-wsol-purchase phase=buy",
        purchaseFlowForErrors,
        "wsol_phased_buy",
        {
          company_id: companyId,
          item_id: String(ctx.itemIdBn),
        }
      );

      if (ctx.isUpfront) {
        const result = await UpfrontPurchaseService.buildUpfrontPurchaseTransaction({
          companyId,
          userId: ctx.userId,
          deploymentId: ctx.deployment.id,
          networkId: ctx.deployment.network_id,
          deployment: {
            master_address: ctx.deployment.master_address,
            authorization_address: ctx.deployment.authorization_address,
            upfront_address: ctx.deployment.upfront_address,
          },
          buyerWallet: ctx.buyerPk,
          customerWallet: ctx.customerWallet,
          itemId: ctx.itemIdBn,
          itemMint: ctx.itemMint,
          itemPrice: ctx.itemPriceBn,
          nonce: ctx.nonceBn,
          wsolPhasedBuyWithoutNativeWrap: true,
        });
        res.json({
          success: true,
          wsolPhasedPurchase: true,
          phase: "buy",
          paymentMode: "UPFRONT",
          itemSaleId: result.itemSaleId,
          upfrontPurchaseId: result.upfrontPurchaseId,
          usedDigestPda: result.usedDigestPda,
          transactionBase64: result.transactionBase64,
          blockhash: result.blockhash,
          lastValidBlockHeight: result.lastValidBlockHeight,
          digestHex: result.digestHex,
          recommendedSkipPreflight: result.didAutoExtendAlt ?? false,
          ...ctx.itemDisplayFields,
          upfrontPaymentSummaryUiLabel: ctx.upfrontPaymentSummaryUiLabel,
          ...(ctx.nativeSolToken2022WalletHintEs
            ? { nativeSolToken2022WalletHintEs: ctx.nativeSolToken2022WalletHintEs }
            : {}),
          message:
            "Firma la compra (sin wrap nativo en esta tx). Antes debiste completar phase=wrap si faltaba WSOL en el ATA. Luego POST /merso-upfront-confirm.", //TODO: response message to english
        });
        /*const to = await getUserEmailForNotification(companyId, ctx.userId);
        if (to) {
          void EmailService.sendUpfrontPrepareSign({
            toEmail: to,
            companyName: ctx.company.name,
            itemSaleId: result.itemSaleId,
            itemId: String(ctx.itemIdBn),
          }).catch((e) =>
            logger.error(
              "email upfront prepare (wsol phased)",
              e instanceof Error ? e : new Error(String(e)),
              { item_sale_id: result.itemSaleId }
            )
          );
        }*/
        return;
      }

      const twoStepUx = bnplWsolTwoStepUxFromRequest(
        (req.body ?? {}) as Record<string, unknown>
      );
      const result = await BnplPurchaseService.buildPurchaseTransactionV0({
        companyId,
        userId: ctx.userId,
        deploymentId: ctx.deployment.id,
        networkId: ctx.deployment.network_id,
        deployment: {
          master_address: ctx.deployment.master_address,
          authorization_address: ctx.deployment.authorization_address,
          bnpl_address: ctx.deployment.bnpl_address,
          limits_address: ctx.deployment.limits_address,
          token_pool_address: ctx.deployment.token_pool_address,
        },
        buyerWallet: ctx.buyerPk,
        customerWallet: ctx.customerWallet,
        itemId: ctx.itemIdBn,
        itemMint: ctx.itemMint,
        itemPrice: ctx.itemPriceBn,
        nonce: ctx.nonceBn,
        tokenProgram: ctx.tokenProgram,
        wsolPhasedBuyWithoutNativeWrap: true,
      });

      res.json({
        success: true,
        wsolPhasedPurchase: true,
        phase: "buy",
        paymentMode: "PNPL",
        bnplWsolTwoStepUxActive: twoStepUx,
        loanId: result.loanId,
        itemSaleId: result.itemSaleId,
        loanPda: result.loanPda,
        usedDigestPda: result.usedDigestPda,
        transactionBase64: result.transactionBase64,
        blockhash: result.blockhash,
        lastValidBlockHeight: result.lastValidBlockHeight,
        digestHex: result.digestHex,
        recommendedSkipPreflight: Boolean(result.didAutoExtendAlt),
        ...ctx.itemDisplayFields,
        ...ctx.bnplPlanDisplayFields,
        ...(ctx.nativeSolToken2022WalletHintEs
          ? { nativeSolToken2022WalletHintEs: ctx.nativeSolToken2022WalletHintEs }
          : {}),
        message: twoStepUx
          ? "Firma solo BNPL (sin wrap nativo en esta tx). Antes: phase=wrap y phase=wrap_topup hasta itemPrice en el ATA. Luego POST /merso-bnpl-confirm." //TODO: response message to english
          : "Firma BNPL (sin wrap nativo en esta tx). Antes debiste completar phase=wrap si faltaba WSOL. Luego POST /merso-bnpl-confirm.", //TODO: response message to english
      });
      /*const to = await getUserEmailForNotification(companyId, ctx.userId);
      if (to) {
        void EmailService.sendBnplPrepareSign({
          toEmail: to,
          companyName: ctx.company.name,
          loanPda: result.loanPda,
          loanId: result.loanId,
          itemId: String(ctx.itemIdBn),
        }).catch((e) =>
          logger.error(
            "email bnpl prepare (wsol phased)",
            e instanceof Error ? e : new Error(String(e)),
            { loan_id: result.loanId }
          )
        );
      }*/ 
    } catch (err) {
      if (err instanceof HttpError) {
        purchaseFlowWarn(
          "POST /merso-prepare-wsol-purchase rechazado (HttpError)",
          purchaseFlowForErrors,
          "http_error",
          {
            status: err.statusCode,
            code: err.code,
            message: err.message,
            company_id: companyId,
          }
        );
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      logger.error(
        "mersoPrepareWsolPurchase",
        err instanceof Error ? err : new Error(String(err)),
        { company_id: companyId }
      );
      const expose = process.env.RWA_EXPOSE_PURCHASE_ERRORS === "1";
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({
        error: "Failed to build WSOL phased purchase",
        ...(expose ? { detail: message } : {}),
      });
    }
  }

  /**
   * Transacción para pasar SOL nativo → WSOL en el ATA del usuario (firma obligatoria del usuario).
   * Válido antes de compra **UPFRONT** o **PNPL** en modo prefund WSOL. No mueve fondos sin firma.
   */
  static async mersoPrepareWsolWrap(req: Request, res: Response): Promise<void> {
    const companyId = req.companyId;
    if (!companyId) {
      res.status(403).json({ error: "Se requiere token de compañía" });
      return;
    }

    const { userAddress, tokenAddress, lamports, needAtLeastWsolLamports } =
      req.body as Record<string, unknown>;

    let buyerPk: PublicKey;
    try {
      buyerPk = new PublicKey(String(userAddress));
    } catch {
      res.status(400).json({ error: "Invalid userAddress" });
      return;
    }

    try {
      const company = await getCompanyById(companyId);
      if (!company) {
        res.status(404).json({ error: "Company not found" });
        return;
      }

      const mintStr =
        tokenAddress === undefined || tokenAddress === null || tokenAddress === ""
          ? company.default_token
          : String(tokenAddress);
      let itemMint: PublicKey;
      try {
        itemMint = new PublicKey(mintStr);
      } catch {
        res.status(400).json({ error: "Invalid tokenAddress / mint" });
        return;
      }

      let wrapLamports: bigint | undefined;
      if (lamports !== undefined && lamports !== null && String(lamports) !== "") {
        try {
          wrapLamports = BigInt(String(lamports));
        } catch {
          res.status(400).json({ error: "Invalid lamports" });
          return;
        }
      }

      let needAtLeast: bigint | undefined;
      if (
        needAtLeastWsolLamports !== undefined &&
        needAtLeastWsolLamports !== null &&
        String(needAtLeastWsolLamports) !== ""
      ) {
        try {
          needAtLeast = BigInt(String(needAtLeastWsolLamports));
        } catch {
          res.status(400).json({ error: "Invalid needAtLeastWsolLamports" });
          return;
        }
      }

      if (wrapLamports !== undefined && needAtLeast !== undefined) {
        res.status(400).json({
          error:
            "Usa solo uno: lamports (cantidad fija) o needAtLeastWsolLamports (mínimo en ATA).",
        });
        return;
      }

      const result = await WsolWrapPrepareService.buildWrapNativeToWsolTransaction({
        buyerWallet: buyerPk,
        wsolMint: itemMint,
        wrapLamports,
        needAtLeastWsolLamports: needAtLeast,
      });

      purchaseFlowInfo(
        "POST /merso-prepare-wsol-wrap OK",
        PurchaseFlow.UPFRONT,
        "wsol_wrap_prepare",
        {
          company_id: companyId,
          wrap_needed: result.wrapNeeded,
          wrap_lamports: result.wrapLamports,
          user: buyerPk.toBase58(),
        }
      );

      res.json({
        success: true,
        ...result,
      });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      logger.error(
        "mersoPrepareWsolWrap",
        err instanceof Error ? err : new Error(String(err)),
        { company_id: companyId }
      );
      res.status(500).json({ error: "No se pudo preparar el wrap WSOL" });
    }
  }

  static async mersoUpfrontConfirm(req: Request, res: Response): Promise<void> {
    const companyId = req.companyId;
    if (!companyId) {
      res.status(403).json({ error: "Se requiere token de compañía" });
      return;
    }
    const { itemSaleId, signature } = req.body as {
      itemSaleId?: string;
      signature?: string;
    };
    if (!itemSaleId || !signature) {
      res.status(400).json({ error: "itemSaleId y signature son obligatorios" });
      return;
    }
    purchaseFlowInfo(
      "POST /merso-upfront-confirm",
      PurchaseFlow.UPFRONT,
      "http_confirm_route",
      {
        company_id: companyId,
        item_sale_id: itemSaleId,
      }
    );
    try {
      await MerchantReservationW2Service.assertActiveReservationForUpfrontConfirmOrThrow(
        companyId,
        itemSaleId
      );
      await UpfrontConfirmationService.confirmPurchase(
        itemSaleId,
        companyId,
        signature
      );
      await MerchantReservationW2Service.onPurchaseConfirmed({
        companyId,
        itemSaleId,
        loanId: null,
      });
      /*const sale = await getItemSaleByIdForCompany(itemSaleId, companyId);
      const company = await getCompanyById(companyId);
      if (sale && company) {
        const to = await getUserEmailForNotification(companyId, sale.user_id);
        if (to) {
          void EmailService.sendUpfrontCompleted({
            toEmail: to,
            companyName: company.name,
            itemSaleId,
            itemId: sale.item_id,
            signature,
          }).catch((e) =>
            logger.error(
              "email upfront completed",
              e instanceof Error ? e : new Error(String(e)),
              { item_sale_id: itemSaleId }
            )
          );
        }
      }*/
      purchaseFlowInfo(
        "POST /merso-upfront-confirm OK",
        PurchaseFlow.UPFRONT,
        "http_confirm_response_ok",
        {
          item_sale_id: itemSaleId,
        }
      );
      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        purchaseFlowWarn(
          "POST /merso-upfront-confirm HttpError",
          PurchaseFlow.UPFRONT,
          "http_confirm_error",
          {
            code: err.code,
            message: err.message,
          }
        );
        void MerchantReservationW2Service.onConfirmHttpError({
          companyId,
          mode: "UPFRONT",
          itemSaleId,
          reason: err.code === "TX_INVALID" ? "tx_not_confirmed" : "validation_error",
        }).catch((e) =>
          logger.error(
            "merchantReservationW2 upfront confirm error",
            e instanceof Error ? e : new Error(String(e)),
            { item_sale_id: itemSaleId }
          )
        );
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      logger.error(
        "mersoUpfrontConfirm",
        err instanceof Error ? err : new Error(String(err)),
        { itemSaleId }
      );
      res.status(500).json({ error: "Confirmación upfront fallida" });
    }
  }
  // TODO: BNPL_ALT_AUTO_EXTEND=true
  // TODO: BNPL_ALT_AUTHORITY_KEYPAIR_BASE64=WzE2MSw1MCw5MywxOTEsMTMwLDk1LDI0MSw5MCw0OCwxMzUsMTQ5LDEzNiwxMDYsMTI0LDc0LDEwNiwxMDIsMTI3LDIxOCwyMTAsNzgsMTkxLDE0OSwxMjAsMTIsMjU1LDMsMTUyLDE2OSwxOTAsMjU0LDM0LDYsMTc3LDcwLDE2MSwyMTgsMjUxLDEwNCwyNDMsMTY1LDQ0LDYxLDE1MywyMDMsMjM1LDEzOSwyNDMsODIsMjI0LDE1MSwxMjMsNDcsMTMwLDI0MywyMzMsMTcwLDE5NCwzMSwxNDAsODAsMTUsNz
  // TODO: BNPL_ALT_AUTHORITY_KEYPAIR_PATH=wallets/devnet/roles/admin.json
  // TODO: BNPL_ALT_AUTHORITY_KEYPAIR_BASE64=WzE2MSw1MCw5MywxOTEsMTMwLDk1LDI0MSw5MCw0OCwxMzUsMTQ5LDEzNiwxMDYsMTI0LDc0LDEwNiwxMDIsMTI3LDIxOCwyMTAsNzgsMTkxLDE0OSwxMjAsMTIsMjU1LDMsMTUyLDE2OSwxOTAsMjU0LDM0LDYsMTc3LDcwLDE2MSwyMTgsMjUxLDEwNCwyNDMsMTY1LDQ0LDYxLDE1MywyMDMsMjM1LDEzOSwyNDMsODIsMjI0LDE1MSwxMjMsNDcsMTMwLDI0MywyMzMsMTcwLDE5NCwzMSwxNDAsODAsMTUsNz
  static async mersoBnplConfirm(req: Request, res: Response): Promise<void> {
    const companyId = req.companyId;
    if (!companyId) {
      res.status(403).json({ error: "Se requiere token de compañía" });
      return;
    }
    const { loanId, signature } = req.body as { loanId?: string; signature?: string };
    if (!loanId || !signature) {
      res.status(400).json({ error: "loanId y signature son obligatorios" });
      return;
    }
    purchaseFlowInfo(
      "POST /merso-bnpl-confirm",
      PurchaseFlow.BNPL,
      "http_confirm_route",
      {
        company_id: companyId,
        loan_id: loanId,
      }
    );
    try {
      await MerchantReservationW2Service.assertActiveReservationForBnplConfirmOrThrow(
        companyId,
        loanId
      );
      await PurchaseReconciliationService.confirmPurchase(loanId, companyId, signature);
      const loan = await getLoanByIdForCompany(loanId, companyId);
      if (loan?.item_sale_id) {
        await MerchantReservationW2Service.onPurchaseConfirmed({
          companyId,
          itemSaleId: loan.item_sale_id,
          loanId: loan.id,
        });
      }
      /*const company = await getCompanyById(companyId);
      if (loan && company) {
        const to = await getUserEmailForNotification(companyId, loan.user_id);
        if (to) {
          void EmailService.sendBnplPurchaseOpened({
            toEmail: to,
            companyName: company.name,
            loanPda: loan.loan_pda,
            loanId: loan.id,
            itemId: loan.item_id,
            signature,
          }).catch((e) =>
            logger.error(
              "email bnpl opened",
              e instanceof Error ? e : new Error(String(e)),
              { loan_id: loanId }
            )
          );
        }
      }*/
      purchaseFlowInfo(
        "POST /merso-bnpl-confirm OK",
        PurchaseFlow.BNPL,
        "http_confirm_response_ok",
        {
          loan_id: loanId,
        }
      );
      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        purchaseFlowWarn(
          "POST /merso-bnpl-confirm HttpError",
          PurchaseFlow.BNPL,
          "http_confirm_error",
          {
            code: err.code,
            message: err.message,
            loan_id: loanId,
          }
        );
        void MerchantReservationW2Service.onConfirmHttpError({
          companyId,
          mode: "PNPL",
          loanId,
          reason: err.code === "TX_INVALID" ? "tx_not_confirmed" : "validation_error",
        }).catch((e) =>
          logger.error(
            "merchantReservationW2 bnpl confirm error",
            e instanceof Error ? e : new Error(String(e)),
            { loan_id: loanId }
          )
        );
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      logger.error(
        "mersoBnplConfirm",
        err instanceof Error ? err : new Error(String(err)),
        { loanId }
      );
      res.status(500).json({ error: "Confirmación fallida" });
    }
  }
}

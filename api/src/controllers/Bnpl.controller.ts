import type { Request, Response } from "express";
import { PublicKey } from "@solana/web3.js";
import { getCompanyById } from "../models/company.model";
import { getDeploymentByNetworkId } from "../models/deployment.model";
import {
  getOrCreateUserByWallet,
  getUserEmailForNotification,
} from "../models/user.model";
import { HttpError } from "../middleware/errorHandler";
import { BnplPurchaseService } from "../services/BnplPurchase.service";
import { PurchaseReconciliationService } from "../services/PurchaseReconciliation.service";
import { UpfrontConfirmationService } from "../services/UpfrontConfirmation.service";
import { UpfrontPurchaseService } from "../services/UpfrontPurchase.service";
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
import { getConnection } from "../config/solana";
import { fetchTokenProgramForMint } from "../utils/upfront-helpers";
import {
  formatRawTokenAmount,
  getPurchaseTokenDisplay,
} from "../utils/purchase-token-display";

export class BnplController {
  static async mersoBuyItem(req: Request, res: Response): Promise<void> {
    const companyId = req.companyId;
    if (!companyId) {
      res.status(403).json({ error: "Se requiere token de compañía" });
      return;
    }

    const {
      itemId,
      itemPrice,
      userAddress,
      paymentMode,
      tokenAddress,
      nonce: nonceBody,
      tokenProgram: tokenProgramBody,
    } = req.body as Record<string, unknown>;

    let itemIdBn: bigint;
    let itemPriceBn: bigint;
    try {
      itemIdBn = BigInt(String(itemId));
    } catch {
      res.status(400).json({ error: "Invalid item ID" });
      return;
    }
    try {
      itemPriceBn = BigInt(String(itemPrice));
    } catch {
      res.status(400).json({ error: "Invalid item price" });
      return;
    }

    let buyerPk: PublicKey;
    try {
      buyerPk = new PublicKey(String(userAddress));
    } catch {
      res.status(400).json({ error: "Invalid userAddress" });
      return;
    }

    let purchaseFlowForErrors: PurchaseFlowTag = PurchaseFlow.BNPL;

    try {
      const company = await getCompanyById(companyId);
      if (!company) {
        res.status(404).json({ error: "Company not found" });
        return;
      }

      const networkId = company.default_network_id;
      const deployment = await getDeploymentByNetworkId(networkId);
      if (!deployment) {
        res.status(422).json({
          error:
            "No hay despliegue en BD para default_network_id de la compañía; revisa tabla deployments.",
        });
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

      let tokenProgram: PublicKey;
      if (tokenProgramBody) {
        try {
          tokenProgram = new PublicKey(String(tokenProgramBody));
        } catch {
          res.status(400).json({ error: "Invalid tokenProgram" });
          return;
        }
      } else {
        try {
          tokenProgram = await fetchTokenProgramForMint(getConnection(), itemMint);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          res.status(400).json({ error: msg });
          return;
        }
      }

      const customerWallet = new PublicKey(company.wallet_address);
      const userRow = await getOrCreateUserByWallet(companyId, buyerPk.toBase58());

      const nonceBn =
        nonceBody !== undefined && nonceBody !== null && String(nonceBody) !== ""
          ? BigInt(String(nonceBody))
          : BigInt(Date.now());

      const modeRaw =
        paymentMode !== undefined && paymentMode !== null && String(paymentMode) !== ""
          ? String(paymentMode).toUpperCase()
          : String(company.default_payment_mode).toUpperCase();
      const isUpfront = modeRaw === "UPFRONT";
      purchaseFlowForErrors = isUpfront ? PurchaseFlow.UPFRONT : PurchaseFlow.BNPL;

      const tokenDisplay = await getPurchaseTokenDisplay(
        getConnection(),
        itemMint,
        tokenProgram
      );
      const itemDisplayFields = {
        itemMintAddress: itemMint.toBase58(),
        itemPriceRaw: itemPriceBn.toString(),
        itemTokenDecimals: tokenDisplay.decimals,
        itemTokenSymbolHint: tokenDisplay.symbolHint,
        itemPriceFormatted: formatRawTokenAmount(itemPriceBn, tokenDisplay.decimals),
      };

      purchaseFlowInfo(
        "POST /merso-buy-item aceptado; armando transacción",
        purchaseFlowForErrors,
        "http_request",
        {
          company_id: companyId,
          payment_mode: isUpfront ? "UPFRONT" : "PNPL",
          item_id: String(itemIdBn),
          user_address: buyerPk.toBase58(),
        }
      );

      if (isUpfront) {
        const result = await UpfrontPurchaseService.buildUpfrontPurchaseTransaction({
          companyId,
          userId: userRow.id,
          deploymentId: deployment.id,
          networkId: deployment.network_id,
          deployment: {
            master_address: deployment.master_address,
            authorization_address: deployment.authorization_address,
            upfront_address: deployment.upfront_address,
          },
          buyerWallet: buyerPk,
          customerWallet,
          itemId: itemIdBn,
          itemMint,
          itemPrice: itemPriceBn,
          nonce: nonceBn,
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
          ...itemDisplayFields,
          message:
            "Firma con la wallet del comprador (userAddress) y envía la tx; luego POST /merso-upfront-confirm con itemSaleId y signature.",
        });
        {
          const to = await getUserEmailForNotification(companyId, userRow.id);
          if (to) {
            void EmailService.sendUpfrontPrepareSign({
              toEmail: to,
              companyName: company.name,
              itemSaleId: result.itemSaleId,
              itemId: String(itemIdBn),
            }).catch((e) =>
              logger.error(
                "email upfront prepare",
                e instanceof Error ? e : new Error(String(e)),
                { item_sale_id: result.itemSaleId }
              )
            );
          }
        }
        return;
      }

      purchaseFlowInfo(
        "Modo PNPL: delegando build v0+ALT",
        PurchaseFlow.BNPL,
        "http_build_bnpl",
        {
          company_id: companyId,
          item_id: String(itemIdBn),
        }
      );

      const result = await BnplPurchaseService.buildPurchaseTransactionV0({
        companyId,
        userId: userRow.id,
        deploymentId: deployment.id,
        networkId: deployment.network_id,
        deployment: {
          master_address: deployment.master_address,
          authorization_address: deployment.authorization_address,
          bnpl_address: deployment.bnpl_address,
          limits_address: deployment.limits_address,
          token_pool_address: deployment.token_pool_address,
        },
        buyerWallet: buyerPk,
        customerWallet,
        itemId: itemIdBn,
        itemMint,
        itemPrice: itemPriceBn,
        nonce: nonceBn,
        tokenProgram,
      });

      const prefundEnv =
        process.env.BNPL_REQUIRE_PREFUNDED_WSOL?.trim().toLowerCase() ?? "";
      const prefundedWsolMode =
        prefundEnv === "1" || prefundEnv === "true" || prefundEnv === "yes";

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
        ...itemDisplayFields,
        message: prefundedWsolMode
          ? "Con BNPL_REQUIRE_PREFUNDED_WSOL: esta tx de compra no incluye wrap nativo (debes haber hecho antes POST /merso-bnpl-prefund-wsol-wrap y confirmado). Firma y envía; luego POST /merso-bnpl-confirm con loanId y signature."
          : "Firma con la wallet del comprador (userAddress) y envía la tx; luego POST /merso-bnpl-confirm con loanId y signature.",
      });
      {
        const to = await getUserEmailForNotification(companyId, userRow.id);
        if (to) {
          void EmailService.sendBnplPrepareSign({
            toEmail: to,
            companyName: company.name,
            loanPda: result.loanPda,
            loanId: result.loanId,
            itemId: String(itemIdBn),
          }).catch((e) =>
            logger.error(
              "email bnpl prepare",
              e instanceof Error ? e : new Error(String(e)),
              { loan_id: result.loanId }
            )
          );
        }
      }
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
   * Paso opcional antes de PNPL con `BNPL_REQUIRE_PREFUNDED_WSOL`: wrap hasta `itemPrice` en el ATA WSOL del comprador.
   * La tx no abre préstamo; solo firma el comprador (relayer paga fee / rent ATA).
   */
  static async mersoBnplPrefundWsolWrap(req: Request, res: Response): Promise<void> {
    const companyId = req.companyId;
    if (!companyId) {
      res.status(403).json({ error: "Se requiere token de compañía" });
      return;
    }

    const {
      itemPrice,
      userAddress,
      tokenAddress,
      tokenProgram: tokenProgramBody,
    } = req.body as Record<string, unknown>;

    let itemPriceBn: bigint;
    try {
      itemPriceBn = BigInt(String(itemPrice));
    } catch {
      res.status(400).json({ error: "Invalid item price" });
      return;
    }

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

      let tokenProgram: PublicKey;
      if (tokenProgramBody) {
        try {
          tokenProgram = new PublicKey(String(tokenProgramBody));
        } catch {
          res.status(400).json({ error: "Invalid tokenProgram" });
          return;
        }
      } else {
        try {
          tokenProgram = await fetchTokenProgramForMint(getConnection(), itemMint);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          res.status(400).json({ error: msg });
          return;
        }
      }

      const tokenDisplay = await getPurchaseTokenDisplay(
        getConnection(),
        itemMint,
        tokenProgram
      );
      const itemDisplayFields = {
        itemMintAddress: itemMint.toBase58(),
        itemPriceRaw: itemPriceBn.toString(),
        itemTokenDecimals: tokenDisplay.decimals,
        itemTokenSymbolHint: tokenDisplay.symbolHint,
        itemPriceFormatted: formatRawTokenAmount(itemPriceBn, tokenDisplay.decimals),
      };

      const result = await BnplPurchaseService.buildBnplWsolPrefundWrapTransactionV0({
        buyerWallet: buyerPk,
        itemMint,
        itemPrice: itemPriceBn,
        tokenProgram,
      });

      res.json({
        success: true,
        step: "wsol_prefund_wrap",
        transactionBase64: result.transactionBase64,
        blockhash: result.blockhash,
        lastValidBlockHeight: result.lastValidBlockHeight,
        recommendedSkipPreflight: false,
        ...itemDisplayFields,
        message:
          "Firma con la wallet del comprador (userAddress) y envía la tx on-chain. Luego llama a POST /merso-buy-item (PNPL) con BNPL_REQUIRE_PREFUNDED_WSOL activo en el servidor.",
      });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      logger.error(
        "mersoBnplPrefundWsolWrap",
        err instanceof Error ? err : new Error(String(err)),
        { company_id: companyId }
      );
      const expose = process.env.RWA_EXPOSE_PURCHASE_ERRORS === "1";
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({
        error: "Failed to build prefund wrap",
        ...(expose ? { detail: message } : {}),
      });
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
      await UpfrontConfirmationService.confirmPurchase(
        itemSaleId,
        companyId,
        signature
      );
      const sale = await getItemSaleByIdForCompany(itemSaleId, companyId);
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
      }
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
      await PurchaseReconciliationService.confirmPurchase(loanId, companyId, signature);
      const loan = await getLoanByIdForCompany(loanId, companyId);
      const company = await getCompanyById(companyId);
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
      }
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

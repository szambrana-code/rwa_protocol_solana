import type { Request, Response } from 'express';
import { PublicKey } from '@solana/web3.js';
import { getCompanyById } from '../models/company.model';
import { getDeploymentByNetworkId } from '../models/deployment.model';
import { getOrCreateUserByWallet } from '../models/user.model';
import { HttpError } from '../middleware/errorHandler';
import { BnplPurchaseService } from '../services/BnplPurchase.service';
import { PurchaseReconciliationService } from '../services/PurchaseReconciliation.service';
import { logger } from '../utils/logger';

export class BnplController {
  static async mersoBuyItem(req: Request, res: Response): Promise<void> {
    const companyId = req.companyId;
    if (!companyId) {
      res.status(403).json({ error: 'Se requiere token de compañía' });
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

    if (paymentMode && String(paymentMode).toUpperCase() === 'UPFRONT') {
      res.status(400).json({ error: 'UPFRONT no soportado en este endpoint; usa el flujo upfront.' });
      return;
    }

    let itemIdBn: bigint;
    let itemPriceBn: bigint;
    try {
      itemIdBn = BigInt(String(itemId));
    } catch {
      res.status(400).json({ error: 'Invalid item ID' });
      return;
    }
    try {
      itemPriceBn = BigInt(String(itemPrice));
    } catch {
      res.status(400).json({ error: 'Invalid item price' });
      return;
    }

    let buyerPk: PublicKey;
    try {
      buyerPk = new PublicKey(String(userAddress));
    } catch {
      res.status(400).json({ error: 'Invalid userAddress' });
      return;
    }

    try {
      const company = await getCompanyById(companyId);
      if (!company) {
        res.status(404).json({ error: 'Company not found' });
        return;
      }

      const networkId = company.default_network_id;
      const deployment = await getDeploymentByNetworkId(networkId);
      if (!deployment) {
        res.status(422).json({
          error: 'No hay despliegue en BD para default_network_id de la compañía; revisa tabla deployments.',
        });
        return;
      }

      const mintStr =
        tokenAddress === undefined || tokenAddress === null || tokenAddress === ''
          ? company.default_token
          : String(tokenAddress);
      let itemMint: PublicKey;
      try {
        itemMint = new PublicKey(mintStr);
      } catch {
        res.status(400).json({ error: 'Invalid tokenAddress / mint' });
        return;
      }

      let tokenProgram = BnplPurchaseService.defaultTokenProgram();
      if (tokenProgramBody) {
        try {
          tokenProgram = new PublicKey(String(tokenProgramBody));
        } catch {
          res.status(400).json({ error: 'Invalid tokenProgram' });
          return;
        }
      }

      const customerWallet = new PublicKey(company.wallet_address);
      const userRow = await getOrCreateUserByWallet(companyId, buyerPk.toBase58());

      const nonceBn =
        nonceBody !== undefined && nonceBody !== null && String(nonceBody) !== ''
          ? BigInt(String(nonceBody))
          : BigInt(Date.now());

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

      res.json({
        success: true,
        loanId: result.loanId,
        loanPda: result.loanPda,
        usedDigestPda: result.usedDigestPda,
        transactionBase64: result.transactionBase64,
        blockhash: result.blockhash,
        lastValidBlockHeight: result.lastValidBlockHeight,
        digestHex: result.digestHex,
        message:
          'Firma con la wallet del comprador (userAddress) y envía la tx; luego POST /merso-bnpl-confirm con loanId y signature.',
      });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      logger.error(
        'mersoBuyItem',
        err instanceof Error ? err : new Error(String(err)),
        { company_id: companyId }
      );
      res.status(500).json({ error: 'Failed to build BNPL purchase' });
    }
  }

  static async mersoBnplConfirm(req: Request, res: Response): Promise<void> {
    const companyId = req.companyId;
    if (!companyId) {
      res.status(403).json({ error: 'Se requiere token de compañía' });
      return;
    }
    const { loanId, signature } = req.body as { loanId?: string; signature?: string };
    if (!loanId || !signature) {
      res.status(400).json({ error: 'loanId y signature son obligatorios' });
      return;
    }
    try {
      await PurchaseReconciliationService.confirmPurchase(loanId, companyId, signature);
      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      logger.error(
        'mersoBnplConfirm',
        err instanceof Error ? err : new Error(String(err)),
        { loanId }
      );
      res.status(500).json({ error: 'Confirmación fallida' });
    }
  }
}

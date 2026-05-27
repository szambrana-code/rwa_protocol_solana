import { NATIVE_MINT_2022 } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import type { CompanyRow } from "../models/company.model";
import { getCompanyById } from "../models/company.model";
import type { DeploymentRow } from "../models/deployment.model";
import { getDeploymentByNetworkId } from "../models/deployment.model";
import { getOrCreateUserByWallet } from "../models/user.model";
import { HttpError } from "../middleware/errorHandler";
import { getConnection } from "../config/solana";
import { fetchTokenProgramForMint } from "../utils/upfront-helpers";
import {
  formatRawTokenAmount,
  getPurchaseTokenDisplay,
} from "../utils/purchase-token-display";
import { PurchaseFlow, type PurchaseFlowTag } from "../utils/purchase-flow-log";

export type MersoPurchaseBuildContext = {
  company: CompanyRow;
  deployment: DeploymentRow;
  itemIdBn: bigint;
  itemPriceBn: bigint;
  buyerPk: PublicKey;
  itemMint: PublicKey;
  tokenProgram: PublicKey;
  customerWallet: PublicKey;
  userId: string;
  nonceBn: bigint;
  isUpfront: boolean;
  purchaseFlowForErrors: PurchaseFlowTag;
  itemDisplayFields: Record<string, string | number | undefined>;
  bnplPlanDisplayFields: Record<string, string | number | undefined>;
  upfrontPaymentSummaryUiLabel: string;
  nativeSolToken2022WalletHintEs: string | undefined;
};

/** Email del comprador enviado por la demo/modal (iframe). */
function buyerEmailFromBody(body: Record<string, unknown>): string | undefined {
  for (const key of ["buyerEmail", "buyer_email", "userEmail", "user_email", "email"]) {
    const v = body[key];
    if (typeof v === "string" && v.trim().length > 0) {
      return v.trim();
    }
  }
  return undefined;
}

/**
 * Carga compañía, despliegue, mint, usuario y campos de presentación para
 * `POST /merso-buy-item` y `POST /merso-prepare-wsol-purchase`.
 */
export async function loadMersoPurchaseBuildContext(params: {
  companyId: string;
  body: Record<string, unknown>;
}): Promise<MersoPurchaseBuildContext> {
  const { companyId, body } = params;
  const {
    itemId,
    itemPrice,
    userAddress,
    paymentMode,
    tokenAddress,
    nonce: nonceBody,
    tokenProgram: tokenProgramBody,
  } = body;

  let itemIdBn: bigint;
  let itemPriceBn: bigint;
  try {
    itemIdBn = BigInt(String(itemId));
  } catch {
    throw new HttpError(400, "Invalid item ID");
  }
  try {
    itemPriceBn = BigInt(String(itemPrice));
  } catch {
    throw new HttpError(400, "Invalid item price");
  }

  let buyerPk: PublicKey;
  try {
    buyerPk = new PublicKey(String(userAddress));
  } catch {
    throw new HttpError(400, "Invalid userAddress");
  }

  const company = await getCompanyById(companyId);
  if (!company) {
    throw new HttpError(404, "Company not found");
  }

  const networkId = company.default_network_id;
  const deployment = await getDeploymentByNetworkId(networkId);
  if (!deployment) {
    throw new HttpError(
      422,
      "No hay despliegue en BD para default_network_id de la compañía; revisa tabla deployments."
    );
  }

  const mintStr =
    tokenAddress === undefined || tokenAddress === null || tokenAddress === ""
      ? company.default_token
      : String(tokenAddress);
  let itemMint: PublicKey;
  try {
    itemMint = new PublicKey(mintStr);
  } catch {
    throw new HttpError(400, "Invalid tokenAddress / mint");
  }

  let tokenProgram: PublicKey;
  if (tokenProgramBody) {
    try {
      tokenProgram = new PublicKey(String(tokenProgramBody));
    } catch {
      throw new HttpError(400, "Invalid tokenProgram");
    }
  } else {
    try {
      tokenProgram = await fetchTokenProgramForMint(getConnection(), itemMint);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new HttpError(400, msg);
    }
  }

  const customerWallet = new PublicKey(company.wallet_address);
  const buyerEmailHint = buyerEmailFromBody(body);
  const userRow = await getOrCreateUserByWallet(
    companyId,
    buyerPk.toBase58(),
    buyerEmailHint
  );

  const nonceBn =
    nonceBody !== undefined && nonceBody !== null && String(nonceBody) !== ""
      ? BigInt(String(nonceBody))
      : BigInt(Date.now());

  const modeRaw =
    paymentMode !== undefined && paymentMode !== null && String(paymentMode) !== ""
      ? String(paymentMode).toUpperCase()
      : String(company.default_payment_mode).toUpperCase();
  const isUpfront = modeRaw === "UPFRONT";
  const purchaseFlowForErrors = isUpfront ? PurchaseFlow.UPFRONT : PurchaseFlow.BNPL;

  const tokenDisplay = await getPurchaseTokenDisplay(
    getConnection(),
    itemMint,
    tokenProgram
  );
  const itemPriceFormatted = formatRawTokenAmount(itemPriceBn, tokenDisplay.decimals);
  const itemDisplayFields = {
    itemMintAddress: itemMint.toBase58(),
    itemPriceRaw: itemPriceBn.toString(),
    itemTokenDecimals: tokenDisplay.decimals,
    itemTokenSymbolHint: tokenDisplay.symbolHint,
    itemPriceFormatted,
    itemPriceUiLabel: tokenDisplay.symbolHint
      ? `${itemPriceFormatted} ${tokenDisplay.symbolHint}`.trim()
      : itemPriceFormatted,
  };

  const halfPrice = itemPriceBn / 2n;
  const splitEach = itemPriceBn / 8n;
  const downFmt = formatRawTokenAmount(halfPrice, tokenDisplay.decimals);
  const eachFmt = formatRawTokenAmount(splitEach, tokenDisplay.decimals);
  const sym = tokenDisplay.symbolHint;
  const bnplPlanDisplayFields = {
    bnplDownPaymentBps: 5000,
    bnplDownPaymentRaw: halfPrice.toString(),
    bnplDownPaymentFormatted: downFmt,
    bnplDeferredInstallmentCount: 4,
    bnplDeferredEachRaw: splitEach.toString(),
    bnplDeferredEachFormatted: eachFmt,
    bnplDeferredTotalRaw: halfPrice.toString(),
    bnplDeferredTotalFormatted: downFmt,
    bnplPaymentPlanUiLabel: sym
      ? `En esta firma pagas ${downFmt} ${sym} (50% del total). El otro 50% (${downFmt} ${sym}) se paga en 4 cuotas de ${eachFmt} ${sym}. Precio total del ítem: ${itemPriceFormatted} ${sym}.`
      : `En esta firma pagas el 50% del total (${downFmt}). El resto en 4 cuotas de ${eachFmt} (${downFmt} en conjunto). Total del ítem: ${itemPriceFormatted}.`,
  };

  const upfrontPaymentSummaryUiLabel = sym
    ? `Pago único (100% del precio): ${itemPriceFormatted} ${sym}`
    : `Pago único (100% del precio): ${itemPriceFormatted}`;

  const nativeSolToken2022WalletHintEs = itemMint.equals(NATIVE_MINT_2022)
    ? isUpfront
      ? "SOL vía Token-2022 (mint 9pan…): el ítem se cobra al 100 % del precio de esta respuesta (itemPriceUiLabel / itemPriceRaw). En Phantom suele verse p. ej. «−0,5 SOL» en nativo y «+0,5» en el mint 9pan…: no es «solo pagas medio SOL»; el débito total del ítem va por la cuenta de token y la wallet reparte el efecto entre filas. El importe acordado sigue siendo el 100 % mostrado aquí, no la fila SOL aislada."
      : "SOL vía Token-2022 (mint nativo 9pan…): en esta firma lo que va al pool es el 50 % del precio del ítem; el otro 50 % queda en tu ATA con delegación para cuotas. La wallet puede mostrar varias líneas (nativo, token 9pan…, aprobación); preparan el flujo BNPL y no implican pagar dos veces el 100 % al comercio en este paso."
    : undefined;

  return {
    company,
    deployment,
    itemIdBn,
    itemPriceBn,
    buyerPk,
    itemMint,
    tokenProgram,
    customerWallet,
    userId: userRow.id,
    nonceBn,
    isUpfront,
    purchaseFlowForErrors,
    itemDisplayFields,
    bnplPlanDisplayFields,
    upfrontPaymentSummaryUiLabel,
    nativeSolToken2022WalletHintEs,
  };
}

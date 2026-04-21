/**
 * Registra un mint SPL permitido para un comercio BNPL (`CustomerAllowedMint`).
 *
 * Firmante: `SIGNER_WALLET` o `ANCHOR_WALLET` (debe ser **owner o admin** en
 * `roles_state` del master RWA; no basta con la wallet del comercio).
 *
 * Uso (raíz monorepo, .env con ANCHOR_PROVIDER_URL; firma ANCHOR_WALLET o SIGNER_WALLET = admin/owner):
 *   npx ts-node scripts/test/merso_bnpl_rwa/add-customer-allowed-mint.ts <customer_wallet> <mint>
 *   npx ts-node scripts/test/merso_bnpl_rwa/add-customer-allowed-mint.ts <admin_pubkey> <customer_wallet> <mint>
 *     (admin_pubkey debe coincidir con la wallet que firma; solo sirve para no confundir el orden)
 * Ejemplo (admin primero):
 *   npx ts-node scripts/test/merso_bnpl_rwa/add-customer-allowed-mint.ts <TU_ADMIN_BASE58> H4zWvh5BdVRcWKabFzmqcpnmnCQtwQYE2ECdVxsoCKFh 9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP
 */
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { getScriptProvider } from "../utils/provider";
import {
  getMersoBnplRwaProgram,
  getMersoMasterRwaProgram,
} from "../utils/program";
import {
  bnplStatePda,
  customerAllowedMintPda,
  customerConfigPda,
  masterStatePda,
  rolesStatePda,
} from "../utils/pdas";
import { pickMethod } from "./common";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const argv = process.argv.slice(2).filter((a) => a.length > 0);
  let customerStr: string;
  let mintStr: string;

  const provider = await getScriptProvider();
  const signerPk = provider.wallet.publicKey;

  if (argv.length === 2) {
    [customerStr, mintStr] = argv;
  } else if (argv.length === 3) {
    const [adminStr, cust, mint] = argv;
    const adminPk = new PublicKey(adminStr);
    if (!adminPk.equals(signerPk)) {
      throw new Error(
        `El 1.er argumento (admin) ${adminPk.toBase58()} no coincide con el firmante ` +
          `ANCHOR_WALLET/SIGNER_WALLET (${signerPk.toBase58()}).\n` +
          `Para firmar como ${adminPk.toBase58()}, usa la keypair de ese admin, p. ej.:\n` +
          `  SIGNER_WALLET=wallets/devnet/roles/admin.json npx ts-node scripts/test/merso_bnpl_rwa/add-customer-allowed-mint.ts ` +
          `${adminPk.toBase58()} ${cust} ${mint}\n` +
          "O bien usa solo 2 argumentos (<customer> <mint>) con SIGNER_WALLET apuntando al admin."
      );
    }
    customerStr = cust;
    mintStr = mint;
  } else {
    console.error(
      "Uso:\n" +
        "  add-customer-allowed-mint.ts <customer_wallet> <mint>\n" +
        "  add-customer-allowed-mint.ts <admin_pubkey> <customer_wallet> <mint>\n" +
        "  customer_wallet = comercio ya dado de alta en BNPL (customer_config).\n" +
        "  admin_pubkey (opcional) = misma pubkey que ANCHOR_WALLET o SIGNER_WALLET (owner/admin master).\n" +
        "  Firmante: ANCHOR_WALLET o SIGNER_WALLET = owner o admin del master RWA."
    );
    process.exit(1);
  }

  if (!customerStr || !mintStr) {
    console.error("Faltan customer_wallet o mint.");
    process.exit(1);
  }
  const customer = new PublicKey(customerStr);
  const mint = new PublicKey(mintStr);

  const bnpl = getMersoBnplRwaProgram(provider);
  const master = getMersoMasterRwaProgram(provider);
  const rolesPda = rolesStatePda(master.programId);
  const masterPda = masterStatePda(master.programId);
  const ms = await (master.account as any).masterState.fetch(masterPda);
  if (!ms.rolesState) {
    throw new Error(
      "MasterState sin roles_state enlazado. Ejecuta initialize-roles en este cluster."
    );
  }
  const rs = await (master.account as any).rolesState.fetch(rolesPda);
  const ownerStr = rs.owner.toBase58();
  const adminStrs: string[] = rs.admins.map((p: { toBase58: () => string }) =>
    p.toBase58()
  );
  const signerStr = signerPk.toBase58();
  const isOwner = signerStr === ownerStr;
  const isAdmin = adminStrs.includes(signerStr);
  if (!isOwner && !isAdmin) {
    const custB58 = customer.toBase58();
    const mintB58 = mint.toBase58();
    throw new Error(
      `El firmante (${signerStr}) no es owner ni admin en roles_state (${rolesPda.toBase58()}).\n` +
        `  owner:   ${ownerStr}\n` +
        `  admins:  ${adminStrs.join(", ") || "(ninguno)"}\n` +
        `Usa la keypair del owner o de un admin (típ. admin.json). Ejemplos:\n` +
        `  SIGNER_WALLET=wallets/devnet/roles/admin.json npx ts-node scripts/test/merso_bnpl_rwa/add-customer-allowed-mint.ts ${custB58} ${mintB58}\n` +
        `  SIGNER_WALLET=wallets/devnet/roles/admin.json npx ts-node scripts/test/merso_bnpl_rwa/add-customer-allowed-mint.ts <MISMA_PUBKEY_ADMIN> ${custB58} ${mintB58}`
    );
  }

  const isLegacy = Boolean((bnpl.methods as any).addAllowedItemMint);
  const method = pickMethod(
    bnpl,
    "addCustomerAllowedMint",
    "addAllowedItemMint"
  );
  const args = isLegacy ? [mint] : [customer, mint];

  const tx = await method(...args)
    .accounts({
      authority: provider.wallet.publicKey,
      mersoMasterProgram: master.programId,
      masterState: masterStatePda(master.programId),
      rolesState: rolesStatePda(master.programId),
      bnplState: bnplStatePda(bnpl.programId),
      registeredCustomer: customerConfigPda(bnpl.programId, customer),
      mintAccount: mint,
      allowedItemMint: customerAllowedMintPda(bnpl.programId, customer, mint),
      customerAllowedMint: customerAllowedMintPda(
        bnpl.programId,
        customer,
        mint
      ),
      systemProgram: SystemProgram.programId,
    })
    .rpc();

  console.log("✅ add_customer_allowed_mint OK");
  printOperationResult("add_customer_allowed_mint", tx, {
    customer: customer.toBase58(),
    mint: mint.toBase58(),
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

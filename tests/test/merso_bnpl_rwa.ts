// @ts-nocheck
/**
 * Tests merso_bnpl_rwa — batería principal:
 * - initialize
 * - set_pause / set_customer_fee / add-remove allowed mint / add_new_customer
 * - open_bnpl_purchase + leg pool (deposit + forward) end-to-end
 * - pay_rwa_portion / pay_rwa_portion_automatic / add_unpayment_rwa (casos de error)
 */

import * as anchor from "@coral-xyz/anchor";
import { expect } from "chai";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createMint,
  getAccount,
  getAssociatedTokenAddressSync,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";

import { loadEnvFileOptional } from "../../scripts/test/utils/env";
import {
  authorizationMessageDigestRwa,
  signAuthorizationDigestRwa,
} from "../../scripts/test/utils/rwa-authorization-message";
import {
  getMersoAuthorizationRwaProgram,
  getMersoBnplRwaProgram,
  getMersoLimitsRwaProgram,
  getMersoMasterRwaProgram,
  getMersoPoolRwaProgram,
} from "../../scripts/test/utils/program";

const { PublicKey, Keypair, SystemProgram } = anchor.web3;

const DEFAULT_ROLES_DIR = path.join("wallets", "localnet", "roles");
const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const BNPL_STATE_SEED = Buffer.from("bnpl_state");
const LOAN_SEED = Buffer.from("loan");
const CUSTOMER_ALLOWED_MINT_SEED = Buffer.from("customer_allowed_mint");
const CUSTOMER_CONFIG_SEED = Buffer.from("customer_config");
const BNPL_CUSTOMER_RELATION_SEED = Buffer.from("bnpl_customer_relation");
const USER_CUSTOMER_CONFIG_SEED = Buffer.from("user_customer_config");
const POOL_STATE_SEED = Buffer.from("pool_state");
const ALLOWED_BUYER_SEED = Buffer.from("allowed_buyer");
const USED_DIGEST_SEED = Buffer.from("used_digest");

function ensureAnchorEnvDefaults(): void {
  if (!process.env.ANCHOR_PROVIDER_URL) {
    process.env.ANCHOR_PROVIDER_URL = "http://localhost:8899";
  }
  if (!process.env.ANCHOR_WALLET) {
    process.env.ANCHOR_WALLET = path.join(
      os.homedir(),
      ".config",
      "solana",
      "id.json"
    );
  }
  if (process.env.ANCHOR_WALLET.startsWith("~")) {
    process.env.ANCHOR_WALLET = path.join(
      os.homedir(),
      process.env.ANCHOR_WALLET.slice(1)
    );
  }
}

function expandHome(p: string): string {
  if (p.startsWith("~")) return path.join(os.homedir(), p.slice(1));
  return p;
}

function loadKeypairFromFile(filePath: string): anchor.web3.Keypair {
  const full = path.isAbsolute(filePath)
    ? filePath
    : path.join(process.cwd(), expandHome(filePath));
  if (!fs.existsSync(full)) {
    throw new Error(`Keypair no encontrada: ${full}`);
  }
  const raw = JSON.parse(fs.readFileSync(full, "utf-8"));
  return Keypair.fromSecretKey(new Uint8Array(raw));
}

function loadRoleKeypairs() {
  const ownerPath =
    process.env.RWA_OWNER_WALLET ?? path.join(DEFAULT_ROLES_DIR, "owner.json");
  const adminPath =
    process.env.RWA_ADMIN_WALLET ?? path.join(DEFAULT_ROLES_DIR, "admin.json");
  const executorPath =
    process.env.RWA_EXECUTOR_WALLET ??
    path.join(DEFAULT_ROLES_DIR, "executor.json");

  return {
    owner: loadKeypairFromFile(ownerPath),
    admin: loadKeypairFromFile(adminPath),
    executor: loadKeypairFromFile(executorPath),
  };
}

function txFailedWith(err: unknown, patterns: (string | RegExp)[]): boolean {
  const e = err as {
    message?: string;
    error?: { errorCode?: { code?: string } };
    logs?: string[];
    /** SendTransactionError (web3.js) pone los logs aquí, no en `logs`. */
    transactionLogs?: string[];
  };
  const logParts = [...(e?.logs ?? []), ...(e?.transactionLogs ?? [])];
  const msg = `${e?.message ?? ""} ${logParts.join(" ")}`;
  const code = e?.error?.errorCode?.code;
  const hay = code ? `${msg} ${code}` : msg;
  return patterns.some((p) =>
    typeof p === "string" ? hay.includes(p) : p.test(hay)
  );
}

describe("merso_bnpl_rwa", () => {
  loadEnvFileOptional();
  ensureAnchorEnvDefaults();
  anchor.setProvider(anchor.AnchorProvider.env());

  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const masterProgram = getMersoMasterRwaProgram(provider);
  const authProgram = getMersoAuthorizationRwaProgram(provider);
  const limitsProgram = getMersoLimitsRwaProgram(provider);
  const poolProgram = getMersoPoolRwaProgram(provider);
  const bnplProgram = getMersoBnplRwaProgram(provider);

  const {
    owner: ownerKp,
    admin: adminKp,
    executor: executorKp,
  } = loadRoleKeypairs();
  const userKp = Keypair.generate();
  const unauthorizedKp = Keypair.generate();
  const customerWallet = Keypair.generate().publicKey;

  const masterProgramId = masterProgram.programId as PublicKey;
  const authProgramId = authProgram.programId as PublicKey;
  const limitsProgramId = limitsProgram.programId as PublicKey;
  const poolProgramId = poolProgram.programId as PublicKey;
  const bnplProgramId = bnplProgram.programId as PublicKey;

  const [masterStatePda] = PublicKey.findProgramAddressSync(
    [MASTER_SEED],
    masterProgramId
  );
  const [rolesStatePda] = PublicKey.findProgramAddressSync(
    [ROLES_STATE_SEED],
    masterProgramId
  );
  const [bnplStatePda] = PublicKey.findProgramAddressSync(
    [BNPL_STATE_SEED],
    bnplProgramId
  );
  const [poolStatePda] = PublicKey.findProgramAddressSync(
    [POOL_STATE_SEED],
    poolProgramId
  );
  const [allowedBuyerPda] = PublicKey.findProgramAddressSync(
    [ALLOWED_BUYER_SEED, poolStatePda.toBuffer(), bnplStatePda.toBuffer()],
    poolProgramId
  );

  const itemId = new anchor.BN(9001);
  const itemIdBig = BigInt(itemId.toString());
  const itemPrice = new anchor.BN(800_000_000); // divisible por 8, 2 y 100
  const nonce = new anchor.BN(Date.now());

  let mint: PublicKey;
  let userTokenAccount: PublicKey;
  let poolTokenAccount: PublicKey;
  let bnplTokenAccount: PublicKey;
  let customerTokenAccount: PublicKey;
  let loanPda: PublicKey;
  let bnplCustomerConfigPda: PublicKey;
  let customerAllowedMintPda: PublicKey;
  let limitsCustomerConfigPda: PublicKey;
  let limitsUserCustomerConfigPda: PublicKey;
  let bnplCustomerRelationPda: PublicKey;
  let usedDigestPda: PublicKey;
  let supportsAddNewCustomer = false;
  let usesLegacyAllowedItemMint = false;
  let supportsAllowedMintInstruction = true;

  function pickMethod(program: any, names: string[]) {
    const methods = program.methods as Record<string, unknown>;
    for (const n of names) {
      if (typeof methods[n] === "function")
        return (methods as any)[n].bind(methods);
    }
    return null;
  }

  async function fund(kp: anchor.web3.Keypair, minSol = 4) {
    const minLamports = Math.floor(minSol * anchor.web3.LAMPORTS_PER_SOL);
    const bal = await provider.connection.getBalance(kp.publicKey);
    if (bal >= minLamports) return;
    const sig = await provider.connection.requestAirdrop(
      kp.publicKey,
      minLamports - bal
    );
    await provider.connection.confirmTransaction(sig, "confirmed");
  }

  async function ensureMasterReady() {
    const masterAcc = await provider.connection.getAccountInfo(masterStatePda);
    const rolesAcc = await provider.connection.getAccountInfo(rolesStatePda);
    if (!masterAcc || !rolesAcc) {
      throw new Error(
        "Faltan master_state/roles_state. Ejecuta primero: yarn deploy:master-rwa"
      );
    }
  }

  async function ensureMasterActive() {
    const m = await (masterProgram.account as any).masterState.fetch(
      masterStatePda
    );
    if (m.isActive) return;
    await (masterProgram.methods as any)
      .pauseProtocol(false)
      .accounts({
        signer: ownerKp.publicKey,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
      })
      .signers([ownerKp])
      .rpc();
  }

  before(async () => {
    const providerPayer = (provider.wallet as anchor.Wallet).payer as Keypair;
    await Promise.all([
      fund(providerPayer),
      fund(ownerKp),
      fund(adminKp),
      fund(executorKp),
      fund(userKp),
      fund(unauthorizedKp),
    ]);
    await ensureMasterReady();
    await ensureMasterActive();

    // BNPL initialize (idempotente)
    const bnplAcc = await provider.connection.getAccountInfo(bnplStatePda);
    if (!bnplAcc) {
      await (bnplProgram.methods as any)
        .initialize()
        .accounts({
          authority: ownerKp.publicKey,
          bnplState: bnplStatePda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    }

    // Pool initialize (idempotente)
    const poolAcc = await provider.connection.getAccountInfo(poolStatePda);
    if (!poolAcc) {
      await (poolProgram.methods as any)
        .initialize()
        .accounts({
          payer: ownerKp.publicKey,
          poolState: poolStatePda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    }

    // Mint SPL + ATAs
    mint = await createMint(
      provider.connection,
      ownerKp,
      ownerKp.publicKey,
      null,
      6,
      undefined,
      undefined,
      TOKEN_PROGRAM_ID
    );

    userTokenAccount = (
      await getOrCreateAssociatedTokenAccount(
        provider.connection,
        ownerKp,
        mint,
        userKp.publicKey
      )
    ).address;
    poolTokenAccount = getAssociatedTokenAddressSync(
      mint,
      poolStatePda,
      true,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    bnplTokenAccount = getAssociatedTokenAddressSync(
      mint,
      bnplStatePda,
      true,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    customerTokenAccount = getAssociatedTokenAddressSync(
      mint,
      customerWallet,
      true,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    // Liquidez para que el leg pool pueda retirar > depósito inicial.
    const ownerAta = (
      await getOrCreateAssociatedTokenAccount(
        provider.connection,
        ownerKp,
        mint,
        ownerKp.publicKey
      )
    ).address;
    await mintTo(
      provider.connection,
      ownerKp,
      mint,
      ownerAta,
      ownerKp,
      3_000_000_000
    );
    await mintTo(
      provider.connection,
      ownerKp,
      mint,
      userTokenAccount,
      ownerKp,
      2_000_000_000
    );

    await (poolProgram.methods as any)
      .transferTokensToPool(mint, new anchor.BN(1_500_000_000))
      .accounts({
        sender: ownerKp.publicKey,
        poolState: poolStatePda,
        tokenMint: mint,
        tokenProgram: TOKEN_PROGRAM_ID,
        senderTokenAccount: ownerAta,
        poolTokenAccount,
        systemProgram: SystemProgram.programId,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([ownerKp])
      .rpc();

    // Permitir a BNPL retirar del pool.
    await (poolProgram.methods as any)
      .addAllowedBuyer(bnplStatePda)
      .accounts({
        admin: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        poolState: poolStatePda,
        allowedBuyer: allowedBuyerPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([adminKp])
      .rpc();

    // PDAs para alta de customer y préstamo.
    bnplCustomerConfigPda = PublicKey.findProgramAddressSync(
      [CUSTOMER_CONFIG_SEED, customerWallet.toBuffer()],
      bnplProgramId
    )[0];
    customerAllowedMintPda = PublicKey.findProgramAddressSync(
      [CUSTOMER_ALLOWED_MINT_SEED, customerWallet.toBuffer(), mint.toBuffer()],
      bnplProgramId
    )[0];
    bnplCustomerRelationPda = PublicKey.findProgramAddressSync(
      [
        BNPL_CUSTOMER_RELATION_SEED,
        bnplStatePda.toBuffer(),
        customerWallet.toBuffer(),
      ],
      limitsProgramId
    )[0];
    limitsCustomerConfigPda = PublicKey.findProgramAddressSync(
      [CUSTOMER_CONFIG_SEED, customerWallet.toBuffer()],
      limitsProgramId
    )[0];
    limitsUserCustomerConfigPda = PublicKey.findProgramAddressSync(
      [
        USER_CUSTOMER_CONFIG_SEED,
        customerWallet.toBuffer(),
        userKp.publicKey.toBuffer(),
      ],
      limitsProgramId
    )[0];
    loanPda = PublicKey.findProgramAddressSync(
      [
        LOAN_SEED,
        customerWallet.toBuffer(),
        userKp.publicKey.toBuffer(),
        (() => {
          const b = Buffer.alloc(8);
          b.writeBigUInt64LE(itemIdBig);
          return b;
        })(),
      ],
      bnplProgramId
    )[0];

    // Alta customer integral (incluye relación en limits, fee y first mint permitido).
    const relInfo = await provider.connection.getAccountInfo(
      bnplCustomerRelationPda
    );
    const addNewCustomerMethod = pickMethod(bnplProgram, ["addNewCustomer"]);
    supportsAddNewCustomer = !!addNewCustomerMethod;
    if (!relInfo && supportsAddNewCustomer) {
      await addNewCustomerMethod(
        customerWallet,
        mint,
        150, // fee 15%
        new anchor.BN(20),
        new anchor.BN(6)
      )
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          limitsProgram: limitsProgramId,
          bnplCustomerRelation: bnplCustomerRelationPda,
          limitsCustomerConfig: limitsCustomerConfigPda,
          customerConfig: bnplCustomerConfigPda,
          firstMintAccount: mint,
          customerAllowedMint: customerAllowedMintPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    } else if (!supportsAddNewCustomer) {
      // Compatibilidad con IDL legacy sin add_new_customer.
      const setFeeMethod = pickMethod(bnplProgram, ["setCustomerFee"]);
      if (setFeeMethod) {
        await setFeeMethod(customerWallet, 150)
          .accounts({
            authority: ownerKp.publicKey,
            mersoMasterProgram: masterProgramId,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
            bnplState: bnplStatePda,
            customerConfig: bnplCustomerConfigPda,
            systemProgram: SystemProgram.programId,
          })
          .signers([ownerKp])
          .rpc();
      }

      const addMintMethod = pickMethod(bnplProgram, [
        "addCustomerAllowedMint",
        "addAllowedItemMint",
      ]);
      usesLegacyAllowedItemMint =
        typeof (bnplProgram.methods as any).addAllowedItemMint === "function" &&
        typeof (bnplProgram.methods as any).addCustomerAllowedMint !==
          "function";
      if (addMintMethod) {
        if (usesLegacyAllowedItemMint) {
          try {
            await addMintMethod(mint)
              .accounts({
                authority: ownerKp.publicKey,
                mersoMasterProgram: masterProgramId,
                masterState: masterStatePda,
                rolesState: rolesStatePda,
                bnplState: bnplStatePda,
                allowedItemMint: customerAllowedMintPda,
                systemProgram: SystemProgram.programId,
              })
              .signers([ownerKp])
              .rpc();
          } catch (e) {
            if (txFailedWith(e, [/InstructionFallbackNotFound/i])) {
              supportsAllowedMintInstruction = false;
            } else {
              throw e;
            }
          }
        } else {
          await addMintMethod(customerWallet, mint)
            .accounts({
              authority: ownerKp.publicKey,
              mersoMasterProgram: masterProgramId,
              masterState: masterStatePda,
              rolesState: rolesStatePda,
              bnplState: bnplStatePda,
              registeredCustomer: bnplCustomerConfigPda,
              mintAccount: mint,
              mint,
              customerAllowedMint: customerAllowedMintPda,
              allowedItemMint: customerAllowedMintPda,
              systemProgram: SystemProgram.programId,
            })
            .signers([ownerKp])
            .rpc();
        }
      }
    }
  });

  it("initialize: bnpl_state existe y contiene programs esperados", async () => {
    const st = await (bnplProgram.account as any).bnplState.fetch(bnplStatePda);
    expect(st.authority.toString()).to.not.equal(PublicKey.default.toString());
    expect(st.limitsProgram.toString()).to.equal(limitsProgramId.toString());
    expect(st.poolProgram.toString()).to.equal(poolProgramId.toString());
  });

  it("set_pause: unauthorized falla", async () => {
    let failed = false;
    try {
      await (bnplProgram.methods as any)
        .setPause(true)
        .accounts({
          authority: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("set_pause: owner pausa y reanuda", async () => {
    await (bnplProgram.methods as any)
      .setPause(true)
      .accounts({
        authority: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        bnplState: bnplStatePda,
      })
      .signers([ownerKp])
      .rpc();
    let st = await (bnplProgram.account as any).bnplState.fetch(bnplStatePda);
    expect(st.isStopped).to.equal(true);

    await (bnplProgram.methods as any)
      .setPause(false)
      .accounts({
        authority: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        bnplState: bnplStatePda,
      })
      .signers([ownerKp])
      .rpc();
    st = await (bnplProgram.account as any).bnplState.fetch(bnplStatePda);
    expect(st.isStopped).to.equal(false);
  });

  it("set_customer_fee: fee inválido falla", async () => {
    let failed = false;
    try {
      await (bnplProgram.methods as any)
        .setCustomerFee(customerWallet, 0)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          customerConfig: bnplCustomerConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/InvalidCustomerFee/i]);
    }
    expect(failed).to.be.true;
  });

  it("add/remove_customer_allowed_mint: unauthorized falla y owner puede ciclo", async () => {
    if (!supportsAllowedMintInstruction) return;
    const addMintMethod = pickMethod(bnplProgram, [
      "addCustomerAllowedMint",
      "addAllowedItemMint",
    ]);
    const removeMintMethod = pickMethod(bnplProgram, [
      "removeCustomerAllowedMint",
      "removeAllowedItemMint",
    ]);
    if (!addMintMethod || !removeMintMethod) return;

    const extraMint = await createMint(
      provider.connection,
      ownerKp,
      ownerKp.publicKey,
      null,
      6
    );
    const extraAllowed = PublicKey.findProgramAddressSync(
      [
        CUSTOMER_ALLOWED_MINT_SEED,
        customerWallet.toBuffer(),
        extraMint.toBuffer(),
      ],
      bnplProgramId
    )[0];

    let failed = false;
    try {
      if (usesLegacyAllowedItemMint) {
        await addMintMethod(extraMint)
          .accounts({
            authority: unauthorizedKp.publicKey,
            mersoMasterProgram: masterProgramId,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
            bnplState: bnplStatePda,
            allowedItemMint: extraAllowed,
            systemProgram: SystemProgram.programId,
          })
          .signers([unauthorizedKp])
          .rpc();
      } else {
        await addMintMethod(customerWallet, extraMint)
          .accounts({
            authority: unauthorizedKp.publicKey,
            mersoMasterProgram: masterProgramId,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
            bnplState: bnplStatePda,
            registeredCustomer: bnplCustomerConfigPda,
            mintAccount: extraMint,
            mint: extraMint,
            customerAllowedMint: extraAllowed,
            allowedItemMint: extraAllowed,
            systemProgram: SystemProgram.programId,
          })
          .signers([unauthorizedKp])
          .rpc();
      }
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;

    if (usesLegacyAllowedItemMint) {
      await addMintMethod(extraMint)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          allowedItemMint: extraAllowed,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    } else {
      await addMintMethod(customerWallet, extraMint)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          registeredCustomer: bnplCustomerConfigPda,
          mintAccount: extraMint,
          mint: extraMint,
          customerAllowedMint: extraAllowed,
          allowedItemMint: extraAllowed,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    }

    if (usesLegacyAllowedItemMint) {
      await removeMintMethod(extraMint)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          allowedItemMint: extraAllowed,
        })
        .signers([ownerKp])
        .rpc();
    } else {
      await removeMintMethod(customerWallet, extraMint)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          registeredCustomer: bnplCustomerConfigPda,
          customerAllowedMint: extraAllowed,
          allowedItemMint: extraAllowed,
        })
        .signers([ownerKp])
        .rpc();
    }
  });

  it("open_bnpl_purchase: user mismatch falla", async () => {
    if (!supportsAddNewCustomer || !supportsAllowedMintInstruction) return;
    const badNonce = new anchor.BN(Date.now() + 10);
    const digest = authorizationMessageDigestRwa(
      customerWallet,
      BigInt(itemId.toString()),
      mint,
      BigInt(itemPrice.toString()),
      userKp.publicKey,
      BigInt(badNonce.toString())
    );
    usedDigestPda = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    )[0];
    const sig = signAuthorizationDigestRwa(executorKp, digest);

    await (authProgram.methods as any)
      .verifyAuthorization(
        customerWallet,
        itemId,
        mint,
        itemPrice,
        userKp.publicKey,
        badNonce,
        Array.from(sig)
      )
      .accounts({
        payer: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        authoritySigner: executorKp.publicKey,
        rolesState: rolesStatePda,
        usedDigest: usedDigestPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([ownerKp])
      .rpc();

    // La PDA del préstamo usa `user_address` de los args; debe coincidir con el pubkey
    // pasado en openBnplPurchase para no fallar antes por seeds (y poder comprobar UserMismatch).
    const loanPdaForMismatchArg = PublicKey.findProgramAddressSync(
      [
        LOAN_SEED,
        customerWallet.toBuffer(),
        ownerKp.publicKey.toBuffer(),
        (() => {
          const b = Buffer.alloc(8);
          b.writeBigUInt64LE(itemIdBig);
          return b;
        })(),
      ],
      bnplProgramId
    )[0];
    const limitsUserCustomerConfigForMismatchArg =
      PublicKey.findProgramAddressSync(
        [
          USER_CUSTOMER_CONFIG_SEED,
          customerWallet.toBuffer(),
          ownerKp.publicKey.toBuffer(),
        ],
        limitsProgramId
      )[0];

    await (limitsProgram.methods as any)
      .ensureUserCustomerConfig(customerWallet, ownerKp.publicKey)
      .accounts({
        feePayer: ownerKp.publicKey,
        userSigner: ownerKp.publicKey,
        userCustomerConfig: limitsUserCustomerConfigForMismatchArg,
        systemProgram: SystemProgram.programId,
      })
      .signers([ownerKp])
      .rpc();

    let failed = false;
    try {
      await (bnplProgram.methods as any)
        .openBnplPurchase(
          customerWallet,
          itemId,
          mint,
          itemPrice,
          ownerKp.publicKey, // mismatch intencional (signer user ≠ user_address)
          badNonce
        )
        .accounts({
          user: userKp.publicKey,
          feePayer: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          customerAllowedMint: customerAllowedMintPda,
          bnplCustomerConfig: bnplCustomerConfigPda,
          itemMint: mint,
          loan: loanPdaForMismatchArg,
          usedDigest: usedDigestPda,
          limitsProgram: limitsProgramId,
          bnplCustomerRelation: bnplCustomerRelationPda,
          customerConfig: limitsCustomerConfigPda,
          userCustomerConfig: limitsUserCustomerConfigForMismatchArg,
          systemProgram: SystemProgram.programId,
        })
        .signers([userKp, ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/UserMismatch/i]);
    }
    expect(failed).to.be.true;
  });

  it("flujo compra: verify + open + deposit_withdraw + forward", async () => {
    if (!supportsAddNewCustomer || !supportsAllowedMintInstruction) return;
    const digest = authorizationMessageDigestRwa(
      customerWallet,
      BigInt(itemId.toString()),
      mint,
      BigInt(itemPrice.toString()),
      userKp.publicKey,
      BigInt(nonce.toString())
    );
    usedDigestPda = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    )[0];
    const sig = signAuthorizationDigestRwa(executorKp, digest);

    await (authProgram.methods as any)
      .verifyAuthorization(
        customerWallet,
        itemId,
        mint,
        itemPrice,
        userKp.publicKey,
        nonce,
        Array.from(sig)
      )
      .accounts({
        payer: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        authoritySigner: executorKp.publicKey,
        rolesState: rolesStatePda,
        usedDigest: usedDigestPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([ownerKp])
      .rpc();

    await (limitsProgram.methods as any)
      .ensureUserCustomerConfig(customerWallet, userKp.publicKey)
      .accounts({
        feePayer: ownerKp.publicKey,
        userSigner: userKp.publicKey,
        userCustomerConfig: limitsUserCustomerConfigPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([ownerKp, userKp])
      .rpc();

    await (bnplProgram.methods as any)
      .openBnplPurchase(
        customerWallet,
        itemId,
        mint,
        itemPrice,
        userKp.publicKey,
        nonce
      )
      .accounts({
        user: userKp.publicKey,
        feePayer: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        bnplState: bnplStatePda,
        customerAllowedMint: customerAllowedMintPda,
        bnplCustomerConfig: bnplCustomerConfigPda,
        itemMint: mint,
        loan: loanPda,
        usedDigest: usedDigestPda,
        limitsProgram: limitsProgramId,
        bnplCustomerRelation: bnplCustomerRelationPda,
        customerConfig: limitsCustomerConfigPda,
        userCustomerConfig: limitsUserCustomerConfigPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([userKp, ownerKp])
      .rpc();

    await (bnplProgram.methods as any)
      .depositAndWithdrawPoolForBnpl(customerWallet, itemId)
      .accounts({
        bnpl: {
          user: userKp.publicKey,
          feePayer: ownerKp.publicKey,
          loan: loanPda,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          customerConfig: bnplCustomerConfigPda,
        },
        pool: {
          feePayer: ownerKp.publicKey,
          bnplState: bnplStatePda,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          allowedBuyer: allowedBuyerPda,
          tokenMint: mint,
          tokenProgram: TOKEN_PROGRAM_ID,
          userTokenAccount,
          poolTokenAccount,
          bnplTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        },
      })
      .signers([userKp, ownerKp])
      .rpc();

    await (bnplProgram.methods as any)
      .forwardBnplPoolPayoutToMerchant(customerWallet, itemId)
      .accounts({
        user: userKp.publicKey,
        feePayer: ownerKp.publicKey,
        loan: loanPda,
        customer: customerWallet,
        bnplState: bnplStatePda,
        customerConfig: bnplCustomerConfigPda,
        delegate: bnplStatePda,
        tokenMint: mint,
        tokenProgram: TOKEN_PROGRAM_ID,
        bnplTokenAccount,
        userTokenAccount,
        customerTokenAccount,
        systemProgram: SystemProgram.programId,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([userKp, ownerKp])
      .rpc();

    const loan = await (bnplProgram.account as any).bnplLoan.fetch(loanPda);
    expect(loan.poolLegComplete).to.equal(true);
    const userTa = await getAccount(provider.connection, userTokenAccount);
    expect(userTa.delegate?.toString()).to.equal(bnplStatePda.toString());
  });

  it("pay_rwa_portion: too soon falla tras abrir préstamo", async () => {
    if (!supportsAddNewCustomer || !supportsAllowedMintInstruction) return;
    let failed = false;
    try {
      await (bnplProgram.methods as any)
        .payRwaPortion(customerWallet, itemId, mint)
        .accounts({
          user: userKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          loan: loanPda,
          customerAllowedMint: customerAllowedMintPda,
          limitsProgram: limitsProgramId,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          bnplCustomerRelation: bnplCustomerRelationPda,
          userCustomerConfig: limitsUserCustomerConfigPda,
          tokenMint: mint,
          tokenProgram: TOKEN_PROGRAM_ID,
          userTokenAccount,
          poolTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([userKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/InstallmentTooSoon/i]);
    }
    expect(failed).to.be.true;
  });

  it("pay_rwa_portion_automatic: fee_payer no executor falla", async () => {
    if (!supportsAddNewCustomer || !supportsAllowedMintInstruction) return;
    let failed = false;
    try {
      await (bnplProgram.methods as any)
        .payRwaPortionAutomatic(customerWallet, userKp.publicKey, itemId, mint)
        .accounts({
          feePayer: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          loan: loanPda,
          customerAllowedMint: customerAllowedMintPda,
          limitsProgram: limitsProgramId,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          bnplCustomerRelation: bnplCustomerRelationPda,
          userCustomerConfig: limitsUserCustomerConfigPda,
          tokenMint: mint,
          tokenProgram: TOKEN_PROGRAM_ID,
          userTokenAccount,
          poolTokenAccount,
          delegate: bnplStatePda,
          systemProgram: SystemProgram.programId,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i, /executor/i]);
    }
    expect(failed).to.be.true;
  });

  it("add_unpayment_rwa: fee_payer no executor falla", async () => {
    if (!supportsAddNewCustomer || !supportsAllowedMintInstruction) return;
    let failed = false;
    try {
      await (bnplProgram.methods as any)
        .addUnpaymentRwa(customerWallet, userKp.publicKey, itemId)
        .accounts({
          feePayer: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplState: bnplStatePda,
          loan: loanPda,
          limitsProgram: limitsProgramId,
          bnplCustomerRelation: bnplCustomerRelationPda,
          userCustomerConfig: limitsUserCustomerConfigPda,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i, /executor/i]);
    }
    expect(failed).to.be.true;
  });
});

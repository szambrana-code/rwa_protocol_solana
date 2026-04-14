// @ts-nocheck
/**
 * Tests merso_upfront_rwa — cobertura instrucciones y errores principales:
 * initialize / estado upfront, add-modify customer, set_pause, getters,
 * buy_item_from (con verify_authorization), SPL / digest / roles / pausas.
 *
 * Requisitos: .env con MERSO_MASTER_RWA_PROGRAM_ID, MERSO_AUTHORIZATION_RWA_PROGRAM_ID,
 * MERSO_UPFRONT_RWA_PROGRAM_ID, MERSO_POOL_RWA_PROGRAM_ID; master + upfront + pool inicializados (deploy scripts); localnet con SOL.
 *
 *   npm run test:merso-upfront-rwa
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
import { defaultRwaRolesDir } from "../../scripts/test/utils/rwa-roles-paths";
import {
  authorizationMessageDigestRwa,
  signAuthorizationDigestRwa,
} from "../../scripts/test/utils/rwa-authorization-message";
import {
  getMersoAuthorizationRwaProgram,
  getMersoMasterRwaProgram,
  getMersoPoolRwaProgram,
  getMersoUpfrontRwaProgram,
} from "../../scripts/test/utils/program";
import { fundKeypairForTests } from "./utils/fund-keypair-for-tests";

const { PublicKey, Keypair, SystemProgram } = anchor.web3;

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const UPFRONT_STATE_SEED = Buffer.from("upfront_state");
const UPFRONT_CUSTOMER_SEED = Buffer.from("upfront_customer");
const POOL_STATE_SEED = Buffer.from("pool_state");
const USED_DIGEST_SEED = Buffer.from("used_digest");

const ZERO_PUBKEY = new PublicKey(Buffer.alloc(32));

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
  const rd = defaultRwaRolesDir();
  const ownerPath = process.env.RWA_OWNER_WALLET ?? path.join(rd, "owner.json");
  const adminPath = process.env.RWA_ADMIN_WALLET ?? path.join(rd, "admin.json");
  const executorPath =
    process.env.RWA_EXECUTOR_WALLET ?? path.join(rd, "executor.json");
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

function customerPda(customerWallet: PublicKey, upfrontProgramId: PublicKey) {
  return PublicKey.findProgramAddressSync(
    [UPFRONT_CUSTOMER_SEED, customerWallet.toBuffer()],
    upfrontProgramId
  )[0];
}

describe("merso_upfront_rwa", () => {
  loadEnvFileOptional();
  ensureAnchorEnvDefaults();
  anchor.setProvider(anchor.AnchorProvider.env());

  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const upfrontProgram = getMersoUpfrontRwaProgram(provider);
  const masterProgram = getMersoMasterRwaProgram(provider);
  const authProgram = getMersoAuthorizationRwaProgram(provider);
  const poolProgram = getMersoPoolRwaProgram(provider);

  const {
    owner: ownerKp,
    admin: adminKp,
    executor: executorKp,
  } = loadRoleKeypairs();
  const unauthorizedKp = Keypair.generate();
  const userKp = Keypair.generate();

  const upfrontProgramId = upfrontProgram.programId as PublicKey;
  const masterProgramId = masterProgram.programId as PublicKey;
  const authProgramId = authProgram.programId as PublicKey;
  const poolProgramId = poolProgram.programId as PublicKey;

  const [masterStatePda] = PublicKey.findProgramAddressSync(
    [MASTER_SEED],
    masterProgramId
  );
  const [rolesStatePda] = PublicKey.findProgramAddressSync(
    [ROLES_STATE_SEED],
    masterProgramId
  );
  const [upfrontStatePda] = PublicKey.findProgramAddressSync(
    [UPFRONT_STATE_SEED],
    upfrontProgramId
  );
  const [poolStatePda] = PublicKey.findProgramAddressSync(
    [POOL_STATE_SEED],
    poolProgramId
  );

  /** Cliente principal de flujos felices / buy (registrado en before). */
  const customerWallet = Keypair.generate().publicKey;
  const customerPdaMain = customerPda(customerWallet, upfrontProgramId);

  /** Cliente solo para probar duplicado de alta. */
  const dupCustomerWallet = Keypair.generate().publicKey;
  const dupCustomerPda = customerPda(dupCustomerWallet, upfrontProgramId);

  /** Cliente fee mínimo / máximo (límites 10 y 1000). */
  const customerMinFee = Keypair.generate().publicKey;
  const customerMaxFee = Keypair.generate().publicKey;
  const pdaMinFee = customerPda(customerMinFee, upfrontProgramId);
  const pdaMaxFee = customerPda(customerMaxFee, upfrontProgramId);

  let mint: PublicKey;
  let userTokenAccount: PublicKey;
  let poolTokenAccount: PublicKey;
  let payoutTokenAccount: PublicKey;
  /** ATA del usuario en mint distinto (buy_item_from mint mismatch). */
  let wrongMint: PublicKey;
  let wrongMintUserAta: PublicKey;

  let buyItemId = 42;
  let buyNonce = BigInt(Date.now());

  async function fund(kp: anchor.web3.Keypair, minSol = 3) {
    await fundKeypairForTests(
      provider.connection,
      (provider.wallet as anchor.Wallet).payer as Keypair,
      kp,
      minSol
    );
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

  /** Aislar tests: `assert_master_active` usa `MersoError::ProtocolPaused` (common), no `UpfrontError::ProtocolStopped`. */
  async function ensureUpfrontUnpaused() {
    const st = await (upfrontProgram.account as any).upfrontState.fetch(
      upfrontStatePda
    );
    if (!st.isStopped) return;
    await (upfrontProgram.methods as any)
      .setPause(false)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
      })
      .signers([adminKp])
      .rpc();
  }

  async function ensureExecutorInRoles() {
    let roles;
    try {
      roles = await (masterProgram.account as any).rolesState.fetch(
        rolesStatePda
      );
    } catch {
      return;
    }
    const executors: string[] = (roles.executors ?? []).map((x: PublicKey) =>
      new PublicKey(x).toBase58()
    );
    if (executors.includes(executorKp.publicKey.toBase58())) return;
    await (masterProgram.methods as any)
      .grantRole({ executor: {} }, executorKp.publicKey)
      .accounts({
        signer: ownerKp.publicKey,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
      })
      .signers([ownerKp])
      .rpc();
  }

  async function addCustomerIfMissing(
    cw: PublicKey,
    pda: PublicKey,
    fee: number
  ) {
    const acc = await provider.connection.getAccountInfo(pda);
    if (acc) return;
    await (upfrontProgram.methods as any)
      .addNewCustomer(cw, fee)
      .accounts({
        authority: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
        customer: pda,
        systemProgram: SystemProgram.programId,
      })
      .signers([ownerKp])
      .rpc();
  }

  function nextBuyParams() {
    buyItemId += 1;
    buyNonce = BigInt(Date.now() + Math.floor(Math.random() * 10000));
    return {
      itemId: buyItemId,
      nonce: buyNonce,
    };
  }

  async function verifyAuthorizationForBuy(
    cw: PublicKey,
    itemId: number,
    itemPrice: anchor.BN,
    userAddress: PublicKey,
    nonce: bigint
  ) {
    const digest = authorizationMessageDigestRwa(
      cw,
      BigInt(itemId),
      mint,
      BigInt(itemPrice.toString()),
      userAddress,
      nonce
    );
    const usedDigestPda = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    )[0];
    const sig = signAuthorizationDigestRwa(executorKp, digest);
    await (authProgram.methods as any)
      .verifyAuthorization(
        cw,
        new anchor.BN(itemId),
        mint,
        itemPrice,
        userAddress,
        new anchor.BN(nonce.toString()),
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
    return usedDigestPda;
  }

  before(async () => {
    const providerPayer = (provider.wallet as anchor.Wallet).payer as Keypair;
    await Promise.all([
      fund(providerPayer),
      fund(ownerKp),
      fund(adminKp),
      fund(executorKp),
      fund(unauthorizedKp),
      fund(userKp),
    ]);

    const masterAcc = await provider.connection.getAccountInfo(masterStatePda);
    if (!masterAcc) {
      throw new Error(
        "Faltan master_state/roles_state. Ejecuta primero: yarn deploy:master-rwa"
      );
    }

    await ensureMasterActive();
    await ensureExecutorInRoles();

    const upAcc = await provider.connection.getAccountInfo(upfrontStatePda);
    if (!upAcc) {
      await (upfrontProgram.methods as any)
        .initialize(ownerKp.publicKey)
        .accounts({
          authority: ownerKp.publicKey,
          upfrontState: upfrontStatePda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    }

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

    wrongMint = await createMint(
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

    wrongMintUserAta = (
      await getOrCreateAssociatedTokenAccount(
        provider.connection,
        ownerKp,
        wrongMint,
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
    await getOrCreateAssociatedTokenAccount(
      provider.connection,
      ownerKp,
      mint,
      poolStatePda,
      true
    );

    payoutTokenAccount = getAssociatedTokenAddressSync(
      mint,
      customerWallet,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    await getOrCreateAssociatedTokenAccount(
      provider.connection,
      ownerKp,
      mint,
      customerWallet
    );

    await mintTo(
      provider.connection,
      ownerKp,
      mint,
      userTokenAccount,
      ownerKp,
      50_000_000
    );
    await mintTo(
      provider.connection,
      ownerKp,
      wrongMint,
      wrongMintUserAta,
      ownerKp,
      1_000_000
    );

    await addCustomerIfMissing(customerWallet, customerPdaMain, 150);
    await addCustomerIfMissing(customerMinFee, pdaMinFee, 10);
    await addCustomerIfMissing(customerMaxFee, pdaMaxFee, 1000);
  });

  afterEach(async () => {
    await ensureMasterActive();
    await ensureUpfrontUnpaused();
  });

  it("upfront_state: merso_treasury e is_stopped iniciales", async () => {
    const st = await (upfrontProgram.account as any).upfrontState.fetch(
      upfrontStatePda
    );
    expect(st.mersoTreasury.toBase58()).to.equal(ownerKp.publicKey.toBase58());
    expect(st.isStopped).to.equal(false);
  });

  it("add_new_customer: fee < 10 → InvalidCustomerFee", async () => {
    const kw = Keypair.generate().publicKey;
    const pda = customerPda(kw, upfrontProgramId);
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .addNewCustomer(kw, 9)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: pda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/InvalidCustomerFee/i]);
    }
    expect(failed).to.be.true;
  });

  it("add_new_customer: fee > 1000 → InvalidCustomerFee", async () => {
    const kw = Keypair.generate().publicKey;
    const pda = customerPda(kw, upfrontProgramId);
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .addNewCustomer(kw, 1001)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: pda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/InvalidCustomerFee/i]);
    }
    expect(failed).to.be.true;
  });

  it("add_new_customer: customer Pubkey(0) → ZeroAddress", async () => {
    const pda = customerPda(ZERO_PUBKEY, upfrontProgramId);
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .addNewCustomer(ZERO_PUBKEY, 100)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: pda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/ZeroAddress/i]);
    }
    expect(failed).to.be.true;
  });

  it("add_new_customer: sin rol → Unauthorized", async () => {
    const kw = Keypair.generate().publicKey;
    const pda = customerPda(kw, upfrontProgramId);
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .addNewCustomer(kw, 100)
        .accounts({
          authority: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: pda,
          systemProgram: SystemProgram.programId,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("add_new_customer: segundo init mismo cliente falla (cuenta ya en uso)", async () => {
    await addCustomerIfMissing(dupCustomerWallet, dupCustomerPda, 200);
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .addNewCustomer(dupCustomerWallet, 250)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: dupCustomerPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [
        /already in use/i,
        /0x0/i,
        /custom program error/i,
        /Allocate/i,
      ]);
    }
    expect(failed).to.be.true;
  });

  it("add_new_customer: upfront pausado → TemporaryStopped", async () => {
    await (upfrontProgram.methods as any)
      .setPause(true)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
      })
      .signers([adminKp])
      .rpc();

    const kw = Keypair.generate().publicKey;
    const pda = customerPda(kw, upfrontProgramId);
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .addNewCustomer(kw, 100)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: pda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/TemporaryStopped/i]);
    }
    expect(failed).to.be.true;

    await (upfrontProgram.methods as any)
      .setPause(false)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
      })
      .signers([adminKp])
      .rpc();
  });

  it("add_new_customer: master pausado → ProtocolStopped", async () => {
    await (masterProgram.methods as any)
      .pauseProtocol(true)
      .accounts({
        signer: ownerKp.publicKey,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
      })
      .signers([ownerKp])
      .rpc();

    const kw = Keypair.generate().publicKey;
    const pda = customerPda(kw, upfrontProgramId);
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .addNewCustomer(kw, 100)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: pda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/ProtocolPaused/i, /Protocol is paused/i]);
    }
    expect(failed).to.be.true;

    await (masterProgram.methods as any)
      .pauseProtocol(false)
      .accounts({
        signer: ownerKp.publicKey,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
      })
      .signers([ownerKp])
      .rpc();
  });

  it("modify_customer_fee: admin actualiza fee y límites 10/1000", async () => {
    await (upfrontProgram.methods as any)
      .modifyCustomerFee(customerWallet, 500)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
        customer: customerPdaMain,
      })
      .signers([adminKp])
      .rpc();
    let c = await (upfrontProgram.account as any).upfrontCustomer.fetch(
      customerPdaMain
    );
    expect(c.feeBps1000).to.equal(500);

    await (upfrontProgram.methods as any)
      .modifyCustomerFee(customerWallet, 150)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
        customer: customerPdaMain,
      })
      .signers([adminKp])
      .rpc();
    c = await (upfrontProgram.account as any).upfrontCustomer.fetch(
      customerPdaMain
    );
    expect(c.feeBps1000).to.equal(150);
  });

  it("modify_customer_fee: fee inválido → InvalidCustomerFee", async () => {
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .modifyCustomerFee(customerWallet, 9)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/InvalidCustomerFee/i]);
    }
    expect(failed).to.be.true;
  });

  it("modify_customer_fee: no autorizado → Unauthorized", async () => {
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .modifyCustomerFee(customerWallet, 100)
        .accounts({
          authority: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("modify_customer_payout_wallet: owner cambia payout", async () => {
    const newPayout = Keypair.generate().publicKey;
    await getOrCreateAssociatedTokenAccount(
      provider.connection,
      ownerKp,
      mint,
      newPayout
    );
    await (upfrontProgram.methods as any)
      .modifyCustomerPayoutWallet(customerWallet, newPayout)
      .accounts({
        authority: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
        customer: customerPdaMain,
      })
      .signers([ownerKp])
      .rpc();
    const c = await (upfrontProgram.account as any).upfrontCustomer.fetch(
      customerPdaMain
    );
    expect(c.payoutWallet.toBase58()).to.equal(newPayout.toBase58());

    await (upfrontProgram.methods as any)
      .modifyCustomerPayoutWallet(customerWallet, customerWallet)
      .accounts({
        authority: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
        customer: customerPdaMain,
      })
      .signers([ownerKp])
      .rpc();
  });

  it("modify_customer_payout_wallet: wallet cero → InvalidWallet", async () => {
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .modifyCustomerPayoutWallet(customerWallet, ZERO_PUBKEY)
        .accounts({
          authority: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/InvalidWallet/i]);
    }
    expect(failed).to.be.true;
  });

  it("set_pause: admin pausa y reanuda", async () => {
    await (upfrontProgram.methods as any)
      .setPause(true)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
      })
      .signers([adminKp])
      .rpc();
    let st = await (upfrontProgram.account as any).upfrontState.fetch(
      upfrontStatePda
    );
    expect(st.isStopped).to.equal(true);

    await (upfrontProgram.methods as any)
      .setPause(false)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
      })
      .signers([adminKp])
      .rpc();
    st = await (upfrontProgram.account as any).upfrontState.fetch(
      upfrontStatePda
    );
    expect(st.isStopped).to.equal(false);
  });

  it("set_pause: sin rol → Unauthorized", async () => {
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .setPause(true)
        .accounts({
          authority: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("set_pause: con master protocolo pausado sigue funcionando", async () => {
    await (masterProgram.methods as any)
      .pauseProtocol(true)
      .accounts({
        signer: ownerKp.publicKey,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
      })
      .signers([ownerKp])
      .rpc();

    await (upfrontProgram.methods as any)
      .setPause(true)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
      })
      .signers([adminKp])
      .rpc();
    let st = await (upfrontProgram.account as any).upfrontState.fetch(
      upfrontStatePda
    );
    expect(st.isStopped).to.equal(true);

    await (upfrontProgram.methods as any)
      .setPause(false)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
      })
      .signers([adminKp])
      .rpc();

    await (masterProgram.methods as any)
      .pauseProtocol(false)
      .accounts({
        signer: ownerKp.publicKey,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
      })
      .signers([ownerKp])
      .rpc();
  });

  it("getters: get_customer_fee / get_customer_payout_wallet / get_merso_treasury / get_authorization_program", async () => {
    await (upfrontProgram.methods as any)
      .getCustomerFee(customerWallet)
      .accounts({ customer: customerPdaMain })
      .rpc();

    await (upfrontProgram.methods as any)
      .getCustomerPayoutWallet(customerWallet)
      .accounts({ customer: customerPdaMain })
      .rpc();

    await (upfrontProgram.methods as any)
      .getMersoTreasury()
      .accounts({ upfrontState: upfrontStatePda })
      .rpc();

    await (upfrontProgram.methods as any).getAuthorizationProgram().rpc();
  });

  it("buy_item_from: reparto fee correcto hacia vault pool y payout", async () => {
    const itemPrice = new anchor.BN(10_000_000);
    const { itemId, nonce } = nextBuyParams();
    const usedDigestPda = await verifyAuthorizationForBuy(
      customerWallet,
      itemId,
      itemPrice,
      userKp.publicKey,
      nonce
    );

    const feeBps = (
      await (upfrontProgram.account as any).upfrontCustomer.fetch(
        customerPdaMain
      )
    ).feeBps1000;
    const expectedMerso =
      (BigInt(itemPrice.toString()) * BigInt(feeBps)) / 1000n;
    const expectedCustomer = BigInt(itemPrice.toString()) - expectedMerso;

    const beforeUser = BigInt(
      (
        await getAccount(provider.connection, userTokenAccount)
      ).amount.toString()
    );
    const beforePoolFee = BigInt(
      (
        await getAccount(provider.connection, poolTokenAccount)
      ).amount.toString()
    );
    const beforePayout = BigInt(
      (
        await getAccount(provider.connection, payoutTokenAccount)
      ).amount.toString()
    );

    await (upfrontProgram.methods as any)
      .buyItemFrom(
        customerWallet,
        new anchor.BN(itemId),
        itemPrice,
        userKp.publicKey,
        mint,
        new anchor.BN(nonce.toString())
      )
      .accounts({
        user: userKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
        customer: customerPdaMain,
        itemMint: mint,
        usedDigest: usedDigestPda,
        userTokenAccount,
        customerTokenAccount: payoutTokenAccount,
        poolProgram: poolProgramId,
        poolState: poolStatePda,
        poolTokenAccount,
        systemProgram: SystemProgram.programId,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([userKp])
      .rpc();

    const afterUser = BigInt(
      (
        await getAccount(provider.connection, userTokenAccount)
      ).amount.toString()
    );
    const afterPoolFee = BigInt(
      (
        await getAccount(provider.connection, poolTokenAccount)
      ).amount.toString()
    );
    const afterPayout = BigInt(
      (
        await getAccount(provider.connection, payoutTokenAccount)
      ).amount.toString()
    );

    expect(beforeUser - afterUser).to.equal(BigInt(itemPrice.toString()));
    expect(afterPoolFee - beforePoolFee).to.equal(expectedMerso);
    expect(afterPayout - beforePayout).to.equal(expectedCustomer);
  });

  it("buy_item_from: UserMismatch si signer ≠ user_address", async () => {
    const itemPrice = new anchor.BN(1_000_000);
    const { itemId, nonce } = nextBuyParams();
    const usedDigestPda = await verifyAuthorizationForBuy(
      customerWallet,
      itemId,
      itemPrice,
      userKp.publicKey,
      nonce
    );

    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .buyItemFrom(
          customerWallet,
          new anchor.BN(itemId),
          itemPrice,
          userKp.publicKey,
          mint,
          new anchor.BN(nonce.toString())
        )
        .accounts({
          user: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
          itemMint: mint,
          usedDigest: usedDigestPda,
          userTokenAccount: (
            await getOrCreateAssociatedTokenAccount(
              provider.connection,
              ownerKp,
              mint,
              ownerKp.publicKey
            )
          ).address,
          customerTokenAccount: payoutTokenAccount,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          poolTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/UserMismatch/i]);
    }
    expect(failed).to.be.true;
  });

  it("buy_item_from: sin verify previo → InvalidUsedDigest", async () => {
    const itemPrice = new anchor.BN(1_000_000);
    const { itemId, nonce } = nextBuyParams();
    const digest = authorizationMessageDigestRwa(
      customerWallet,
      BigInt(itemId),
      mint,
      BigInt(itemPrice.toString()),
      userKp.publicKey,
      nonce
    );
    const usedDigestPda = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    )[0];

    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .buyItemFrom(
          customerWallet,
          new anchor.BN(itemId),
          itemPrice,
          userKp.publicKey,
          mint,
          new anchor.BN(nonce.toString())
        )
        .accounts({
          user: userKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
          itemMint: mint,
          usedDigest: usedDigestPda,
          userTokenAccount,
          customerTokenAccount: payoutTokenAccount,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          poolTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([userKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/InvalidUsedDigest/i]);
    }
    expect(failed).to.be.true;
  });

  it("buy_item_from: item_price 0 → InvalidItemPrice", async () => {
    const itemPrice = new anchor.BN(0);
    const { itemId, nonce } = nextBuyParams();
    const usedDigestPda = await verifyAuthorizationForBuy(
      customerWallet,
      itemId,
      itemPrice,
      userKp.publicKey,
      nonce
    );

    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .buyItemFrom(
          customerWallet,
          new anchor.BN(itemId),
          itemPrice,
          userKp.publicKey,
          mint,
          new anchor.BN(nonce.toString())
        )
        .accounts({
          user: userKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
          itemMint: mint,
          usedDigest: usedDigestPda,
          userTokenAccount,
          customerTokenAccount: payoutTokenAccount,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          poolTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([userKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/InvalidItemPrice/i]);
    }
    expect(failed).to.be.true;
  });

  it("buy_item_from: upfront pausado → TemporaryStopped", async () => {
    const itemPrice = new anchor.BN(1_000_000);
    const { itemId, nonce } = nextBuyParams();
    const usedDigestPda = await verifyAuthorizationForBuy(
      customerWallet,
      itemId,
      itemPrice,
      userKp.publicKey,
      nonce
    );

    await (upfrontProgram.methods as any)
      .setPause(true)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
      })
      .signers([adminKp])
      .rpc();

    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .buyItemFrom(
          customerWallet,
          new anchor.BN(itemId),
          itemPrice,
          userKp.publicKey,
          mint,
          new anchor.BN(nonce.toString())
        )
        .accounts({
          user: userKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
          itemMint: mint,
          usedDigest: usedDigestPda,
          userTokenAccount,
          customerTokenAccount: payoutTokenAccount,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          poolTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([userKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/TemporaryStopped/i]);
    }
    expect(failed).to.be.true;

    await (upfrontProgram.methods as any)
      .setPause(false)
      .accounts({
        authority: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
      })
      .signers([adminKp])
      .rpc();
  });

  it("buy_item_from: master pausado → ProtocolStopped", async () => {
    const itemPrice = new anchor.BN(1_000_000);
    const { itemId, nonce } = nextBuyParams();
    const usedDigestPda = await verifyAuthorizationForBuy(
      customerWallet,
      itemId,
      itemPrice,
      userKp.publicKey,
      nonce
    );

    await (masterProgram.methods as any)
      .pauseProtocol(true)
      .accounts({
        signer: ownerKp.publicKey,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
      })
      .signers([ownerKp])
      .rpc();

    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .buyItemFrom(
          customerWallet,
          new anchor.BN(itemId),
          itemPrice,
          userKp.publicKey,
          mint,
          new anchor.BN(nonce.toString())
        )
        .accounts({
          user: userKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
          itemMint: mint,
          usedDigest: usedDigestPda,
          userTokenAccount,
          customerTokenAccount: payoutTokenAccount,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          poolTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([userKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/ProtocolPaused/i, /Protocol is paused/i]);
    }
    expect(failed).to.be.true;

    await (masterProgram.methods as any)
      .pauseProtocol(false)
      .accounts({
        signer: ownerKp.publicKey,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
      })
      .signers([ownerKp])
      .rpc();
  });

  it("buy_item_from: item_mint distinto de item_token args → InvalidMint", async () => {
    const itemPrice = new anchor.BN(1_000_000);
    const { itemId, nonce } = nextBuyParams();
    const usedDigestPda = await verifyAuthorizationForBuy(
      customerWallet,
      itemId,
      itemPrice,
      userKp.publicKey,
      nonce
    );

    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .buyItemFrom(
          customerWallet,
          new anchor.BN(itemId),
          itemPrice,
          userKp.publicKey,
          wrongMint,
          new anchor.BN(nonce.toString())
        )
        .accounts({
          user: userKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
          itemMint: mint,
          usedDigest: usedDigestPda,
          userTokenAccount,
          customerTokenAccount: payoutTokenAccount,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          poolTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([userKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/InvalidMint/i]);
    }
    expect(failed).to.be.true;
  });

  it("buy_item_from: ATA usuario no canónico → InvalidAssociatedToken", async () => {
    const itemPrice = new anchor.BN(1_000_000);
    const { itemId, nonce } = nextBuyParams();
    const usedDigestPda = await verifyAuthorizationForBuy(
      customerWallet,
      itemId,
      itemPrice,
      userKp.publicKey,
      nonce
    );

    const ownerAta = (
      await getOrCreateAssociatedTokenAccount(
        provider.connection,
        ownerKp,
        mint,
        ownerKp.publicKey
      )
    ).address;

    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .buyItemFrom(
          customerWallet,
          new anchor.BN(itemId),
          itemPrice,
          userKp.publicKey,
          mint,
          new anchor.BN(nonce.toString())
        )
        .accounts({
          user: userKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
          itemMint: mint,
          usedDigest: usedDigestPda,
          userTokenAccount: ownerAta,
          customerTokenAccount: payoutTokenAccount,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          poolTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([userKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/InvalidAssociatedToken/i, /TransferFailed/i]);
    }
    expect(failed).to.be.true;
  });

  it("buy_item_from: saldo insuficiente → TransferFailed", async () => {
    const itemPrice = new anchor.BN(999_000_000);
    const { itemId, nonce } = nextBuyParams();
    const usedDigestPda = await verifyAuthorizationForBuy(
      customerWallet,
      itemId,
      itemPrice,
      userKp.publicKey,
      nonce
    );

    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .buyItemFrom(
          customerWallet,
          new anchor.BN(itemId),
          itemPrice,
          userKp.publicKey,
          mint,
          new anchor.BN(nonce.toString())
        )
        .accounts({
          user: userKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPdaMain,
          itemMint: mint,
          usedDigest: usedDigestPda,
          userTokenAccount,
          customerTokenAccount: payoutTokenAccount,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          poolTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([userKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/TransferFailed/i]);
    }
    expect(failed).to.be.true;
  });

  it("buy_item_from: cliente no registrado (PDA vacío / seeds incorrectas)", async () => {
    const ghostCustomer = Keypair.generate().publicKey;
    const ghostPda = customerPda(ghostCustomer, upfrontProgramId);
    const acc = await provider.connection.getAccountInfo(ghostPda);
    if (acc) {
      expect.fail("ghost customer PDA no debería existir");
    }

    const itemPrice = new anchor.BN(1_000_000);
    const { itemId, nonce } = nextBuyParams();
    const usedDigestPda = await verifyAuthorizationForBuy(
      ghostCustomer,
      itemId,
      itemPrice,
      userKp.publicKey,
      nonce
    );

    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .buyItemFrom(
          ghostCustomer,
          new anchor.BN(itemId),
          itemPrice,
          userKp.publicKey,
          mint,
          new anchor.BN(nonce.toString())
        )
        .accounts({
          user: userKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: ghostPda,
          itemMint: mint,
          usedDigest: usedDigestPda,
          userTokenAccount,
          customerTokenAccount: payoutTokenAccount,
          poolProgram: poolProgramId,
          poolState: poolStatePda,
          poolTokenAccount,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([userKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [
        /AccountNotInitialized/i,
        /0xbc4/i,
        /custom program error/i,
        /ConstraintSeeds/i,
      ]);
    }
    expect(failed).to.be.true;
  });
});

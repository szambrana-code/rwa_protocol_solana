// @ts-nocheck
/**
 * Tests merso_pool_rwa — bateria principal:
 * - initialize / pool_state
 * - add/remove allowed buyer (permisos admin)
 * - transfer_tokens_to_pool / get_token_liquidity
 * - withdraw_token_to_buy_item (allowed buyer + master activo)
 * - withdraw_token (solo owner, incluso con master pausado)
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
import { getMersoMasterRwaProgram } from "../../scripts/test/utils/program";

const { PublicKey, Keypair, SystemProgram } = anchor.web3;

const DEFAULT_ROLES_DIR = path.join("wallets", "localnet", "roles");
const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const POOL_STATE_SEED = Buffer.from("pool_state");
const ALLOWED_BUYER_SEED = Buffer.from("allowed_buyer");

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

function getPoolProgram(provider: anchor.AnchorProvider): any {
  const idlPath = path.join(
    process.cwd(),
    "target",
    "idl",
    "merso_pool_rwa.json"
  );
  if (!fs.existsSync(idlPath)) {
    throw new Error(`Falta ${idlPath}. Ejecuta \`anchor build\`.`);
  }
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8")) as anchor.Idl;
  const pid = process.env.MERSO_POOL_RWA_PROGRAM_ID?.trim() ?? idl.address;
  if (!pid) {
    throw new Error("Define MERSO_POOL_RWA_PROGRAM_ID en .env.");
  }
  if (idl.address && idl.address !== pid) {
    throw new Error(
      `MERSO_POOL_RWA_PROGRAM_ID (${pid}) ≠ idl.address (${idl.address}).`
    );
  }
  return new anchor.Program(idl, provider);
}

function txFailedWith(err: unknown, patterns: (string | RegExp)[]): boolean {
  const e = err as {
    message?: string;
    error?: { errorCode?: { code?: string } };
    logs?: string[];
  };
  const msg = `${e?.message ?? ""} ${(e?.logs ?? []).join(" ")}`;
  const code = e?.error?.errorCode?.code;
  const hay = code ? `${msg} ${code}` : msg;
  return patterns.some((p) =>
    typeof p === "string" ? hay.includes(p) : p.test(hay)
  );
}

describe("merso_pool_rwa", () => {
  loadEnvFileOptional();
  ensureAnchorEnvDefaults();
  anchor.setProvider(anchor.AnchorProvider.env());

  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const poolProgram = getPoolProgram(provider);
  const masterProgram = getMersoMasterRwaProgram(provider);
  const { owner: ownerKp, admin: adminKp } = loadRoleKeypairs();

  const unauthorizedKp = Keypair.generate();
  const buyerKp = Keypair.generate();
  const senderKp = Keypair.generate();

  const poolProgramId = poolProgram.programId as PublicKey;
  const masterProgramId = masterProgram.programId as PublicKey;

  const [masterStatePda] = PublicKey.findProgramAddressSync(
    [MASTER_SEED],
    masterProgramId
  );
  const [rolesStatePda] = PublicKey.findProgramAddressSync(
    [ROLES_STATE_SEED],
    masterProgramId
  );
  const [poolStatePda] = PublicKey.findProgramAddressSync(
    [POOL_STATE_SEED],
    poolProgramId
  );
  const [allowedBuyerPda] = PublicKey.findProgramAddressSync(
    [ALLOWED_BUYER_SEED, poolStatePda.toBuffer(), buyerKp.publicKey.toBuffer()],
    poolProgramId
  );

  let mint: PublicKey;
  let senderAta: PublicKey;
  let ownerAta: PublicKey;
  let buyerAta: PublicKey;
  let poolAta: PublicKey;

  async function fund(kp: anchor.web3.Keypair, minSol = 3) {
    const minLamports = Math.floor(minSol * anchor.web3.LAMPORTS_PER_SOL);
    const bal = await provider.connection.getBalance(kp.publicKey);
    if (bal >= minLamports) return;
    const sig = await provider.connection.requestAirdrop(
      kp.publicKey,
      minLamports - bal
    );
    await provider.connection.confirmTransaction(sig, "confirmed");
  }

  async function sleep(ms: number) {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function safeGetOrCreateAta(
    mintPk: PublicKey,
    ownerPk: PublicKey,
    allowOwnerOffCurve = false
  ): Promise<PublicKey> {
    let lastErr: unknown;
    for (let i = 0; i < 4; i++) {
      try {
        const ata = await getOrCreateAssociatedTokenAccount(
          provider.connection,
          ownerKp,
          mintPk,
          ownerPk,
          allowOwnerOffCurve,
          "confirmed",
          { commitment: "confirmed" },
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID
        );
        return ata.address;
      } catch (e) {
        lastErr = e;
        await sleep(400);
      }
    }
    throw lastErr;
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
    await Promise.all([
      fund(ownerKp),
      fund(adminKp),
      fund(unauthorizedKp),
      fund(buyerKp),
      fund(senderKp),
    ]);
    await ensureMasterReady();
    await ensureMasterActive();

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

    senderAta = await safeGetOrCreateAta(mint, senderKp.publicKey, false);
    ownerAta = await safeGetOrCreateAta(mint, ownerKp.publicKey, false);
    buyerAta = await safeGetOrCreateAta(mint, buyerKp.publicKey, false);

    poolAta = getAssociatedTokenAddressSync(
      mint,
      poolStatePda,
      true,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    await mintTo(
      provider.connection,
      ownerKp,
      mint,
      senderAta,
      ownerKp,
      2_000_000_000, // 2000 tokens (6 decimales)
      [],
      undefined,
      TOKEN_PROGRAM_ID
    );
  });

  it("initialize: crea pool_state si no existe o valida estado", async () => {
    const exists = await provider.connection.getAccountInfo(poolStatePda);
    if (!exists) {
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
    const ps = await (poolProgram.account as any).poolState.fetch(poolStatePda);
    expect(Number(ps.bump)).to.be.greaterThan(-1);
  });

  it("add_allowed_buyer: unauthorized falla", async () => {
    let failed = false;
    try {
      await (poolProgram.methods as any)
        .addAllowedBuyer(buyerKp.publicKey)
        .accounts({
          admin: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          poolState: poolStatePda,
          allowedBuyer: allowedBuyerPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("add_allowed_buyer: admin crea/activa buyer permitido", async () => {
    await (poolProgram.methods as any)
      .addAllowedBuyer(buyerKp.publicKey)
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

    const rec = await (poolProgram.account as any).allowedBuyer.fetch(
      allowedBuyerPda
    );
    expect(rec.buyer.toString()).to.equal(buyerKp.publicKey.toString());
    expect(rec.isAllowed).to.equal(true);
  });

  it("remove_allowed_buyer: admin desactiva buyer permitido", async () => {
    await (poolProgram.methods as any)
      .removeAllowedBuyer(buyerKp.publicKey)
      .accounts({
        admin: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        poolState: poolStatePda,
        allowedBuyer: allowedBuyerPda,
      })
      .signers([adminKp])
      .rpc();

    const rec = await (poolProgram.account as any).allowedBuyer.fetch(
      allowedBuyerPda
    );
    expect(rec.isAllowed).to.equal(false);
  });

  it("transfer_tokens_to_pool: amount 0 falla", async () => {
    let failed = false;
    try {
      await (poolProgram.methods as any)
        .transferTokensToPool(mint, new anchor.BN(0))
        .accounts({
          sender: senderKp.publicKey,
          poolState: poolStatePda,
          tokenMint: mint,
          tokenProgram: TOKEN_PROGRAM_ID,
          senderTokenAccount: senderAta,
          poolTokenAccount: poolAta,
          systemProgram: SystemProgram.programId,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .signers([senderKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/ZeroAmount/i]);
    }
    expect(failed).to.be.true;
  });

  it("transfer_tokens_to_pool: transfiere al vault ATA canonico", async () => {
    const senderBefore = Number(
      (await getAccount(provider.connection, senderAta)).amount
    );
    const poolBeforeInfo = await provider.connection.getAccountInfo(poolAta);
    const poolBefore = poolBeforeInfo
      ? Number((await getAccount(provider.connection, poolAta)).amount)
      : 0;

    await (poolProgram.methods as any)
      .transferTokensToPool(mint, new anchor.BN(500_000_000))
      .accounts({
        sender: senderKp.publicKey,
        poolState: poolStatePda,
        tokenMint: mint,
        tokenProgram: TOKEN_PROGRAM_ID,
        senderTokenAccount: senderAta,
        poolTokenAccount: poolAta,
        systemProgram: SystemProgram.programId,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      })
      .signers([senderKp])
      .rpc();

    const senderAfter = Number(
      (await getAccount(provider.connection, senderAta)).amount
    );
    const poolAfter = Number(
      (await getAccount(provider.connection, poolAta)).amount
    );
    expect(senderAfter).to.equal(senderBefore - 500_000_000);
    expect(poolAfter).to.equal(poolBefore + 500_000_000);
  });

  it("get_token_liquidity: ejecuta correctamente para vault", async () => {
    await (poolProgram.methods as any)
      .getTokenLiquidity()
      .accounts({
        reader: ownerKp.publicKey,
        poolState: poolStatePda,
        tokenMint: mint,
        tokenProgram: TOKEN_PROGRAM_ID,
        poolTokenAccount: poolAta,
      })
      .signers([ownerKp])
      .rpc();
  });

  it("withdraw_token_to_buy_item: buyer no permitido falla", async () => {
    let failed = false;
    try {
      await (poolProgram.methods as any)
        .withdrawTokenToBuyItem(mint, new anchor.BN(100_000_000))
        .accounts({
          buyer: buyerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          poolState: poolStatePda,
          allowedBuyer: allowedBuyerPda,
          tokenMint: mint,
          tokenProgram: TOKEN_PROGRAM_ID,
          poolTokenAccount: poolAta,
          buyerTokenAccount: buyerAta,
          poolStateSigner: poolStatePda,
        })
        .signers([buyerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/NotAllowedBuyer/i]);
    }
    expect(failed).to.be.true;
  });

  it("withdraw_token_to_buy_item: buyer permitido retira con master activo", async () => {
    await ensureMasterActive();
    await (poolProgram.methods as any)
      .addAllowedBuyer(buyerKp.publicKey)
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

    const buyerBefore = Number(
      (await getAccount(provider.connection, buyerAta)).amount
    );
    const poolBefore = Number(
      (await getAccount(provider.connection, poolAta)).amount
    );

    await (poolProgram.methods as any)
      .withdrawTokenToBuyItem(mint, new anchor.BN(120_000_000))
      .accounts({
        buyer: buyerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        poolState: poolStatePda,
        allowedBuyer: allowedBuyerPda,
        tokenMint: mint,
        tokenProgram: TOKEN_PROGRAM_ID,
        poolTokenAccount: poolAta,
        buyerTokenAccount: buyerAta,
        poolStateSigner: poolStatePda,
      })
      .signers([buyerKp])
      .rpc();

    const buyerAfter = Number(
      (await getAccount(provider.connection, buyerAta)).amount
    );
    const poolAfter = Number(
      (await getAccount(provider.connection, poolAta)).amount
    );
    expect(buyerAfter).to.equal(buyerBefore + 120_000_000);
    expect(poolAfter).to.equal(poolBefore - 120_000_000);
  });

  it("withdraw_token_to_buy_item: master pausado falla", async () => {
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
      await (poolProgram.methods as any)
        .withdrawTokenToBuyItem(mint, new anchor.BN(10_000_000))
        .accounts({
          buyer: buyerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          poolState: poolStatePda,
          allowedBuyer: allowedBuyerPda,
          tokenMint: mint,
          tokenProgram: TOKEN_PROGRAM_ID,
          poolTokenAccount: poolAta,
          buyerTokenAccount: buyerAta,
          poolStateSigner: poolStatePda,
        })
        .signers([buyerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/MasterNotActive/i, /ProtocolPaused/i]);
    } finally {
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
    expect(failed).to.be.true;
  });

  it("withdraw_token: no-owner falla", async () => {
    let failed = false;
    try {
      await (poolProgram.methods as any)
        .withdrawToken(mint, new anchor.BN(10_000_000))
        .accounts({
          owner: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          poolState: poolStatePda,
          tokenMint: mint,
          tokenProgram: TOKEN_PROGRAM_ID,
          poolTokenAccount: poolAta,
          ownerTokenAccount: ownerAta,
          poolStateSigner: poolStatePda,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("withdraw_token: owner retira incluso con master pausado", async () => {
    await (masterProgram.methods as any)
      .pauseProtocol(true)
      .accounts({
        signer: ownerKp.publicKey,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
      })
      .signers([ownerKp])
      .rpc();

    const ownerBefore = Number(
      (await getAccount(provider.connection, ownerAta)).amount
    );
    const poolBefore = Number(
      (await getAccount(provider.connection, poolAta)).amount
    );

    await (poolProgram.methods as any)
      .withdrawToken(mint, new anchor.BN(50_000_000))
      .accounts({
        owner: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        poolState: poolStatePda,
        tokenMint: mint,
        tokenProgram: TOKEN_PROGRAM_ID,
        poolTokenAccount: poolAta,
        ownerTokenAccount: ownerAta,
        poolStateSigner: poolStatePda,
      })
      .signers([ownerKp])
      .rpc();

    const ownerAfter = Number(
      (await getAccount(provider.connection, ownerAta)).amount
    );
    const poolAfter = Number(
      (await getAccount(provider.connection, poolAta)).amount
    );
    expect(ownerAfter).to.equal(ownerBefore + 50_000_000);
    expect(poolAfter).to.equal(poolBefore - 50_000_000);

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
});

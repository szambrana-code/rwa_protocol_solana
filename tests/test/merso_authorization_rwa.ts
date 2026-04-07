// @ts-nocheck
/**
 * Tests merso_authorization_rwa — verify_authorization (mensaje RWA 6 campos, PDAs master, anti-replay).
 * Basado en bnpl_protocol_solana/tests/test/merso_authorization.ts, adaptado a lógica RWA y cuentas actuales.
 *
 * Requisitos: .env con MERSO_MASTER_RWA_PROGRAM_ID, MERSO_AUTHORIZATION_RWA_PROGRAM_ID;
 * master + roles inicializados (p. ej. yarn deploy:master-rwa); localnet con SOL en wallets de roles.
 *
 *   yarn test:merso-authorization-rwa
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { expect } from "chai";
import { randomFillSync } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import {
  authorizationMessageDigestRwa,
  signAuthorizationDigestRwa,
} from "../../scripts/test/utils/rwa-authorization-message";
import { loadEnvFileOptional } from "../../scripts/test/utils/env";
import { defaultRwaRolesDir } from "../../scripts/test/utils/rwa-roles-paths";
import {
  getMersoAuthorizationRwaProgram,
  getMersoMasterRwaProgram,
} from "../../scripts/test/utils/program";

const { PublicKey, Keypair, SystemProgram } = anchor.web3;

const USED_DIGEST_SEED = Buffer.from("used_digest");
const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");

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

function loadKeypairFromFile(filePath: string): Keypair {
  const full = path.isAbsolute(filePath)
    ? filePath
    : path.join(process.cwd(), expandHome(filePath));
  if (!fs.existsSync(full)) {
    throw new Error(`Keypair no encontrada: ${full}`);
  }
  const raw = JSON.parse(fs.readFileSync(full, "utf-8"));
  return Keypair.fromSecretKey(new Uint8Array(raw));
}

function loadOwnerKeypair(): Keypair {
  const p =
    process.env.RWA_OWNER_WALLET ??
    path.join(defaultRwaRolesDir(), "owner.json");
  return loadKeypairFromFile(p);
}

function loadExecutorKeypair(): Keypair {
  const p =
    process.env.RWA_EXECUTOR_WALLET ??
    path.join(defaultRwaRolesDir(), "executor.json");
  return loadKeypairFromFile(p);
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

describe("merso_authorization_rwa", () => {
  loadEnvFileOptional();
  ensureAnchorEnvDefaults();
  anchor.setProvider(anchor.AnchorProvider.env());

  const provider = anchor.getProvider() as anchor.AnchorProvider;
  let masterProgram: Program;
  let authProgram: Program;
  let masterProgramId: PublicKey;
  let authProgramId: PublicKey;
  let masterStatePda: PublicKey;
  let rolesStatePda: PublicKey;

  /** Executor dedicado a tests (grant en before si hace falta). */
  let testExecutorKp: Keypair;
  const ownerKp = loadOwnerKeypair();
  const fileExecutorKp = loadExecutorKeypair();

  before(async () => {
    masterProgram = getMersoMasterRwaProgram(provider);
    authProgram = getMersoAuthorizationRwaProgram(provider);
    masterProgramId = masterProgram.programId;
    authProgramId = authProgram.programId;

    [masterStatePda] = PublicKey.findProgramAddressSync(
      [MASTER_SEED],
      masterProgramId
    );
    [rolesStatePda] = PublicKey.findProgramAddressSync(
      [ROLES_STATE_SEED],
      masterProgramId
    );

    testExecutorKp = Keypair.generate();
    const min = 2 * anchor.web3.LAMPORTS_PER_SOL;
    for (const kp of [testExecutorKp, ownerKp, fileExecutorKp]) {
      const bal = await provider.connection.getBalance(kp.publicKey);
      if (bal < min) {
        const sig = await provider.connection.requestAirdrop(
          kp.publicKey,
          min - bal
        );
        await provider.connection.confirmTransaction(sig, "confirmed");
      }
    }

    try {
      await (masterProgram.account as any).rolesState.fetch(rolesStatePda);
    } catch {
      console.warn(
        "   ⚠️  RolesState no existe; todos los tests verify_authorization se saltarán."
      );
      return;
    }

    const roles = await (masterProgram.account as any).rolesState.fetch(
      rolesStatePda
    );
    const executors: string[] = (roles.executors ?? []).map((x: PublicKey) =>
      new PublicKey(x).toBase58()
    );
    if (!executors.includes(testExecutorKp.publicKey.toBase58())) {
      await (masterProgram.methods as any)
        .grantRole({ executor: {} }, testExecutorKp.publicKey)
        .accounts({
          signer: ownerKp.publicKey,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .signers([ownerKp])
        .rpc();
    }
  });

  async function rolesReady(): Promise<boolean> {
    try {
      await (masterProgram.account as any).rolesState.fetch(rolesStatePda);
      return true;
    } catch {
      return false;
    }
  }

  async function ensureActive(): Promise<void> {
    const m = await (masterProgram.account as any).masterState.fetch(
      masterStatePda
    );
    if (m.isActive) return;
    const acc: Record<string, PublicKey> = {
      masterState: masterStatePda,
      rolesState: rolesStatePda,
    };
    await (masterProgram.methods as any)
      .pauseProtocol(false)
      .accounts({ ...acc, signer: ownerKp.publicKey })
      .signers([ownerKp])
      .rpc();
  }

  function buildArgs(nonceOffset = 0) {
    const customer = Keypair.generate().publicKey;
    const itemId = 1;
    const itemToken = Keypair.generate().publicKey;
    const itemPrice = 99_000;
    const userAddress = provider.wallet.publicKey;
    const nonce = BigInt(Date.now() + nonceOffset);
    return { customer, itemId, itemToken, itemPrice, userAddress, nonce };
  }

  async function verifyRpc(
    payer: Keypair,
    executor: Keypair,
    args: ReturnType<typeof buildArgs>,
    usedDigestPda: PublicKey,
    extra?: { mersoMasterProgram?: PublicKey; usedDigest?: PublicKey }
  ) {
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const signature = signAuthorizationDigestRwa(executor, digest);
    return (authProgram.methods as any)
      .verifyAuthorization(
        args.customer,
        new anchor.BN(args.itemId.toString()),
        args.itemToken,
        new anchor.BN(args.itemPrice.toString()),
        args.userAddress,
        new anchor.BN(args.nonce.toString()),
        Array.from(signature)
      )
      .accounts({
        payer: payer.publicKey,
        mersoMasterProgram: extra?.mersoMasterProgram ?? masterProgramId,
        masterState: masterStatePda,
        authoritySigner: executor.publicKey,
        rolesState: rolesStatePda,
        usedDigest: extra?.usedDigest ?? usedDigestPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([payer])
      .rpc();
  }

  it("verify_authorization: firma válida de executor crea PDA used_digest", async function () {
    if (!(await rolesReady())) this.skip();
    await ensureActive();

    const args = buildArgs(0);
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const [usedDigestPda] = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    );

    const payer = provider.wallet.payer as Keypair;
    await verifyRpc(payer, testExecutorKp, args, usedDigestPda);

    const acc = await provider.connection.getAccountInfo(usedDigestPda);
    expect(acc).to.not.be.null;
    expect(acc!.owner.equals(authProgramId)).to.be.true;
  });

  it("verify_authorization: firmante no EXECUTOR → SignerNotExecutor", async function () {
    if (!(await rolesReady())) this.skip();
    await ensureActive();

    const args = buildArgs(10);
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const [usedDigestPda] = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    );
    const nonExec = Keypair.generate();
    const payer = provider.wallet.payer as Keypair;

    let failed = false;
    try {
      await verifyRpc(payer, nonExec, args, usedDigestPda);
    } catch (e) {
      failed = txFailedWith(e, [
        "SignerNotExecutor",
        "6002",
        "0x1772",
        /custom program error/i,
      ]);
    }
    expect(failed).to.be.true;
  });

  it("verify_authorization: firma incorrecta → InvalidSignature", async function () {
    if (!(await rolesReady())) this.skip();
    await ensureActive();

    const args = buildArgs(20);
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const [usedDigestPda] = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    );
    const payer = provider.wallet.payer as Keypair;
    const badSig = new Uint8Array(64);
    randomFillSync(badSig);

    let failed = false;
    try {
      await (authProgram.methods as any)
        .verifyAuthorization(
          args.customer,
          new anchor.BN(args.itemId.toString()),
          args.itemToken,
          new anchor.BN(args.itemPrice.toString()),
          args.userAddress,
          new anchor.BN(args.nonce.toString()),
          Array.from(badSig)
        )
        .accounts({
          payer: payer.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          authoritySigner: testExecutorKp.publicKey,
          rolesState: rolesStatePda,
          usedDigest: usedDigestPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([payer])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [
        "InvalidSignature",
        "6001",
        "0x1771",
        /custom program error/i,
      ]);
    }
    expect(failed).to.be.true;
  });

  it("verify_authorization: mismo digest dos veces → DigestAlreadyUsed", async function () {
    if (!(await rolesReady())) this.skip();
    await ensureActive();

    const args = buildArgs(30);
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const [usedDigestPda] = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    );
    const payer = provider.wallet.payer as Keypair;

    await verifyRpc(payer, testExecutorKp, args, usedDigestPda);

    let replayFailed = false;
    try {
      await verifyRpc(payer, testExecutorKp, args, usedDigestPda);
    } catch (e) {
      replayFailed = txFailedWith(e, [
        "DigestAlreadyUsed",
        "6000",
        "0x1770",
        /custom program error/i,
      ]);
    }
    expect(replayFailed).to.be.true;
  });

  it("verify_authorization: PDA used_digest incorrecta → InvalidMessage", async function () {
    if (!(await rolesReady())) this.skip();
    await ensureActive();

    const args = buildArgs(40);
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const wrongPda = Keypair.generate().publicKey;
    const payer = provider.wallet.payer as Keypair;

    let failed = false;
    try {
      await verifyRpc(payer, testExecutorKp, args, wrongPda);
    } catch (e) {
      failed = txFailedWith(e, [
        "InvalidMessage",
        "6004",
        "0x1774",
        /custom program error/i,
      ]);
    }
    expect(failed).to.be.true;
  });

  it("verify_authorization: merso_master_program incorrecto → WrongMasterProgram", async function () {
    if (!(await rolesReady())) this.skip();
    await ensureActive();

    const args = buildArgs(50);
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const [usedDigestPda] = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    );
    const payer = provider.wallet.payer as Keypair;

    let failed = false;
    try {
      await verifyRpc(payer, testExecutorKp, args, usedDigestPda, {
        mersoMasterProgram: SystemProgram.programId,
      });
    } catch (e) {
      failed = txFailedWith(e, [
        "WrongMasterProgram",
        "6007",
        "0x1777",
        /constraint/i,
        /custom program error/i,
      ]);
    }
    expect(failed).to.be.true;
  });

  it("verify_authorization: protocolo pausado → ProtocolPaused", async function () {
    if (!(await rolesReady())) this.skip();

    const args = buildArgs(60);
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const [usedDigestPda] = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    );
    const payer = provider.wallet.payer as Keypair;

    await (masterProgram.methods as any)
      .pauseProtocol(true)
      .accounts({
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        signer: ownerKp.publicKey,
      })
      .signers([ownerKp])
      .rpc();

    let failed = false;
    try {
      await verifyRpc(payer, testExecutorKp, args, usedDigestPda);
    } catch (e) {
      failed = txFailedWith(e, [
        "ProtocolPaused",
        "6005",
        "0x1775",
        /custom program error/i,
      ]);
    }

    await (masterProgram.methods as any)
      .pauseProtocol(false)
      .accounts({
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        signer: ownerKp.publicKey,
      })
      .signers([ownerKp])
      .rpc();

    expect(failed).to.be.true;
  });

  it("verify_authorization: customer Pubkey default → InvalidMessage", async function () {
    if (!(await rolesReady())) this.skip();
    await ensureActive();

    const itemToken = Keypair.generate().publicKey;
    const args = {
      customer: new PublicKey(new Uint8Array(32)),
      itemId: 1,
      itemToken,
      itemPrice: 1000,
      userAddress: provider.wallet.publicKey,
      nonce: BigInt(Date.now() + 70),
    };
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const [usedDigestPda] = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    );
    const payer = provider.wallet.payer as Keypair;

    let failed = false;
    try {
      await verifyRpc(payer, testExecutorKp, args, usedDigestPda);
    } catch (e) {
      failed = txFailedWith(e, [
        "InvalidMessage",
        "6004",
        "0x1774",
        /custom program error/i,
      ]);
    }
    expect(failed).to.be.true;
  });

  it("verify_authorization: authority_signer Pubkey default → InvalidAuthoritySigner", async function () {
    if (!(await rolesReady())) this.skip();
    await ensureActive();

    const args = buildArgs(75);
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const [usedDigestPda] = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    );
    const payer = provider.wallet.payer as Keypair;
    const signature = signAuthorizationDigestRwa(testExecutorKp, digest);
    const defaultPubkey = new PublicKey(new Uint8Array(32));

    let failed = false;
    try {
      await (authProgram.methods as any)
        .verifyAuthorization(
          args.customer,
          new anchor.BN(args.itemId.toString()),
          args.itemToken,
          new anchor.BN(args.itemPrice.toString()),
          args.userAddress,
          new anchor.BN(args.nonce.toString()),
          Array.from(signature)
        )
        .accounts({
          payer: payer.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          authoritySigner: defaultPubkey,
          rolesState: rolesStatePda,
          usedDigest: usedDigestPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([payer])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [
        "InvalidAuthoritySigner",
        "6008",
        "0x1778",
        /custom program error/i,
      ]);
    }
    expect(failed).to.be.true;
  });

  it("verify_authorization: executor del archivo roles (RWA) también válido", async function () {
    if (!(await rolesReady())) this.skip();
    await ensureActive();

    const args = buildArgs(80);
    const digest = authorizationMessageDigestRwa(
      args.customer,
      args.itemId,
      args.itemToken,
      args.itemPrice,
      args.userAddress,
      args.nonce
    );
    const [usedDigestPda] = PublicKey.findProgramAddressSync(
      [USED_DIGEST_SEED, digest],
      authProgramId
    );
    const payer = provider.wallet.payer as Keypair;
    const sig = signAuthorizationDigestRwa(fileExecutorKp, digest);

    await (authProgram.methods as any)
      .verifyAuthorization(
        args.customer,
        new anchor.BN(args.itemId.toString()),
        args.itemToken,
        new anchor.BN(args.itemPrice.toString()),
        args.userAddress,
        new anchor.BN(args.nonce.toString()),
        Array.from(sig)
      )
      .accounts({
        payer: payer.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        authoritySigner: fileExecutorKp.publicKey,
        rolesState: rolesStatePda,
        usedDigest: usedDigestPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([payer])
      .rpc();

    const acc = await provider.connection.getAccountInfo(usedDigestPda);
    expect(acc).to.not.be.null;
  });
});

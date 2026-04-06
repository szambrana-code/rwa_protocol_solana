// @ts-nocheck
/**
 * Tests merso_upfront_rwa:
 * - initialize / upfront_state
 * - add_new_customer (fee 10..1000 bps), unauthorized / invalid fee
 * - set_pause (admin)
 */

import * as anchor from "@coral-xyz/anchor";
import { expect } from "chai";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { loadEnvFileOptional } from "../../scripts/test/utils/env";
import {
  getMersoMasterRwaProgram,
  getMersoUpfrontRwaProgram,
} from "../../scripts/test/utils/program";

const { PublicKey, Keypair, SystemProgram } = anchor.web3;

const DEFAULT_ROLES_DIR = path.join("wallets", "localnet", "roles");
const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const UPFRONT_STATE_SEED = Buffer.from("upfront_state");
const UPFRONT_CUSTOMER_SEED = Buffer.from("upfront_customer");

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
  return {
    owner: loadKeypairFromFile(ownerPath),
    admin: loadKeypairFromFile(adminPath),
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

describe("merso_upfront_rwa", () => {
  loadEnvFileOptional();
  ensureAnchorEnvDefaults();
  anchor.setProvider(anchor.AnchorProvider.env());

  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const upfrontProgram = getMersoUpfrontRwaProgram(provider);
  const masterProgram = getMersoMasterRwaProgram(provider);
  const { owner: ownerKp, admin: adminKp } = loadRoleKeypairs();
  const unauthorizedKp = Keypair.generate();

  const upfrontProgramId = upfrontProgram.programId as PublicKey;
  const masterProgramId = masterProgram.programId as PublicKey;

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

  const customerWallet = Keypair.generate().publicKey;
  const [customerPda] = PublicKey.findProgramAddressSync(
    [UPFRONT_CUSTOMER_SEED, customerWallet.toBuffer()],
    upfrontProgramId
  );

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

  before(async () => {
    const providerPayer = (provider.wallet as anchor.Wallet).payer as Keypair;
    await Promise.all([
      fund(providerPayer),
      fund(ownerKp),
      fund(adminKp),
      fund(unauthorizedKp),
    ]);

    const masterAcc = await provider.connection.getAccountInfo(masterStatePda);
    if (!masterAcc) {
      throw new Error(
        "Faltan master_state/roles_state. Ejecuta primero: yarn deploy:master-rwa"
      );
    }

    const m = await (masterProgram.account as any).masterState.fetch(
      masterStatePda
    );
    if (!m.isActive) {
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
  });

  it("initialize: upfront_state existe y tiene merso_treasury", async () => {
    const st = await (upfrontProgram.account as any).upfrontState.fetch(
      upfrontStatePda
    );
    expect(st.mersoTreasury.toBase58()).to.equal(ownerKp.publicKey.toBase58());
    expect(st.isStopped).to.equal(false);
  });

  it("add_new_customer: fee inválido (<10) falla", async () => {
    const kw = Keypair.generate().publicKey;
    const [pda] = PublicKey.findProgramAddressSync(
      [UPFRONT_CUSTOMER_SEED, kw.toBuffer()],
      upfrontProgramId
    );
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

  it("add_new_customer: unauthorized falla", async () => {
    let failed = false;
    try {
      await (upfrontProgram.methods as any)
        .addNewCustomer(customerWallet, 150)
        .accounts({
          authority: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          upfrontState: upfrontStatePda,
          customer: customerPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("add_new_customer: owner registra cliente y fee", async () => {
    const acc = await provider.connection.getAccountInfo(customerPda);
    if (acc) return;
    await (upfrontProgram.methods as any)
      .addNewCustomer(customerWallet, 150)
      .accounts({
        authority: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        upfrontState: upfrontStatePda,
        customer: customerPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([ownerKp])
      .rpc();
    const c = await (upfrontProgram.account as any).upfrontCustomer.fetch(
      customerPda
    );
    expect(c.feeBps1000).to.equal(150);
    expect(c.payoutWallet.toBase58()).to.equal(customerWallet.toBase58());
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
});

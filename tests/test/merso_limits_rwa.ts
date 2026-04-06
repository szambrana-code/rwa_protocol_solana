// @ts-nocheck
/**
 * Tests merso_limits_rwa — batería principal de casos:
 * - initialize / authority
 * - add_customer_to_bnpl
 * - set_customer_and_user_loans_limit
 * - add_new_loan / subtract_loan_from_user
 * - modify_* y getters
 * - permisos (owner/admin/executor/bnpl), pausado y validaciones
 */

import * as anchor from "@coral-xyz/anchor";
import { expect } from "chai";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { loadEnvFileOptional } from "../../scripts/test/utils/env";
import { getMersoMasterRwaProgram } from "../../scripts/test/utils/program";

const { PublicKey, Keypair, SystemProgram } = anchor.web3;

const DEFAULT_ROLES_DIR = path.join("wallets", "localnet", "roles");

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const LIMITS_AUTHORITY_SEED = Buffer.from("limits_authority");
const BNPL_CUSTOMER_RELATION_SEED = Buffer.from("bnpl_customer_relation");
const CUSTOMER_CONFIG_SEED = Buffer.from("customer_config");
const USER_CUSTOMER_CONFIG_SEED = Buffer.from("user_customer_config");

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

function getLimitsProgram(provider: anchor.AnchorProvider): any {
  const idlPath = path.join(
    process.cwd(),
    "target",
    "idl",
    "merso_limits_rwa.json"
  );
  if (!fs.existsSync(idlPath)) {
    throw new Error(`Falta ${idlPath}. Ejecuta \`anchor build\`.`);
  }
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8")) as anchor.Idl;
  const pid = process.env.MERSO_LIMITS_RWA_PROGRAM_ID?.trim() ?? idl.address;
  if (!pid) {
    throw new Error("Define MERSO_LIMITS_RWA_PROGRAM_ID en .env.");
  }
  if (idl.address && idl.address !== pid) {
    throw new Error(
      `MERSO_LIMITS_RWA_PROGRAM_ID (${pid}) ≠ idl.address (${idl.address}).`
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

describe("merso_limits_rwa", () => {
  loadEnvFileOptional();
  ensureAnchorEnvDefaults();
  anchor.setProvider(anchor.AnchorProvider.env());

  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const limitsProgram = getLimitsProgram(provider);
  const masterProgram = getMersoMasterRwaProgram(provider);

  const {
    owner: ownerKp,
    admin: adminKp,
    executor: executorKp,
  } = loadRoleKeypairs();
  const unauthorizedKp = Keypair.generate();
  const bnplSignerKp = Keypair.generate();
  const randomUserKp = Keypair.generate();

  const limitsProgramId = limitsProgram.programId as PublicKey;
  const masterProgramId = masterProgram.programId as PublicKey;

  const [masterStatePda] = PublicKey.findProgramAddressSync(
    [MASTER_SEED],
    masterProgramId
  );
  const [rolesStatePda] = PublicKey.findProgramAddressSync(
    [ROLES_STATE_SEED],
    masterProgramId
  );
  const [limitsAuthorityPda] = PublicKey.findProgramAddressSync(
    [LIMITS_AUTHORITY_SEED],
    limitsProgramId
  );

  const testCustomer = Keypair.generate().publicKey;
  const testBnpl = bnplSignerKp.publicKey;
  const testUser = randomUserKp.publicKey;

  const [bnplRelationPda] = PublicKey.findProgramAddressSync(
    [BNPL_CUSTOMER_RELATION_SEED, testBnpl.toBuffer(), testCustomer.toBuffer()],
    limitsProgramId
  );
  const [customerConfigPda] = PublicKey.findProgramAddressSync(
    [CUSTOMER_CONFIG_SEED, testCustomer.toBuffer()],
    limitsProgramId
  );
  const [userCustomerConfigPda] = PublicKey.findProgramAddressSync(
    [USER_CUSTOMER_CONFIG_SEED, testCustomer.toBuffer(), testUser.toBuffer()],
    limitsProgramId
  );

  async function fund(kp: anchor.web3.Keypair, minSol = 2) {
    const minLamports = Math.floor(minSol * anchor.web3.LAMPORTS_PER_SOL);
    const bal = await provider.connection.getBalance(kp.publicKey);
    if (bal >= minLamports) return;
    const sig = await provider.connection.requestAirdrop(
      kp.publicKey,
      minLamports - bal
    );
    await provider.connection.confirmTransaction(sig, "confirmed");
  }

  /** `add_new_loan` ya no hace `init` de esta PDA (CPI BNPL); idempotente. */
  async function ensureUserCustomerConfigForTests(): Promise<void> {
    await (limitsProgram.methods as any)
      .ensureUserCustomerConfig(testCustomer, testUser)
      .accounts({
        feePayer: bnplSignerKp.publicKey,
        userSigner: randomUserKp.publicKey,
        userCustomerConfig: userCustomerConfigPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([bnplSignerKp, randomUserKp])
      .rpc();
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
      fund(executorKp),
      fund(unauthorizedKp),
      fund(bnplSignerKp),
      fund(randomUserKp),
    ]);
    await ensureMasterReady();
    await ensureMasterActive();
  });

  it("initialize: crea limits_authority si no existe o valida estado", async () => {
    const exists = await provider.connection.getAccountInfo(limitsAuthorityPda);
    if (!exists) {
      await (limitsProgram.methods as any)
        .initialize()
        .accounts({
          signer: provider.wallet.publicKey,
          limitsAuthority: limitsAuthorityPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    }
    const la = await (limitsProgram.account as any).limitsAuthority.fetch(
      limitsAuthorityPda
    );
    expect(la.authority.toString()).to.not.equal(PublicKey.default.toString());
  });

  it("set_authority: unauthorized falla", async () => {
    await ensureMasterActive();
    let failed = false;
    try {
      await (limitsProgram.methods as any)
        .setAuthority(Keypair.generate().publicKey)
        .accounts({
          signer: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          limitsAuthority: limitsAuthorityPda,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i, /InvalidAuthority/i]);
    }
    expect(failed).to.be.true;
  });

  it("set_authority: owner actualiza y restaura", async () => {
    await ensureMasterActive();
    const la0 = await (limitsProgram.account as any).limitsAuthority.fetch(
      limitsAuthorityPda
    );
    const prev = la0.authority as PublicKey;
    const next = Keypair.generate().publicKey;

    await (limitsProgram.methods as any)
      .setAuthority(next)
      .accounts({
        signer: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        limitsAuthority: limitsAuthorityPda,
      })
      .signers([ownerKp])
      .rpc();

    let la = await (limitsProgram.account as any).limitsAuthority.fetch(
      limitsAuthorityPda
    );
    expect(la.authority.toString()).to.equal(next.toString());

    await (limitsProgram.methods as any)
      .setAuthority(prev)
      .accounts({
        signer: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        limitsAuthority: limitsAuthorityPda,
      })
      .signers([ownerKp])
      .rpc();

    la = await (limitsProgram.account as any).limitsAuthority.fetch(
      limitsAuthorityPda
    );
    expect(la.authority.toString()).to.equal(prev.toString());
  });

  it("add_customer_to_bnpl: unauthorized falla", async () => {
    await ensureMasterActive();
    const customer = Keypair.generate().publicKey;
    const bnpl = Keypair.generate().publicKey;
    const [relation] = PublicKey.findProgramAddressSync(
      [BNPL_CUSTOMER_RELATION_SEED, bnpl.toBuffer(), customer.toBuffer()],
      limitsProgramId
    );
    let failed = false;
    try {
      await (limitsProgram.methods as any)
        .addCustomerToBnpl(bnpl, customer)
        .accounts({
          signer: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplCustomerRelation: relation,
          systemProgram: SystemProgram.programId,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("add_customer_to_bnpl: owner crea relación activa", async () => {
    await ensureMasterActive();
    await (limitsProgram.methods as any)
      .addCustomerToBnpl(testBnpl, testCustomer)
      .accounts({
        signer: ownerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        bnplCustomerRelation: bnplRelationPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([ownerKp])
      .rpc();

    const rel = await (limitsProgram.account as any).bnplCustomerRelation.fetch(
      bnplRelationPda
    );
    expect(rel.customerWallet.toString()).to.equal(testCustomer.toString());
    expect(rel.mersoBnpl.toString()).to.equal(testBnpl.toString());
    expect(rel.active).to.equal(true);
  });

  it("set_customer_and_user_loans_limit: signer distinto de bnpl falla", async () => {
    await ensureMasterActive();
    let failed = false;
    try {
      await (limitsProgram.methods as any)
        .setCustomerAndUserLoansLimit(
          testBnpl,
          testCustomer,
          new anchor.BN(3),
          new anchor.BN(2)
        )
        .accounts({
          payer: ownerKp.publicKey,
          signer: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplCustomerRelation: bnplRelationPda,
          customerConfig: customerConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([ownerKp, unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("set_customer_and_user_loans_limit: bnpl configura límites iniciales", async () => {
    await ensureMasterActive();
    const cfgInfo = await provider.connection.getAccountInfo(customerConfigPda);
    if (!cfgInfo) {
      await (limitsProgram.methods as any)
        .setCustomerAndUserLoansLimit(
          testBnpl,
          testCustomer,
          new anchor.BN(3),
          new anchor.BN(2)
        )
        .accounts({
          payer: bnplSignerKp.publicKey,
          signer: bnplSignerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplCustomerRelation: bnplRelationPda,
          customerConfig: customerConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([bnplSignerKp])
        .rpc();
    }
    const cfg = await (limitsProgram.account as any).customerConfig.fetch(
      customerConfigPda
    );
    expect(cfg.customerWallet.toString()).to.equal(testCustomer.toString());
    expect(Number(cfg.customerMaxDailyLoans)).to.be.greaterThan(0);
    expect(Number(cfg.customerUserLoans)).to.be.greaterThan(0);
  });

  it("set_customer_and_user_loans_limit: segunda vez falla (already set)", async () => {
    await ensureMasterActive();
    let failed = false;
    try {
      await (limitsProgram.methods as any)
        .setCustomerAndUserLoansLimit(
          testBnpl,
          testCustomer,
          new anchor.BN(4),
          new anchor.BN(3)
        )
        .accounts({
          payer: bnplSignerKp.publicKey,
          signer: bnplSignerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplCustomerRelation: bnplRelationPda,
          customerConfig: customerConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([bnplSignerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [
        /CustomerDailyLoansLimitAlreadySet/i,
        /CustomerUserLoansLimitAlreadySet/i,
      ]);
    }
    expect(failed).to.be.true;
  });

  it("add_new_loan: incrementa contadores y crea user config", async () => {
    await ensureMasterActive();
    const beforeCustomer = await (
      limitsProgram.account as any
    ).customerConfig.fetch(customerConfigPda);
    const userExistsBefore = await provider.connection.getAccountInfo(
      userCustomerConfigPda
    );

    await ensureUserCustomerConfigForTests();

    await (limitsProgram.methods as any)
      .addNewLoan(testBnpl, testCustomer, testUser)
      .accounts({
        signer: bnplSignerKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        bnplCustomerRelation: bnplRelationPda,
        customerConfig: customerConfigPda,
        userCustomerConfig: userCustomerConfigPda,
        systemProgram: SystemProgram.programId,
      })
      .signers([bnplSignerKp])
      .rpc();

    const afterCustomer = await (
      limitsProgram.account as any
    ).customerConfig.fetch(customerConfigPda);
    const userCfg = await (
      limitsProgram.account as any
    ).userCustomerConfig.fetch(userCustomerConfigPda);
    expect(Number(afterCustomer.currentCustomerLoans)).to.equal(
      Number(beforeCustomer.currentCustomerLoans) + 1
    );
    expect(userCfg.customerWallet.toString()).to.equal(testCustomer.toString());
    expect(userCfg.user.toString()).to.equal(testUser.toString());
    expect(Number(userCfg.currentUserLoans)).to.be.greaterThan(0);
    if (!userExistsBefore) {
      expect(Number(userCfg.specificUserLoans)).to.be.greaterThan(0);
    }
  });

  it("add_new_loan: si se alcanza límite de usuario falla", async () => {
    await ensureMasterActive();
    await ensureUserCustomerConfigForTests();
    const userCfg = await (
      limitsProgram.account as any
    ).userCustomerConfig.fetch(userCustomerConfigPda);
    const maxUser = Number(userCfg.specificUserLoans);
    while (Number(userCfg.currentUserLoans) < maxUser) {
      try {
        await (limitsProgram.methods as any)
          .addNewLoan(testBnpl, testCustomer, testUser)
          .accounts({
            signer: bnplSignerKp.publicKey,
            mersoMasterProgram: masterProgramId,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
            bnplCustomerRelation: bnplRelationPda,
            customerConfig: customerConfigPda,
            userCustomerConfig: userCustomerConfigPda,
            systemProgram: SystemProgram.programId,
          })
          .signers([bnplSignerKp])
          .rpc();
      } catch {
        break;
      }
      const refreshed = await (
        limitsProgram.account as any
      ).userCustomerConfig.fetch(userCustomerConfigPda);
      userCfg.currentUserLoans = refreshed.currentUserLoans;
    }

    let failed = false;
    try {
      await (limitsProgram.methods as any)
        .addNewLoan(testBnpl, testCustomer, testUser)
        .accounts({
          signer: bnplSignerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplCustomerRelation: bnplRelationPda,
          customerConfig: customerConfigPda,
          userCustomerConfig: userCustomerConfigPda,
          systemProgram: SystemProgram.programId,
        })
        .signers([bnplSignerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/UserLoansLimitReached/i]);
    }
    expect(failed).to.be.true;
  });

  it("subtract_loan_from_user: unauthorized falla", async () => {
    await ensureMasterActive();
    let failed = false;
    try {
      await (limitsProgram.methods as any)
        .subtractLoanFromUser(testBnpl, testUser, testCustomer)
        .accounts({
          signer: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          bnplCustomerRelation: bnplRelationPda,
          userCustomerConfig: userCustomerConfigPda,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("subtract_loan_from_user: executor puede restar", async () => {
    await ensureMasterActive();
    const before = await (
      limitsProgram.account as any
    ).userCustomerConfig.fetch(userCustomerConfigPda);
    await (limitsProgram.methods as any)
      .subtractLoanFromUser(testBnpl, testUser, testCustomer)
      .accounts({
        signer: executorKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        bnplCustomerRelation: bnplRelationPda,
        userCustomerConfig: userCustomerConfigPda,
      })
      .signers([executorKp])
      .rpc();

    const after = await (limitsProgram.account as any).userCustomerConfig.fetch(
      userCustomerConfigPda
    );
    expect(Number(after.currentUserLoans)).to.equal(
      Math.max(0, Number(before.currentUserLoans) - 1)
    );
  });

  it("modify_*: admin puede actualizar límites", async () => {
    await ensureMasterActive();
    await (limitsProgram.methods as any)
      .modifyCustomerDailyLoansLimit(testCustomer, new anchor.BN(10))
      .accounts({
        signer: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        customerConfig: customerConfigPda,
      })
      .signers([adminKp])
      .rpc();

    await (limitsProgram.methods as any)
      .modifyLimitForEveryUser(testCustomer, new anchor.BN(4))
      .accounts({
        signer: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        customerConfig: customerConfigPda,
      })
      .signers([adminKp])
      .rpc();

    await (limitsProgram.methods as any)
      .modifyLimitForSpecificUser(testUser, testCustomer, new anchor.BN(3))
      .accounts({
        signer: adminKp.publicKey,
        mersoMasterProgram: masterProgramId,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
        userCustomerConfig: userCustomerConfigPda,
      })
      .signers([adminKp])
      .rpc();

    const cfg = await (limitsProgram.account as any).customerConfig.fetch(
      customerConfigPda
    );
    const ucfg = await (limitsProgram.account as any).userCustomerConfig.fetch(
      userCustomerConfigPda
    );
    expect(Number(cfg.customerMaxDailyLoans)).to.equal(10);
    expect(Number(cfg.customerUserLoans)).to.equal(4);
    expect(Number(ucfg.specificUserLoans)).to.equal(3);
  });

  it("modify_*: no autorizado falla", async () => {
    await ensureMasterActive();
    let failed = false;
    try {
      await (limitsProgram.methods as any)
        .modifyLimitForEveryUser(testCustomer, new anchor.BN(2))
        .accounts({
          signer: unauthorizedKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          customerConfig: customerConfigPda,
        })
        .signers([unauthorizedKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [/Unauthorized/i]);
    }
    expect(failed).to.be.true;
  });

  it("getters: ejecutan correctamente con cuentas válidas", async () => {
    await (limitsProgram.methods as any)
      .getCustomerDailyLoansLimit(testCustomer)
      .accounts({ customerConfig: customerConfigPda })
      .rpc();

    await (limitsProgram.methods as any)
      .getCustomerUserLoansLimit(testCustomer)
      .accounts({ customerConfig: customerConfigPda })
      .rpc();

    await (limitsProgram.methods as any)
      .getCurrentCustomerLoans(testCustomer)
      .accounts({ customerConfig: customerConfigPda })
      .rpc();

    await (limitsProgram.methods as any)
      .getUserLoansLimitForCustomer(testUser, testCustomer)
      .accounts({ userCustomerConfig: userCustomerConfigPda })
      .rpc();

    await (limitsProgram.methods as any)
      .getCurrentUserLoans(testUser, testCustomer)
      .accounts({ userCustomerConfig: userCustomerConfigPda })
      .rpc();
  });

  it("cuando master está pausado, flujos protegidos fallan", async () => {
    await (masterProgram.methods as any)
      .pauseProtocol(true)
      .accounts({
        signer: ownerKp.publicKey,
        masterState: masterStatePda,
        rolesState: rolesStatePda,
      })
      .signers([ownerKp])
      .rpc();

    const masterPaused = await (masterProgram.account as any).masterState.fetch(
      masterStatePda
    );
    expect(masterPaused.isActive).to.equal(false);

    let failed = false;
    try {
      await (limitsProgram.methods as any)
        .setAuthority(Keypair.generate().publicKey)
        .accounts({
          signer: ownerKp.publicKey,
          mersoMasterProgram: masterProgramId,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          limitsAuthority: limitsAuthorityPda,
        })
        .signers([ownerKp])
        .rpc();
    } catch (e) {
      failed = txFailedWith(e, [
        /ProtocolPaused/i,
        /paused/i,
        /custom program error/i,
      ]);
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
});

// @ts-nocheck
/**
 * Tests merso_master_rwa — cubre todas las instrucciones públicas del programa.
 *
 * Con RolesState activo, gobernanza estricta = solo Owner o Admin (no el campo
 * `authority` salvo que coincida). Los tests usan ownerKeypair en esos casos.
 *
 * Resultados JSON: ver package.json test:merso-master-rwa → output/tests/
 */

import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { expect } from "chai";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { defaultRwaRolesDir } from "../../scripts/test/utils/rwa-roles-paths";
import { fundKeypairForTests } from "./utils/fund-keypair-for-tests";

const { PublicKey, Keypair } = anchor.web3;

function loadEnvFileOptional(): void {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, "utf8");
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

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

function loadProgram(provider: anchor.AnchorProvider): Program {
  const idlPath = path.join(
    process.cwd(),
    "target",
    "idl",
    "merso_master_rwa.json"
  );
  if (!fs.existsSync(idlPath)) {
    throw new Error(`Falta ${idlPath}. Ejecuta \`anchor build\`.`);
  }
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8"));

  // Anchor v0.32+: Program(idl, provider). El programId sale de `idl.address`.
  const pidStr = process.env.MERSO_MASTER_RWA_PROGRAM_ID;
  if (!pidStr || pidStr.trim() === "") {
    throw new Error(
      "Define MERSO_MASTER_RWA_PROGRAM_ID en .env (program id desplegado)."
    );
  }
  const envProgramId = pidStr.trim();
  if (idl?.address && idl.address !== envProgramId) {
    throw new Error(
      `MERSO_MASTER_RWA_PROGRAM_ID (${envProgramId}) ≠ idl.address (${idl.address}).`
    );
  }

  return new Program(idl, provider);
}

function loadKeypairFromFile(filePath: string): Keypair {
  const full = path.isAbsolute(filePath)
    ? filePath
    : path.join(process.cwd(), expandHome(filePath));
  if (!fs.existsSync(full)) {
    throw new Error(
      `Keypair no encontrada: ${full}. npm run wallets:roles:create`
    );
  }
  const raw = JSON.parse(fs.readFileSync(full, "utf-8"));
  return Keypair.fromSecretKey(new Uint8Array(raw));
}

function loadRoleKeypairs(): {
  owner: Keypair;
  admin: Keypair;
  executor: Keypair;
} {
  const rd = defaultRwaRolesDir();
  const ownerPath = process.env.RWA_OWNER_WALLET ?? path.join(rd, "owner.json");
  const adminPath = process.env.RWA_ADMIN_WALLET ?? path.join(rd, "admin.json");
  const executorPath =
    process.env.RWA_EXECUTOR_WALLET ?? path.join(rd, "executor.json");

  const owner = loadKeypairFromFile(ownerPath);
  const admin = loadKeypairFromFile(adminPath);
  const executor = loadKeypairFromFile(executorPath);

  const expectMatch = (label: string, kp: Keypair, envPub?: string) => {
    if (!envPub || envPub.trim() === "") return;
    if (kp.publicKey.toBase58() !== envPub.trim()) {
      throw new Error(
        `${label}: pubkey (${kp.publicKey.toBase58()}) ≠ ${envPub}`
      );
    }
  };
  expectMatch("RWA_OWNER_WALLET", owner, process.env.RWA_OWNER_PUBKEY);
  expectMatch("RWA_ADMIN_WALLET", admin, process.env.RWA_ADMIN_PUBKEY);
  expectMatch("RWA_EXECUTOR_WALLET", executor, process.env.RWA_EXECUTOR_PUBKEY);

  return { owner, admin, executor };
}

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");

const roleOwner = { owner: {} };
const roleAdmin = { admin: {} };
const roleExecutor = { executor: {} };

function createProviderWithKeypair(
  connection: anchor.web3.Connection,
  keypair: Keypair
): anchor.AnchorProvider {
  const wallet = new anchor.Wallet(keypair);
  return new anchor.AnchorProvider(connection, wallet, {
    commitment: "confirmed",
  });
}

describe("merso_master_rwa", () => {
  loadEnvFileOptional();
  ensureAnchorEnvDefaults();
  anchor.setProvider(anchor.AnchorProvider.env());

  const provider = anchor.getProvider() as anchor.AnchorProvider;
  const program = loadProgram(provider);

  const authority = provider.wallet;
  const upgradeAuthorityKp = authority.payer as Keypair;

  const {
    owner: ownerKeypair,
    admin: adminKeypair,
    executor: executorKeypair,
  } = loadRoleKeypairs();

  const extraAdminUser = Keypair.generate();
  const extraExecutorUser = Keypair.generate();
  const unauthorizedUser = Keypair.generate();

  let masterStatePda: PublicKey;
  let rolesStatePda: PublicKey;

  async function fundKeypair(kp: Keypair, minSol: number) {
    await fundKeypairForTests(
      provider.connection,
      upgradeAuthorityKp,
      kp,
      minSol
    );
  }

  function findKeypairForPubkey(pubkey: PublicKey): Keypair | null {
    const candidates: Keypair[] = [
      upgradeAuthorityKp, // ANCHOR_WALLET (fee payer)
      ownerKeypair,
      adminKeypair,
      executorKeypair,
    ];
    return (
      candidates.find((kp) => kp.publicKey.toString() === pubkey.toString()) ??
      null
    );
  }

  before(async () => {
    [masterStatePda] = PublicKey.findProgramAddressSync(
      [MASTER_SEED],
      program.programId
    );
    [rolesStatePda] = PublicKey.findProgramAddressSync(
      [ROLES_STATE_SEED],
      program.programId
    );

    // Airdrop a todos los signers usados por tests.
    // Esto evita fallos de simulación tipo:
    // "Attempt to debit an account but found no record of a prior credit".
    await fundKeypair(upgradeAuthorityKp, 2);
    await fundKeypair(ownerKeypair, 2);
    await fundKeypair(adminKeypair, 2);
    await fundKeypair(executorKeypair, 2);
    await fundKeypair(extraAdminUser, 2);
    await fundKeypair(extraExecutorUser, 2);
    await fundKeypair(unauthorizedUser, 2);
  });

  /** Con roles: solo owner/admin pueden gobernar (pause, grant, revoke, set_authority). */
  async function hasRoles(): Promise<boolean> {
    const m = await program.account.masterState.fetch(masterStatePda);
    return m.rolesState != null;
  }

  async function pauseProtocolRpc(paused: boolean): Promise<string> {
    const m = await program.account.masterState.fetch(masterStatePda);
    const acc: Record<string, PublicKey> = { masterState: masterStatePda };
    if (m.rolesState != null) acc.rolesState = rolesStatePda;

    try {
      if (m.rolesState != null) {
        return await (program.methods as any)
          .pauseProtocol(paused)
          .accounts({
            ...acc,
            signer: ownerKeypair.publicKey,
          })
          .signers([ownerKeypair])
          .rpc();
      }
      return await (program.methods as any)
        .pauseProtocol(paused)
        .accounts({
          ...acc,
          signer: authority.publicKey,
        })
        .rpc();
    } catch (err: any) {
      // Ayuda a depurar el motivo real del fallo de simulación.
      if (typeof err?.getLogs === "function") {
        try {
          const logs = await err.getLogs();
          console.error("\n[pauseProtocolRpc] getLogs():\n", logs);
        } catch (e) {
          // ignore
        }
      }
      throw err;
    }
  }

  async function ensureProtocolActive(): Promise<void> {
    const m = await program.account.masterState.fetch(masterStatePda);
    if (m.isActive) return;
    await pauseProtocolRpc(false);
  }

  /** Grant / revoke con gobernanza: Owner si hay roles; si no, authority. */
  async function rpcOwnerGovernance(
    call: (signer: PublicKey, signers: Keypair[]) => Promise<string>
  ): Promise<string> {
    if (await hasRoles()) {
      return call(ownerKeypair.publicKey, [ownerKeypair]);
    }
    return call(authority.publicKey, []);
  }

  describe("initialize_master", () => {
    it("inicializa MasterState o valida estado existente", async () => {
      let already = false;
      try {
        await program.account.masterState.fetch(masterStatePda);
        already = true;
      } catch (e: unknown) {
        const err = e as { message?: string };
        if (!err.message?.includes("Account does not exist")) throw e;
      }

      if (already) {
        const ms = await program.account.masterState.fetch(masterStatePda);
        expect(ms.isActive !== undefined).to.be.true;
        return;
      }

      const version = 1;
      await (program.methods as any)
        .initializeMaster(version)
        .accounts({
          authority: authority.publicKey,
          upgradeAuthority: upgradeAuthorityKp.publicKey,
          masterState: masterStatePda,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .rpc();

      const ms = await program.account.masterState.fetch(masterStatePda);
      expect(ms.authority.toString()).to.equal(authority.publicKey.toString());
      expect(ms.version).to.equal(version);
      expect(ms.rolesState).to.be.null;
    });

    it("InvalidProtocolVersion (version 0) solo sin Master previo", async () => {
      let exists = false;
      try {
        await program.account.masterState.fetch(masterStatePda);
        exists = true;
      } catch {
        exists = false;
      }
      if (exists) {
        console.log("   [skip] Master ya existe.");
        return;
      }
      try {
        await (program.methods as any)
          .initializeMaster(0)
          .accounts({
            authority: authority.publicKey,
            upgradeAuthority: upgradeAuthorityKp.publicKey,
            masterState: masterStatePda,
            systemProgram: anchor.web3.SystemProgram.programId,
          })
          .rpc();
        expect.fail("esperaba InvalidProtocolVersion");
      } catch (err: unknown) {
        expect(String(err)).to.match(
          /InvalidProtocolVersion|Invalid protocol|custom program error|0x1774/i
        );
      }
    });

    it("ZeroAddress si upgradeAuthority es default (sin Master previo)", async () => {
      let exists = false;
      try {
        await program.account.masterState.fetch(masterStatePda);
        exists = true;
      } catch {
        exists = false;
      }
      if (exists) {
        console.log("   [skip] Master ya existe.");
        return;
      }
      try {
        await (program.methods as any)
          .initializeMaster(1)
          .accounts({
            authority: authority.publicKey,
            upgradeAuthority: PublicKey.default,
            masterState: masterStatePda,
            systemProgram: anchor.web3.SystemProgram.programId,
          })
          .rpc();
        expect.fail("esperaba ZeroAddress");
      } catch (err: unknown) {
        expect(String(err)).to.match(
          /ZeroAddress|0x1770|custom program error/i
        );
      }
    });
  });

  describe("initialize_roles", () => {
    it("inicializa o valida RolesState (.env keypairs)", async () => {
      const masterState = await program.account.masterState.fetch(
        masterStatePda
      );
      if (masterState.rolesState) {
        const rs = await program.account.rolesState.fetch(rolesStatePda);
        expect(rs.owner.toString()).to.equal(ownerKeypair.publicKey.toString());
        expect(rs.admins.map((p: PublicKey) => p.toString())).to.include(
          adminKeypair.publicKey.toString()
        );
        expect(rs.executors.map((p: PublicKey) => p.toString())).to.include(
          executorKeypair.publicKey.toString()
        );
        return;
      }

      await (program.methods as any)
        .initializeRoles(
          ownerKeypair.publicKey,
          adminKeypair.publicKey,
          executorKeypair.publicKey
        )
        .accounts({
          authority: authority.publicKey,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
          systemProgram: anchor.web3.SystemProgram.programId,
        })
        .rpc();

      const rs = await program.account.rolesState.fetch(rolesStatePda);
      expect(rs.owner.toString()).to.equal(ownerKeypair.publicKey.toString());
    });

    it("initialize_roles duplicado falla (InvalidAuthority)", async () => {
      const masterState = await program.account.masterState.fetch(
        masterStatePda
      );
      if (!masterState.rolesState) {
        console.log("   [skip] Sin roles previos.");
        return;
      }
      try {
        await (program.methods as any)
          .initializeRoles(
            ownerKeypair.publicKey,
            adminKeypair.publicKey,
            executorKeypair.publicKey
          )
          .accounts({
            authority: authority.publicKey,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
            systemProgram: anchor.web3.SystemProgram.programId,
          })
          .rpc();
        expect.fail("esperaba error al reinicializar roles");
      } catch (err: unknown) {
        expect(String(err)).to.match(
          /InvalidAuthority|Unauthorized|already in use|custom program error/i
        );
      }
    });

    it("ZeroAddress en owner si roles no existen", async () => {
      const masterState = await program.account.masterState.fetch(
        masterStatePda
      );
      if (masterState.rolesState) return;

      try {
        await (program.methods as any)
          .initializeRoles(
            PublicKey.default,
            adminKeypair.publicKey,
            executorKeypair.publicKey
          )
          .accounts({
            authority: authority.publicKey,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
            systemProgram: anchor.web3.SystemProgram.programId,
          })
          .rpc();
        expect.fail("esperaba ZeroAddress");
      } catch (err: unknown) {
        expect(String(err)).to.match(/ZeroAddress|0x1770/i);
      }
    });
  });

  describe("update_roles_owner", () => {
    it("transfiere owner y revierte (solo el owner actual puede firmar)", async () => {
      const masterState = await program.account.masterState.fetch(
        masterStatePda
      );
      if (!masterState.rolesState) {
        console.log("   [skip] Sin RolesState.");
        return;
      }

      const tmp = Keypair.generate();
      await fundKeypair(tmp, 0.05);

      await (program.methods as any)
        .updateRolesOwner(tmp.publicKey)
        .accounts({
          signer: ownerKeypair.publicKey,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .signers([ownerKeypair])
        .rpc();

      let rs = await program.account.rolesState.fetch(rolesStatePda);
      expect(rs.owner.toString()).to.equal(tmp.publicKey.toString());

      await (program.methods as any)
        .updateRolesOwner(ownerKeypair.publicKey)
        .accounts({
          signer: tmp.publicKey,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .signers([tmp])
        .rpc();

      rs = await program.account.rolesState.fetch(rolesStatePda);
      expect(rs.owner.toString()).to.equal(ownerKeypair.publicKey.toString());
    });
  });

  describe("pause_protocol", () => {
    beforeEach(async () => {
      await ensureProtocolActive();
    });

    it("pausa con Owner (gobierno con roles)", async () => {
      if (!(await hasRoles())) {
        await pauseProtocolRpc(true);
        const u = await program.account.masterState.fetch(masterStatePda);
        expect(u.isActive).to.be.false;
        await pauseProtocolRpc(false);
        return;
      }
      await (program.methods as any)
        .pauseProtocol(true)
        .accounts({
          signer: ownerKeypair.publicKey,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .signers([ownerKeypair])
        .rpc();
      const u = await program.account.masterState.fetch(masterStatePda);
      expect(u.isActive).to.be.false;
    });

    it("reanuda con Owner", async () => {
      await pauseProtocolRpc(false);
      const u = await program.account.masterState.fetch(masterStatePda);
      expect(u.isActive).to.be.true;
    });

    it("pausa con Admin (.env)", async () => {
      if (!(await hasRoles())) return;
      await ensureProtocolActive();
      await (program.methods as any)
        .pauseProtocol(true)
        .accounts({
          signer: adminKeypair.publicKey,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .signers([adminKeypair])
        .rpc();
      expect((await program.account.masterState.fetch(masterStatePda)).isActive)
        .to.be.false;
      await pauseProtocolRpc(false);
    });

    it("authority sin ser owner/admin no puede pausar si hay roles", async () => {
      if (!(await hasRoles())) return;
      await ensureProtocolActive();
      try {
        await (program.methods as any)
          .pauseProtocol(true)
          .accounts({
            signer: authority.publicKey,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
          })
          .rpc();
        expect.fail("esperaba Unauthorized");
      } catch (err: unknown) {
        expect(String(err)).to.match(/Unauthorized|InvalidAuthority|0x1773/i);
      }
    });
  });

  describe("set_authority", () => {
    beforeEach(async () => {
      await ensureProtocolActive();
    });

    it("no autorizado falla", async () => {
      const m = await program.account.masterState.fetch(masterStatePda);
      const acc: Record<string, PublicKey> = {
        signer: unauthorizedUser.publicKey,
        masterState: masterStatePda,
      };
      if (m.rolesState) acc.rolesState = rolesStatePda;
      try {
        await (program.methods as any)
          .setAuthority(unauthorizedUser.publicKey)
          .accounts(acc)
          .signers([unauthorizedUser])
          .rpc();
        expect.fail("esperaba Unauthorized");
      } catch (err: unknown) {
        expect(String(err)).to.match(/Unauthorized|InvalidAuthority/i);
      }
    });

    it("ZeroAddress en new_authority", async () => {
      if (!(await hasRoles())) return;
      try {
        await (program.methods as any)
          .setAuthority(PublicKey.default)
          .accounts({
            signer: ownerKeypair.publicKey,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
          })
          .signers([ownerKeypair])
          .rpc();
        expect.fail("esperaba ZeroAddress");
      } catch (err: unknown) {
        expect(String(err)).to.match(/ZeroAddress|0x1770/i);
      }
    });

    it("Owner rota authority y restaura (con roles)", async () => {
      if (!(await hasRoles())) {
        console.log("   [skip] Requiere RolesState.");
        return;
      }
      const temp = Keypair.generate();
      await (program.methods as any)
        .setAuthority(temp.publicKey)
        .accounts({
          signer: ownerKeypair.publicKey,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .signers([ownerKeypair])
        .rpc();
      let ms = await program.account.masterState.fetch(masterStatePda);
      expect(ms.authority.toString()).to.equal(temp.publicKey.toString());

      await (program.methods as any)
        .setAuthority(authority.publicKey)
        .accounts({
          signer: ownerKeypair.publicKey,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .signers([ownerKeypair])
        .rpc();
      ms = await program.account.masterState.fetch(masterStatePda);
      expect(ms.authority.toString()).to.equal(authority.publicKey.toString());
    });
  });

  describe("set_upgrade_authority", () => {
    beforeEach(async () => {
      await ensureProtocolActive();
    });

    it("upgrade authority actual rota y restaura", async () => {
      const ms0 = await program.account.masterState.fetch(masterStatePda);
      const currentUpgrade = ms0.upgradeAuthority;
      const next = Keypair.generate();

      const currentUpgradeKp = findKeypairForPubkey(currentUpgrade);
      if (!currentUpgradeKp) {
        console.log(
          "   [skip] No tengo Keypair para master.upgradeAuthority real. "
        );
        return;
      }

      await (program.methods as any)
        .setUpgradeAuthority(next.publicKey)
        .accounts({
          signer: currentUpgradeKp.publicKey,
          masterState: masterStatePda,
        })
        .signers([currentUpgradeKp])
        .rpc();

      let ms = await program.account.masterState.fetch(masterStatePda);
      expect(ms.upgradeAuthority.toString()).to.equal(
        next.publicKey.toString()
      );

      // No cambiar el provider a `next`: su keypair no tiene SOL y sería fee payer → tx falla en devnet.
      // El pagador de fees sigue siendo ANCHOR_WALLET; `next` solo firma como upgrade_authority.
      await (program.methods as any)
        .setUpgradeAuthority(currentUpgrade)
        .accounts({
          signer: next.publicKey,
          masterState: masterStatePda,
        })
        .signers([next])
        .rpc();

      ms = await program.account.masterState.fetch(masterStatePda);
      expect(ms.upgradeAuthority.toString()).to.equal(
        currentUpgrade.toString()
      );
    });

    it("ZeroAddress falla", async () => {
      try {
        await (program.methods as any)
          .setUpgradeAuthority(PublicKey.default)
          .accounts({
            signer: authority.publicKey,
            masterState: masterStatePda,
          })
          .rpc();
        expect.fail("esperaba ZeroAddress");
      } catch (err: unknown) {
        expect(String(err)).to.match(/ZeroAddress|0x1770/i);
      }
    });

    it("firmante que no es upgrade_authority falla", async () => {
      try {
        await (program.methods as any)
          .setUpgradeAuthority(Keypair.generate().publicKey)
          .accounts({
            signer: unauthorizedUser.publicKey,
            masterState: masterStatePda,
          })
          .signers([unauthorizedUser])
          .rpc();
        expect.fail("esperaba InvalidUpgradeAuthority");
      } catch (err: unknown) {
        expect(String(err)).to.match(
          /InvalidUpgradeAuthority|Invalid upgrade|Unauthorized/i
        );
      }
    });
  });

  describe("set_authority_by_upgrade_authority", () => {
    beforeEach(async () => {
      await ensureProtocolActive();
    });

    it("upgrade authority rota master.authority y Owner restaura", async () => {
      if (!(await hasRoles())) {
        console.log("   [skip] Requiere roles para restaurar vía Owner.");
        return;
      }
      const temp = Keypair.generate();

      const ms0 = await program.account.masterState.fetch(masterStatePda);
      const currentUpgradeKp = findKeypairForPubkey(ms0.upgradeAuthority);
      if (!currentUpgradeKp) {
        console.log(
          "   [skip] No tengo Keypair para master.upgradeAuthority real."
        );
        return;
      }

      await (program.methods as any)
        .setAuthorityByUpgradeAuthority(temp.publicKey)
        .accounts({
          signer: currentUpgradeKp.publicKey,
          masterState: masterStatePda,
        })
        .signers([currentUpgradeKp])
        .rpc();

      let ms = await program.account.masterState.fetch(masterStatePda);
      expect(ms.authority.toString()).to.equal(temp.publicKey.toString());

      await (program.methods as any)
        .setAuthority(authority.publicKey)
        .accounts({
          signer: ownerKeypair.publicKey,
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .signers([ownerKeypair])
        .rpc();

      ms = await program.account.masterState.fetch(masterStatePda);
      expect(ms.authority.toString()).to.equal(authority.publicKey.toString());
    });

    it("ZeroAddress falla", async () => {
      const ms0 = await program.account.masterState.fetch(masterStatePda);
      const currentUpgradeKp = findKeypairForPubkey(ms0.upgradeAuthority);
      if (!currentUpgradeKp) {
        console.log(
          "   [skip] No tengo Keypair para master.upgradeAuthority real."
        );
        return;
      }
      try {
        await (program.methods as any)
          .setAuthorityByUpgradeAuthority(PublicKey.default)
          .accounts({
            signer: currentUpgradeKp.publicKey,
            masterState: masterStatePda,
          })
          .signers([currentUpgradeKp])
          .rpc();
        expect.fail("esperaba ZeroAddress");
      } catch (err: unknown) {
        expect(String(err)).to.match(/ZeroAddress|0x1770/i);
      }
    });
  });

  describe("grant_role / revoke_role", () => {
    beforeEach(async () => {
      await ensureProtocolActive();
    });

    it("Owner concede Admin extra", async () => {
      if (!(await hasRoles())) return;
      await rpcOwnerGovernance((signer, signers) =>
        (program.methods as any)
          .grantRole(roleAdmin, extraAdminUser.publicKey)
          .accounts({
            signer,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
          })
          .signers(signers)
          .rpc()
      );
      const rs = await program.account.rolesState.fetch(rolesStatePda);
      expect(rs.admins.map((p: PublicKey) => p.toString())).to.include(
        extraAdminUser.publicKey.toString()
      );
    });

    it("Owner concede Executor extra", async () => {
      if (!(await hasRoles())) return;
      await rpcOwnerGovernance((signer, signers) =>
        (program.methods as any)
          .grantRole(roleExecutor, extraExecutorUser.publicKey)
          .accounts({
            signer,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
          })
          .signers(signers)
          .rpc()
      );
      const rs = await program.account.rolesState.fetch(rolesStatePda);
      expect(rs.executors.map((p: PublicKey) => p.toString())).to.include(
        extraExecutorUser.publicKey.toString()
      );
    });

    it("grant Owner prohibido (NotValidRole)", async () => {
      if (!(await hasRoles())) return;
      try {
        await rpcOwnerGovernance((signer, signers) =>
          (program.methods as any)
            .grantRole(roleOwner, extraAdminUser.publicKey)
            .accounts({
              signer,
              masterState: masterStatePda,
              rolesState: rolesStatePda,
            })
            .signers(signers)
            .rpc()
        );
        expect.fail("NotValidRole");
      } catch (err: unknown) {
        expect(String(err)).to.match(/NotValidRole|0x1771/i);
      }
    });

    it("grant ZeroAddress usuario", async () => {
      if (!(await hasRoles())) return;
      try {
        await rpcOwnerGovernance((signer, signers) =>
          (program.methods as any)
            .grantRole(roleAdmin, PublicKey.default)
            .accounts({
              signer,
              masterState: masterStatePda,
              rolesState: rolesStatePda,
            })
            .signers(signers)
            .rpc()
        );
        expect.fail("ZeroAddress");
      } catch (err: unknown) {
        expect(String(err)).to.match(/ZeroAddress|0x1770/i);
      }
    });

    it("Executor no puede grant Admin", async () => {
      if (!(await hasRoles())) return;
      try {
        await (program.methods as any)
          .grantRole(roleAdmin, Keypair.generate().publicKey)
          .accounts({
            signer: executorKeypair.publicKey,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
          })
          .signers([executorKeypair])
          .rpc();
        expect.fail("Unauthorized");
      } catch (err: unknown) {
        expect(String(err)).to.match(/Unauthorized|InvalidAuthority/i);
      }
    });

    it("Owner revoca Admin extra", async () => {
      if (!(await hasRoles())) return;
      await rpcOwnerGovernance((signer, signers) =>
        (program.methods as any)
          .revokeRole(roleAdmin, extraAdminUser.publicKey)
          .accounts({
            signer,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
          })
          .signers(signers)
          .rpc()
      );
      const rs = await program.account.rolesState.fetch(rolesStatePda);
      expect(rs.admins.map((p: PublicKey) => p.toString())).to.not.include(
        extraAdminUser.publicKey.toString()
      );
    });

    it("Owner revoca Executor extra", async () => {
      if (!(await hasRoles())) return;
      await rpcOwnerGovernance((signer, signers) =>
        (program.methods as any)
          .revokeRole(roleExecutor, extraExecutorUser.publicKey)
          .accounts({
            signer,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
          })
          .signers(signers)
          .rpc()
      );
      const rs = await program.account.rolesState.fetch(rolesStatePda);
      expect(rs.executors.map((p: PublicKey) => p.toString())).to.not.include(
        extraExecutorUser.publicKey.toString()
      );
    });

    it("revoke Owner prohibido", async () => {
      if (!(await hasRoles())) return;
      try {
        await rpcOwnerGovernance((signer, signers) =>
          (program.methods as any)
            .revokeRole(roleOwner, ownerKeypair.publicKey)
            .accounts({
              signer,
              masterState: masterStatePda,
              rolesState: rolesStatePda,
            })
            .signers(signers)
            .rpc()
        );
        expect.fail("NotValidRole");
      } catch (err: unknown) {
        expect(String(err)).to.match(/NotValidRole|0x1771/i);
      }
    });

    it("CannotRemoveSelf (admin revoca a sí mismo)", async () => {
      if (!(await hasRoles())) return;
      const rs = await program.account.rolesState.fetch(rolesStatePda);
      if (
        !rs.admins
          .map((p: PublicKey) => p.toString())
          .includes(adminKeypair.publicKey.toString())
      ) {
        console.log("   [skip] admin .env no en lista.");
        return;
      }
      const tempProv = createProviderWithKeypair(
        provider.connection,
        adminKeypair
      );
      anchor.setProvider(tempProv);
      try {
        await (program.methods as any)
          .revokeRole(roleAdmin, adminKeypair.publicKey)
          .accounts({
            signer: adminKeypair.publicKey,
            masterState: masterStatePda,
            rolesState: rolesStatePda,
          })
          .signers([adminKeypair])
          .rpc();
        expect.fail("CannotRemoveSelf");
      } catch (err: unknown) {
        expect(String(err)).to.match(/CannotRemoveSelf|0x1772/i);
      }
      anchor.setProvider(provider);
    });
  });

  describe("assert_* (CPI / vistas)", () => {
    beforeEach(async () => {
      await ensureProtocolActive();
    });

    it("assert_master_active OK si activo", async () => {
      await (program.methods as any)
        .assertMasterActive()
        .accounts({ masterState: masterStatePda })
        .rpc();
    });

    it("assert_master_active falla si pausado (ProtocolPaused)", async () => {
      await pauseProtocolRpc(true);
      try {
        await (program.methods as any)
          .assertMasterActive()
          .accounts({ masterState: masterStatePda })
          .rpc();
        expect.fail("ProtocolPaused");
      } catch (err: unknown) {
        expect(String(err)).to.match(
          /ProtocolPaused|Protocol is paused|paused/i
        );
      } finally {
        await pauseProtocolRpc(false);
      }
    });

    it("assert_owner OK", async () => {
      if (!(await hasRoles())) return;
      await (program.methods as any)
        .assertOwner(ownerKeypair.publicKey)
        .accounts({
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .rpc();
    });

    it("assert_owner falla para pubkey incorrecta", async () => {
      if (!(await hasRoles())) return;
      try {
        await (program.methods as any)
          .assertOwner(Keypair.generate().publicKey)
          .accounts({
            masterState: masterStatePda,
            rolesState: rolesStatePda,
          })
          .rpc();
        expect.fail("InvalidAuthority");
      } catch (err: unknown) {
        expect(String(err)).to.match(/InvalidAuthority|Unauthorized/i);
      }
    });

    it("assert_admin OK (admin .env)", async () => {
      if (!(await hasRoles())) return;
      await (program.methods as any)
        .assertAdmin(adminKeypair.publicKey)
        .accounts({
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .rpc();
    });

    it("assert_executor OK (.env)", async () => {
      if (!(await hasRoles())) return;
      await (program.methods as any)
        .assertExecutor(executorKeypair.publicKey)
        .accounts({
          masterState: masterStatePda,
          rolesState: rolesStatePda,
        })
        .rpc();
    });

    it("assert_executor falla para random", async () => {
      if (!(await hasRoles())) return;
      try {
        await (program.methods as any)
          .assertExecutor(Keypair.generate().publicKey)
          .accounts({
            masterState: masterStatePda,
            rolesState: rolesStatePda,
          })
          .rpc();
        expect.fail("InvalidAuthority");
      } catch (err: unknown) {
        expect(String(err)).to.match(/InvalidAuthority/i);
      }
    });
  });
});

import * as fs from "fs";
import { Keypair, PublicKey } from "@solana/web3.js";
import * as anchor from "@coral-xyz/anchor";
import {
  getCommitment,
  getConnection,
  getMasterProgramId,
  resolveMasterIdlPath,
} from "../config/solana";
import { logger } from "../utils/logger";

export type MasterStateRead = {
  authority: string;
  upgradeAuthority: string;
  isActive: boolean;
  version: number;
  rolesState: string | null;
  owner: string | null;
};

export class SolanaService {
  private static masterProgram: anchor.Program | null = null;

  private static getMasterProgram(): anchor.Program {
    if (this.masterProgram) {
      return this.masterProgram;
    }
    const idlPath = resolveMasterIdlPath();
    if (!fs.existsSync(idlPath)) {
      throw new Error(
        `IDL no encontrada: ${idlPath}. Ejecuta \`anchor build\` en la raíz del monorepo o define MERSO_MASTER_RWA_IDL_PATH.`
      );
    }
    const connection = getConnection();
    const programId = getMasterProgramId();
    const idlRaw = JSON.parse(fs.readFileSync(idlPath, "utf8")) as anchor.Idl & {
      address?: string;
    };
    idlRaw.address = programId.toBase58();
    const wallet = new anchor.Wallet(Keypair.generate());
    const provider = new anchor.AnchorProvider(connection, wallet, {
      commitment: getCommitment(),
    });
    this.masterProgram = new anchor.Program(idlRaw, provider);
    return this.masterProgram;
  }

  static deriveMasterStatePda(programId?: PublicKey): PublicKey {
    const pid = programId ?? getMasterProgramId();
    const [pda] = PublicKey.findProgramAddressSync([Buffer.from("master")], pid);
    return pda;
  }

  static deriveRolesStatePda(programId?: PublicKey): PublicKey {
    const pid = programId ?? getMasterProgramId();
    const [pda] = PublicKey.findProgramAddressSync([Buffer.from("roles_state")], pid);
    return pda;
  }

  /** Comprueba que exista el programa ejecutable on-chain. */
  static async assertMasterProgramDeployed(): Promise<void> {
    const connection = getConnection();
    const programId = getMasterProgramId();
    const info = await connection.getAccountInfo(programId);
    if (!info) {
      throw new Error(
        `Programa merso_master_rwa no desplegado o program ID inválido: ${programId.toBase58()}`
      );
    }
    if (!info.executable) {
      throw new Error(`La cuenta ${programId.toBase58()} no es un programa ejecutable`);
    }
  }

  /**
   * Lee la cuenta `MasterState` (PDA `master`) y opcionalmente `owner` desde `RolesState`.
   */
  static async getMasterState(): Promise<MasterStateRead> {
    await this.assertMasterProgramDeployed();
    const program = this.getMasterProgram();
    const programId = getMasterProgramId();
    const masterStatePda = this.deriveMasterStatePda(programId);
    const rolesStatePda = this.deriveRolesStatePda(programId);

    try {
      const state = await (
        program.account as {
          masterState: { fetch: (k: PublicKey) => Promise<unknown> };
        }
      ).masterState.fetch(masterStatePda);
      const s = state as Record<string, unknown>;
      const rolesStatePk = (s.rolesState ?? s.roles_state ?? null) as
        | PublicKey
        | null
        | undefined;

      let rolesState: string | null = null;
      let owner: string | null = null;
      if (rolesStatePk) {
        rolesState = rolesStatePda.toBase58();
        try {
          const rolesAccount = await (
            program.account as {
              rolesState: { fetch: (k: PublicKey) => Promise<unknown> };
            }
          ).rolesState.fetch(rolesStatePda);
          const r = rolesAccount as { owner?: PublicKey };
          if (r?.owner) {
            owner = r.owner.toBase58();
          }
        } catch {
          // Cuenta roles enlazada pero no legible en esta red
        }
      }

      const authority = s.authority as PublicKey;
      const upgradeAuthority = s.upgradeAuthority as PublicKey;
      return {
        authority: authority.toBase58(),
        upgradeAuthority: upgradeAuthority.toBase58(),
        isActive: Boolean(s.isActive ?? s.is_active),
        version: Number(s.version),
        rolesState,
        owner,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(
        "Error leyendo MasterState",
        err instanceof Error ? err : new Error(msg)
      );
      if (
        msg.includes("Account does not exist") ||
        msg.includes("Invalid account discriminator") ||
        msg.includes("could not find account")
      ) {
        throw new Error(
          "MasterState no existe en esta red; inicializa el programa master."
        );
      }
      throw new Error(`Failed to get master state: ${msg}`);
    }
  }
}

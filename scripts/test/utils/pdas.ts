import { PublicKey } from "@solana/web3.js";

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");

export function masterStatePda(programId: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync([MASTER_SEED], programId);
  return pda;
}

export function rolesStatePda(programId: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync([ROLES_STATE_SEED], programId);
  return pda;
}

/**
 * Cliente: `get_authorization_program` (merso_upfront_rwa) — ID fijo en merso_common.
 *
 * Uso:
 *   npx ts-node scripts/test/merso_upfront_rwa/get-authorization-program.ts
 */
import { getScriptProvider } from "../utils/provider";
import { getMersoUpfrontRwaProgram } from "../utils/program";
import { printOperationResult } from "../utils/limit-script-print";

async function main(): Promise<void> {
  const provider = await getScriptProvider();
  const upfront = getMersoUpfrontRwaProgram(provider);

  const tx = await (upfront.methods as any).getAuthorizationProgram().rpc();

  console.log("✅ get_authorization_program OK (ver msg / evento)");
  printOperationResult("get_authorization_program", tx, {
    nota: "Program id de autorización en logs on-chain y evento AuthorizationProgramRead",
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

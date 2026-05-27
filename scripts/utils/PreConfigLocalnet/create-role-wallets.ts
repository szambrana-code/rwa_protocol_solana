import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as anchor from "@coral-xyz/anchor";

type RoleName = "owner" | "admin" | "executor";

const ROLES: RoleName[] = ["owner", "admin", "executor"];

function expandHome(inputPath: string): string {
  if (inputPath.startsWith("~")) {
    return path.join(os.homedir(), inputPath.slice(1));
  }
  return inputPath;
}

function ensureDirectory(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function writeKeypairFile(
  filePath: string,
  keypair: anchor.web3.Keypair
): void {
  const secret = JSON.stringify(Array.from(keypair.secretKey));
  fs.writeFileSync(filePath, `${secret}\n`, { encoding: "utf-8", flag: "wx" });
}

function main(): void {
  const targetArg = process.argv[2] ?? "./wallets/roles";
  const targetDir = path.resolve(process.cwd(), expandHome(targetArg));
  ensureDirectory(targetDir);

  console.log("Creando wallets para roles...");
  console.log(`Directorio destino: ${targetDir}\n`);

  const envLines: string[] = [];

  for (const role of ROLES) {
    const fileName = `${role}.json`;
    const walletPath = path.join(targetDir, fileName);

    if (fs.existsSync(walletPath)) {
      const existing = anchor.web3.Keypair.fromSecretKey(
        new Uint8Array(JSON.parse(fs.readFileSync(walletPath, "utf-8")))
      );
      console.log(`- ${role.toUpperCase()}: ya existe -> ${walletPath}`);
      console.log(`  PublicKey: ${existing.publicKey.toBase58()}\n`);
      envLines.push(
        `RWA_${role.toUpperCase()}_PUBKEY=${existing.publicKey.toBase58()}`
      );
      continue;
    }

    const keypair = anchor.web3.Keypair.generate();
    writeKeypairFile(walletPath, keypair);

    console.log(`- ${role.toUpperCase()}: creada -> ${walletPath}`);
    console.log(`  PublicKey: ${keypair.publicKey.toBase58()}\n`);

    envLines.push(
      `RWA_${role.toUpperCase()}_PUBKEY=${keypair.publicKey.toBase58()}`
    );
  }

  console.log("Variables para .env:");
  for (const line of envLines) {
    console.log(line);
  }

  console.log("\nListo.");
  console.log("Puedes ejecutar:");
  console.log("npm run wallets:roles:create");
  console.log(
    "npm run wallet:init-devnet   # incluye roles + squads + test customer/user"
  );
}

main();

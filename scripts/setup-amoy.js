const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ethers } = require("ethers");

/** Create dedicated test-only keys without displaying secrets or overwriting a file. */
function setupAmoy(file = path.join(__dirname, "..", ".env.amoy")) {
  const deployer = ethers.Wallet.createRandom();
  const oracle = ethers.Wallet.createRandom();
  const contents = [
    "# Amoy testnet only. Never use these wallets for real funds or commit this file.",
    "AMOY_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com",
    `PRIVATE_KEY=${deployer.privateKey}`,
    `ORACLE_PRIVATE_KEY=${oracle.privateKey}`,
    `ORACLE_API_TOKEN=${crypto.randomBytes(32).toString("base64url")}`,
    "ORACLE_URL=http://127.0.0.1:8787",
    "# Configure an existing Kubo RPC endpoint. Never expose its admin API publicly.",
    "IPFS_API_URL=",
    "IPFS_API_AUTHORIZATION=",
    "IPFS_GATEWAY_URL=https://trustless-gateway.link/ipfs/",
    "",
  ].join("\n");
  fs.writeFileSync(file, contents, { flag: "wx", mode: 0o600 });
  return { file, deployer: deployer.address, oracle: oracle.address };
}

if (require.main === module) {
  try {
    const result = setupAmoy();
    console.log(`Created ${result.file} with owner-only permissions. No secrets are printed.`);
    console.log(`Deployer / arbiter: ${result.deployer}`);
    console.log(`Oracle signer:     ${result.oracle}`);
    console.log("Fund BOTH addresses with faucet POL, then configure IPFS_API_URL locally.");
    console.log("These wallets are for Amoy only. Keep .env.amoy private and backed up.");
  } catch (e) {
    console.error(e.code === "EEXIST" ? ".env.amoy already exists; refusing to overwrite wallet keys." : "Could not create .env.amoy; check directory permissions.");
    process.exitCode = 1;
  }
}

module.exports = { setupAmoy };

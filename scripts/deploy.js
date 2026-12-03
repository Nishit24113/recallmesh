/**
 * Deploys and wires the five RecallMesh contracts, then writes the addresses to
 *   - deployments/<network>.json   (used by seed.js and the oracle service)
 *   - ui/src/deployments.json      (used by the dApp)
 *
 *   npx hardhat run scripts/deploy.js --network localhost
 *   npx hardhat run scripts/deploy.js --network amoy
 *
 * Roles (env overrides):
 *   ORACLE_ADDRESS   lab/regulator signer. Default: address of ORACLE_PRIVATE_KEY, or
 *                    Hardhat account #1 locally. Amoy requires a separate oracle key.
 *   ARBITER_ADDRESS  dispute arbiter. Default: deployer.
 * Parameters:
 *   BOND_PER_UNIT (in ETH/POL; default 0.01 local, 0.0001 on testnets)
 *   LIABILITY_PERIOD_DAYS (default 30)
 *   CHALLENGE_WINDOW_SECONDS (default 3 days local; 15 minutes on testnets so a live demo
 *                             can auto-uphold without waiting days)
 */
const hre = require("hardhat");
const fs = require("fs");
const path = require("path");
const { deploySystem } = require("./lib/system.js");
const { assertAmoy, keyAddress, same, publicAddress, dedicatedAddress, httpBase } = require("./preflight-amoy.js");

function guardDeployment(networkName, chainId, env, deployer) {
  const local = ["hardhat", "localhost"].includes(networkName);
  if (local) {
    if (BigInt(chainId) !== 31337n) throw new Error("Local deployment requires chain 31337");
    return;
  }
  assertAmoy(chainId);
  if (networkName !== "amoy") throw new Error("Only local networks and configured amoy are supported");
  if (!same(keyAddress(env.PRIVATE_KEY), deployer)) throw new Error("PRIVATE_KEY does not match deployer");
  if (same(keyAddress(env.ORACLE_PRIVATE_KEY, "ORACLE_PRIVATE_KEY"), deployer)) throw new Error("Oracle signer must differ from deployer");
  if (env.AMOY_SEND_TRANSACTIONS !== "1") throw new Error("Preview first; deployment requires explicit AMOY_SEND_TRANSACTIONS=1 approval");
}

async function deploymentReceipts(provider, sys, deployer, firstBlock, firstNonce) {
  const contracts = Object.values(sys);
  const byAddress = new Map(await Promise.all(contracts.map(async (c) => [(await c.getAddress()).toLowerCase(), c])));
  const lastBlock = Number(BigInt(await provider.send("eth_blockNumber", [])));
  if (lastBlock - firstBlock > 2000) throw new Error("Deployment receipt scan exceeds 2000 blocks; inspect receipts manually");
  const transactions = [];
  for (let n = firstBlock; n <= lastBlock; n++) {
    const block = await provider.getBlock(n, true);
    for (const tx of block.prefetchedTransactions) {
      const hash = tx.hash;
      if (!same(tx.from, deployer) || tx.nonce < firstNonce) continue;
      const target = tx.to && byAddress.get(tx.to.toLowerCase());
      const deployed = !tx.to && contracts.find((c) => c.deploymentTransaction().hash === hash);
      if (!target && !deployed) continue;
      const receipt = await provider.getTransactionReceipt(hash);
      if (!receipt || receipt.status !== 1) throw new Error("Deployment/wiring receipt failed or missing");
      const action = target ? target.interface.parseTransaction({ data: tx.data, value: tx.value }).name : "deploy";
      transactions.push({ action, address: receipt.contractAddress || tx.to, hash: receipt.hash,
        blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed.toString(), gasPriceWei: receipt.gasPrice.toString(),
        feeWei: receipt.fee.toString() });
    }
  }
  for (const c of contracts) if (!transactions.some((t) => t.hash === c.deploymentTransaction().hash)) throw new Error("Missing contract deployment receipt");
  return transactions;
}

const EXPLORERS = { 80002: "https://amoy.polygonscan.com" };
const PUBLIC_RPC = { 80002: "https://polygon-amoy-bor-rpc.publicnode.com" };

async function main() {
  const { ethers, network } = hre;
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  const isLocal = ["hardhat", "localhost"].includes(network.name);
  const chainId = Number(BigInt(await ethers.provider.send("eth_chainId", [])));
  guardDeployment(network.name, chainId, process.env, deployer?.address);

  const oracle =
    process.env.ORACLE_ADDRESS ||
    (process.env.ORACLE_PRIVATE_KEY && new ethers.Wallet(process.env.ORACLE_PRIVATE_KEY).address) ||
    (isLocal ? signers[1].address : undefined);
  const arbiter = process.env.ARBITER_ADDRESS || deployer.address;
  if (!publicAddress(oracle) || !publicAddress(arbiter)) throw new Error("ORACLE_ADDRESS and ARBITER_ADDRESS must be nonzero addresses");
  if (!isLocal) {
    dedicatedAddress(oracle, "ORACLE_ADDRESS");
    dedicatedAddress(arbiter, "ARBITER_ADDRESS");
    if (process.env.ORACLE_PRIVATE_KEY && !same(oracle, keyAddress(process.env.ORACLE_PRIVATE_KEY, "ORACLE_PRIVATE_KEY"))) throw new Error("ORACLE_ADDRESS does not match ORACLE_PRIVATE_KEY");
  }
  const bondPerUnit = ethers.parseEther(process.env.BOND_PER_UNIT || (isLocal ? "0.01" : "0.0001"));
  const liabilityPeriod = Number(process.env.LIABILITY_PERIOD_DAYS || 30) * 24 * 60 * 60;
  const challengeWindow = Number(process.env.CHALLENGE_WINDOW_SECONDS || (isLocal ? 3 * 24 * 60 * 60 : 15 * 60));

  console.log(`Network:  ${network.name} (chain ${chainId})`);
  console.log(`Deployer: ${deployer.address}`);
  console.log(`Oracle:   ${oracle}`);
  console.log(`Arbiter:  ${arbiter}`);

  const deployBlock = await ethers.provider.getBlockNumber();
  const firstNonce = await deployer.getNonce();
  const sys = await deploySystem(ethers, {
    admin: deployer,
    oracle,
    arbiter,
    bondPerUnit,
    liabilityPeriod,
    challengeWindow,
  });

  const addr = async (c) => c.getAddress();
  const deployments = {
    network: network.name,
    chainId,
    rpcUrl: isLocal ? "http://127.0.0.1:8545" : PUBLIC_RPC[chainId] || "",
    explorer: EXPLORERS[chainId] || "",
    oracleUrl: new URL(httpBase(process.env.ORACLE_URL || "http://127.0.0.1:8787", "ORACLE_URL")).origin,
    deployBlock,
    deployer: deployer.address,
    oracle,
    arbiter,
    bondPerUnit: bondPerUnit.toString(),
    liabilityPeriod,
    challengeWindow,
    ActorRegistry: await addr(sys.actors),
    LotRegistry: await addr(sys.lots),
    LiabilityBond: await addr(sys.bond),
    DisputeModule: await addr(sys.disputes),
    RecallEngine: await addr(sys.engine),
    transactions: await deploymentReceipts(ethers.provider, sys, deployer.address, deployBlock, firstNonce),
  };

  for (const k of ["ActorRegistry", "LotRegistry", "LiabilityBond", "DisputeModule", "RecallEngine"]) {
    console.log(`${k.padEnd(14)} ${deployments[k]}`);
  }

  for (const tx of deployments.transactions) console.log(`${tx.action} ${tx.address} ${tx.hash} gas=${tx.gasUsed}`);
  const json = JSON.stringify(deployments, null, 2) + "\n";
  const depDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(depDir, { recursive: true });
  fs.writeFileSync(path.join(depDir, `${network.name}.json`), json);
  console.log(`Wrote deployments/${network.name}.json`);

  // The UI reads this file; it is only meaningful for a persistent network.
  if (network.name !== "hardhat") {
    fs.writeFileSync(path.join(__dirname, "..", "ui", "src", "deployments.json"), json);
    console.log("Wrote ui/src/deployments.json");
  }
}

if (require.main === module) main().catch(() => {
  console.error("Deployment failed; check chain 80002, dedicated PRIVATE_KEY, addresses, funds, and explicit AMOY_SEND_TRANSACTIONS=1 approval. Upstream details withheld to protect credentials.");
  process.exitCode = 1;
});
module.exports = { guardDeployment, deploymentReceipts };

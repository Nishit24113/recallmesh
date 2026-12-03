/* Read-only Amoy readiness. Never prints environment values or upstream errors. */
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const ROOT = path.join(__dirname, "..");
const CONTRACTS = ["ActorRegistry", "LotRegistry", "LiabilityBond", "DisputeModule", "RecallEngine"];
const DEV_ADDRESSES = new Set([
  "f39fd6e51aad88f6f4ce6ab8827279cfffb92266", "70997970c51812dc3a010c7d01b50e0d17dc79c8",
  "3c44cdddb6a900fa2b585dd299e03d12fa4293bc", "90f79bf6eb2c4f870365e785982e1f101e93b906",
  "15d34aaf54267db7d7c367839aaf71a00a2c6a65", "9965507d1a55bcc2695c58ba16fb37d819b0a4dc",
  "976ea74026e726554db657fa54763abd0c3a0aa9", "14dc79964da2c08b23698b3d3cc7ca32193d9955",
  "23618e81e3f5cdf7f54c3d65f7fbc0abf5b21e8f", "a0ee7a142d267c1f36714e4a8f75612f20a79720",
  "bcd4042de499d14e55001ccbb24a551f3b954096", "71be63f3384f5fb98995898a86b02fb2426c5788",
  "fabb0ac9d68b0b445fb7357272ff202c5651694a", "1cbd3b2770909d4e10f157cabc84c7264073c9ec",
  "df3e18d64bc6a983f673ab319ccae4f1a57c7097", "cd3b766ccdd6ae721141f452c550ca635964ce71",
  "2546bcd3c84621e976d8185a91a922ae77ecec30", "bda5747bfd65f08deb54cb465eb87d40e51b197e",
  "dd2fd4581271e230360230f9337d5c0430bf44c0", "8626f6940e2eb28930efb4cef49b2d1f2c9c1199",
  // Other widely published development wallets (Ganache and private key 1).
  "627306090abab3a6e1400e9345bc60c78a8bef57", "90f8bf6a479f320ead074411a4b0e7944ea8c9c1",
  "7e5f4552091a69125d5dfcb7b8c2659029395bdf",
]);
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const publicAddress = (a) => ethers.isAddress(a || "") && a !== ethers.ZeroAddress;

function dedicatedAddress(address, label) {
  if (!publicAddress(address)) throw new Error(`${label} invalid`);
  if (DEV_ADDRESSES.has(address.slice(2).toLowerCase())) throw new Error(`${label} is a known development wallet`);
  return address;
}

function keyAddress(key, label = "PRIVATE_KEY") {
  if (!key) throw new Error(`${label} missing`);
  let address;
  try { address = new ethers.Wallet(key).address; } catch { throw new Error(`${label} invalid`); }
  return dedicatedAddress(address, label);
}

function assertAmoy(chainId) {
  if (BigInt(chainId) !== 80002n) throw new Error("RPC chain must be Polygon Amoy 80002; mainnet is not permitted");
}

function httpBase(value, label) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    return url.href.replace(/\/+$/, "");
  } catch { throw new Error(`${label} must be HTTP(S) without credentials, query, or fragment`); }
}

function checkEnvironment(env) {
  const blockers = [];
  const addresses = {};
  for (const label of ["PRIVATE_KEY", "ORACLE_PRIVATE_KEY"]) {
    try { addresses[label === "PRIVATE_KEY" ? "deployer" : "oracle"] = keyAddress(env[label], label); }
    catch (e) { blockers.push(e.message); }
  }
  if (same(addresses.oracle, addresses.deployer)) blockers.push("Oracle signer must differ from deployer");
  for (const [label, key] of [["ORACLE_ADDRESS", "oracle"], ["ARBITER_ADDRESS", "arbiter"]]) {
    if (!env[label]) continue;
    try {
      dedicatedAddress(env[label], label);
      if (key === "oracle" && addresses.oracle && !same(env[label], addresses.oracle)) blockers.push("ORACLE_ADDRESS does not match oracle signing key");
      if (key === "arbiter") addresses.arbiter = env[label];
    } catch (e) { blockers.push(e.message); }
  }
  addresses.arbiter ||= addresses.deployer;
  if (!env.AMOY_RPC_URL) blockers.push("AMOY_RPC_URL missing");
  if (!env.IPFS_API_URL) blockers.push("IPFS_API_URL missing (public IPFS publication required)");
  else { try { httpBase(env.IPFS_API_URL, "IPFS_API_URL"); } catch (e) { blockers.push(e.message); } }
  if (!env.ORACLE_API_TOKEN || !/^[\x21-\x7e]+$/.test(env.ORACLE_API_TOKEN)) blockers.push("ORACLE_API_TOKEN missing or invalid");
  return { blockers, addresses };
}

function validateDeployment(d) {
  assertAmoy(d.chainId);
  for (const name of [...CONTRACTS, "oracle", "arbiter"]) {
    if (!publicAddress(d[name])) throw new Error(`deployments/amoy.json: invalid ${name}`);
  }
  if (new Set(CONTRACTS.map((name) => d[name].toLowerCase())).size !== CONTRACTS.length) throw new Error("Deployment contract addresses must be distinct");
  return d;
}

function contract(name, address, runner) {
  const artifact = JSON.parse(fs.readFileSync(path.join(ROOT, "artifacts", "contracts", `${name}.sol`, `${name}.json`), "utf8"));
  return new ethers.Contract(address, artifact.abi, runner);
}

function validateHealth(h, d) {
  if (h.ok !== true || String(h.chainId) !== "80002" || h.authenticationRequired !== true || h.storageMode !== "ipfs" ||
      !same(h.oracle, d.oracle) || !same(h.recallEngine, d.RecallEngine)) {
    throw new Error("Oracle health must match Amoy deployment, require authentication, and use IPFS storage");
  }
}

async function oracleRequest(base, route, token, body) {
  try {
    const response = await fetch(`${httpBase(base, "ORACLE_URL")}${route}`, {
      method: body === undefined ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error();
    return await response.json();
  } catch { throw new Error(`Oracle ${route} failed (HTTP, timeout, or invalid JSON)`); }
}

async function preflight(env = process.env) {
  const report = { mode: "read-only", ...checkEnvironment(env), independentlyVerified: false };
  let provider;
  if (env.AMOY_RPC_URL) {
    provider = new ethers.JsonRpcProvider(env.AMOY_RPC_URL, undefined, { cacheTimeout: -1 });
    try {
      const chainId = await provider.send("eth_chainId", []);
      assertAmoy(chainId);
      report.chainId = Number(BigInt(chainId));
      report.balancesPOL = {};
      for (const [role, address] of Object.entries(report.addresses)) {
        if (!publicAddress(address)) continue;
        const balance = await provider.getBalance(address);
        report.balancesPOL[role] = ethers.formatEther(balance);
        if (balance === 0n) report.blockers.push(`${role} balance is zero; fund dedicated Amoy wallet`);
      }
      const fee = await provider.getFeeData();
      report.maxFeePerGasWei = fee.maxFeePerGas?.toString() || null;
    } catch { report.blockers.push("AMOY_RPC_URL unavailable, balance/fee read failed, or actual chain is not 80002"); }
  }
  const file = path.join(ROOT, "deployments", "amoy.json");
  if (!fs.existsSync(file)) report.blockers.push("deployments/amoy.json missing; deployment required before full evaluation");
  else if (report.chainId === 80002) {
    try {
      const d = validateDeployment(JSON.parse(fs.readFileSync(file, "utf8")));
      if (!same(d.oracle, report.addresses.oracle)) throw new Error();
      if (!same(d.arbiter, report.addresses.arbiter)) throw new Error();
      const engine = contract("RecallEngine", d.RecallEngine, provider);
      const disputes = contract("DisputeModule", d.DisputeModule, provider);
      if (!same(await engine.oracle(), d.oracle) || !same(await disputes.arbiter(), d.arbiter)) throw new Error();
      for (const name of CONTRACTS) if (await provider.getCode(d[name]) === "0x") throw new Error();
      validateHealth(await oracleRequest(env.ORACLE_URL || "http://127.0.0.1:8787", "/health", env.ORACLE_API_TOKEN), d);
      report.contracts = Object.fromEntries(CONTRACTS.map((name) => [name, d[name]]));
    } catch { report.blockers.push("Deployment/oracle configuration unavailable or mismatched; require Amoy contracts, matching oracle/arbiter, authenticated IPFS health"); }
  }
  try {
    const unit = ethers.parseEther(env.BOND_PER_UNIT || "0.0001");
    const gasFund = ethers.parseEther(env.SEED_GAS_FUND || "0.03");
    if (unit <= 0n || gasFund < 0n) throw new Error();
    report.plannedSeedAllocationPOL = { collateral: ethers.formatEther(675n * unit),
      actorGasFunding: ethers.formatEther(4n * gasFund), total: ethers.formatEther(675n * unit + 4n * gasFund),
      basis: "Existing seed: 450 quantity units, 1.5x collateral, four actor gas allocations; excludes deployment/evaluation gas and existing balances" };
  } catch { report.blockers.push("BOND_PER_UNIT or SEED_GAS_FUND invalid for funded evaluation"); }
  report.budget = "No gas estimate available before deployment/seed state and transaction inputs are known; nonzero balance is not proof of sufficient funding.";
  if (provider) provider.destroy();
  return report;
}

async function main() {
  require("dotenv").config({ path: path.join(ROOT, ".env") });
  const report = await preflight();
  console.log(JSON.stringify(report, null, 2));
  if (report.blockers.length) process.exitCode = 1;
}
if (require.main === module) main().catch(() => { console.error("Amoy preflight failed; check configuration (details withheld to protect credentials)"); process.exitCode = 1; });
module.exports = { ROOT, CONTRACTS, same, publicAddress, dedicatedAddress, keyAddress, assertAmoy, httpBase, checkEnvironment, validateDeployment, validateHealth, contract, oracleRequest, preflight };

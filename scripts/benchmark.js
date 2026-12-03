/**
 * RecallMesh gas/scalability benchmark — ONE DAG configuration per invocation.
 * CONFIG_INDEX (or SLURM_ARRAY_TASK_ID) selects bench/configs.json.
 * Each invocation uses an isolated in-process Hardhat network and writes
 * bench/results/result_<index>.json. Aggregate with node scripts/aggregate.js.
 */
const hre = require("hardhat");
const { ethers } = hre;
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { deploySystem, Role } = require("./lib/system.js");
const { signRecall } = require("./lib/eip712.js");

const MAX_NODES = 4096;
const CID = "bafkreibenchmark"; // Synthetic gas-only certificate; not an uploaded IPFS object.

function configIndex(value, length) {
  const index = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(index) || index >= length) {
    throw new Error(`CONFIG_INDEX ${value} out of range (0..${length - 1}); expected an integer`);
  }
  return index;
}

function failureCause(error) {
  // Keep the actual diagnostic, not transaction calldata, stack traces or credentials.
  return String(error.reason || error.shortMessage || error.message || error)
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/0x[\da-f]{64,}/gi, "[hex]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 600);
}

async function metadata() {
  assert.equal(hre.network.name, "hardhat", "benchmarks require isolated --network hardhat");
  const build = await hre.artifacts.getBuildInfo("contracts/RecallEngine.sol:RecallEngine");
  const block = await ethers.provider.getBlock("latest");
  const sourceHashes = {};
  for (const [name, source] of Object.entries(build.input.sources)) {
    if (name.startsWith("contracts/")) {
      sourceHashes[name] = createHash("sha256").update(source.content).digest("hex");
    }
  }
  return {
    generatedAt: new Date().toISOString(), node: process.version,
    hardhat: require("hardhat/package.json").version,
    ethers: ethers.version, compiler: build.solcLongVersion,
    optimizer: build.input.settings.optimizer, evmVersion: build.input.settings.evmVersion,
    hardfork: hre.network.config.hardfork, network: hre.network.name,
    chainId: (await ethers.provider.getNetwork()).chainId.toString(),
    blockGasLimit: block.gasLimit.toString(), maxNodes: MAX_NODES, sourceHashes,
  };
}

async function baseline(lots, processor, recipient, samples) {
  return Promise.all(samples.map(async ({ depth, lotId }) => ({
    depth, lotId,
    transferEstimateGas: (await lots.connect(processor).transferCustody.estimateGas(lotId, recipient, 1)).toString(),
    childCreationEstimateGas: (await lots.connect(processor).createLot.estimateGas([lotId], 1, "")).toString(),
  })));
}

async function revertedGas(send, reason) {
  try {
    await (await send()).wait();
  } catch (error) {
    const cause = failureCause(error);
    assert.ok(cause.includes(reason), `unexpected failure: ${cause}`);
    const receipt = error.receipt || (error.transactionHash && await ethers.provider.getTransactionReceipt(error.transactionHash));
    assert.ok(receipt, `missing failed-transaction receipt: ${cause}`);
    assert.equal(receipt.status, 0);
    return { gasUsed: receipt.gasUsed.toString(), cause };
  }
  throw new Error(`expected revert: ${reason}`);
}

async function frozenOperations(lots, processor, recipient, samples) {
  const results = [];
  for (const { depth, lotId } of samples) {
    const status = await lots.statusOf(lotId);
    assert.notEqual(status, 0n, "descendant must freeze before any proof");
    const transfer = await revertedGas(
      () => lots.connect(processor).transferCustody(lotId, recipient, 1, { gasLimit: 5_000_000 }), "lot frozen"
    );
    const childCreation = await revertedGas(
      () => lots.connect(processor).createLot([lotId], 1, "", { gasLimit: 5_000_000 }), "parent frozen"
    );
    results.push({ depth, lotId, effectiveStatus: Number(status), transfer, childCreation });
  }
  return results;
}

async function main() {
  const configs = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "bench", "configs.json"), "utf8"));
  const idx = configIndex(process.env.CONFIG_INDEX ?? process.env.SLURM_ARRAY_TASK_ID ?? "0", configs.length);
  const cfg = configs[idx];
  const run = await metadata();
  const [admin, producer, processor] = await ethers.getSigners();
  const { actors, bond, lots, engine } = await deploySystem(ethers, { admin });
  await (await actors.registerActor(producer.address, Role.Producer, "Bench producer")).wait();
  await (await actors.registerActor(processor.address, Role.Processor, "Bench processor")).wait();
  await (await bond.connect(producer).stakeBond({ value: ethers.parseEther("10") })).wait();
  await (await bond.connect(processor).stakeBond({ value: ethers.parseEther("10") })).wait();

  // Setup failures deliberately escape: a broken fixture is not a gas-limit result.
  await (await lots.connect(producer).createLot([], 1, "")).wait();
  let created = 1;
  let frontier = [1];
  const samples = [];
  for (let depth = 1; depth <= cfg.depth; depth++) {
    const next = [];
    for (const parent of frontier) {
      for (let f = 0; f < cfg.fanout; f++) {
        await (await lots.connect(processor).createLot([parent], 1, "")).wait();
        next.push(++created);
      }
    }
    samples.push({ depth, lotId: next[0] });
    frontier = next;
  }
  const beforeRecall = await baseline(lots, processor, producer.address, samples);
  const sig = await signRecall(admin, {
    engine: await engine.getAddress(), chainId: (await ethers.provider.getNetwork()).chainId,
    rootLotId: 1, maxNodes: MAX_NODES, certificateCID: CID,
  });
  const failures = {};
  async function measure(stage, operation) {
    try { return (await operation()).toString(); }
    catch (error) { failures[stage] = failureCause(error); return null; }
  }
  const traversalGas = await measure("traversal", () => lots.affectedDescendants.estimateGas(1, MAX_NODES));
  const recallGas = await measure("initiateRecall", async () =>
    (await (await engine.initiateRecall(1, MAX_NODES, CID, sig)).wait()).gasUsed);
  let finalizeGas = null;
  let afterRecall = [];
  if (recallGas !== null) {
    afterRecall = await frozenOperations(lots, processor, producer.address, samples);
    await time.increase(Number(await engine.challengeWindow()) + 1);
    finalizeGas = await measure("finalizeRecall", async () => (await (await engine.finalizeRecall(1)).wait()).gasUsed);
    if (finalizeGas !== null) {
      assert.equal((await engine.getRecall(1)).state, 3n);
      assert.equal(await bond.escrowOf(1), 0n);
    }
  }
  const result = {
    index: idx, ...cfg, descendants: created - 1, traversalGas, recallGas, finalizeGas,
    recallNote: Object.entries(failures).map(([stage, cause]) => `${stage}: ${cause}`).join("; ") || "completed",
    failures, beforeRecall, afterRecall, metadata: run,
  };
  const outDir = path.join(__dirname, "..", "bench", "results");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `result_${idx}.json`), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result));
  if (Object.keys(failures).length) throw new Error(`benchmark measurement failed: ${result.recallNote}`);
}

module.exports = { configIndex, failureCause, metadata, baseline, frozenOperations };
if (require.main === module) main().catch((error) => { console.error(failureCause(error)); process.exitCode = 1; });

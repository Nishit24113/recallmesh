/**
 * Gas comparison on two fresh 84-descendant trees, plus an inherited-freeze depth probe.
 * npx hardhat run scripts/benchmark_merkle.js --network hardhat
 * Real contracts and all payout entries; no mocked gas or settlement labels.
 */
const hre = require("hardhat");
const { ethers } = hre;
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { quarantineProof, payoutProof, buildRecallFromChain } = require("./merkle.js");
const { deploySystem, Role } = require("./lib/system.js");
const { signRecall, signRecallMerkle } = require("./lib/eip712.js");
const { metadata, baseline, frozenOperations, failureCause } = require("./benchmark.js");

const FANOUT = 4, DEPTH = 3;
const CID = "bafkreibenchmark"; // Synthetic gas-only certificate, not uploaded.

async function deploy(admin, producer, processor) {
  const sys = await deploySystem(ethers, { admin });
  await (await sys.actors.registerActor(producer.address, Role.Producer, "Producer")).wait();
  await (await sys.actors.registerActor(processor.address, Role.Processor, "Processor")).wait();
  await (await sys.bond.connect(producer).stakeBond({ value: ethers.parseEther("10") })).wait();
  await (await sys.bond.connect(processor).stakeBond({ value: ethers.parseEther("10") })).wait();
  return sys;
}

// Root lot by the at-fault producer; one innocent holder entry per descendant.
async function buildTree(lots, producer, processor, fanout = FANOUT, depth = DEPTH) {
  await (await lots.connect(producer).createLot([], 1, "")).wait();
  let frontier = [1], created = 1;
  const samples = [];
  for (let d = 1; d <= depth; d++) {
    const next = [];
    for (const parent of frontier) {
      for (let f = 0; f < fanout; f++) {
        await (await lots.connect(processor).createLot([parent], 1, "")).wait();
        next.push(++created);
      }
    }
    samples.push({ depth: d, lotId: next[0] });
    frontier = next;
  }
  return samples;
}

async function initiateMerkle(sys, admin, chainId) {
  const plan = await buildRecallFromChain(sys.lots, 1);
  const signature = await signRecallMerkle(admin, {
    engine: await sys.engine.getAddress(), chainId, rootLotId: 1,
    quarantineRoot: plan.qTree.root, payoutRoot: plan.pTree.root,
    totalWeight: plan.totalWeight, certificateCID: CID,
  });
  const receipt = await (await sys.engine.initiateRecallMerkle(
    1, plan.qTree.root, plan.pTree.root, plan.totalWeight, CID, signature
  )).wait();
  return { ...plan, gasUsed: receipt.gasUsed };
}

function sumGas(rows) { return rows.reduce((sum, row) => sum + BigInt(row.gasUsed), 0n); }
function rangeGas(rows) {
  const values = rows.map((row) => BigInt(row.gasUsed));
  return `${values.reduce((a, b) => a < b ? a : b)}–${values.reduce((a, b) => a > b ? a : b)}`;
}

async function main() {
  const run = await metadata();
  const [admin, producer, processor] = await ethers.getSigners();
  const chainId = (await ethers.provider.getNetwork()).chainId;
  const e = await deploy(admin, producer, processor);
  await buildTree(e.lots, producer, processor);
  const eagerSig = await signRecall(admin, {
    engine: await e.engine.getAddress(), chainId, rootLotId: 1, maxNodes: 4096, certificateCID: CID,
  });
  const eagerGas = (await (await e.engine.initiateRecall(1, 4096, CID, eagerSig)).wait()).gasUsed;
  await time.increase(Number(await e.engine.challengeWindow()) + 1);
  const eagerFinalizeGas = (await (await e.engine.finalizeRecall(1)).wait()).gasUsed;
  assert.equal((await e.engine.getRecall(1)).state, 3n);
  assert.equal(await e.bond.escrowOf(1), 0n);

  const m = await deploy(admin, producer, processor);
  const samples = await buildTree(m.lots, producer, processor);
  const beforeRecall = await baseline(m.lots, processor, producer.address, samples);
  const plan = await initiateMerkle(m, admin, chainId);
  const { qTree, pTree, affected, entries, totalWeight } = plan;
  const pot = await m.bond.escrowOf(1);
  const afterRecall = await frozenOperations(m.lots, processor, producer.address, samples);
  // Check EVERY descendant before any proof, not merely the selected depth samples.
  for (const lotId of affected) assert.equal(await m.lots.statusOf(lotId), 1n);
  const quarantines = [];
  for (const lotId of affected) {
    const proof = quarantineProof(qTree, lotId);
    const receipt = await (await m.engine.quarantineWithProof(1, lotId, proof)).wait();
    quarantines.push({ lotId, proofLength: proof.length, gasUsed: receipt.gasUsed.toString() });
  }
  await time.increase(Number(await m.engine.challengeWindow()) + 1);
  const claims = [];
  let paid = 0n;
  const holderBefore = await ethers.provider.getBalance(processor.address);
  for (const [index, entry] of entries.entries()) {
    const last = index === entries.length - 1;
    const proof = payoutProof(pTree, entry.lotId, entry.holder, entry.weight);
    const receipt = await (await m.engine.claimPayout(
      1, entry.lotId, entry.holder, entry.weight, proof
    )).wait();
    const event = receipt.logs.filter((log) => log.address === m.engine.target)
      .map((log) => m.engine.interface.parseLog(log)).find((log) => log.name === "PayoutClaimed");
    const expected = last ? pot - paid : (pot * entry.weight) / totalWeight;
    assert.equal(event.args.amount, expected);
    assert.equal((await m.engine.getRecall(1)).state, last ? 3n : 1n);
    assert.equal(await m.engine.isClaimed(1, entry.lotId, entry.holder, entry.weight), true);
    claims.push({ lotId: entry.lotId, holder: entry.holder, weight: entry.weight.toString(),
      proofLength: proof.length, gasUsed: receipt.gasUsed.toString(), paidWei: expected.toString(), finalizes: last });
    paid += expected;
  }
  assert.equal(await m.bond.escrowOf(1), 0n);
  assert.equal(paid, pot);
  assert.equal((await ethers.provider.getBalance(processor.address)) - holderBefore, pot);

  // Same inherited check on a deeper chain; probes precede all explicit quarantine writes.
  const d = await deploy(admin, producer, processor);
  const depthSamples = (await buildTree(d.lots, producer, processor, 1, 20))
    .filter((sample) => [1, 5, 10, 20].includes(sample.depth));
  const depthBefore = await baseline(d.lots, processor, producer.address, depthSamples);
  const depthPlan = await initiateMerkle(d, admin, chainId);
  const depthAfter = await frozenOperations(d.lots, processor, producer.address, depthSamples);
  const quarantineTotal = sumGas(quarantines), claimTotal = sumGas(claims);
  const finalClaim = claims[claims.length - 1];
  const result = {
    metadata: run, fanout: FANOUT, depth: DEPTH, descendants: affected.length, payoutEntries: entries.length,
    distinctHolders: new Set(entries.map((entry) => entry.holder)).size,
    eager: { initiationGas: eagerGas.toString(), finalizeGas: eagerFinalizeGas.toString(),
      totalGas: (eagerGas + eagerFinalizeGas).toString() },
    merkle: { initiationGas: plan.gasUsed.toString(), quarantineTotalGas: quarantineTotal.toString(),
      claimTotalGas: claimTotal.toString(), settlementTotalGas: (plan.gasUsed + claimTotal).toString(),
      withExplicitQuarantineTotalGas: (plan.gasUsed + quarantineTotal + claimTotal).toString(),
      slashedWei: pot.toString(), paidWei: paid.toString(), escrowWei: (await m.bond.escrowOf(1)).toString(),
      finalState: Number((await m.engine.getRecall(1)).state),
      finalClaimDustWei: (BigInt(finalClaim.paidWei) - pot / totalWeight).toString(),
      quarantines, claims, beforeRecall, afterRecall },
    inheritedFreezeDepthProbe: { fanout: 1, descendants: 20, initiationGas: depthPlan.gasUsed.toString(),
      beforeRecall: depthBefore, afterRecall: depthAfter },
  };
  const outDir = path.join(__dirname, "..", "bench", "results");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "merkle.json"), JSON.stringify(result, null, 2) + "\n");
  const out = [
    `# RecallMesh — Eager vs. Merkle recall gas (${affected.length} affected lots)`, "",
    `Measured on fresh ${FANOUT}-ary trees, depth ${DEPTH}; ${entries.length} real lot-holder payout entries, ` +
      `${result.distinctHolders} distinct innocent holder. Every entry has weight 1. No mocks.`, "",
    "| Path | Operation | Receipt gas |", "|---|---|---:|",
    `| Eager | Initiate: traversal + explicit descendant writes + slash + dispute | ${eagerGas} |`,
    `| Eager | Finalize: recompute traversal, holdings, ${entries.length} payout entries | ${eagerFinalizeGas} |`,
    `| Eager | Initiation + settlement total | ${result.eager.totalGas} |`,
    `| Merkle | Initiate: root freeze + commitments + slash + dispute | ${plan.gasUsed} |`,
    `| Merkle | First claim (cold cumulative-weight slot) | ${claims[0].gasUsed} |`,
    `| Merkle | Ordinary claims excluding first/final (range) | ${rangeGas(claims.slice(1, -1))} |`,
    `| Merkle | Final claim, including finalization and rounding remainder | ${finalClaim.gasUsed} |`,
    `| Merkle | All ${claims.length} claims total | ${claimTotal} |`,
    `| Merkle | Initiation + all claims (freeze already effective) | ${result.merkle.settlementTotalGas} |`,
    `| Merkle | Explicit quarantine proof per lot (range) | ${rangeGas(quarantines)} |`,
    `| Merkle | All ${quarantines.length} explicit quarantine proofs total | ${quarantineTotal} |`,
    `| Merkle | Initiation + all proof writes + all claims | ${result.merkle.withExplicitQuarantineTotalGas} |`, "",
    "## Freeze semantics and depth costs", "",
    "Merkle initiation immediately freezes every reachable descendant through ancestor checks, before any proof. " +
      `All ${affected.length} effective statuses were checked. Explicit quarantine proofs materialize status; they do not activate the freeze. ` +
      "Both transfers and child creation reverted before proofs at every sampled depth. " +
      "The table below measures a separate 20-descendant chain, without explicit quarantine writes. " +
      "Explicit proof gas above uses BFS order (shallow lots first); stored parent freezes can shorten later ancestor checks. " +
      "These proof costs are not a worst-case deep-first bound.", "",
    "| Depth | Active transfer estimate | Active child creation estimate | Frozen transfer receipt | Frozen child creation receipt |",
    "|---:|---:|---:|---:|---:|",
    ...depthBefore.map((row, i) => `| ${row.depth} | ${row.transferEstimateGas} | ${row.childCreationEstimateGas} | ` +
      `${depthAfter[i].transfer.gasUsed} | ${depthAfter[i].childCreation.gasUsed} |`), "",
    "Active values are estimateGas results, not executed transactions. Frozen values are mined reverted-transaction receipt gas " +
      "with an explicit 5,000,000 gas limit; reasons were asserted as `lot frozen` and `parent frozen`.", "",
    "## Settlement and limitations", "",
    `All ${claims.length} real claims executed. Paid ${paid} wei; remaining escrow ${result.merkle.escrowWei} wei; ` +
      `final RecallState ${result.merkle.finalState} (Finalized), asserted on-chain. ` +
      `The final claim received ${finalClaim.paidWei} wei, including ${result.merkle.finalClaimDustWei} wei beyond its floor share.`,
    "Merkle proof verification is O(log n), not every operation. Quarantine also reads effective status and can walk ancestors. " +
      "Transfer, child creation and status reads depend on reachable ancestry; linear dedup can make a general ancestor walk quadratic. " +
      "Initiation writes constant-size commitments, but off-chain graph enumeration and payout construction remain necessary. " +
      "The current builder itself calls the bounded, quadratic-dedup on-chain traversal via eth_call; this is not an unbounded indexing solution.",
    `This fixture repeats one EOA across ${entries.length} lot-holder entries; it does not measure ${entries.length} distinct recipients, rejecting wallets, ` +
      "network latency, public-chain fees, public IPFS or oracle service throughput. " +
      "The short synthetic certificate string can understate initiation storage gas versus a full CIDv1. " +
      "Full claims cost more total gas than " +
      "eager settlement in this fixture; the benefit is smaller initiation and split claim transactions, not free aggregate settlement. " +
      "Only one balanced tree size and one chain probe were measured; no empirical all-size scaling claim follows.", "",
    "## Reproduction", "", "```sh", "npx hardhat run scripts/benchmark_merkle.js --network hardhat", "```", "",
    `Node ${run.node}; Hardhat ${run.hardhat}; ethers ${run.ethers}; Solidity ${run.compiler}; ` +
      `optimizer ${JSON.stringify(run.optimizer)}; EVM ${run.evmVersion}; Hardhat hardfork ${run.hardfork}; ` +
      `chain ${run.chainId}; block gas limit ${run.blockGasLimit}. ` +
      "Check Node support for your Hardhat version; completed local measurements do not establish runtime portability.",
    `Generated ${run.generatedAt}. Full per-entry receipts, depth probes and contract-source SHA-256 hashes: ` +
      "`bench/results/merkle.json`. Synthetic certificate CID is gas-only and was not uploaded. " +
      "Fresh local in-process Hardhat; no deployed/public-network or public-pinning claim.",
  ].join("\n") + "\n";
  fs.writeFileSync(path.join(__dirname, "..", "docs", "merkle_results.md"), out);
  console.log(out);
}

main().catch((error) => { console.error(failureCause(error)); process.exitCode = 1; });

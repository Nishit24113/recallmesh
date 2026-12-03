/** Merge all configured eager runs into reproducible CSV and report Markdown. */
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");

const root = path.join(__dirname, "..");
const resultsDir = path.join(root, "bench", "results");
const configs = JSON.parse(fs.readFileSync(path.join(root, "bench", "configs.json"), "utf8"));
const rows = configs.map((config, index) => {
  const result = JSON.parse(fs.readFileSync(path.join(resultsDir, `result_${index}.json`), "utf8"));
  assert.equal(result.index, index);
  for (const key of ["label", "fanout", "depth"]) assert.equal(result[key], config[key]);
  assert.ok(result.metadata, "rerun legacy results before aggregation");
  assert.deepEqual(result.failures, {}, `measurement failed for ${config.label}`);
  for (const key of ["traversalGas", "recallGas", "finalizeGas"]) assert.match(result[key], /^\d+$/);
  return result;
}).sort((a, b) => a.descendants - b.descendants);
const run = rows[0].metadata;
for (const row of rows) {
  for (const key of ["node", "hardhat", "ethers", "compiler", "optimizer", "evmVersion", "hardfork", "chainId", "blockGasLimit", "sourceHashes"]) {
    assert.deepEqual(row.metadata[key], run[key], `mixed benchmark environment: ${key}`);
  }
}
const header = ["label", "fanout", "depth", "descendants", "traversalGas", "recallGas", "finalizeGas", "recallNote"];
const csvCell = (value) => `"${String(value).replace(/"/g, '""')}"`;
const csv = [header.join(","), ...rows.map((row) => header.map((key) => csvCell(row[key])).join(","))].join("\n");
fs.writeFileSync(path.join(resultsDir, "summary.csv"), csv + "\n");

const md = [
  "# RecallMesh — Gas / Scalability Benchmark Results", "",
  "Eager recall on all configured balanced trees and chains. Fresh isolated in-process Hardhat per configuration; " +
    "real contracts, one unit per lot and one innocent processor holding every descendant. " +
    "Traversal is an estimateGas view measurement with maxNodes=4096. Recall and finalization use transaction receipts. " +
    "Initiation includes traversal, explicit quarantine writes, slash and dispute opening. " +
    "Finalization recomputes traversal and holdings and pays one entry per lot, repeating the processor address.", "",
  "| Config | Fanout | Depth | Descendants | Traversal estimate | Recall receipt | Finalize receipt | Outcome |",
  "|---|---:|---:|---:|---:|---:|---:|---|",
  ...rows.map((row) => `| ${row.label} | ${row.fanout} | ${row.depth} | ${row.descendants} | ${row.traversalGas} | ` +
    `${row.recallGas} | ${row.finalizeGas} | ${row.recallNote} |`), "",
  "## Depth effects and post-recall safety", "",
  "The following chain samples use the deepest lot. Active operations are estimates before recall. " +
    "Post-recall operations are mined failed transactions with explicit 5,000,000 gas limits. " +
    "Each failure reason was checked (`lot frozen` / `parent frozen`). Eager quarantine stores every descendant's status, " +
    "so frozen checks can return without a full ancestor walk; active checks still depend on ancestry.", "",
  "| Chain depth | Active transfer estimate | Active child creation estimate | Frozen transfer receipt | Frozen child creation receipt |",
  "|---:|---:|---:|---:|---:|",
  ...rows.filter((row) => row.fanout === 1).map((row) => {
    const before = row.beforeRecall.at(-1), after = row.afterRecall.at(-1);
    return `| ${row.depth} | ${before.transferEstimateGas} | ${before.childCreationEstimateGas} | ` +
      `${after.transfer.gasUsed} | ${after.childCreation.gasUsed} |`;
  }), "",
  "## Limits", "",
  `All ${rows.length} configured runs completed; final RecallState=Finalized and zero escrow were asserted. ` +
    `Largest measured affected set: ${Math.max(...rows.map((row) => row.descendants))} descendants. ` +
    "No block-gas failure threshold was established. The data does not justify an extrapolated maximum graph size. " +
    "The BFS uses linear dedup and can grow quadratically; finalization repeats that traversal, adds historical-holder reads " +
    "and payouts. Ancestor status checks add topology-dependent work. Merkle verification is logarithmic, but " +
    "not every operation is; see [Merkle results](merkle_results.md) for inherited freezes and full pull-settlement costs.",
  "These are local gas measurements, not wall-clock throughput, transaction fees or network scalability. " +
    "Trees/chains do not cover multi-parent DAG shapes or many distinct holders per lot. " +
    "The short synthetic certificate string is gas-only and can understate storage gas versus a full CIDv1; " +
    "no public IPFS, deployed testnet or external funds were used. " +
    "Setup/signing failures stop the run. Measurement failures preserve a sanitized actual cause and exit nonzero, " +
    "rather than being relabeled as a gas-limit failure. Aggregation rejects missing, failed or mixed-source runs.", "",
  "## Reproduction", "", "```sh",
  "for i in 0 1 2 3 4 5 6 7 8 9; do",
  "  CONFIG_INDEX=$i npx hardhat run scripts/benchmark.js --network hardhat || exit 1",
  "done", "node scripts/aggregate.js", "```", "",
  `Node ${run.node}; Hardhat ${run.hardhat}; ethers ${run.ethers}; Solidity ${run.compiler}; ` +
    `optimizer ${JSON.stringify(run.optimizer)}; EVM ${run.evmVersion}; Hardhat hardfork ${run.hardfork}; ` +
    `chain ${run.chainId}; block gas limit ${run.blockGasLimit}.`,
  "Per-run timestamps, contract-source SHA-256 hashes, depth samples and failure fields are recorded in " +
    "`bench/results/result_<index>.json`; plot-ready data: `bench/results/summary.csv`. " +
    "Gas varies with compiler, fork, storage state, calldata and recipient behavior; do not transplant these numbers to public chains.",
];
fs.writeFileSync(path.join(root, "docs", "benchmark_results.md"), md.join("\n") + "\n");
console.log(`Merged ${rows.length} configs -> bench/results/summary.csv and docs/benchmark_results.md`);
console.log(md.join("\n"));

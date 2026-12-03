# RecallMesh — Gas / Scalability Benchmark Results

Eager recall on all configured balanced trees and chains. Fresh isolated in-process Hardhat per configuration; real contracts, one unit per lot and one innocent processor holding every descendant. Traversal is an estimateGas view measurement with maxNodes=4096. Recall and finalization use transaction receipts. Initiation includes traversal, explicit quarantine writes, slash and dispute opening. Finalization recomputes traversal and holdings and pays one entry per lot, repeating the processor address.

| Config | Fanout | Depth | Descendants | Traversal estimate | Recall receipt | Finalize receipt | Outcome |
|---|---:|---:|---:|---:|---:|---:|---|
| chain-d5 | 1 | 5 | 5 | 117259 | 494836 | 273544 | completed |
| bin-d2 | 2 | 2 | 6 | 124985 | 519576 | 302805 | completed |
| chain-d10 | 1 | 10 | 10 | 159820 | 622470 | 423794 | completed |
| tri-d2 | 3 | 2 | 12 | 179596 | 676276 | 486654 | completed |
| bin-d3 | 2 | 3 | 14 | 200943 | 731652 | 551091 | completed |
| chain-d20 | 1 | 20 | 20 | 274418 | 907217 | 753865 | completed |
| quad-d2 | 4 | 2 | 20 | 274418 | 907217 | 753865 | completed |
| bin-d4 | 2 | 4 | 30 | 428318 | 1231270 | 1123365 | completed |
| tri-d3 | 3 | 3 | 39 | 600430 | 1556522 | 1489625 | completed |
| quad-d3 | 4 | 3 | 84 | 1938507 | 3660343 | 3799980 | completed |

## Depth effects and post-recall safety

The following chain samples use the deepest lot. Active operations are estimates before recall. Post-recall operations are mined failed transactions with explicit 5,000,000 gas limits. Each failure reason was checked (`lot frozen` / `parent frozen`). Eager quarantine stores every descendant's status, so frozen checks can return without a full ancestor walk; active checks still depend on ancestry.

| Chain depth | Active transfer estimate | Active child creation estimate | Frozen transfer receipt | Frozen child creation receipt |
|---:|---:|---:|---:|---:|
| 5 | 164894 | 482820 | 35214 | 42559 |
| 10 | 208099 | 538722 | 35214 | 42559 |
| 20 | 301427 | 667206 | 35214 | 42559 |

## Limits

All 10 configured runs completed; final RecallState=Finalized and zero escrow were asserted. Largest measured affected set: 84 descendants. No block-gas failure threshold was established. The data does not justify an extrapolated maximum graph size. The BFS uses linear dedup and can grow quadratically; finalization repeats that traversal, adds historical-holder reads and payouts. Ancestor status checks add topology-dependent work. Merkle verification is logarithmic, but not every operation is; see [Merkle results](merkle_results.md) for inherited freezes and full pull-settlement costs.
These are local gas measurements, not wall-clock throughput, transaction fees or network scalability. Trees/chains do not cover multi-parent DAG shapes or many distinct holders per lot. The short synthetic certificate string is gas-only and can understate storage gas versus a full CIDv1; no public IPFS, deployed testnet or external funds were used. Setup/signing failures stop the run. Measurement failures preserve a sanitized actual cause and exit nonzero, rather than being relabeled as a gas-limit failure. Aggregation rejects missing, failed or mixed-source runs.

## Reproduction

```sh
for i in 0 1 2 3 4 5 6 7 8 9; do
  CONFIG_INDEX=$i npx hardhat run scripts/benchmark.js --network hardhat || exit 1
done
node scripts/aggregate.js
```

Node v25.2.1; Hardhat 2.29.1; ethers 6.17.0; Solidity 0.8.24+commit.e11b9ed9; optimizer {"enabled":true,"runs":200}; EVM cancun; Hardhat hardfork osaka; chain 31337; block gas limit 60000000.
Per-run timestamps, contract-source SHA-256 hashes, depth samples and failure fields are recorded in `bench/results/result_<index>.json`; plot-ready data: `bench/results/summary.csv`. Gas varies with compiler, fork, storage state, calldata and recipient behavior; do not transplant these numbers to public chains.

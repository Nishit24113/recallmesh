# RecallMesh — Eager vs. Merkle recall gas (84 affected lots)

Measured on fresh 4-ary trees, depth 3; 84 real lot-holder payout entries, 1 distinct innocent holder. Every entry has weight 1. No mocks.

| Path | Operation | Receipt gas |
|---|---|---:|
| Eager | Initiate: traversal + explicit descendant writes + slash + dispute | 3660343 |
| Eager | Finalize: recompute traversal, holdings, 84 payout entries | 3799980 |
| Eager | Initiation + settlement total | 7460323 |
| Merkle | Initiate: root freeze + commitments + slash + dispute | 358778 |
| Merkle | First claim (cold cumulative-weight slot) | 125473 |
| Merkle | Ordinary claims excluding first/final (range) | 107582–108445 |
| Merkle | Final claim, including finalization and rounding remainder | 108859 |
| Merkle | All 84 claims total | 9089462 |
| Merkle | Initiation + all claims (freeze already effective) | 9448240 |
| Merkle | Explicit quarantine proof per lot (range) | 83204–84103 |
| Merkle | All 84 explicit quarantine proofs total | 7025168 |
| Merkle | Initiation + all proof writes + all claims | 16473408 |

## Freeze semantics and depth costs

Merkle initiation immediately freezes every reachable descendant through ancestor checks, before any proof. All 84 effective statuses were checked. Explicit quarantine proofs materialize status; they do not activate the freeze. Both transfers and child creation reverted before proofs at every sampled depth. The table below measures a separate 20-descendant chain, without explicit quarantine writes. Explicit proof gas above uses BFS order (shallow lots first); stored parent freezes can shorten later ancestor checks. These proof costs are not a worst-case deep-first bound.

| Depth | Active transfer estimate | Active child creation estimate | Frozen transfer receipt | Frozen child creation receipt |
|---:|---:|---:|---:|---:|
| 1 | 134214 | 427800 | 42689 | 50033 |
| 5 | 164894 | 465720 | 73419 | 80763 |
| 10 | 208099 | 521622 | 116081 | 123425 |
| 20 | 301427 | 667206 | 209741 | 217085 |

Active values are estimateGas results, not executed transactions. Frozen values are mined reverted-transaction receipt gas with an explicit 5,000,000 gas limit; reasons were asserted as `lot frozen` and `parent frozen`.

## Settlement and limitations

All 84 real claims executed. Paid 10000000000000000 wei; remaining escrow 0 wei; final RecallState 3 (Finalized), asserted on-chain. The final claim received 119047619047623 wei, including 4 wei beyond its floor share.
Merkle proof verification is O(log n), not every operation. Quarantine also reads effective status and can walk ancestors. Transfer, child creation and status reads depend on reachable ancestry; linear dedup can make a general ancestor walk quadratic. Initiation writes constant-size commitments, but off-chain graph enumeration and payout construction remain necessary. The current builder itself calls the bounded, quadratic-dedup on-chain traversal via eth_call; this is not an unbounded indexing solution.
This fixture repeats one EOA across 84 lot-holder entries; it does not measure 84 distinct recipients, rejecting wallets, network latency, public-chain fees, public IPFS or oracle service throughput. The short synthetic certificate string can understate initiation storage gas versus a full CIDv1. Full claims cost more total gas than eager settlement in this fixture; the benefit is smaller initiation and split claim transactions, not free aggregate settlement. Only one balanced tree size and one chain probe were measured; no empirical all-size scaling claim follows.

## Reproduction

```sh
npx hardhat run scripts/benchmark_merkle.js --network hardhat
```

Node v25.2.1; Hardhat 2.29.1; ethers 6.17.0; Solidity 0.8.24+commit.e11b9ed9; optimizer {"enabled":true,"runs":200}; EVM cancun; Hardhat hardfork osaka; chain 31337; block gas limit 60000000. Check Node support for your Hardhat version; completed local measurements do not establish runtime portability.
Generated 2026-11-30T23:23:55.283Z. Full per-entry receipts, depth probes and contract-source SHA-256 hashes: `bench/results/merkle.json`. Synthetic certificate CID is gas-only and was not uploaded. Fresh local in-process Hardhat; no deployed/public-network or public-pinning claim.

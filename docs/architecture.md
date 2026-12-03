# RecallMesh — Architecture

![RecallMesh architecture](architecture.png)

*Figure 1. RecallMesh system architecture and recall data flow.* (The figure predates the
oracle service and the per-lot bond lock; the text below is current.)

## Layers

- **Participants** (mutually distrusting): producer, supplier/processor, distributor, retailer,
  a regulator/accredited lab that authorises recalls (the **oracle**), and a dispute **arbiter**.
- **Off-chain**
  - `offchain/oracle.js` — a separate signer for synthetic or participant-supplied lab inputs.
    It stores a certificate and signs failures with an EIP-712 signature bound to its CID. In
    Merkle mode it builds and serves affected-set and payout trees. Mutating HTTP endpoints use
    bearer authentication (mandatory off local chain 31337); the server binds only to loopback.
  - `offchain/ipfs.js` — content-addressed lot metadata, certificates and dispute evidence; only
    CIDs go on-chain. Local mode is a verified disk cache, not public IPFS. Configuring a Kubo RPC
    endpoint enables actual raw-block publication and confirmed recursive pins; failures abort
    rather than falling back to disk. Independent gateway reads verify raw bytes against the CID.
    Live pinning was checked, but independent public retrieval remains unverified; see
    [`evaluation.md`](evaluation.md). Local benchmarks do not establish public availability.
  - `scripts/simulate-feed.js` — simulated lab/IoT feed standing in for real sensors/inspectors.
  - `ui/` — React + Ethers.js + React Flow dApp (provenance graph, animated quarantine, dispute
    flow, live settlement ledger).
- **On-chain (Solidity):** the five contracts below run in local Hardhat tests and are deployed
  on Polygon Amoy (chain 80002). Public receipts demonstrate two synthetic recall/settlement
  scenarios; see [`evaluation.md`](evaluation.md). The larger gas benchmarks remain local measurements.

## Contracts & responsibilities

- **ActorRegistry** — identities and roles; gates who may create and hold lots.
- **LotRegistry (ERC-1155)** — lots as tokens, each storing its parent lot IDs (the DAG); child
  edges are stored too for traversal. Every token movement goes through one `_update` hook that
  enforces the ERC-3643-style freeze (non-Active lots cannot move by *any* path) and the
  registered-recipient rule, and records every holder of each lot. Effective status includes
  all reachable ancestors: a recalled or quarantined ancestor immediately quarantines an otherwise
  Active descendant. This blocks custody transfers, direct ERC-1155 transfers, batch transfers and
  approved operators before any Merkle proof. `createLot` uses the same effective-parent check and
  locks the producer's bond; descendants cannot be created from recalled ancestry.
- **LiabilityBond** — neutral custody of collateral. Creating a lot locks
  `bondPerUnit × quantity` for `liabilityPeriod`; locked bond cannot be withdrawn. A recall slashes
  the root lot's lock into a per-recall escrow, which is paid pro-rata to downstream holders
  (rejected transfers are credited for later withdrawal; the last recipient absorbs rounding dust)
  or refunded if the attribution is overturned.
- **RecallEngine** — verifies the oracle's EIP-712 recall, **derives the at-fault actor from the
  graph** (the root lot's producer), quarantines descendants, slashes, opens the dispute, and
  settles. *This is where liability is keyed to topology.*
- **DisputeModule** — UMA-style challenge window; a single arbiter resolves challenges. An
  unchallenged recall auto-upholds after its deadline; the arbiter cannot overturn that expired,
  auto-resolved outcome. Explicit rulings are also immutable. A timely challenged dispute remains
  unresolved until the arbiter rules; the arbiter can also issue an early ruling.

## Recall data flow

1. A lab result reaches the oracle service (lab UI, dApp, or simulated feed).
2. The oracle stores the content-addressed certificate (local cache in local mode) and signs
   `Recall(rootLotId, maxNodes, certificateCID)` (eager) or
   `RecallMerkle(rootLotId, quarantineRoot, payoutRoot, totalWeight, certificateCID)` (Merkle).
3. Anyone submits the signed recall to `RecallEngine`. The contract sets
   `atFault = producerOf(rootLotId)` and marks the root `Recalled`. Every descendant immediately
   has an inherited effective freeze. Eager mode additionally writes each descendant's quarantine
   status after on-chain BFS; Merkle mode optionally materializes each status by permissionless proof.
   Proof omission cannot bypass the inherited freeze, including for descendants absent from the commitment.
4. The bond the producer locked for the root lot is slashed into escrow.
5. The accused may challenge within the window (evidence CID on IPFS); the arbiter upholds or
   overturns. Unchallenged recalls auto-uphold when the window closes.
6. Settlement. Upheld eager recalls: `finalizeRecall` computes the payout table **on-chain**
   (one entry per affected lot × holder with a non-zero balance, excluding the at-fault actor)
   and pays pro-rata by units held. Upheld Merkle recalls: each holder's entry is claimed by
   proof (anyone may submit; the share always goes to the holder). The final claimed weight reaching
   the committed total finalizes the recall and pays the remaining escrow, including rounding dust.
   Overturned: `finalizeRecall` refunds escrow. Refund does not unfreeze recalled stock.

## Design decisions

- **Fault by position, not by assertion.** The oracle names only the defective lot; the contract
  decides who pays. A defect introduced mid-chain is recalled at that tier's lot, which slashes
  that tier's producer and leaves upstream and sibling lots untouched. If the oracle picks the
  wrong root, the accused challenges, the arbiter overturns (refund), and the oracle re-issues the
  recall on the true upstream lot.
- **Per-lot locks close the withdrawal escape.** Collateral backing a lot stays locked for the
  liability period, so an actor cannot withdraw just before a recall lands. After the period the
  lock can be released (by anyone); a later recall falls back to the producer's free bond.
- **No caller-supplied payout data.** Earlier drafts let the finalizer pass `holders/weights`;
  anyone could have redirected the escrow. Eager payouts are now derived from chain state, and the
  Merkle payout table is signed by the oracle.
- **Stable affected set.** The eager path stores only `maxNodes` and recomputes the affected set
  at finalize: it cannot change in between because every affected lot is frozen and `createLot`
  rejects frozen parents. This saves one storage write per affected lot at initiation.
- **Two recall modes.** Eager initiation grows with the affected set (O(n) writes plus an O(n²)
  dedup in the BFS), with additional effective-status ancestor checks. Eager finalization repeats
  traversal before reading holdings and paying recipients; it is not simply O(n). Merkle initiation
  commits constant-size roots and marks only the root; membership verification is O(log n), and
  payouts are pull-based. Quarantine proofs also read effective status, while transfers, creation
  and status queries walk ancestry when their own status is Active. The ancestor search deduplicates
  nodes but uses linear scans, so general DAG cost can be quadratic in reachable ancestors and also
  depends on edges. No blanket O(log n) claim applies to all operations. See
  [`merkle_results.md`](merkle_results.md) and [`benchmark_results.md`](benchmark_results.md).

## Trust assumptions and limitations

- **Oracle.** The signing key is trusted to authorize inputs honestly and, in Merkle mode, to
  compute the affected set and payout table correctly (the contract does not re-derive them).
  Current lab observations are synthetic or user-supplied; bearer authentication identifies an
  operator, not an accredited laboratory. Signatures bind a certificate CID, not its physical truth.
  Public storage availability must be verified separately.
- **Arbiter.** A single trusted arbiter resolves challenges. A production system would replace it
  with an optimistic-oracle vote or a committee (the DisputeModule interface allows that swap).
- **Lot data.** Producers declare their own parent edges and quantities. Under-declaring parents
  hides lineage; the bond lock makes over-production costly but cannot detect false lineage.
- **Attribution depth.** Only the root lot's producer is slashed. Shared liability across several
  upstream contributors (for example, pro-rata by input share) is future work.
- **Rounding and completion.** Eager payouts pay the full pot. Ordinary Merkle claims floor each
  share; the last claim absorbs accumulated rounding dust and transitions to Finalized, leaving
  zero escrow when every committed weight is claimed. Zero-weight and cumulative-overweight claims
  are rejected. Missing claims can leave escrow and the recall incomplete indefinitely; a malformed
  oracle commitment whose total differs from its leaves can also prevent completion.
- **Snapshot and indexing.** Inherited freezes protect descendants added between an off-chain
  snapshot and recall submission, but the signed payout table does not automatically include new
  holders or lots. Oracle snapshot correctness remains trusted. The current tree builder calls
  the bounded on-chain BFS via `eth_call`; moving commitments off-chain does not by itself provide
  an unbounded graph indexer or remove RPC computation limits.
- **Measured scope.** Benchmarks use fresh local Hardhat state, small trees/chains and a repeated
  EOA recipient. They establish neither a public deployment nor public pinning, real-world oracle
  trust, public-chain throughput, nor a maximum supported DAG size.
- **Custodian field.** `Lot.custodian` is the most recent recipient. Payouts use the full holder
  set and balances, not this field.

## Prior art (and our delta)

See [`prior_art.md`](prior_art.md). In short: provenance DAGs (Westerkamp et al.), bonded
optimistic oracles (UMA), token-freeze standards (ERC-3643) and parametric payouts exist
separately. RecallMesh's contribution is tying **slashing and pro-rata compensation to the
provenance graph's topology**.

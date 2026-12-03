# Report-writing guide

This is a source map and claims checklist, **not a finished report or a substitute for the course rubric**. No final-report page count, deadline or required template was established from the repository. Agree on those separately.

## Record the version first

```bash
git rev-parse HEAD
node --version
npm --version
```

State the reviewed commit, access date, dependency lockfiles and actual runtime. Public receipts are historical observations; they do not prove that the owner's local servers or public gateways are currently online.

## Section-to-source map

| Report section | Primary repository material | What to extract |
|---|---|---|
| Abstract / problem | [README overview](../README.md), [architecture](architecture.md) | Declared provenance linked to collateral, freezes and settlement; prototype scope |
| Related work | [Selected prior approaches](prior_art.md) and their original references | Similar building blocks, differences and limits; no unsupported world-first claim |
| Design and implementation | [Contracts](../contracts), [architecture](architecture.md), [oracle](../offchain/oracle.js), [storage](../offchain/ipfs.js) | Roles, data flow, CID-bound signatures, inherited freezes and trust boundaries |
| Data / scenarios | [Seed definition](../scripts/seed.js), [public evaluation](../scripts/evaluate-amoy.js), [exact synthetic inputs](data/README.md) | Four synthetic actors, eight lots, declared parent links, two staged eager recalls |
| Analytical model | [Bond sizing](bond_sizing.md) | Assumptions, deterrence/coverage/capital-cost equations, illustrative inputs |
| Local experiments | [Eager results](benchmark_results.md), [Merkle results](merkle_results.md), [retained trace](../bench/results/merkle.json) | Fixture, gas units, compiler/fork, source hashes, denominators and limitations |
| Public deployment | [Deployment journal](../deployments/amoy.json), [evaluation journal](../deployments/amoy-evaluation.json) | Addresses, successful transaction hashes, gas, fees and outcomes |
| Verification / threats | [Final verification](../deployments/amoy-verification.json), [evaluation limitations](evaluation.md), [reviewer guide](REVIEWING.md) | What was checked, failed, simulated or not tested |

## Keep the evaluation layers separate

| Layer | Evidence | Valid conclusion |
|---|---|---|
| Local contracts and HTTP tests | `npm test`; clean checkout snapshot **123 passing** | Tested behavior under fixture and fault-injection conditions |
| Local terminal demo | `npm run demo`: six synthetic lots, one recall | In-process walkthrough; not the eight-lot Amoy experiment |
| Local gas comparison | 84 descendants, 84 lot-holder entries, **one distinct holder** | Gas tradeoffs for that fixture, not many-user throughput or an all-size scalability result |
| Public Amoy run | Chain 80002; five contracts, 13 deploy/wiring receipts; eight lots, two eager recalls, eight evaluation transactions | Actual public testnet execution of the recorded scenarios |
| Browser checks | Read-only desktop/phone state and bounded RPC failure recovery | Rendering/read-path checks; not real MetaMask signing or physical-touch coverage |
| Content storage | Kubo recursive pins and matching CID bytes | Content binding and own-node persistence; not independently established public availability |

The six rejected tampered-CID / frozen-transfer / frozen-parent checks in the public journal are **`eth_call` simulations**. Do not count them as six failed mined transactions or add gas fees for them.

## Exact results that can be quoted

- **Deployment:** 8,498,067 gas; 0.8498067 POL at fixed 100 gwei. This excludes seeding, gas reallocation and recovery.
- **Public evaluation:** 1,924,938 gas; 0.1924938 POL across eight transactions, also at 100 gwei.
- **Root L1 upheld:** 0.01 POL distributed in six payment events to three holders.
- **Root L7 overturned:** 0.003 POL restored to the producer's **free bond balance**, not a native-wallet withdrawal. Both recalls finalized with zero escrow.
- **Do not misread `refundFreeBondPOL`:** the verification JSON value **0.0125 POL is the ending free balance**. It is not the refund amount; that amount is 0.003 POL.
- **Local 84-descendant comparison:** eager initiation + settlement 7,460,323 gas; Merkle initiation 358,778; Merkle initiation + all claims 9,448,240; including optional explicit quarantine writes 16,473,408.
- **Interpretation:** Merkle reduced initiation work, but **did not reduce aggregate gas** in this fixture. Ancestry and holder enumeration still have costs.

See [public transaction links, full CIDs and screenshots](evaluation.md). The four [synthetic input copies and offline hash check](data/README.md) make the recorded content inspectable without an oracle or pinning account; they are not independent IPFS retrieval evidence. Historical recipient-balance queries were unavailable on the selected RPC: do not label those deltas verified. Successful receipts, decoded payout events, empty escrow and current collateral accounting are separate recorded evidence.

## Report-safe wording

> RecallMesh is a research prototype that combines participant-declared lot lineage with collateral-backed recall liability. On Polygon Amoy, five contracts were deployed and two synthetic eager recall scenarios completed the uphold/payout and overturn/refund paths.

> The off-chain oracle authorizes synthetic or participant-supplied observations using CID-bound EIP-712 signatures. Authentication identifies an operator; neither the signature nor the CID proves that a physical laboratory test occurred.

> Local gas measurements show a smaller Merkle initiation transaction but higher complete settlement gas for the measured 84-descendant fixture. These measurements are not public-network throughput results.

> Kubo publication and recursive pins were confirmed, but independent public gateway retrieval was not established. Public storage availability remains a limitation rather than a completed validation claim.

## Limitations and claims to avoid

- Do not claim audited security, production readiness, regulatory compliance or verified physical fault. One signer and one arbiter remain trusted.
- Do not claim verified mass balance: parents are declared links, not consumed input tokens. The demo's kg/bag/pack counts are not a calibrated common loss unit.
- Do not claim public Merkle evaluation: the recorded public scenarios are eager. Larger Merkle/depth experiments are local. Merkle commitments use plan-time holdings, which may differ from later inventory.
- Do not equate a local pin, gateway HTML, a CID link or an evaluator `complete` field with independent public retrieval.
- Do not claim a public hosted website: localhost addresses point to the reader's own computer.
- Do not claim source verification on the explorer, real MetaMask signing or physical-device touch tests; those were not established.
- Include [dependency audit and runtime cautions](REVIEWING.md#dependency-and-runtime-cautions). Passing functional tests do not resolve dependency advisories; major upgrades need a separate review.
- Treat the bond-sizing calculation as an illustrative model, not evidence of measured economic deterrence or coverage.

## Citation and team review

Cite the repository (https://github.com/Nishit24113/recallmesh) with the reviewed commit and date; the team is listed in the [README](../README.md#team). Cite the original related-work papers/documentation, not only this repository's comparison table. For standards, use [ERC-1155](https://eips.ethereum.org/EIPS/eip-1155) and [EIP-712](https://eips.ethereum.org/EIPS/eip-712).

Before submission, have the team confirm the abstract, evidence tables, original references, limitations and individual contributions. Existing commits are authorship evidence, not a complete measure of everyone's contribution. Do not invent missing roles, deadlines, datasets, metrics or a published paper.

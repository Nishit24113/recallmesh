<div align="center">

# RecallMesh

**Collateral-backed liability for supply-chain recalls**

Jash Ramde Karangiya · Krish Patel · Nishit Pankajkumar Patel · Pratham Manish Savjani · Yahia Alqurnawi<br>
Arizona State University · CSE 540 · Project Group 12 · Fall 2026

[![Solidity](https://img.shields.io/badge/Solidity-0.8.24-505d71?style=flat-square)](hardhat.config.js)
[![Network](https://img.shields.io/badge/Network-Polygon_Amoy-335e9b?style=flat-square)](deployments/amoy.json)
[![Evidence](https://img.shields.io/badge/Evidence-Public_receipts-505d71?style=flat-square)](docs/evaluation.md)
[![Report material](https://img.shields.io/badge/Report-Source_guide-505d71?style=flat-square)](docs/REPORT_GUIDE.md)

<img src="docs/images/system-overview.svg" alt="RecallMesh oracle, content storage and five-contract recall architecture" width="900">

<sub>Participants declare product lineage. Contracts enforce collateral, digital freezes and settlement; signatures do not prove physical-world observations.</sub>

</div>

<p align="center">
  <a href="#abstract">Abstract</a> ·
  <a href="#key-results">Results</a> ·
  <a href="#how-it-works">Method</a> ·
  <a href="#checking-the-project">Review</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#report-material">Report material</a> ·
  <a href="#limitations">Limitations</a>
</p>

## Abstract

Product traceability records where goods came from, but lineage alone does not enforce a recall or determine how downstream holders receive compensation. RecallMesh prototypes collateral-backed recall liability over a participant-declared product-lot graph. Producers lock collateral when creating lots. A separate authenticated oracle signs CID-bound recall authorizations; contracts charge the declared root producer, freeze affected inventory and settle disputes through an arbiter.

We implemented eager graph traversal and a Merkle-committed alternative. Public Polygon Amoy transactions demonstrate two eager recall outcomes: an upheld recall with downstream payouts and an overturned recall with a free-bond refund. Local gas experiments compare the two paths. Merkle initiation was smaller, but its complete settlement cost more gas in the measured workload. Inputs are synthetic, physical causation is not verified, and independent public IPFS retrieval remains unverified.

## Key results

**Public Amoy evaluation — chain 80002, synthetic data:**

| Measurement | Recorded result | Evidence |
|---|---|---|
| Deployment | 5 contracts; 13 successful deployment/wiring transactions | [Deployment journal](deployments/amoy.json) |
| Example supply chain | 4 stakeholders, 8 lots, 2 custody transfers | [Seed definition](scripts/seed.js), [custody recovery](deployments/amoy-seed-recovery.json) |
| Upheld recall, root L1 | 0.01 POL across 6 payouts to 3 downstream holders | [Payout receipt](https://amoy.polygonscan.com/tx/0xa5841e07384651e0ce7c9483510be1ad8ae65f77ef5fee86f85c0f34bcc59173) |
| Overturned recall, root L7 | 0.003 POL credited to the producer's free bond | [Refund receipt](https://amoy.polygonscan.com/tx/0x2acbe54b620e4c9be4ae2771bcecc19ddbf02b60c579e48983b1cf899c5fb413) |
| Settlement | 2 finalized recalls, zero remaining recall escrow; 8 evaluation transactions | [Evaluation journal](deployments/amoy-evaluation.json) |
| Local validation snapshot | 123 tests passing; UI production build passed | [Reviewer commands](docs/REVIEWING.md) |

Deployment used **8,498,067 gas / 0.8498067 POL**; evaluation used **1,924,938 gas / 0.1924938 POL**, at fixed 100 gwei. These figures exclude seeding, funding and recovery costs; they are not universal deployment budgets.

**Local gas comparison — 84 descendants, 84 payout entries, one distinct holder:**

| Operation | Eager | Merkle |
|---|---:|---:|
| Initiation gas | 3,660,343 | 358,778 |
| Initiation + all payout transactions | 7,460,323 | 9,448,240 |

Including optional explicit quarantine-proof writes raised the Merkle total to **16,473,408 gas**. This is a smaller-initiation / split-work tradeoff, **not an aggregate gas improvement**. These Hardhat measurements are not public-network throughput results. See [full results and fixture limitations](docs/merkle_results.md).

## How it works

1. **Register and produce.** Active participants create ERC-1155 lots with declared parent links. Creating quantity `q` locks `bondPerUnit × q` of the producer's collateral.
2. **Authorize.** The off-chain service stores a synthetic or user-supplied observation and signs an EIP-712 authorization bound to its certificate CID. POST routes require a bearer token when configured; nonlocal operation requires one.
3. **Freeze and escrow.** RecallEngine identifies the charged actor from the root lot's producer. Eager mode traverses descendants; Merkle mode commits affected/payout roots. Inherited status checks prevent transfers and child creation before individual Merkle proof writes.
4. **Challenge and settle.** The accused can submit evidence during the challenge window. An upheld case pays eligible downstream holders by recorded units; an overturned case restores escrow to free bond. Overturning liability does not unfreeze stock.
5. **Inspect.** The UI reads contract state and event receipts. Metadata and certificates are resolved separately; a valid CID or signature is not evidence that a physical inspection occurred.

| Contract | Responsibility |
|---|---|
| [ActorRegistry](contracts/ActorRegistry.sol) | Registration and participant roles |
| [LotRegistry](contracts/LotRegistry.sol) | Declared provenance DAG, ERC-1155 custody and inherited freezes |
| [LiabilityBond](contracts/LiabilityBond.sol) | Per-lot collateral, escrow, payments, credits and refunds |
| [RecallEngine](contracts/RecallEngine.sol) | Signature verification, recall initiation and settlement |
| [DisputeModule](contracts/DisputeModule.sol) | Challenges, automatic resolution and arbiter rulings |

The recorded eight-lot fixture is defined in [seed.js](scripts/seed.js). It contains a merged spinach/lettuce branch and a separate kale branch. Parent links and quantities are assertions by participants; the prototype does not verify physical transformations or consume parent tokens.

## Checking the project

[PR #3](https://github.com/Nishit24113/recallmesh/pull/3) contains the current completion work. Before it is merged, check out that PR or `completion-ui`, not the older `main` branch.

- **No setup or wallet:** inspect the [five Amoy addresses](docs/evaluation.md#public-amoy-deployment), transaction links and public JSON journals.
- **Reproduce locally:** install the committed lockfiles, run the tests/build and the in-process terminal demo below. No faucet funds or private operator keys are required.
- **Inspect the existing UI read-only:** follow the [reviewer guide](docs/REVIEWING.md). Contract data is public; our oracle/cache and operator keys are not distributed with the repository.

There is **no publicly hosted frontend URL**. `127.0.0.1:5173` means the computer running Vite, not the project owner's Mac when someone else opens that address.

## Getting started

Use **Node.js 22 LTS** and npm. Start from the [correct PR checkout](docs/REVIEWING.md); then:

```bash
npm ci
npm --prefix ui ci
npm test
npm --prefix ui run build
npm run demo
```

The terminal demo creates a separate six-lot fixture on an in-process Hardhat chain, signs a synthetic result, freezes descendants and pays holders. It does not submit Amoy transactions. By default its content storage is local, not public IPFS. Do not quote its output as the eight-lot public evaluation.

<details>
<summary>Run the full local UI in separate terminals</summary>

```bash
# Terminal 1: keep the development chain running
npm run node

# Terminal 2: deploy and seed the eight-lot fixture
npm run deploy:local
npm run seed:local

# Terminal 3: keep the oracle running
npm run oracle

# Terminal 4: keep the UI running
npm --prefix ui run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open **http://127.0.0.1:5173** on that computer. Local development needs no environment file or Kubo node. Without `IPFS_API_URL`, files stay in a CID-addressed disk cache.

A browser wallet is required only for interactive wallet writes. For the local UI, configure chain `31337`, RPC `http://127.0.0.1:8545`: Hardhat account #0 is admin/arbiter, #1 is oracle, and #3–#6 are seeded stakeholders. These accounts and balances are test-only. Never fund Hardhat keys on a public network.

Restarting the development chain clears its state; redeploy and seed afterward. Keep the chain, oracle and UI terminals open. Port overrides, authenticated submissions and fresh Amoy deployment are covered in the [deployment guide](docs/deployment.md).

</details>

### Recorded Amoy interface

![Amoy dashboard with contract-backed provenance and settlement data](docs/images/dashboard.png)

<details>
<summary>Phone layout and settlement evidence</summary>

<img src="docs/images/mobile.png" width="390" alt="Amoy demo on a phone-width viewport with section navigation and readable graph controls">

![Upheld Amoy recall and payout rows](docs/images/amoy-payout.png)

![Overturned Amoy recall and free-bond refund](docs/images/amoy-refund.png)

</details>

These screenshots show actual Amoy state with synthetic product/lab inputs. Browser checks were read-only; public transactions were executed by the operator scripts. They do not establish physical-device or real MetaMask transaction coverage.

## Repository layout

```text
contracts/          five Solidity contracts and interfaces
scripts/            deployment, seeding, evaluation, signing and gas experiments
offchain/           oracle HTTP service and CID/Kubo storage
ui/                 React, Vite, ethers and React Flow dashboard
test/               contract, HTTP, storage and operational-tool tests
deployments/        public Amoy receipts; private actor keys are gitignored
bench/              experiment configurations and retained Merkle trace
docs/               architecture, results, economics, review and report guides
```

## Report material

| Report section | Starting material |
|---|---|
| Problem and design | This abstract and [architecture/trust model](docs/architecture.md) |
| Related work | [Selected prior approaches](docs/prior_art.md); read and cite the original sources |
| Collateral model | [Bond sizing](docs/bond_sizing.md), an illustrative analytical model |
| Implementation and public evaluation | [Evaluation evidence](docs/evaluation.md) and receipt journals |
| Local experiments | [Eager results](docs/benchmark_results.md), [Merkle results](docs/merkle_results.md), [benchmark commands](bench/README.md) |
| Reproduction and claims checklist | [Reviewer guide](docs/REVIEWING.md), [report-writing guide](docs/REPORT_GUIDE.md) |

The [byte-exact synthetic input snapshots](docs/data/README.md) let reviewers inspect all four Amoy certificate/evidence objects and verify their CIDs offline, without the owner's oracle or keys. This is content-binding evidence, not proof of public IPFS availability.

The final report is **not yet a consolidated paper**. Cite a commit SHA, state the environment and distinguish measured results from design goals. The comparison investigates a combination of mechanisms; it is not proof that no prior system combines them.

## Limitations

- **Synthetic observations:** operator authentication and signatures do not authenticate an accredited laboratory or verify a sensor measurement.
- **Participant-declared lineage:** physical input consumption, conversions and quantities are not independently validated. Root-producer attribution is not a finding of physical causation.
- **Trusted authorities:** one oracle and one arbiter remain trusted. This is not an audited production system.
- **IPFS availability:** Kubo writes, recursive pins and CID hashes are verified; independent public retrieval is **not**. Do not report that integration as fully validated.
- **Evaluation scope:** public scenarios used eager mode. Larger Merkle comparisons were local; payouts use plan-time holdings, and later inventory may differ. Ancestry, holder counts and gas limits constrain operations.
- **Dependency security:** the clean-install audit reported 52 root findings (including one critical Windows-specific `cross-spawn` advisory) and 4 UI findings. These are not resolved by passing tests; see [audit context](docs/REVIEWING.md#dependency-and-runtime-cautions). No force-upgrade was applied.
- **Environment:** recorded local runs used Node v25.2.1, which Hardhat warns is unsupported. Node 22 LTS is recommended; report the version you actually test. Frontend bundle-size warnings remain.

## Citation and team

Use this software citation as a starting point; include the reviewed commit in your report:

```bibtex
@software{recallmesh2026,
  title  = {RecallMesh: Collateral-Backed Supply-Chain Recall Liability},
  author = {Karangiya, Jash Ramde and Patel, Krish and
            Patel, Nishit Pankajkumar and Savjani, Pratham Manish and
            Alqurnawi, Yahia},
  year   = {2026},
  url    = {https://github.com/Nishit24113/recallmesh},
  note   = {CSE 540, Project Group 12, Arizona State University}
}
```

Author names reflect the project team; individual contribution statements should be agreed by the team, not inferred from this README. Package metadata declares MIT; a standalone license file is not currently included.

<h1 align="center">RecallMesh</h1>

<p align="center">Supply-chain recalls with collateral, automatic freezes and downstream payouts.</p>

<p align="center">
  <img src="https://img.shields.io/badge/Solidity-0.8.24-363636" alt="Solidity 0.8.24">
  <img src="https://img.shields.io/badge/Hardhat-2.29-yellow" alt="Hardhat 2.29">
  <a href="deployments/amoy.json"><img src="https://img.shields.io/badge/Polygon_Amoy-deployed-8247e5" alt="Deployed on Polygon Amoy"></a>
  <img src="https://img.shields.io/badge/tests-123_passing-brightgreen" alt="123 tests passing">
</p>

<p align="center"><img src="docs/images/dashboard.png" alt="RecallMesh dashboard showing the Amoy provenance graph"></p>

RecallMesh tracks product lots on-chain and makes recalls enforceable. Producers lock collateral when they create a lot. When a lab result fails, an oracle signs the recall, the contracts freeze every downstream lot, and the slashed collateral pays the downstream holders. The accused producer can dispute before money moves.

CSE 540 · Project Group 12 · Arizona State University · Fall 2026

---

## Quick start

Requirements: Node.js 22 LTS and npm. No wallet or funds needed.

```bash
git clone https://github.com/Nishit24113/recallmesh.git
cd recallmesh
npm ci && npm --prefix ui ci
npm test          # 123 tests
npm run demo      # full recall in the terminal
```

> [!NOTE]
> Until [PR #3](https://github.com/Nishit24113/recallmesh/pull/3) is merged, clone with `--branch completion-ui`.

**Run the dashboard locally.** Use four terminals:

```bash
npm run node                                  # 1. local chain on :8545
npm run deploy:local && npm run seed:local    # 2. deploy and add 8 sample lots
npm run oracle                                # 3. oracle on :8787
npm --prefix ui run dev -- --host 127.0.0.1 --port 5173 --strictPort   # 4. UI
```

Open http://127.0.0.1:5173. To send transactions from MetaMask, add network `31337` with RPC `http://127.0.0.1:8545` and import a Hardhat test account. Account #0 is admin and arbiter, #1 the oracle, #3 to #6 the sample stakeholders. These keys are public: never send real funds to them.

---

## Features

- **Lot provenance.** Each lot is an ERC-1155 token with parent links, so the graph shows where every product came from.
- **Collateral per lot.** Creating a lot of `q` units locks `bondPerUnit × q` of the producer's bond.
- **Signed recalls.** A separate oracle signs an EIP-712 recall bound to the lab certificate's IPFS CID. A changed certificate fails verification.
- **Automatic freeze.** Every downstream lot is frozen at once. Frozen lots cannot be transferred or used to make new lots.
- **Disputes.** The accused producer can challenge during a window. The arbiter upholds or overturns.
- **Payouts and refunds.** Upheld: collateral is paid to downstream holders by units held. Overturned: it returns to the producer's bond.
- **Two recall modes.** Eager walks the graph on-chain. Merkle commits the affected set off-chain and settles by proof.
- **Live dashboard.** Animated graph, recall flow, settlement ledger with transaction hashes. Works on phone and desktop.

---

## Live on Polygon Amoy

All five contracts are deployed on the Amoy testnet (chain 80002). We ran a sample supply chain through both dispute outcomes:

| What | Result | Proof |
|---|---|---|
| Deployment | 5 contracts, 13 transactions | [amoy.json](deployments/amoy.json) |
| Sample data | 4 stakeholders, 8 lots | [seed.js](scripts/seed.js) |
| Recall upheld (lot L1) | 0.01 POL paid to 3 downstream holders | [transaction](https://amoy.polygonscan.com/tx/0xa5841e07384651e0ce7c9483510be1ad8ae65f77ef5fee86f85c0f34bcc59173) |
| Recall overturned (lot L7) | 0.003 POL returned to the producer's bond | [transaction](https://amoy.polygonscan.com/tx/0x2acbe54b620e4c9be4ae2771bcecc19ddbf02b60c579e48983b1cf899c5fb413) |

Contract addresses: [RecallEngine](https://amoy.polygonscan.com/address/0x76223CA088eCfA433BF74579EE475d8FE194C493) · [LotRegistry](https://amoy.polygonscan.com/address/0xe1Cf8ee1f403F17508aea32b48Db6Aea0b7c4B41) · [all five](docs/evaluation.md#public-amoy-deployment)

**View it in the dashboard** (read-only, no wallet):

```bash
cp deployments/amoy.json ui/src/deployments.json
npm --prefix ui run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Product names need our oracle, so you see lot IDs and an "Oracle offline" banner. That is expected. To deploy your own copy, see the [deployment guide](docs/deployment.md).

<details>
<summary>More screenshots</summary>

<img src="docs/images/mobile.png" width="390" alt="RecallMesh on a phone">

![Upheld recall with payouts](docs/images/amoy-payout.png)

![Overturned recall with refund](docs/images/amoy-refund.png)

</details>

---

## How it works

<p align="center"><img src="docs/images/system-overview.svg" alt="RecallMesh architecture" width="860"></p>

1. Stakeholders register and stake a bond. Each lot they create locks part of it.
2. A lab result goes to the oracle. On a failure it stores the certificate on IPFS and signs the recall.
3. `RecallEngine` checks the signature, finds the producer of the root lot and freezes all descendants.
4. The producer can challenge. The arbiter rules, or the window closes and the recall stands.
5. Settlement pays downstream holders, or refunds the producer if overturned.

| Contract | Role |
|---|---|
| [ActorRegistry](contracts/ActorRegistry.sol) | Stakeholders and roles |
| [LotRegistry](contracts/LotRegistry.sol) | Lots, parent links, custody and freezes |
| [LiabilityBond](contracts/LiabilityBond.sol) | Bonds, locks, escrow, payouts and refunds |
| [RecallEngine](contracts/RecallEngine.sol) | Signed recalls and settlement |
| [DisputeModule](contracts/DisputeModule.sol) | Challenges and arbiter rulings |

**Eager vs Merkle gas** (local test, 84 affected lots):

| | Eager | Merkle |
|---|---:|---:|
| Start the recall | 3,660,343 | 358,778 |
| Start + all payouts | 7,460,323 | 9,448,240 |

Merkle makes the recall transaction about 10 times cheaper but costs more in total, because each holder claims separately. Details in [merkle_results.md](docs/merkle_results.md).

---

## Project structure

```text
contracts/      Solidity contracts
scripts/        deploy, seed, demo, Amoy tools, benchmarks
offchain/       oracle service and IPFS storage
ui/             React dashboard (Vite, ethers, React Flow)
test/           contract, oracle and tooling tests
deployments/    Amoy addresses and transaction records
docs/           guides, results and screenshots
```

---

## Docs

| Doc | For |
|---|---|
| [REVIEWING.md](docs/REVIEWING.md) | Checking the project step by step |
| [REPORT_GUIDE.md](docs/REPORT_GUIDE.md) | Writing the report: sources, numbers, safe wording |
| [deployment.md](docs/deployment.md) | Deploying to Amoy, IPFS and oracle setup |
| [architecture.md](docs/architecture.md) | Design and trust model |
| [evaluation.md](docs/evaluation.md) | All Amoy results and evidence |
| [benchmark_results.md](docs/benchmark_results.md) · [merkle_results.md](docs/merkle_results.md) | Gas measurements |
| [bond_sizing.md](docs/bond_sizing.md) | How big the bond should be |
| [prior_art.md](docs/prior_art.md) | Related work |

---

## Limitations

- Lab results are sample data. The oracle signature proves who signed, not that a real test happened.
- Parent links and quantities are entered by stakeholders and not checked against physical goods.
- One oracle and one arbiter are trusted. Not audited; do not use with real funds.
- Files are pinned on our IPFS node, but retrieval through public IPFS gateways is not yet verified.
- There is no hosted website. `localhost` links work only on the computer running the app.
- `npm audit` reports dependency advisories (one critical, Windows-only). Details in [REVIEWING.md](docs/REVIEWING.md#dependency-and-runtime-cautions).

---

## Team

Jash Ramde Karangiya · Krish Patel · Nishit Pankajkumar Patel · Pratham Manish Savjani · Yahia Alqurnawi

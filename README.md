# RecallMesh

Supply-chain provenance with collateral-backed recall liability. Built for CSE 540, Project Group 12.

A producer locks a bond when creating a product lot. A signed recall freezes the affected supply chain, slashes the root producer's collateral, and compensates downstream holders. An arbiter can overturn a disputed recall and refund the bond.

![RecallMesh desktop dashboard showing contract-backed lots and settlement events](docs/images/dashboard.png)

<details>
<summary>Phone layout</summary>
<img src="docs/images/mobile.png" width="390" alt="RecallMesh phone layout with section navigation and readable graph controls">
</details>

*Screenshots show the deployed Polygon Amoy testnet demo with synthetic products and lab inputs, not production food-safety data.*

## What works

- **Provenance:** registered stakeholders, ERC-1155 lots, parent relationships, custody transfers.
- **Collateral:** per-lot locks, root-producer attribution, slashing, refunds and credited withdrawals.
- **Recall:** eager traversal or Merkle commitments; descendants cannot transfer or produce children once an ancestor is recalled.
- **Disputes:** evidence CIDs, challenge windows, arbiter decisions and downstream payouts.
- **Oracle:** a separate EIP-712 signer, authenticated POST endpoints, CID-bound certificates and permissionless proof relaying.
- **Storage:** local CID-addressed development storage, or actual publication and pin confirmation through Kubo. Gateway retrieval verifies the bytes against the CID.

**Validation status:** all five contracts are deployed and wired on **Polygon Amoy**, with 13 confirmed receipts. [RecallEngine explorer](https://amoy.polygonscan.com/address/0x76223CA088eCfA433BF74579EE475d8FE194C493) · [deployment receipts](deployments/amoy.json). Both public recall scenarios are settled, with payout/refund receipts recorded. Independent public IPFS retrieval remains unverified. See [evaluation evidence and limitations](docs/evaluation.md).

## Run locally

Use **Node.js 22 LTS**, npm, and a browser wallet such as MetaMask. Solidity 0.8.24 and the other dependencies are installed by npm.

```bash
npm ci
npm --prefix ui ci
npm test

# Terminal 1: keep the development chain running
npm run node

# Terminal 2: deploy and create the synthetic example supply chain
npm run deploy:local
npm run seed:local

# Terminal 3: keep the oracle running
npm run oracle

# Terminal 4: start the UI
npm --prefix ui run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open **http://127.0.0.1:5173**. Add MetaMask network `31337`, RPC `http://127.0.0.1:8545`. Hardhat account #0 is admin/arbiter; #3–#6 are the seeded stakeholders. Account #1 signs oracle results. **Hardhat keys and balances are test-only.** Restarting the chain clears its state: redeploy and seed afterward.

No environment file is needed locally. Without `IPFS_API_URL`, files remain on disk: a CID does **not** mean a file was published to IPFS. Expand **inspect data source** for RPC, contracts, storage mode and the memory-only oracle token field. Expand a ledger row's **Transaction evidence** to inspect its hash.

## Deploy and evaluate on Amoy

Amoy is Polygon's **testnet**, chain `80002`, using faucet POL—not mainnet funds.

```bash
npm run setup:amoy       # fresh deployer/oracle wallets + API token in .env.amoy
# Fund BOTH printed addresses with faucet POL.
# Configure IPFS_API_URL in .env.amoy; see the deployment guide.
npm run preflight:amoy   # read-only; a missing deployment is expected on the first run

# These commands spend test POL and update the UI's deployment addresses:
AMOY_SEND_TRANSACTIONS=1 npm run deploy:amoy
AMOY_SEND_TRANSACTIONS=1 npm run seed:amoy
npm run oracle:amoy      # keep running in another terminal

npm run evaluate:amoy    # read-only scenario preview
AMOY_SEND_TRANSACTIONS=1 npm run evaluate:amoy
```

Setup never overwrites an existing `.env.amoy`. Keep it private: it contains wallet keys and an API token. The UI token belongs only in the password field, **never** a bundled `VITE_*` variable. Evaluation records real receipts and partial progress; it must not be presented as successful before the on-chain checks finish.

See [deployment, IPFS and evidence instructions](docs/deployment.md) for node setup, public retrieval, output files and troubleshooting.

## Contracts

| Contract | Responsibility |
|---|---|
| `ActorRegistry` | Participant registration and roles |
| `LotRegistry` | Provenance graph, ERC-1155 custody, inherited freeze checks |
| `LiabilityBond` | Per-lot collateral, escrow, payouts and refunds |
| `RecallEngine` | Oracle verification, recall initiation and settlement |
| `DisputeModule` | Challenge window and arbiter rulings |

Eager recalls do descendant work in the initiation transaction. Merkle initiation commits roots without descendant writes; proofs record individual lots and claim shares. Merkle distributes work across transactions—it is **not necessarily cheaper in total**. Ancestor checks also increase the gas of transfers and child creation on deep graphs.

## Tests, benchmarks and report material

```bash
npm test
npm --prefix ui run build
npm run bench:merkle
# Eager sweep and aggregation: see bench/README.md
```

- [Architecture and trust model](docs/architecture.md)
- [Eager gas measurements](docs/benchmark_results.md) · [Merkle comparison and ancestry costs](docs/merkle_results.md)
- [Bond-sizing analysis](docs/bond_sizing.md) · [Prior-art comparison](docs/prior_art.md)
- [Evaluation evidence and remaining limitations](docs/evaluation.md)

**Trust boundary:** lab observations, quantities and parent relationships are supplied by participants. Signatures prove authorization and bind certificate content; they do not prove a physical test occurred. One oracle and one arbiter remain trusted. This is a research prototype, not an audited production system.

## Team

Jash Ramde Karangiya · Krish Patel · Nishit Pankajkumar Patel · Pratham Manish Savjani · Yahia Alqurnawi

MIT licensed.

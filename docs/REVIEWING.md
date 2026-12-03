# Reviewer guide

Use this guide to review [PR #3](https://github.com/Nishit24113/recallmesh/pull/3), reproduce the software, or inspect the existing Amoy evidence. **Local tests and read-only public review need no wallet, faucet funds or private operator keys.**

## Get the correct checkout

Before PR #3 merges, use its branch in a fresh directory:

```bash
git clone --branch completion-ui https://github.com/Nishit24113/recallmesh.git recallmesh-review
cd recallmesh-review
git rev-parse HEAD
```

Alternatively, from a normal clone, run `git fetch origin pull/3/head:review-pr-3` and `git switch review-pr-3`. With the optional GitHub CLI, `gh pr checkout 3` also works. After merge, a normal default-branch clone includes the changes. Do not switch or overwrite an existing checkout with unsaved work.

## 1. Check the code without running services

Node.js 22 LTS is recommended. Examples use a POSIX shell on macOS/Linux; Windows operation was not validated. The recorded clean-checkout validation used Node **25.2.1**, which Hardhat warns is unsupported; that is not a claim that Node 22 was tested.

```bash
npm ci
npm --prefix ui ci
npm test
npm --prefix ui run build
npm run demo
```

Expected snapshot: **123 passing tests**, a successful Vite build, and `Demo complete.` from the terminal demo. Test counts may change in later commits; record your actual result and commit.

The terminal demo builds **six synthetic lots and one recall** on an in-process Hardhat chain. It needs no separate RPC node or faucet and does not submit Amoy transactions. Its certificate storage is local unless an IPFS backend was explicitly configured. The UI seed below instead creates **eight lots**. Neither fixture proves a real laboratory test occurred.

## 2. Inspect the full local UI

Use separate terminals in the same fresh checkout:

| Terminal | Command | Purpose |
|---|---|---|
| 1 | `npm run node` | Keep local chain 31337 running at `127.0.0.1:8545` |
| 2 | `npm run deploy:local`, then `npm run seed:local` | Deploy contracts and create the eight-lot fixture |
| 3 | `npm run oracle` | Keep the local oracle/cache at `127.0.0.1:8787` |
| 4 | `npm --prefix ui run dev -- --host 127.0.0.1 --port 5173 --strictPort` | Serve the UI |

Open **http://127.0.0.1:5173**. Expect eight active lots, zero recalls, and healthy local chain/oracle indicators. A wallet is optional for viewing. For local wallet writes, add network 31337 with RPC `http://127.0.0.1:8545`; account #0 is admin/arbiter, #1 oracle and #3–#6 the seeded actors. Hardhat keys are public test keys: never fund them publicly.

Suggested local interaction check: report a passing result; then recall L1, observe its descendants freeze, challenge as the producer, resolve as arbiter, and settle. Inspect actual transaction hashes in the ledger. Exercise an unrelated branch separately. Local time-skip controls apply only to the development chain, not Amoy.

Resetting the node clears its state. Redeploy and seed after a reset. Deployment modifies `ui/src/deployments.json`; do not confuse that generated machine configuration with the committed blank template. For port overrides and tokens, use the [deployment guide](deployment.md).

## 3. Inspect existing Amoy evidence without keys

These are public testnet records; no MetaMask connection or token is needed:

- [Contract addresses](evaluation.md#public-amoy-deployment) and [13 deployment/wiring receipts](../deployments/amoy.json).
- [Eight evaluation transactions and checks](../deployments/amoy-evaluation.json).
- [Final RPC/browser verification](../deployments/amoy-verification.json).
- [Payout transaction](https://amoy.polygonscan.com/tx/0xa5841e07384651e0ce7c9483510be1ad8ae65f77ef5fee86f85c0f34bcc59173) and [free-bond refund transaction](https://amoy.polygonscan.com/tx/0x2acbe54b620e4c9be4ae2771bcecc19ddbf02b60c579e48983b1cf899c5fb413).

Inspect the four [byte-exact synthetic input snapshots](data/README.md) and run their offline CID check if you want to verify certificate/evidence content without the owner's oracle. These repository copies do not prove public IPFS retrieval.

Check network **80002**, transaction success, contract addresses, gas/fees and decoded events against the journals. Explorer source verification is not claimed. Recorded `eth_call` rejections are simulations, not failed mined transactions.

### Optional read-only Amoy UI

In a **fresh clone only**, after installing UI dependencies:

```bash
cp deployments/amoy.json ui/src/deployments.json
npm --prefix ui run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

The copy intentionally replaces the fresh clone's blank local template. It would overwrite a customized configuration in an existing checkout; do not run it there without preserving that configuration. No deployed contract is changed by this copy.

Expected contract state: **eight lots, two finalized recalls**, with roots L1/L7 Recalled, their descendants Quarantined and L2 Active. The public RPC supplies statuses, actors and ledger events without an oracle or signing wallet.

**Metadata caveat:** `oracleUrl` points to `127.0.0.1:18788`, which means your own computer, not the owner's Mac. Unless you run an appropriate metadata service/cache, the oracle-offline banner and missing product names/certificate JSON are expected. The graph may show IDs and on-chain actor names instead. Do not request another person's keys or mistake this for public IPFS availability.

There is **no public hosted frontend**. Sharing `127.0.0.1:5173` does not let teammates reach someone else's machine.

## 4. Do not rerun the recorded public evaluation

The committed Amoy run already has two finalized recalls. It is not a fresh seed. The evaluator preserves an existing journal, and a recalled root cannot simply be initiated again.

`setup:amoy`, `deploy:amoy`, `seed:amoy` and write-enabled evaluation are **operator paths**, not prerequisites for review. They require private keys, test POL and explicit opt-in. A fresh `.env.amoy` does not authorize writes to the recorded deployment. Use [deployment instructions](deployment.md) only when intentionally creating your own deployment.

## Dependency and runtime cautions

A 3 December 2026 clean install reported **52 root dependency findings** (20 low, 15 moderate, 16 high, 1 critical) and **4 UI findings** (1 moderate, 3 high). These are audit snapshots, not a Solidity audit or a demonstrated exploit against this prototype.

- The critical transitive `cross-spawn` entry concerns [Windows batch-file command injection](https://github.com/advisories/GHSA-ghv9-86vm-4v8m). Do not describe it as a proven Mac exploit, or dismiss the dependency finding.
- The audit also flags the Hardhat/toolbox graph and UI ethers/Vite dependencies. Some suggested fixes are major-version changes; `npm audit fix --force` can break the project and is not a reviewed remedy.
- Inspect current results with `npm audit` and `npm --prefix ui audit`; nonzero audit exit codes are expected while advisories remain. No dependency upgrade is included in this documentation update.
- Keep services on loopback, use test-only funds, and do not treat passing tests as production security certification. The existing UI bundle-size warning remains.

## Review checklist

- [ ] Confirm branch/commit and record `node --version` / `npm --version`.
- [ ] Reproduce tests, build and local terminal demo.
- [ ] Compare public contract/transaction records, not only screenshots.
- [ ] Distinguish synthetic inputs, local measurements and Amoy receipts.
- [ ] Retain the independent IPFS availability limitation and dependency warnings.
- [ ] Use the [report guide](REPORT_GUIDE.md) rather than inventing missing results or contribution roles.

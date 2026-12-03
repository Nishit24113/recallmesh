# Deployment and evidence

Use Node.js 22 LTS. All commands below run from the repository root. Local and Amoy configuration are deliberately separate: normal commands use `.env` if present; `*:amoy` npm commands load the private `.env.amoy` file.

## Local development

For PR review, start with the [reviewer guide](REVIEWING.md); no operator keys or faucet funds are needed. For your own local stack, follow the [README getting-started section](../README.md#getting-started). The chain, oracle and Vite server run in separate terminals. Deployment writes `deployments/localhost.json` and `ui/src/deployments.json`; seeding submits real transactions with synthetic data.

Default ports are RPC **8545**, oracle **8787**, UI **5173**. If the oracle port is occupied, set both ends consistently:

```bash
ORACLE_URL=http://127.0.0.1:18787 npm run deploy:local
ORACLE_PORT=18787 npm run oracle
```

Do not reset a chain while recording or evaluating it. Resetting requires deployment and seeding again. Hardhat keys are public development keys; never fund them on a public network.

## Actual IPFS publication

Without `IPFS_API_URL`, storage is local only. To use an existing Kubo node, configure its HTTP RPC base, for example `http://127.0.0.1:5001`. `IPFS_API_AUTHORIZATION` is an optional full server-side Authorization header for a protected endpoint. Do not put it in frontend code.

A dedicated Docker node can be started with the following command. Review it first: it downloads the official image, creates persistent storage, joins the IPFS network, and can publish uploaded files. Do not upload secrets or personal data.

```bash
docker run -d --name recallmesh-ipfs \
  -p 127.0.0.1:5001:5001 -p 127.0.0.1:8080:8080 \
  -v recallmesh-ipfs:/data/ipfs ipfs/kubo:v0.43.2
```

The admin API and local gateway bind to loopback. No host swarm port is published; public retrieval depends on outbound/relay connectivity and provider discovery. Never expose port 5001 publicly. On subsequent runs use `docker start recallmesh-ipfs`; `docker stop recallmesh-ipfs` stops it without removing the volume.

Enable publication for a local oracle:

```bash
IPFS_API_URL=http://127.0.0.1:5001 npm run oracle
```

Writes use CIDv1 raw SHA-256 blocks, require matching returned CIDs and confirmed recursive pins, then cache the bytes locally. A configured backend failure aborts the upload; it does not silently fall back to disk. The current content limit is **256 KiB** per file.

**A pin is not proof of independent availability.** Verify a certificate through another gateway, without the oracle or its local cache:

```bash
npm run verify:ipfs -- bafkreigfmrvxkxym5ewuovlnu7fwwgvqiulrlrfbd4ysbe6vxhj4sklakm https://trustless-gateway.link/ipfs/
```

The command requires a successful response and matching raw-byte hash. It fails on HTML, a wrong CID, oversized responses, timeouts and redirects. Public gateways may be unavailable, rate-limited or service-worker-only; use a direct-byte gateway you can access. Record the successful URL, CID, payload length and verification output. Do not report public retrieval as successful merely because your own gateway works. Your Docker node must remain available, or the content must also be pinned elsewhere.

## Amoy: preparation and sending phases

**Operator workflow, not a review prerequisite.** The repository includes a historical public deployment and completed evaluation. A newly generated `.env.amoy` does not control those contracts. Do not ask for someone else's private keys or rerun their settled roots.

For a genuinely new deployment, work in your own fresh checkout and preserve the recorded public evidence before its paths are reused. For example, inspect these exact files, then archive them without including private actor files:

```bash
backup="../recallmesh-reference-$(date +%Y%m%d-%H%M%S)"
mkdir "$backup" && \
  mv deployments/amoy.json deployments/amoy-evaluation.json \
     deployments/amoy-verification.json deployments/amoy-cancellation.json \
     deployments/amoy-seed-recovery.json "$backup/"
```

This changes only your checkout, not the existing blockchain. Do not run it in the owner's live working tree. The private `.env.amoy` and `*-actors.json` are not reference artifacts and must never be copied into report material. Keep archived reference evidence separate from newly generated receipts; an old verification JSON does not verify a new deployment.

1. Run `npm run setup:amoy`. It creates separate deployer/arbiter and oracle wallets plus an API token in `.env.amoy`, with owner-only permissions. It refuses to overwrite existing credentials.
2. Fund **both printed addresses** with faucet POL. [Polygon's faucet documentation](https://docs.polygon.technology/tools/gas/matic-faucet/) lists options. These wallets are for testnet only.
3. Configure `IPFS_API_URL` in `.env.amoy`; optionally configure the API authorization and gateway. The generated public RPC is `https://polygon-amoy-bor-rpc.publicnode.com`; a private Amoy RPC may be substituted locally. Existing `.env.amoy` files are never overwritten by setup. To use this endpoint without editing an existing credentials file, prefix an Amoy command with `AMOY_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com`.
4. Run `npm run preflight:amoy`. It reads the actual chain ID, wallet balances and fees without sending transactions. A missing `deployments/amoy.json` is expected before deployment. Resolve key, wrong-chain and funding blockers first. Full evaluation readiness also needs deployed contracts, seed state and a running oracle.

The default seed allocates **0.1875 POL**: 0.0675 collateral plus `SEED_GAS_FUND=0.03` per actor. This is an allocation, **not a sufficient gas budget**. Public gas exceeded the local rehearsal: even a larger initial allocation required a processing-wallet top-up in the recorded run. Choose actor gas reserves from current fees and estimated operations, not this default. Deployment, operator gas and evaluation costs are additional.

Seeding may stop after creating some or all lots. The script skips when any lots exist; that does **not** prove the full eight-lot fixture or both custody transfers completed. Inspect registrations, stakes, balances, holder distribution, nonces and mined receipts before any retry. Do not blindly repeat funding or staking. The recorded [transfer-only recovery](../deployments/amoy-seed-recovery.json) preserved existing lots rather than recreating them.

Each sending phase requires explicit opt-in. Review the preview, addresses and available funds before running it. Hardhat's automatic fee calculation can differ from the RPC fee suggestions printed during a preview. `AMOY_GAS_PRICE_GWEI` optionally sets a positive fixed legacy gas price for Hardhat's Amoy signer; it is the price paid per gas, not an EIP-1559 fee ceiling. Choose it using current network conditions and budget, not a stale example. A low price can remain pending. Before a retry, check the original receipt and nonce; stopping a script does not cancel its submitted transaction.

```bash
AMOY_SEND_TRANSACTIONS=1 npm run deploy:amoy
AMOY_SEND_TRANSACTIONS=1 npm run seed:amoy
npm run oracle:amoy
```

Deployment rejects mainnet, known development keys and a deployer-equal oracle signer. It writes public contract addresses and deployment/wiring receipt hashes, gas and fees to `deployments/amoy.json`, and updates the UI configuration. Seeding generates four stakeholder keys in the gitignored `deployments/amoy-actors.json`, funds them, registers them, locks collateral and publishes metadata. Keep that file private and backed up.

Open the UI on `127.0.0.1:5173`, connect MetaMask to **Amoy, chain 80002**, and enter the submission token from `.env.amoy` under **inspect data source**. The token stays in memory and must be re-entered after reload. Never embed it as a `VITE_*` value. The oracle listens only on loopback; no public service exposure is needed for this evaluation.

If ports need overriding, supply the same nonsecret environment values to deployment, oracle and evaluation, for example `ORACLE_URL=http://127.0.0.1:18788 ORACLE_PORT=18788`. An environment prefix overrides values loaded from `.env.amoy`.

## Evaluate and collect evidence

Keep the Amoy oracle running, then preview:

```bash
npm run preflight:amoy
npm run evaluate:amoy
# After reviewing the preview and approving these transactions:
AMOY_SEND_TRANSACTIONS=1 npm run evaluate:amoy
```

The evaluator requires a fresh eight-lot seed and the existing stakeholder keys for **your own deployment**. The committed reference run is already settled and is not fresh. It checks tampered-certificate rejection with `eth_call`, submits valid synthetic recalls, verifies transfer/production freezes, and exercises both challenged outcomes: uphold with payout, and overturn with refund. The arbiter resolves during the window; the script does **not** simulate time passing on Amoy.

`deployments/amoy-evaluation.json` records receipts, gas, fees, certificate/evidence CIDs, checks and completion state. It saves partial progress after every send. If a receipt times out or a later step fails, inspect saved hashes before retrying: never assume nothing happened. An existing evaluation file is preserved rather than overwritten.

For the report, link contract addresses and successful transactions under `https://amoy.polygonscan.com`, independently verify each certificate/evidence CID, and capture only the project pages. An evaluator's `complete` field confirms its operational checks, **not** independent gateway availability. See [evaluation status](evaluation.md) and [benchmark results](benchmark_results.md).

## Submission versus proof relaying

`POST /lab-results` with `submit: true` returns the confirmed initiation hash and recall ID. Merkle proof recording is a separate `POST /recalls/:id/quarantine-all`; claims use `/recalls/:id/claim-all`. A failed optional relay does not undo an already committed recall. Keep its hash/ID, inspect state and retry only the failed follow-up, not initiation. The UI reports confirmed initiation separately from follow-up failures. Inherited freeze checks apply before explicit Merkle proof writes.

## Trust and credentials

All oracle POST routes require the bearer token when configured; it is mandatory off the local chain. Missing/wrong credentials are rejected before signing, publishing or relaying. GET reads remain public. Strict origin/host checks do not replace authentication. Keep the service loopback-only; a future remote deployment needs a deliberate HTTPS/access-control design.

The shared token authorizes the operator, not an accredited laboratory. Lab observations and parent relationships remain synthetic or participant-supplied. Signatures bind the content but cannot prove a physical observation. Never commit environment files or actor keys. Do not publish logs containing provider credentials or request Authorization headers.

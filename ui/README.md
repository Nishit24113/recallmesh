# RecallMesh UI

React + Vite + ethers + React Flow. The dashboard reads lots, custody, collateral, recalls and event receipts from the configured contracts. Products and lab observations are synthetic or user-supplied; graph colors replay propagation while status labels retain the loaded contract state.

## Develop

Use Node.js 22 LTS. From the repository root:

```bash
npm --prefix ui ci
npm --prefix ui run dev -- --host 127.0.0.1 --port 5173 --strictPort
npm --prefix ui run build
```

The UI needs a deployed chain and lots to display. A running oracle/cache is needed for submissions and metadata resolution; read-only contract state can load without it. Follow the [local quickstart](../README.md#getting-started) or [Amoy deployment guide](../docs/deployment.md).

`scripts/deploy.js` writes `src/deployments.json`. It contains public addresses, RPC/explorer URLs and deployment evidence—not private keys. Redeploying or changing this file switches the UI's chain; reconnect the wallet to the same network.

Expand **inspect data source** for contract addresses, last-refresh block, storage mode and the password field for the oracle submission token. The token stays in memory, clears on reload, and is sent only on mutating oracle requests. Never put API tokens or wallet keys in bundled `VITE_*` variables. Connect MetaMask for stakeholder transactions; a disconnected wallet does not authenticate laboratory observations.

On small screens, use Overview / Operations / Recall / Ledger links. The graph starts at a readable scale: pan to downstream nodes and use the separate zoom/reset toolbar. Ledger rows expose transaction hashes for independent RPC or explorer checks.

The current theme is dark-only. Only capture RecallMesh browser pages when adding screenshots; never capture unrelated applications or the desktop.

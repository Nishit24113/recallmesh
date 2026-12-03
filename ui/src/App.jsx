import React, { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { ethers } from "ethers";
import ProvenanceGraph from "./components/ProvenanceGraph.jsx";
import SetupPanel from "./components/SetupPanel.jsx";
import RecallPanel from "./components/RecallPanel.jsx";
import DisputePanel from "./components/DisputePanel.jsx";
import SettlementLedger from "./components/SettlementLedger.jsx";
import deployments from "./deployments.json";
import { ROLE, STATUS_COLOR, contract, short, legacyName, buildGraph, propagationLayers } from "./lib/contracts.js";
import { reader, allEvents, fmt, SYMBOL, ORACLE_URL, isLocal, sleep } from "./lib/chain.js";
import { oracleClient, lotMetadata } from "./lib/oracle.js";

const configured = Boolean(deployments.LotRegistry);
const C = configured
  ? {
      actors: contract("ActorRegistry", deployments.ActorRegistry, reader),
      lots: contract("LotRegistry", deployments.LotRegistry, reader),
      bond: contract("LiabilityBond", deployments.LiabilityBond, reader),
      disputes: contract("DisputeModule", deployments.DisputeModule, reader),
      engine: contract("RecallEngine", deployments.RecallEngine, reader),
    }
  : null;

const EMPTY = { lots: [], names: {}, recalls: [], events: [], me: null, bondPerUnit: 0n, arbiter: "", now: 0 };

export default function App() {
  const [signer, setSigner] = useState(null);
  const [account, setAccount] = useState("");
  const [data, setData] = useState(EMPTY);
  const [display, setDisplay] = useState({}); // lotId -> status override while animating
  const [selected, setSelected] = useState(null); // recall id
  const [log, setLog] = useState([]);
  const [oracleOk, setOracleOk] = useState(null);
  const [oracleHealth, setOracleHealth] = useState(null);
  const oracleToken = useRef("");
  const [hasOracleToken, setHasOracleToken] = useState(false);
  const oracle = useMemo(() => oracleClient(ORACLE_URL, () => oracleToken.current), []);
  const [chainState, setChainState] = useState(configured ? "loading" : "unconfigured");
  const busy = useRef(false);

  const say = useCallback(
    (msg, kind = "") => setLog((l) => [{ msg, kind, t: Date.now() + Math.random() }, ...l].slice(0, 40)),
    []
  );

  const connect = useCallback(async () => {
    try {
      if (!window.ethereum) return say("No wallet found — read-only view of " + deployments.rpcUrl);
      // newer MetaMask picks the network per site; ask it to use the deployed chain first
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x" + Number(deployments.chainId).toString(16) }],
      });
      const prov = new ethers.BrowserProvider(window.ethereum);
      await prov.send("eth_requestAccounts", []);
      const sgn = await prov.getSigner();
      const acct = await sgn.getAddress();
      setSigner(sgn);
      setAccount(acct);
      say("Connected " + short(acct), "ok");
    } catch (e) {
      say(e.shortMessage || e.message, "err");
    }
  }, [say]);

  // follow MetaMask account switches so the demo never signs with a stale account
  useEffect(() => {
    if (!window.ethereum?.on || !account) return;
    const onChange = () => connect();
    window.ethereum.on("accountsChanged", onChange);
    window.ethereum.on("chainChanged", onChange);
    return () => {
      window.ethereum.removeListener("accountsChanged", onChange);
      window.ethereum.removeListener("chainChanged", onChange);
    };
  }, [account, connect]);

  const refresh = useCallback(async () => {
    oracle.health().then((health) => { setOracleHealth(health); setOracleOk(true); }, () => { setOracleHealth(null); setOracleOk(false); });
    if (!configured) return;
    try {
      const [count, recallCount, bondPerUnit, arbiter, block, actorEvents, bondEvents, engineEvents, disputeEvents] =
        await Promise.all([
          C.lots.lotCount(),
          C.engine.recallCount(),
          C.bond.bondPerUnit(),
          C.disputes.arbiter(),
          reader.getBlock("latest"),
          allEvents(C.actors),
          allEvents(C.bond),
          allEvents(C.engine),
          allEvents(C.disputes),
        ]);

      const names = {};
      for (const ev of actorEvents) {
        if (ev.eventName === "ActorRegistered") {
          names[ev.args.actor.toLowerCase()] = { name: ev.args.name, role: Number(ev.args.role) };
        }
      }

      const lots = await Promise.all(
        Array.from({ length: Number(count) }, (_, i) => i + 1).map(async (id) => {
          const l = await C.lots.getLot(id);
          const meta = await lotMetadata(oracle, l.metadataURI);
          const who = names[l.producer.toLowerCase()];
          return {
            id,
            producer: l.producer,
            custodian: l.custodian,
            status: Number(l.status),
            parents: l.parents.map(Number),
            metadataURI: l.metadataURI,
            role: who?.role ?? 0,
            producerName: who?.name,
            name: meta?.name || legacyName(l.metadataURI),
            unit: meta?.unit,
          };
        })
      );

      const recalls = await Promise.all(
        Array.from({ length: Number(recallCount) }, (_, i) => i + 1).map(async (id) => {
          const [r, d, resolved, upheld, escrow] = await Promise.all([
            C.engine.getRecall(id),
            C.disputes.getDispute(id),
            C.disputes.isResolved(id),
            C.disputes.isUpheld(id),
            C.bond.escrowOf(id),
          ]);
          return {
            id,
            rootLotId: Number(r.rootLotId),
            atFaultActor: r.atFaultActor,
            state: Number(r.state),
            mode: Number(r.mode),
            initiatedAt: Number(r.initiatedAt),
            slashed: r.slashed,
            certificateCID: r.certificateCID,
            dispute: {
              accused: d.accused,
              deadline: Number(d.deadline),
              challenged: d.challenged,
              resolved: d.resolved,
              upheld: d.upheld,
            },
            isResolved: resolved,
            isUpheld: upheld,
            escrow,
          };
        })
      );

      const tag = (src) => (ev) => ({
        src,
        name: ev.eventName,
        args: ev.args,
        blockNumber: ev.blockNumber,
        index: ev.index,
        txHash: ev.transactionHash,
      });
      const events = [
        ...bondEvents.map(tag("bond")),
        ...engineEvents.map(tag("engine")),
        ...disputeEvents.map(tag("dispute")),
      ]
        .filter((e) => e.name)
        .sort((a, b) => b.blockNumber - a.blockNumber || b.index - a.index);

      let me = null;
      if (account) {
        const [free, locked, claimable] = await Promise.all([
          C.bond.bondOf(account),
          C.bond.lockedOf(account),
          C.bond.claimableOf(account),
        ]);
        me = { free, locked, claimable, ...names[account.toLowerCase()] };
      }

      setChainState("ready");
      setData({ lots, names, recalls, events, me, bondPerUnit, arbiter, now: Number(block.timestamp), blockNumber: block.number, blockHash: block.hash });
      setSelected((s) => s ?? (recalls.length ? recalls[recalls.length - 1].id : null));
    } catch (e) {
      setChainState("error");
      say("Refresh ✗ " + (e.shortMessage || e.message), "err");
    }
  }, [account, say, oracle]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // live updates: poll the chain (cheap on a local node; slower on a public testnet)
  useEffect(() => {
    const ms = Number(deployments.chainId) === 31337 ? 4000 : 15000;
    const h = setInterval(() => !busy.current && document.visibilityState === "visible" && refresh(), ms);
    return () => clearInterval(h);
  }, [refresh]);

  const tx = useCallback(
    async (fn, label) => {
      if (!signer) return say("Connect a wallet first", "err");
      busy.current = true;
      try {
        say(label + "…");
        const t = await fn();
        const rc = await t.wait();
        say(label + " ✓ (block " + rc.blockNumber + ")", "ok");
        await refresh();
        return rc;
      } catch (e) {
        say(label + " ✗ " + (e.shortMessage || e.reason || e.message), "err");
      } finally {
        busy.current = false;
      }
    },
    [signer, refresh, say]
  );

  /** Replay a recall as a wave through the DAG: root first, then each descendant layer. */
  const animate = useCallback(async (root, affected) => {
    const layers = propagationLayers(data.lots, root, affected);
    const ov = {};
    layers.flat().forEach((id) => (ov[id] = 0));
    setDisplay({ ...ov });
    for (let i = 0; i < layers.length; i++) {
      await sleep(i === 0 ? 250 : 550);
      layers[i].forEach((id) => (ov[id] = i === 0 ? 2 : 1));
      setDisplay({ ...ov });
    }
    await sleep(700);
    setDisplay({});
  }, [data.lots]);

  const nameOf = useCallback(
    (a) => {
      if (!a) return "";
      const n = data.names[a.toLowerCase()];
      return n ? n.name : short(a);
    },
    [data.names]
  );

  const roots = useMemo(() => new Set(data.recalls.map((r) => r.rootLotId)), [data.recalls]);
  const graph = useMemo(() => buildGraph(data.lots, display, roots), [data.lots, display, roots]);
  const ctx = { signer, account, data, tx, say, refresh, animate, nameOf, oracle, oracleOk, contracts: C, busy };

  return (
    <div className="app">
      <a className="skip-link" href="#workspace">Skip to workspace</a>
      <header className="topbar">
        <div className="brand">
          <h1>RecallMesh</h1>
          <span className="sub">Provenance &amp; recall liability</span>
        </div>
        <div className="connection-status" role="status">
          <span className={"pill " + (chainState === "ready" ? "ok" : chainState === "error" ? "bad" : "")}>
            Chain {deployments.chainId} · {chainState === "ready" ? "synced" : chainState === "loading" ? "connecting" : chainState === "error" ? "unavailable" : "not configured"}
          </span>
        <span className={"pill " + (oracleOk ? "ok" : oracleOk === false ? "bad" : "")} title={oracle.url}>
          Oracle {oracleOk ? "online" : oracleOk === false ? "offline" : "checking"}
        </span>
        </div>
        <div className="wallet-controls">
        {!account && <span className="wallet-note">Wallet not connected</span>}
        {data.me && (
          <span className="pill strong" title={account}>
            {data.me.name || short(account)}
            {data.me.role ? ` (${ROLE[data.me.role]})` : ""} · free {fmt(data.me.free)} · locked {fmt(data.me.locked)} {SYMBOL}
          </span>
        )}
        {data.me?.claimable > 0n && (
          <button
            className="small"
            onClick={() => tx(() => contract("LiabilityBond", deployments.LiabilityBond, signer).withdrawClaimable(), "Withdraw credited payout")}
          >
            Withdraw {fmt(data.me.claimable)} {SYMBOL} credited
          </button>
        )}
        <button className="small" onClick={connect} title={account || "Connect a wallet to sign transactions"}>
          {account ? "Reconnect" : "Connect wallet"}
        </button>
        </div>
      </header>

      <details className="data-source" style={{ padding: "12px 24px", overflowWrap: "anywhere" }}>
        <summary>{isLocal ? "Local development chain · test funds, demo inputs" : `Deployment · chain ${deployments.chainId}`} · inspect data source</summary>
        <p>Lots, custody, bonds, recalls and settlements are read from deployed contracts. Product names and lab reports are user-supplied, not independently verified.</p>
        <p>{oracleHealth?.storageMode === "ipfs" ? "Metadata and certificates use the configured IPFS publication service." : oracleHealth?.storageMode === "local" ? "Metadata and certificates use a local CID-addressed store, not public IPFS pinning." : "Metadata and certificate storage mode is unavailable."} Recall colors replay propagation; node status labels show the loaded contract state.</p>
        <label htmlFor="oracle-token">Oracle submission token (memory only)</label>{" "}
        <input id="oracle-token" type="password" autoComplete="off" spellCheck={false}
          onChange={(event) => { oracleToken.current = event.target.value; setHasOracleToken(Boolean(event.target.value)); }} />
        <p>{oracleHealth ? (oracleHealth.authenticationRequired ? "Bearer authentication required for submissions." : "Local demo: submissions do not require a token.") : "Oracle authentication status unavailable."} Inputs are synthetic or user-supplied; no real lab integration.</p>
        <dl>
          <dt>Read RPC</dt><dd>{deployments.rpcUrl}</dd>
          <dt>Last refresh block (reads may span blocks)</dt><dd>{data.blockNumber != null ? `#${data.blockNumber} · ${data.blockHash}` : "Not loaded"}</dd>
          <dt>LotRegistry</dt><dd>{deployments.LotRegistry || "Not configured"}</dd>
          <dt>RecallEngine</dt><dd>{deployments.RecallEngine || "Not configured"}</dd>
          <dt>LiabilityBond</dt><dd>{deployments.LiabilityBond || "Not configured"}</dd>
        </dl>
        <p>Expand a ledger row's transaction evidence to compare its hash and event with the RPC receipt. Local test-chain history can be reset.</p>
      </details>

      {!configured && (
        <div className="banner" role="status">
          <strong>Setup required.</strong> Contracts not configured. Run <code>npx hardhat node</code>, then <code>npm run deploy:local</code> (it
          writes <code>ui/src/deployments.json</code>) and <code>npm run seed:local</code>, then refresh.
        </div>
      )}
      {oracleHealth?.authenticationRequired && !hasOracleToken && (
        <div className="banner" role="status">
          Oracle submissions require a token. Enter it under “inspect data source” above; it stays in memory only.
        </div>
      )}
      {configured && oracleOk === false && (
        <div className="banner" role="status">
          Oracle service offline at {oracle.url}. Lab results, IPFS uploads and Merkle proofs need it: run{" "}
          <code>npm run oracle</code> in the repo root.
        </div>
      )}

      {chainState === "error" && (
        <div className="banner" role="status">
          <strong>Chain unavailable.</strong> Could not refresh from {deployments.rpcUrl}.
          {data.now ? " Showing the last loaded data." : " No chain data loaded."} Check the RPC connection, then use Refresh.
        </div>
      )}

      <main className="main" id="workspace" tabIndex={-1}>
        <nav className="workspace-nav" aria-label="Workspace sections">
          <a href="#overview">Overview</a>
          <a href="#operations">Operations</a>
          <a href="#recall">Recall</a>
          <a href="#ledger">Ledger</a>
        </nav>
        <section className="operations" id="operations" aria-label="Operations">
          <SetupPanel {...ctx} />
        </section>

        <div className="center">
          <section className="graph" id="overview" aria-labelledby="graph-title">
            <div className="graph-head">
              <div>
                <span className="sub">Supply chain overview</span>
                <h2 id="graph-title">Lot provenance</h2>
                <p>Trace parent lots and downstream recall exposure.</p>
              </div>
              <button className="small secondary" onClick={refresh} disabled={!configured}>
                Refresh
              </button>
            </div>
            <div className="legend">
              {["Active", "Quarantined", "Recalled"].map((s, i) => (
                <span key={s}>
                  <span className="dot" style={{ background: STATUS_COLOR[i] }} /> {s}
                </span>
              ))}
              <span className="spacer" />
              <span>{chainState === "ready" || data.now ? `${data.lots.length} lots · ${data.recalls.length} recalls` : "No chain data"}</span>
            </div>
            <div className="graph-canvas">
              {data.lots.length ? (
                <ProvenanceGraph nodes={graph.nodes} edges={graph.edges} />
              ) : (
                <div className="empty graph-empty" role="status">
                  <span className="empty-mark" aria-hidden="true">{configured ? "○" : "◇"}</span>
                  <h3>{!configured ? "Connect your deployment" : chainState === "error" ? "Chain data unavailable" : chainState === "loading" ? "Loading provenance" : "No lots yet"}</h3>
                  <p>{!configured ? "Configure the contracts to load the provenance graph. Setup commands are shown above." : chainState === "error" ? "Check the RPC connection and refresh. Lots will appear here once the chain is reachable." : chainState === "loading" ? "Reading lots and recall status from the chain." : "Create a raw lot with no parents, or run the seed script. Its downstream connections will appear here."}</p>
                </div>
              )}
            </div>
          </section>
          <section className="ledger-section" id="ledger" aria-label="Settlement ledger">
            <SettlementLedger events={data.events} nameOf={nameOf} />
          </section>
        </div>

        <div className="panel right" id="recall">
          <RecallPanel {...ctx} onRecall={setSelected} />
          <DisputePanel {...ctx} selected={selected} setSelected={setSelected} />
          <h2>Activity</h2>
          <div className="log" role="log" aria-label="Transaction activity" aria-live="polite" aria-relevant="additions">
            {!log.length && <p className="activity-empty">No activity this session. Connection updates and transaction results appear here.</p>}
            {log.map((l) => (
              <div key={l.t} className={l.kind}>
                {l.kind === "err" ? "✗ " : "· "}
                {l.msg}
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}

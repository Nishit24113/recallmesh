/* Default: read-only preview. Sending and IPFS publication require explicit owner opt-in. */
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");
const { rawCid } = require("../offchain/ipfs.js");
const { ROOT, CONTRACTS, same, keyAddress, assertAmoy, validateDeployment, contract,
  oracleRequest, validateHealth, preflight } = require("./preflight-amoy.js");

const ACTORS = ["farm", "mill", "dist", "store"];
const PARENTS = [[], [], [1], [3, 2], [4], [5], [], [7]];
const PRODUCERS = ["farm", "farm", "mill", "mill", "dist", "store", "farm", "mill"];
const QUANTITIES = [100n, 60n, 80n, 70n, 50n, 40n, 30n, 20n];
const CID = /^bafkrei[a-z2-7]{52}$/;

function evaluationFees(env) {
  if (env.AMOY_GAS_PRICE_GWEI === undefined) return {};
  try {
    const gasPrice = ethers.parseUnits(env.AMOY_GAS_PRICE_GWEI, "gwei");
    if (gasPrice <= 0n || gasPrice > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error();
    return { gasPrice };
  } catch { throw new Error("AMOY_GAS_PRICE_GWEI must be positive and safely representable in wei"); }
}
function sendingEnabled(env) { return env.AMOY_SEND_TRANSACTIONS === "1"; }
function validateSeed(rows, addresses) {
  if (rows.length !== 8) throw new Error("Require existing fresh eight-lot seed; run approved seed separately");
  rows.forEach((row, i) => {
    if (Number(row.id) !== i + 1 || Number(row.status) !== 0 ||
        !same(row.producer, addresses[PRODUCERS[i]]) ||
        JSON.stringify(row.parents.map(Number)) !== JSON.stringify(PARENTS[i])) {
      throw new Error("Seed DAG or actor addresses mismatch, or roots/descendants already consumed");
    }
  });
}
function validateSignedRecall(result, root) {
  const p = result?.params;
  if (result?.recall !== true || result.mode !== "eager" || result.txHash || result.recallId ||
      !p || String(p.rootLotId) !== String(root) || !Number.isSafeInteger(Number(p.maxNodes)) ||
      Number(p.maxNodes) < 7 || Number(p.maxNodes) > 4096 || !CID.test(p.certificateCID) ||
      p.certificateCID !== result.certificate?.cid || !ethers.isHexString(result.signature, 65)) {
    throw new Error("Oracle must return an unsubmitted eager signature bound to requested root and valid certificate CID");
  }
  return [p.rootLotId, p.maxNodes, p.certificateCID, result.signature];
}
function receiptRecord(receipt, contracts) {
  const events = [];
  for (const log of receipt.logs) {
    const c = contracts.find((c) => same(c.target, log.address));
    if (!c) continue;
    try { const parsed = c.interface.parseLog(log); if (parsed) events.push(parsed.name); } catch {}
  }
  return { hash: receipt.hash, blockNumber: receipt.blockNumber, status: receipt.status,
    gasUsed: receipt.gasUsed.toString(), gasPriceWei: receipt.gasPrice.toString(), feeWei: receipt.fee.toString(), events };
}
async function expectRevert(call, reason) {
  try { await call(); } catch (e) {
    const encoded = new ethers.Interface([]).encodeErrorResult("Error", [reason]);
    if ((e.code === "CALL_EXCEPTION" && e.reason === reason) || e.data === encoded) return { rejected: true, reason, method: "eth_call", gasSpent: "0" };
    throw new Error("Static check did not return the expected contract revert");
  }
  throw new Error("Static check unexpectedly succeeded");
}

async function evaluate(env = process.env) {
  const fees = evaluationFees(env);
  const readiness = await preflight(env);
  const preview = { ...readiness, mode: sendingEnabled(env) ? "approved-send" : "read-only-preview",
    feePolicy: { mode: fees.gasPrice ? "fixed" : "automatic", gasPriceWei: fees.gasPrice?.toString() || null },
    plan: ["Use existing fresh eight-lot seed and existing amoy-actors.json; never generate wallets here",
      "Synthetic eager root 1: tampered-CID eth_call, correct recall, transfer/child freeze eth_calls",
      "Farm challenge with pinned IPFS evidence; arbiter uphold; finalize downstream payout",
      "Synthetic eager root 7: farm challenge; arbiter overturn; finalize free-bond refund"],
    resolution: "Arbiter resolves challenged disputes within the window; no time travel or waiting for auto-uphold",
    publication: "Opt-in publishes synthetic certificates and evidence to public IPFS; never include personal or secret data" };
  const actorFile = path.join(ROOT, "deployments", "amoy-actors.json");
  if (!fs.existsSync(actorFile)) preview.blockers.push("deployments/amoy-actors.json missing; approved existing seed required (no wallet generation here)");
  if (preview.blockers.length) return preview;

  const provider = new ethers.JsonRpcProvider(env.AMOY_RPC_URL, undefined, { cacheTimeout: -1 });
  let journal;
  let stage = "validate existing deployment and seed";
  const file = path.join(ROOT, "deployments", "amoy-evaluation.json");
  const save = () => {
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(journal, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  };
  try {
    assertAmoy(await provider.send("eth_chainId", []));
    const d = validateDeployment(JSON.parse(fs.readFileSync(path.join(ROOT, "deployments", "amoy.json"), "utf8")));
    const admin = new ethers.Wallet(env.PRIVATE_KEY, provider);
    if (!same(admin.address, d.arbiter)) throw new Error("Evaluation requires PRIVATE_KEY to control configured arbiter");
    const keys = JSON.parse(fs.readFileSync(actorFile, "utf8"));
    const wallets = Object.fromEntries(ACTORS.map((role) => {
      keyAddress(keys[role], `amoy-actors.json ${role}`);
      return [role, new ethers.Wallet(keys[role], provider)];
    }));
    const addresses = Object.fromEntries(ACTORS.map((role) => [role, wallets[role].address]));
    if (new Set(Object.values(addresses).map((a) => a.toLowerCase())).size !== 4 ||
        Object.values(addresses).some((a) => same(a, admin.address) || same(a, d.oracle))) throw new Error("Seed actors must be distinct and separate from deployer/oracle");
    const contracts = Object.fromEntries(CONTRACTS.map((name) => [name, contract(name, d[name], admin)]));
    const { ActorRegistry: actors, LotRegistry: lots, LiabilityBond: bond, DisputeModule: disputes, RecallEngine: engine } = contracts;
    for (const [c, method, expected] of [
      [engine, "lots", d.LotRegistry], [engine, "bond", d.LiabilityBond], [engine, "actors", d.ActorRegistry],
      [engine, "disputes", d.DisputeModule], [engine, "oracle", d.oracle], [disputes, "arbiter", d.arbiter],
      [disputes, "recallEngine", d.RecallEngine], [lots, "recallEngine", d.RecallEngine],
      [lots, "bond", d.LiabilityBond], [lots, "actors", d.ActorRegistry],
      [bond, "recallEngine", d.RecallEngine], [bond, "lotRegistry", d.LotRegistry],
    ]) if (!same(await c[method](), expected)) throw new Error("Connected contract wiring mismatch");
    if (await lots.lotCount() !== 8n) throw new Error("Require existing fresh eight-lot seed");
    const rows = await Promise.all(PARENTS.map((_, i) => lots.getLot(i + 1)));
    validateSeed(rows, addresses);
    const unitBond = await bond.bondPerUnit();
    if (unitBond <= 0n) throw new Error("Nonzero collateral required");
    for (let i = 0; i < 8; i++) {
      const lock = await bond.lotLock(i + 1);
      if (!same(lock.owner, rows[i].producer) || lock.remaining !== QUANTITIES[i] * unitBond || lock.size !== lock.remaining) throw new Error("Seed collateral missing or consumed");
    }
    for (const role of ACTORS) if (!await actors.isActive(addresses[role])) throw new Error("Seed actor inactive");
    for (const wallet of [admin, ...Object.values(wallets)]) if (await provider.getBalance(wallet.address) === 0n) throw new Error("Seed actor or arbiter has no gas funds");
    if (await lots.balanceOf(addresses.mill, 4) !== 50n || await lots.balanceOf(addresses.dist, 4) !== 20n ||
        await lots.balanceOf(addresses.dist, 5) !== 30n || await lots.balanceOf(addresses.store, 5) !== 20n) throw new Error("Seed custody transfers missing or changed");
    const base = env.ORACLE_URL || "http://127.0.0.1:8787";
    const request = (route, body) => oracleRequest(base, route, env.ORACLE_API_TOKEN, body);
    validateHealth(await request("/health"), d);
    preview.seed = { actors: addresses, roots: [1, 7], collateral: "full seed locks verified" };
    if (!sendingEnabled(env)) return preview;
    if (fs.existsSync(file)) throw new Error("Existing amoy-evaluation.json preserved; inspect/archive it before a new evaluation");
    journal = { chainId: 80002, recallEngine: d.RecallEngine, independentlyVerified: false, complete: false,
      resolution: preview.resolution, transactions: [], checks: [], cases: [] };
    save();
    const allContracts = Object.values(contracts);
    async function send(label, fn, args, signer) {
      stage = label;
      assertAmoy(await provider.send("eth_chainId", []));
      const gas = await fn.estimateGas(...args, fees);
      const fee = fees.gasPrice ? fees : await provider.getFeeData();
      const price = fees.gasPrice || fee.maxFeePerGas || fee.gasPrice;
      if (!price || await provider.getBalance(signer.address) < gas * price * 12n / 10n) throw new Error("Insufficient gas budget for next estimated transaction");
      const tx = await fn(...args, fees);
      const pending = { action: label, hash: tx.hash, status: "pending", estimatedGas: gas.toString(), maxFeePerGasWei: price.toString() };
      journal.transactions.push(pending);
      save();
      let receipt;
      try { receipt = await tx.wait(1, 60000); }
      catch (e) {
        if (e.receipt) { Object.assign(pending, receiptRecord(e.receipt, allContracts)); save(); }
        throw new Error("Receipt failed or timed out; preserve hash and inspect chain before retrying");
      }
      Object.assign(pending, receiptRecord(receipt, allContracts));
      save();
      if (receipt.status !== 1) throw new Error("Transaction failed");
      return receipt;
    }
    for (const root of [1, 7]) {
      stage = `root ${root}: publish synthetic certificate`;
      validateHealth(await request("/health"), d);
      const result = await request("/lab-results", { lotId: root, result: "fail", mode: "eager", submit: false,
        lab: "Synthetic Amoy operational evaluation", notes: "Synthetic test data; not a real lab finding" });
      const args = validateSignedRecall(result, root);
      const item = { rootLotId: root, certificateCID: args[2], independentlyVerified: false };
      journal.cases.push(item);
      save();
      const cert = await request(`/ipfs/${args[2]}`);
      if (rawCid(Buffer.from(JSON.stringify(cert))) !== args[2] || Number(cert.lotId) !== root || cert.result !== "fail" ||
          !same(cert.oracle, d.oracle) || String(cert.chainId) !== "80002") throw new Error("Certificate CID/content mismatch");
      stage = `root ${root}: tampered certificate static check`;
      journal.checks.push({ rootLotId: root, check: "tampered CID", ...await expectRevert(
        () => engine.initiateRecall.staticCall(args[0], args[1], rawCid(Buffer.from("tampered certificate")), args[3]), "bad oracle sig") });
      save();
      await engine.initiateRecall.staticCall(...args);
      const rc = await send(`root ${root}: initiate recall`, engine.initiateRecall, args, admin);
      const initiated = rc.logs.filter((l) => same(l.address, d.RecallEngine)).map((l) => {
        try { return engine.interface.parseLog(l); } catch { return null; }
      }).find((l) => l?.name === "RecallInitiated");
      if (!initiated) throw new Error("RecallInitiated event missing");
      const id = initiated.args.recallId;
      item.recallId = id.toString();
      save();
      const state = await engine.getRecall(id);
      const expectedAffected = root === 1 ? [3, 4, 5, 6] : [8];
      if (!same(state.atFaultActor, addresses.farm) || state.certificateCID !== args[2] || state.slashed <= 0n ||
          JSON.stringify((await engine.affectedOf(id)).map(Number).sort((a, b) => a - b)) !== JSON.stringify(expectedAffected)) throw new Error("Recall attribution, affected set, or slash mismatch");
      if (await lots.statusOf(root) !== 2n) throw new Error("Root not recalled");
      for (const lotId of expectedAffected) if (await lots.statusOf(lotId) !== 1n) throw new Error("Descendant not quarantined");
      const child = root === 1 ? 3 : 8;
      for (const [check, call, reason] of [
        ["frozen transfer", () => lots.connect(wallets.mill).transferCustody.staticCall(child, addresses.store, 1), "lot frozen"],
        ["frozen parent", () => lots.connect(wallets.mill).createLot.staticCall([child], 1, "ipfs://unused-static-call"), "parent frozen"],
      ]) journal.checks.push({ rootLotId: root, check, ...await expectRevert(call, reason) });
      save();
      stage = `root ${root}: publish dispute evidence`;
      const evidence = { type: "RecallMesh/DisputeEvidence", synthetic: true, rootLotId: root,
        recallId: id.toString(), requestedRuling: root === 1 ? "uphold" : "overturn", notes: "Synthetic operational evaluation only" };
      const pinned = await request("/ipfs", { json: evidence, name: `amoy-root-${root}-evidence.json` });
      if (!CID.test(pinned.cid) || pinned.cid !== rawCid(Buffer.from(JSON.stringify(evidence))) || pinned.uri !== `ipfs://${pinned.cid}`) throw new Error("Evidence CID/content mismatch");
      item.evidenceCID = pinned.cid;
      save();
      await send(`root ${root}: farm challenge`, disputes.connect(wallets.farm).submitChallenge, [id, pinned.uri], wallets.farm);
      await send(`root ${root}: arbiter ${root === 1 ? "uphold" : "overturn"}`, disputes.resolveDispute, [id, root === 1], admin);
      const freeBefore = await bond.bondOf(addresses.farm);
      const pot = await bond.escrowOf(id);
      if (pot !== state.slashed) throw new Error("Escrow mismatch before settlement");
      const finalized = await send(`root ${root}: finalize`, engine.finalizeRecall, [id], admin);
      if ((await engine.getRecall(id)).state !== 3n || await bond.escrowOf(id) !== 0n) throw new Error("Settlement incomplete");
      const events = receiptRecord(finalized, allContracts).events;
      if (root === 1 && (!events.includes("PayoutDistributed") || !events.includes("ClaimPaid"))) throw new Error("Downstream payout receipt missing");
      if (root === 7 && (!events.includes("BondRefunded") || await bond.bondOf(addresses.farm) !== freeBefore + pot)) throw new Error("Free-bond refund mismatch");
      item.outcome = root === 1 ? "upheld; downstream payout confirmed" : "overturned; free-bond refund confirmed";
      item.slashedWei = state.slashed.toString();
      save();
    }
    journal.complete = true;
    save();
    return journal;
  } catch {
    const blocker = `Evaluation stopped at ${stage}; check chain, deployment, seed, wallet funds, oracle health and receipts. Upstream details withheld to protect credentials.`;
    if (journal) { journal.blocker = blocker; save(); return journal; }
    preview.blockers.push(blocker);
    return preview;
  } finally { provider.destroy(); }
}
async function main() {
  require("dotenv").config({ path: path.join(ROOT, ".env") });
  const result = await evaluate();
  console.log(JSON.stringify(result, null, 2));
  if (result.blockers?.length || result.blocker || result.complete === false && sendingEnabled(process.env)) process.exitCode = 1;
}
if (require.main === module) main().catch(() => { console.error("Amoy evaluation failed; details withheld to protect credentials"); process.exitCode = 1; });
module.exports = { evaluationFees, sendingEnabled, validateSeed, validateSignedRecall, receiptRecord, expectRevert, evaluate };

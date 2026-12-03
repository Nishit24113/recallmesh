const { expect } = require("chai");
const { ethers } = require("hardhat");
const http = require("http");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { CONTRACTS, assertAmoy, dedicatedAddress, keyAddress, checkEnvironment, validateDeployment,
  validateHealth, httpBase, oracleRequest, preflight } = require("../scripts/preflight-amoy.js");
const { guardDeployment, deploymentReceipts } = require("../scripts/deploy.js");
const { seedFeeOverrides } = require("../scripts/seed.js");
const { evaluationFees, sendingEnabled, validateSeed, validateSignedRecall, receiptRecord, expectRevert, evaluate } = require("../scripts/evaluate-amoy.js");
const { deploySystem, Role } = require("../scripts/lib/system.js");
const { signRecall } = require("../scripts/lib/eip712.js");
const { rawCid } = require("../offchain/ipfs.js");

// Public deterministic test inputs, never funded or used on a public network.
const TEST_KEY = "0x" + "42".repeat(32);
const TEST_ADDRESS = new ethers.Wallet(TEST_KEY).address;
const DEV_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const parents = [[], [], [1], [3, 2], [4], [5], [], [7]];
const quantities = [100, 60, 80, 70, 50, 40, 30, 20];
const producers = ["farm", "farm", "mill", "mill", "dist", "store", "farm", "mill"];

async function seeded() {
  const [admin, farm, mill, dist, store] = await ethers.getSigners();
  const firstBlock = await ethers.provider.getBlockNumber();
  const firstNonce = await admin.getNonce();
  const sys = await deploySystem(ethers, { admin, bondPerUnit: ethers.parseEther("0.0001"), challengeWindow: 900 });
  const deploymentTransactions = await deploymentReceipts(ethers.provider, sys, admin.address, firstBlock, firstNonce);
  const wallets = { farm, mill, dist, store };
  for (const [i, [role, wallet]] of Object.entries(wallets).entries()) {
    await sys.actors.registerActor(wallet.address, [Role.Producer, Role.Processor, Role.Distributor, Role.Retailer][i], role);
    await sys.bond.connect(wallet).stakeBond({ value: ethers.parseEther("1") });
  }
  for (let i = 0; i < 8; i++) await sys.lots.connect(wallets[producers[i]]).createLot(parents[i], quantities[i], "ipfs://synthetic-test");
  await sys.lots.connect(mill).transferCustody(4, dist.address, 20);
  await sys.lots.connect(dist).transferCustody(5, store.address, 20);
  return { admin, wallets, sys, deploymentTransactions };
}

describe("Amoy operational tools", function () {
  it("uses an explicit Amoy gas price and rejects invalid fee inputs", function () {
    const { execFileSync } = require("node:child_process");
    const readPrice = (value) => {
      const env = { ...process.env };
      if (value === undefined) delete env.AMOY_GAS_PRICE_GWEI;
      else env.AMOY_GAS_PRICE_GWEI = value;
      return JSON.parse(execFileSync(process.execPath, ["-e", 'console.log(JSON.stringify(require("hardhat").config.networks.amoy.gasPrice))'], { cwd: require("node:path").join(__dirname, ".."), env, stdio: "pipe" }).toString());
    };
    expect(readPrice("100")).to.equal(100000000000);
    expect(readPrice(undefined)).to.equal("auto");
    for (const price of ["-1", "0", "NaN", "10000000000000"]) expect(() => readPrice(price)).to.throw();
  });

  it("applies the configured seed gas price to direct wallet transactions", async function () {
    expect(seedFeeOverrides({ config: { gasPrice: "auto" } })).to.deep.equal({});
    const { admin, sys } = await loadFixture(seeded);
    const wallet = ethers.Wallet.createRandom().connect(ethers.provider);
    await (await admin.sendTransaction({ to: wallet.address, value: ethers.parseEther("1") })).wait();
    await (await sys.actors.registerActor(wallet.address, Role.Producer, "Fee regression actor")).wait();
    const gasPrice = ethers.parseUnits("100", "gwei");
    const fees = seedFeeOverrides({ config: { gasPrice: Number(gasPrice) } });
    const receipt = await (await sys.bond.connect(wallet).stakeBond({ value: ethers.parseEther("0.1"), ...fees })).wait();
    expect(receipt.gasPrice).to.equal(gasPrice);
  });

  it("validates evaluator fees with safe wei bounds and redacted errors", function () {
    expect(evaluationFees({})).to.deep.equal({});
    expect(evaluationFees({ AMOY_GAS_PRICE_GWEI: "100" })).to.deep.equal({ gasPrice: ethers.parseUnits("100", "gwei") });
    expect(evaluationFees({ AMOY_GAS_PRICE_GWEI: "0.000000001" })).to.deep.equal({ gasPrice: 1n });
    expect(evaluationFees({ AMOY_GAS_PRICE_GWEI: "9007199.254740991" })).to.deep.equal({ gasPrice: BigInt(Number.MAX_SAFE_INTEGER) });
    for (const value of ["-1", "0", "NaN", "10000000000000", "9007199.254740992", "", "0.0000000001", "credential-secret"]) {
      expect(() => evaluationFees({ AMOY_GAS_PRICE_GWEI: value })).to.throw(
        "AMOY_GAS_PRICE_GWEI must be positive and safely representable in wei");
    }
    try { evaluationFees({ AMOY_GAS_PRICE_GWEI: "credential-secret" }); expect.fail("must reject"); }
    catch (e) { expect(e.message).not.to.include("credential-secret"); }
  });

  it("rejects invalid evaluator fees before preflight, public writes or journal saves", async function () {
    const env = { AMOY_GAS_PRICE_GWEI: "credential-secret", AMOY_SEND_TRANSACTIONS: "1",
      get AMOY_RPC_URL() { throw new Error("Preflight must not run"); } };
    await expect(evaluate(env)).to.be.rejectedWith("AMOY_GAS_PRICE_GWEI must be positive and safely representable in wei");
  });

  it("rejects wrong chains, all default Hardhat addresses and malformed/dev keys", async function () {
    for (const id of [1, 137, 31337, 80001]) expect(() => assertAmoy(id)).to.throw("80002");
    expect(() => assertAmoy("0x13882")).not.to.throw();
    for (const signer of await ethers.getSigners()) expect(() => dedicatedAddress(signer.address, "signer")).to.throw("development wallet");
    expect(() => keyAddress(DEV_KEY)).to.throw("development wallet");
    for (const key of ["", "secret", "0x" + "00".repeat(32)]) expect(() => keyAddress(key)).to.throw(/missing|invalid/);
    expect(keyAddress(TEST_KEY)).to.equal(TEST_ADDRESS);
  });

  it("reports named blockers, never secret values or credential URLs", function () {
    const secret = "do-not-print-this";
    const report = checkEnvironment({ PRIVATE_KEY: secret, ARBITER_ADDRESS: `https://${secret}.invalid`,
      IPFS_API_URL: `https://user:${secret}@example.test/?token=${secret}`, ORACLE_API_TOKEN: " " });
    expect(report.blockers.join(" ")).to.include("PRIVATE_KEY invalid").and.include("AMOY_RPC_URL missing").and.include("ORACLE_API_TOKEN");
    expect(JSON.stringify(report)).not.to.include(secret);
    for (const url of ["file:///tmp", "https://u:p@example.test", "https://example.test/?token=secret"]) expect(() => httpBase(url, "IPFS_API_URL")).to.throw("IPFS_API_URL");
    const oracleKey = "0x" + "43".repeat(32);
    const good = checkEnvironment({ PRIVATE_KEY: TEST_KEY, ORACLE_PRIVATE_KEY: oracleKey, AMOY_RPC_URL: "https://rpc.example.test", IPFS_API_URL: "http://127.0.0.1:5001", ORACLE_API_TOKEN: "test-token" });
    expect(good.blockers).to.deep.equal([]);
    expect(good.addresses.oracle).to.equal(new ethers.Wallet(oracleKey).address);
    expect(checkEnvironment({ PRIVATE_KEY: TEST_KEY, ORACLE_PRIVATE_KEY: DEV_KEY }).blockers.join()).to.include("ORACLE_PRIVATE_KEY");
  });

  it("keeps local deployment available; guards public deployment with a separate oracle key", function () {
    expect(() => guardDeployment("hardhat", 31337, {}, undefined)).not.to.throw();
    expect(() => guardDeployment("localhost", 137, {}, TEST_ADDRESS)).to.throw();
    expect(() => guardDeployment("amoy", 137, {}, TEST_ADDRESS)).to.throw("80002");
    const env = { PRIVATE_KEY: TEST_KEY, ORACLE_PRIVATE_KEY: "0x" + "43".repeat(32), AMOY_SEND_TRANSACTIONS: "1" };
    expect(() => guardDeployment("amoy", 80002, env, TEST_ADDRESS)).not.to.throw();
    expect(() => guardDeployment("amoy", 80002, { ...env, AMOY_SEND_TRANSACTIONS: "true" }, TEST_ADDRESS)).to.throw("AMOY_SEND_TRANSACTIONS=1");
    expect(() => guardDeployment("amoy", 80002, { ...env, PRIVATE_KEY: DEV_KEY }, TEST_ADDRESS)).to.throw("development wallet");
    for (const value of [undefined, "true", "yes", "01", "0"]) expect(sendingEnabled({ AMOY_SEND_TRANSACTIONS: value })).to.equal(false);
    expect(sendingEnabled(env)).to.equal(true);
  });

  it("requires a separate oracle key before any public deployment", function () {
    const env = { PRIVATE_KEY: TEST_KEY, AMOY_RPC_URL: "https://rpc.example.test", IPFS_API_URL: "http://127.0.0.1:5001", ORACLE_API_TOKEN: "test-token", AMOY_SEND_TRANSACTIONS: "1" };
    expect(checkEnvironment(env).blockers.join()).to.include("ORACLE_PRIVATE_KEY");
    expect(() => guardDeployment("amoy", 80002, env, TEST_ADDRESS)).to.throw("ORACLE_PRIVATE_KEY");
    expect(checkEnvironment({ ...env, ORACLE_PRIVATE_KEY: TEST_KEY }).blockers.join()).to.include("differ");
    expect(() => guardDeployment("amoy", 80002, { ...env, ORACLE_PRIVATE_KEY: TEST_KEY }, TEST_ADDRESS)).to.throw("differ");
  });

  it("validates deployment and authenticated IPFS oracle identity", async function () {
    const signers = await ethers.getSigners();
    const d = { chainId: 80002, oracle: signers[6].address, arbiter: signers[7].address,
      ...Object.fromEntries(CONTRACTS.map((name, i) => [name, signers[i].address])) };
    expect(validateDeployment(d)).to.equal(d);
    expect(() => validateDeployment({ ...d, chainId: 137 })).to.throw();
    expect(() => validateDeployment({ ...d, RecallEngine: d.LotRegistry })).to.throw("distinct");
    const h = { ok: true, chainId: "80002", authenticationRequired: true, storageMode: "ipfs", oracle: d.oracle, recallEngine: d.RecallEngine };
    expect(() => validateHealth(h, d)).not.to.throw();
    for (const patch of [{ authenticationRequired: false }, { storageMode: "local" }, { oracle: d.arbiter }, { chainId: 137 }, { recallEngine: d.LotRegistry }]) expect(() => validateHealth({ ...h, ...patch }, d)).to.throw();
  });

  it("uses bearer auth and sanitized HTTP failures; never follows redirects", async function () {
    const requests = [];
    const server = http.createServer((req, res) => {
      requests.push({ method: req.method, auth: req.headers.authorization });
      if (req.url === "/redirect") { res.writeHead(302, { Location: "/write" }); res.end(); }
      else if (req.url === "/error") { res.writeHead(500); res.end("credential-secret"); }
      else { res.setHeader("Content-Type", "application/json"); res.end('{"ok":true}'); }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      expect(await oracleRequest(base, "/health", "test-token")).to.deep.equal({ ok: true });
      expect(await oracleRequest(base, "/write", "test-token", { submit: false })).to.deep.equal({ ok: true });
      expect(requests).to.deep.equal([{ method: "GET", auth: "Bearer test-token" }, { method: "POST", auth: "Bearer test-token" }]);
      for (const route of ["/redirect", "/error"]) {
        try { await oracleRequest(base, route, "test-token"); expect.fail("must reject"); }
        catch (e) { expect(e.message).to.include("failed").and.not.include("credential-secret").and.not.include("test-token"); }
      }
      expect(requests).to.have.length(4);
    } finally { await new Promise((resolve) => server.close(resolve)); }
  });

  it("previews missing configuration without network, IPFS writes, keys or fake successes", async function () {
    const previous = global.fetch;
    global.fetch = () => { throw new Error("Preview must not request oracle writes"); };
    try {
      const report = await preflight({});
      expect(report.blockers).to.include("PRIVATE_KEY missing");
      expect(report.plannedSeedAllocationPOL.total).to.equal("0.1875");
      const preview = await evaluate({});
      expect(preview.mode).to.equal("read-only-preview");
      expect(preview.feePolicy).to.deep.equal({ mode: "automatic", gasPriceWei: null });
      const fixed = await evaluate({ AMOY_GAS_PRICE_GWEI: "100" });
      expect(fixed.feePolicy).to.deep.equal({ mode: "fixed", gasPriceWei: "100000000000" });
      expect(() => JSON.stringify(fixed)).not.to.throw();
      expect(preview.independentlyVerified).to.equal(false);
      expect(preview).not.to.have.property("transactions");
      expect(preview.blockers).not.to.be.empty;
    } finally { global.fetch = previous; }
  });

  it("validates fresh seed, records real deploy/wiring receipts, and proves both settlement paths locally", async function () {
    const { admin, wallets, sys, deploymentTransactions } = await loadFixture(seeded);
    const fees = evaluationFees({ AMOY_GAS_PRICE_GWEI: "100" });
    expect(deploymentTransactions.filter((t) => t.action === "deploy")).to.have.length(5);
    expect(deploymentTransactions.filter((t) => t.action === "setRecallEngine")).to.have.length(3);
    expect(deploymentTransactions).to.have.length(12);
    for (const tx of deploymentTransactions) expect(BigInt(tx.gasUsed)).to.be.greaterThan(0n);
    const addresses = Object.fromEntries(Object.entries(wallets).map(([k, w]) => [k, w.address]));
    const rows = await Promise.all(parents.map((_, i) => sys.lots.getLot(i + 1)));
    expect(() => validateSeed(rows, addresses)).not.to.throw();
    expect(() => validateSeed(rows.slice(1), addresses)).to.throw();
    expect(() => validateSeed(rows.map((r, i) => i ? r : { ...r, status: 2n }), addresses)).to.throw("consumed");
    const certificateCID = rawCid(Buffer.from("synthetic certificate"));
    for (const root of [1, 7]) {
      const params = { rootLotId: root, maxNodes: 4096, certificateCID };
      const signature = await signRecall(admin, { ...params, engine: await sys.engine.getAddress(), chainId: 31337 });
      const result = { recall: true, mode: "eager", params, signature, certificate: { cid: certificateCID } };
      const args = validateSignedRecall(result, root);
      for (const bad of [{ ...result, txHash: "0x1" }, { ...result, mode: "merkle" }, { ...result, params: { ...params, certificateCID: "bad" } }]) expect(() => validateSignedRecall(bad, root)).to.throw();
      expect(() => validateSignedRecall(result, root + 1)).to.throw();
      const nonce = await admin.getNonce();
      const rejected = await expectRevert(() => sys.engine.initiateRecall.staticCall(root, 4096, rawCid(Buffer.from("tampered")), signature), "bad oracle sig");
      expect(rejected.gasSpent).to.equal("0");
      expect(await admin.getNonce()).to.equal(nonce);
      const initiated = await (await sys.engine.initiateRecall(...args, fees)).wait();
      expect(initiated.gasPrice).to.equal(fees.gasPrice);
      const id = await sys.engine.recallCount();
      const child = root === 1 ? 3 : 8;
      await expectRevert(() => sys.lots.connect(wallets.mill).transferCustody.staticCall(child, wallets.store.address, 1), "lot frozen");
      await expectRevert(() => sys.lots.connect(wallets.mill).createLot.staticCall([child], 1, "ipfs://static"), "parent frozen");
      const challenged = await (await sys.disputes.connect(wallets.farm).submitChallenge(id, `ipfs://${rawCid(Buffer.from("synthetic evidence"))}`, fees)).wait();
      expect(challenged.gasPrice).to.equal(fees.gasPrice);
      const resolved = await (await sys.disputes.resolveDispute(id, root === 1, fees)).wait();
      expect(resolved.gasPrice).to.equal(fees.gasPrice);
      const before = await sys.bond.bondOf(wallets.farm.address);
      const escrow = await sys.bond.escrowOf(id);
      const receipt = await (await sys.engine.finalizeRecall(id, fees)).wait();
      expect(receipt.gasPrice).to.equal(fees.gasPrice);
      const record = receiptRecord(receipt, Object.values(sys));
      expect(record.events).to.include(root === 1 ? "PayoutDistributed" : "BondRefunded");
      expect(record.hash).to.equal(receipt.hash);
      expect(record.gasUsed).to.equal(receipt.gasUsed.toString());
      expect(await sys.bond.escrowOf(id)).to.equal(0n);
      expect((await sys.engine.getRecall(id)).state).to.equal(3n);
      if (root === 7) expect(await sys.bond.bondOf(wallets.farm.address)).to.equal(before + escrow);
    }
    expect(() => validateSeed(rows.map((r, i) => i === 6 ? { ...r, status: 2n } : r), addresses)).to.throw();
    try { await expectRevert(async () => true, "lot frozen"); expect.fail("must reject"); }
    catch (e) { expect(e.message).to.include("unexpectedly succeeded"); }
    try { await expectRevert(async () => { throw new Error("RPC failure"); }, "lot frozen"); expect.fail("must reject"); }
    catch (e) { expect(e.message).to.include("expected contract revert"); }
  });
});

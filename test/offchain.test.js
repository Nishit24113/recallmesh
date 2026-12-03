/**
 * Off-chain components: the local IPFS CID fallback and the oracle service, driven
 * directly and over real loopback HTTP against the in-process Hardhat chain.
 */
const { expect } = require("chai");
const { ethers } = require("hardhat");
const http = require("http");
const os = require("os");
const fs = require("fs");
const path = require("path");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { fixture, Status, CHALLENGE_WINDOW } = require("./helpers.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "recallmesh-test-"));
process.env.IPFS_CACHE_DIR = path.join(tmp, "ipfs");

const ipfs = require("../offchain/ipfs.js");
const { createOracle, createServer } = require("../offchain/oracle.js");

async function oracleFor(ctx, name, wallet = ctx.admin) {
  return createOracle({
    wallet, // the fixture's RecallEngine.oracle
    deployments: { chainId: 31337, LotRegistry: await ctx.lots.getAddress(), RecallEngine: await ctx.engine.getAddress() },
    recallsDir: path.join(tmp, "recalls", name),
  });
}

describe("RecallMesh — off-chain IPFS", function () {
  it("computes standard CIDv1 raw/sha2-256 identifiers", function () {
    // well-known CID of the empty byte string
    expect(ipfs.rawCid(Buffer.alloc(0))).to.equal("bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku");
  });

  it("rejects content larger than one IPFS chunk (CID would no longer match `ipfs add`)", async function () {
    await ipfs.putBytes(Buffer.alloc(ipfs.MAX_BYTES)); // exactly one chunk is fine
    try {
      await ipfs.putBytes(Buffer.alloc(ipfs.MAX_BYTES + 1));
      expect.fail("should have thrown");
    } catch (e) {
      expect(e.message).to.match(/limit/);
    }
  });

  it("stores and retrieves content by CID", async function () {
    const doc = { lotId: 1, result: "fail" };
    const a = await ipfs.putJSON(doc);
    const b = await ipfs.putJSON(doc);
    expect(a.cid).to.equal(b.cid).and.match(/^bafkrei/);
    const hit = await ipfs.getBytes(a.cid);
    expect(JSON.parse(hit.bytes.toString())).to.deep.equal(doc);
    expect(ipfs.cidFromUri(a.uri)).to.equal(a.cid);
  });
});

describe("RecallMesh — oracle HTTP boundary", function () {
  let ctx, oracle, server, signatures;
  const apiToken = "test-only-oracle-token";

  beforeEach(async function () {
    ctx = await loadFixture(fixture);
    signatures = 0;
    const wallet = new Proxy(ctx.admin, {
      get(target, key) {
        if (key === "signTypedData") return (...args) => {
          signatures++;
          return target.signTypedData(...args);
        };
        return Reflect.get(target, key);
      },
    });
    oracle = await oracleFor(ctx, "http", wallet);
    server = createServer(oracle, { RecallEngine: await ctx.engine.getAddress() }, { allowedOrigin: "https://lab.example", apiToken });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  });

  afterEach(async function () {
    if (server) await new Promise((resolve, reject) => server.close((e) => e ? reject(e) : resolve()));
  });

  function request(route, { method = "POST", headers = {}, body = {} } = {}) {
    return new Promise((resolve, reject) => {
      const requestHeaders = { "Content-Type": "application/json", Authorization: `Bearer ${apiToken}`, ...headers };
      for (const key of Object.keys(requestHeaders)) if (requestHeaders[key] === null) delete requestHeaders[key];
      const req = http.request({
        hostname: "127.0.0.1", port: server.address().port, path: route, method,
        headers: requestHeaders,
      }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString();
          resolve({ status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text) : null });
        });
      });
      req.on("error", reject);
      req.end(method === "POST" ? JSON.stringify(body) : undefined);
    });
  }

  async function rejected(route, options, status) {
    const nonce = await ctx.admin.getNonce();
    const balance = await ethers.provider.getBalance(ctx.admin.address);
    const signed = signatures;
    const block = (await ethers.provider.getBlock("latest")).hash;
    const recallCount = await ctx.engine.recallCount();
    const lotStatus = await ctx.lots.statusOf(5);
    const res = await request(route, options);
    expect(res.status).to.equal(status);
    expect(res.body).to.have.property("error");
    expect(res.body).not.to.have.property("signature");
    expect(signatures).to.equal(signed);
    expect(await ctx.admin.getNonce()).to.equal(nonce);
    expect(await ethers.provider.getBalance(ctx.admin.address)).to.equal(balance);
    expect((await ethers.provider.getBlock("latest")).hash).to.equal(block);
    expect(await ctx.engine.recallCount()).to.equal(recallCount);
    expect(await ctx.lots.statusOf(5)).to.equal(lotStatus);
    return res;
  }

  it("allows exact UI/configured origins, preflight, and origin-free CLI requests", async function () {
    for (const origin of ["http://localhost:5173", "http://127.0.0.1:5173", "https://lab.example"]) {
      const preflight = await request("/lab-results", { method: "OPTIONS", headers: { Origin: origin } });
      expect(preflight.status).to.equal(204);
      expect(preflight.headers["access-control-allow-origin"]).to.equal(origin);
      expect(preflight.headers.vary).to.equal("Origin");
      const res = await request("/lab-results", { headers: { Origin: origin }, body: { lotId: 2, result: "pass" } });
      expect(res.status).to.equal(200);
      expect(res.headers["access-control-allow-origin"]).to.equal(origin);
    }
    const cli = await request("/lab-results", { body: { lotId: "1", result: "fail", submit: true } });
    expect(cli.status).to.equal(200);
    expect(cli.headers).not.to.have.property("access-control-allow-origin");
    expect(cli.body.recallId).to.equal(1);
    expect(signatures).to.equal(1);
    expect(await ctx.lots.statusOf(5)).to.equal(Status.Quarantined);
  });

  it("reads the optional allowed origin from the environment", async function () {
    const previous = process.env.ORACLE_ALLOWED_ORIGIN;
    await new Promise((resolve) => server.close(resolve));
    try {
      process.env.ORACLE_ALLOWED_ORIGIN = "https://env-lab.example";
      server = createServer(oracle, { RecallEngine: await ctx.engine.getAddress() }, { apiToken });
    } finally {
      if (previous === undefined) delete process.env.ORACLE_ALLOWED_ORIGIN;
      else process.env.ORACLE_ALLOWED_ORIGIN = previous;
    }
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const res = await request("/health", { method: "GET", headers: { Origin: "https://env-lab.example" } });
    expect(res.status).to.equal(200);
    expect(res.headers["access-control-allow-origin"]).to.equal("https://env-lab.example");
    await rejected("/lab-results", {
      headers: { Origin: "https://lab.example" }, body: { lotId: 1, result: "fail" },
    }, 403);
  });

  it("rejects hostile origins before signing, submitting, relaying, or uploading", async function () {
    for (const origin of ["https://evil.example", "null", "http://localhost:5173.evil.example", "http://localhost:5174"]) {
      for (const method of ["OPTIONS", "POST"]) {
        const res = await rejected("/lab-results", {
          method, headers: { Origin: origin }, body: { lotId: 1, result: "fail", submit: true },
        }, 403);
        expect(res.headers).not.to.have.property("access-control-allow-origin");
      }
    }
    const signed = await oracle.labResult({ lotId: 1, result: "fail", mode: "merkle" });
    expect(await ctx.lots.statusOf(5)).to.equal(Status.Active);
    const p = signed.params;
    await ctx.engine.initiateRecallMerkle(p.rootLotId, p.quarantineRoot, p.payoutRoot, p.totalWeight, p.certificateCID, signed.signature);
    const headers = { Origin: "https://evil.example" };
    await rejected("/recalls/1/quarantine-all", { headers }, 403);
    await rejected("/recalls/1/quarantine-all", { headers: { Authorization: null } }, 401);
    await rejected("/recalls/1/quarantine-all", { headers: { Authorization: "Bearer wrong" } }, 401);
    expect(await ctx.lots.statusOf(5)).to.equal(Status.Quarantined);
    expect(await ctx.engine.queryFilter(ctx.engine.filters.LotQuarantinedMerkle(1))).to.have.length(0);
    expect((await request("/recalls/1/quarantine-all")).body.quarantined).to.have.length(4);
    expect(await ctx.engine.queryFilter(ctx.engine.filters.LotQuarantinedMerkle(1))).to.have.length(4);
    await time.increase(CHALLENGE_WINDOW + 1);
    const retailerBalance = await ethers.provider.getBalance(ctx.retailer.address);
    await rejected("/recalls/1/claim-all", { headers }, 403);
    await rejected("/recalls/1/claim-all", { headers: { Authorization: null } }, 401);
    await rejected("/recalls/1/claim-all", { headers: { Authorization: "Bearer wrong" } }, 401);
    expect(await ethers.provider.getBalance(ctx.retailer.address)).to.equal(retailerBalance);
    expect((await request("/recalls/1/claim-all")).body.paid).to.have.length(4);
    const nonce = await ctx.admin.getNonce();
    expect((await request("/recalls/1/claim-all")).body.paid).to.deep.equal([]);
    expect(await ctx.admin.getNonce()).to.equal(nonce);
    const files = fs.readdirSync(process.env.IPFS_CACHE_DIR);
    await rejected("/ipfs", { headers, body: { json: { attack: true } } }, 403);
    expect(fs.readdirSync(process.env.IPFS_CACHE_DIR)).to.deep.equal(files);
    await rejected("/health", { method: "GET", headers }, 403);
  });

  it("blocks DNS-rebinding Host headers and simple HTML form content types", async function () {
    for (const host of ["evil.example", "localhost.evil.example:8787", "127.0.0.1.evil.example", "localhost:5173@evil.example"]) {
      for (const method of ["POST", "OPTIONS"]) {
        await rejected("/lab-results", {
          method, headers: { Host: host }, body: { lotId: 1, result: "fail", submit: true },
        }, 403);
      }
    }
    for (const host of ["localhost:12345", "127.0.0.1:12345", "[::1]:12345"]) {
      expect((await request("/health", { method: "GET", headers: { Host: host } })).status).to.equal(200);
    }
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=attack", "", null]) {
      for (const route of ["/lab-results", "/recalls/1/quarantine-all", "/recalls/1/claim-all", "/ipfs"]) {
        await rejected(route, { headers: { "Content-Type": type }, body: { lotId: 1, result: "fail", submit: true } }, 415);
      }
    }
    expect((await request("/lab-results", {
      headers: { "Content-Type": "application/json; charset=utf-8" }, body: { lotId: 2, result: "pass" },
    })).status).to.equal(200);
  });

  it("gates every POST before side effects and does not treat preflight as authentication", async function () {
    const files = fs.readdirSync(process.env.IPFS_CACHE_DIR);
    const preflight = await request("/lab-results", {
      method: "OPTIONS",
      headers: { Authorization: null, Origin: "http://localhost:5173", "Access-Control-Request-Headers": "authorization, content-type" },
    });
    expect(preflight.status).to.equal(204);
    expect(preflight.headers["access-control-allow-headers"].toLowerCase()).to.include("authorization");
    expect(signatures).to.equal(0);
    for (const route of ["/lab-results", "/ipfs", "/recalls/1/quarantine-all", "/recalls/1/claim-all"]) {
      for (const Authorization of [null, "Bearer wrong", `Bearer ${apiToken}extra`, "Basic credentials"]) {
        const res = await rejected(route, {
          headers: { Authorization }, body: { lotId: 1, result: "fail", submit: true, json: { unauthorized: true } },
        }, 401);
        expect(res.body).to.deep.equal({ error: "Unauthorized" });
        expect(JSON.stringify(res)).not.to.include(apiToken);
      }
    }
    expect(fs.readdirSync(process.env.IPFS_CACHE_DIR)).to.deep.equal(files);
    const accepted = await request("/lab-results", { body: { lotId: 1, result: "fail", submit: true } });
    expect(accepted.status).to.equal(200);
    expect(accepted.body.recallId).to.equal(1);
    expect(signatures).to.equal(1);
    expect(await ctx.lots.statusOf(5)).to.equal(Status.Quarantined);
  });

  it("stops signing and publishing if the authorized oracle changes after startup", async function () {
    await ctx.engine.setOracle(ctx.producer.address);
    const files = fs.readdirSync(process.env.IPFS_CACHE_DIR);
    const res = await rejected("/lab-results", { body: { lotId: 1, result: "fail", submit: true } }, 500);
    expect(res.body.error).to.equal("Signer does not match RecallEngine.oracle");
    expect(fs.readdirSync(process.env.IPFS_CACHE_DIR)).to.deep.equal(files);
  });

  it("keeps health, IPFS and proofs readable without credentials", async function () {
    const health = await request("/health", { method: "GET", headers: { Authorization: null } });
    expect(health.status).to.equal(200);
    expect(health.body.authenticationRequired).to.equal(true);
    expect(JSON.stringify(health)).not.to.include(apiToken);
    if (typeof ipfs.storageMode === "function") expect(health.body.storageMode).to.equal(ipfs.storageMode());
    else expect(health.body).not.to.have.property("storageMode");
    const upload = await request("/ipfs", { body: { json: { synthetic: true } } });
    expect(upload.status).to.equal(200);
    const read = await request(`/ipfs/${upload.body.cid}`, { method: "GET", headers: { Authorization: null } });
    expect(read.status).to.equal(200);
    expect(read.body).to.deep.equal({ synthetic: true });
    const recall = await request("/lab-results", { body: { lotId: 1, result: "fail", mode: "merkle", submit: true } });
    expect(recall.status).to.equal(200);
    const proofs = await request(`/recalls/${recall.body.recallId}/proofs`, { method: "GET", headers: { Authorization: null } });
    expect(proofs.status).to.equal(200);
    expect(proofs.body.quarantine).to.have.length(4);
  });

  it("reports committed Merkle initiation even when proof relaying is unavailable", async function () {
    const selector = ctx.engine.interface.getFunction("quarantineWithProof").selector;
    const wallet = new Proxy(ctx.admin, {
      get(target, key) {
        if (key === "sendTransaction") return (tx) => {
          if (tx.data?.startsWith(selector)) throw new Error("proof relay unavailable");
          return target.sendTransaction(tx);
        };
        return Reflect.get(target, key);
      },
    });
    oracle = await oracleFor(ctx, "relay-failure", wallet);
    await new Promise((resolve) => server.close(resolve));
    server = createServer(oracle, { RecallEngine: await ctx.engine.getAddress() }, { apiToken });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const nonce = await ctx.admin.getNonce();
    const res = await request("/lab-results", { body: { lotId: 1, result: "fail", mode: "merkle", submit: true } });
    expect(res.status).to.equal(200);
    expect(res.body.recallId).to.equal(1);
    expect((await ethers.provider.getTransactionReceipt(res.body.txHash)).status).to.equal(1);
    expect(await ctx.engine.recallCount()).to.equal(1);
    expect(await ctx.lots.statusOf(5)).to.equal(Status.Quarantined);
    expect(await ctx.bond.escrowOf(1)).to.be.greaterThan(0);
    expect(await ctx.admin.getNonce()).to.equal(nonce + 1);
    const relay = await request("/recalls/1/quarantine-all");
    expect(relay.status).to.equal(500);
    expect(relay.body.error).to.equal("proof relay unavailable");
    expect(await ctx.engine.recallCount()).to.equal(1);
    expect(await ctx.admin.getNonce()).to.equal(nonce + 1);
  });

  it("reads the client token getter for every POST and preserves the one-argument client API", async function () {
    const source = fs.readFileSync(path.join(__dirname, "../ui/src/lib/oracle.js"), "utf8");
    const { oracleClient } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
    const base = `http://127.0.0.1:${server.address().port}`;
    const legacyClient = oracleClient(base);
    expect((await legacyClient.health()).authenticationRequired).to.equal(true);
    await expect(legacyClient.putJSON({ synthetic: true })).to.be.rejectedWith("Unauthorized");
    let token = "wrong";
    const client = oracleClient(base, () => token);
    await expect(client.labResult({ lotId: 2, result: "pass" })).to.be.rejectedWith("Unauthorized");
    token = apiToken;
    expect((await client.putJSON({ synthetic: true })).cid).to.match(/^bafkrei/);
    expect((await client.labResult({ lotId: 2, result: "pass" })).recall).to.equal(false);
    token = "";
    await expect(client.putJSON({ synthetic: true })).to.be.rejectedWith("Unauthorized");
  });

  it("binds only loopback, including when the caller omits a host", async function () {
    const local = createServer(oracle, {}, { apiToken });
    for (const host of ["0.0.0.0", "::", "192.168.1.2"]) {
      expect(() => local.listen(0, host)).to.throw("loopback TCP only");
      expect(() => local.listen({ port: 0, host })).to.throw("loopback TCP only");
    }
    await new Promise((resolve) => local.listen(0, resolve));
    try { expect(local.address().address).to.equal("127.0.0.1"); }
    finally { await new Promise((resolve) => local.close(resolve)); }
  });

  it("requires a token on nonlocal servers, while allowing an unconfigured local demo", async function () {
    const previous = process.env.ORACLE_API_TOKEN;
    delete process.env.ORACLE_API_TOKEN;
    try {
      expect(() => createServer({ ...oracle, chainId: 80002n }, {})).to.throw("ORACLE_API_TOKEN is required");
      for (const apiToken of ["", " ", "token with spaces", "token\n"]) {
        expect(() => createServer(oracle, {}, { apiToken })).to.throw("ORACLE_API_TOKEN must be");
      }
      const protectedServer = createServer({ ...oracle, chainId: 80002n }, {}, { apiToken });
      expect(protectedServer.listening).to.equal(false);
      await new Promise((resolve) => server.close(resolve));
      server = createServer(oracle, {});
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      const health = await request("/health", { method: "GET", headers: { Authorization: null } });
      expect(health.body.authenticationRequired).to.equal(false);
      expect((await request("/lab-results", {
        headers: { Authorization: null }, body: { lotId: 2, result: "pass" },
      })).status).to.equal(200);
    } finally {
      if (previous === undefined) delete process.env.ORACLE_API_TOKEN;
      else process.env.ORACLE_API_TOKEN = previous;
    }
  });

  it("rejects malformed result, mode, and unsafe lot IDs without signing or spending", async function () {
    const invalid = [
      { result: undefined }, { result: "FAIL" }, { result: "fial" }, { result: null },
      { mode: "Merkle" }, { mode: "" }, { mode: null },
      ...[0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "9007199254740993", true, [1], null].map((lotId) => ({ lotId })),
    ];
    for (const body of invalid) {
      await rejected("/lab-results", { body: { lotId: 1, result: "fail", submit: true, ...body } }, 400);
    }
    for (const body of [null, [], "fail"]) await rejected("/lab-results", { body }, 400);
    expect(signatures).to.equal(0);
  });
});

describe("RecallMesh — oracle service", function () {
  it("refuses a mismatched signer or deployment chain before any signature or publication", async function () {
    const ctx = await loadFixture(fixture);
    const files = fs.readdirSync(process.env.IPFS_CACHE_DIR);
    await expect(oracleFor(ctx, "wrong-signer", ctx.producer)).to.be.rejectedWith("Signer does not match RecallEngine.oracle");
    for (const chainId of [80002, undefined]) {
      await expect(createOracle({
        wallet: ctx.admin,
        deployments: { chainId, LotRegistry: await ctx.lots.getAddress(), RecallEngine: await ctx.engine.getAddress() },
      })).to.be.rejectedWith("Deployment chainId does not match RPC chainId");
    }
    expect(fs.readdirSync(process.env.IPFS_CACHE_DIR)).to.deep.equal(files);
    expect(await ctx.engine.recallCount()).to.equal(0);
  });

  it("refuses a deployer as the non-local oracle signer", async function () {
    const address = "0x0000000000000000000000000000000000000001";
    await expect(createOracle({
      wallet: { address, provider: { getNetwork: async () => ({ chainId: 80002n }) } },
      deployments: { chainId: 80002, deployer: address },
    })).to.be.rejectedWith("Non-local oracle signer must differ from deployer");
  });

  it("publishes a passing result as a certificate without signing a recall", async function () {
    const ctx = await loadFixture(fixture);
    const oracle = await oracleFor(ctx, "pass");
    const r = await oracle.labResult({ lotId: 2, result: "pass" });
    expect(r.recall).to.equal(false);
    const cert = JSON.parse((await ipfs.getBytes(r.certificate.cid)).bytes.toString());
    expect(cert).to.include({ lotId: 2, result: "pass" });
  });

  it("signs an eager recall the contract accepts, bound to the certificate CID", async function () {
    const ctx = await loadFixture(fixture);
    const oracle = await oracleFor(ctx, "eager");
    const r = await oracle.labResult({ lotId: 1, result: "fail", submit: true });
    expect(r.recallId).to.equal(1);
    expect((await ctx.engine.getRecall(1)).certificateCID).to.equal(r.certificate.cid);
    expect((await ctx.lots.getLot(4)).status).to.equal(Status.Quarantined);
  });

  it("signs a Merkle recall and serves proofs that quarantine and pay out on-chain", async function () {
    const ctx = await loadFixture(fixture);
    const oracle = await oracleFor(ctx, "merkle");
    const r = await oracle.labResult({ lotId: 1, result: "fail", mode: "merkle", submit: true });
    expect(r.mode).to.equal("merkle");

    const p = await oracle.proofs(r.recallId);
    expect(p.quarantine.map((q) => q.lotId).sort()).to.deep.equal([2, 3, 4, 5]);
    for (const q of p.quarantine) expect(await ctx.lots.statusOf(q.lotId)).to.equal(Status.Quarantined);
    expect(await ctx.engine.queryFilter(ctx.engine.filters.LotQuarantinedMerkle(r.recallId))).to.have.length(0);
    expect((await oracle.quarantineAll(r.recallId)).quarantined.sort()).to.deep.equal([2, 3, 4, 5]);
    const nonce = await ctx.admin.getNonce();
    expect((await oracle.quarantineAll(r.recallId)).quarantined).to.deep.equal([]);
    expect(await ctx.admin.getNonce()).to.equal(nonce);

    await time.increase(CHALLENGE_WINDOW + 1);
    const mine = await oracle.proofs(r.recallId, ctx.retailer.address);
    expect(mine.payouts).to.have.length(1);
    const e = mine.payouts[0];
    await expect(ctx.engine.claimPayout(r.recallId, e.lotId, e.holder, e.weight, e.proof)).to.changeEtherBalance(
      ctx.retailer,
      (ethers.parseEther("1") * 30n) / 170n
    );
  });

  it("rejects a lab result for a lot that does not exist", async function () {
    const ctx = await loadFixture(fixture);
    const oracle = await oracleFor(ctx, "missing");
    try {
      await oracle.labResult({ lotId: 99, result: "fail" });
      expect.fail("should have thrown");
    } catch (e) {
      expect(e.status).to.equal(404);
    }
  });
});

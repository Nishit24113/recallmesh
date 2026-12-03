const { expect } = require("chai");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const ipfs = require("../offchain/ipfs.js");

const ENV = ["IPFS_API_URL", "IPFS_API_AUTHORIZATION", "IPFS_GATEWAY_URL", "IPFS_CACHE_DIR"];
const secret = "Bearer private-test-credential";
const bytes = Buffer.from('{"type":"RecallMesh/Test","value":42}');
const cid = ipfs.rawCid(bytes);

describe("RecallMesh — IPFS publication and independent verification", function () {
  let saved, dir, server, base, requests, respond;

  beforeEach(async function () {
    saved = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));
    for (const key of ENV) delete process.env[key];
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "recallmesh-publication-"));
    process.env.IPFS_CACHE_DIR = dir;
    requests = [];
    respond = (req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(req.url.includes("block/put") ? { Key: cid } : { Keys: { [cid]: { Type: "recursive" } } }));
    };
    server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      requests.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      respond(req, res);
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async function () {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
    for (const key of ENV) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  function configured() {
    process.env.IPFS_API_URL = base;
    process.env.IPFS_API_AUTHORIZATION = secret;
  }

  async function rejectsWrite(pattern) {
    await assert.rejects(ipfs.putBytes(bytes), (error) => {
      expect(error.message).to.match(pattern);
      expect(error.stack).not.to.include(secret);
      expect(error.cause).to.equal(undefined);
      return true;
    });
    expect(fs.readdirSync(dir)).to.deep.equal([]);
  }

  it("keeps local mode default and verifies cached bytes", async function () {
    expect(ipfs.storageMode()).to.equal("local");
    expect(await ipfs.putJSON(JSON.parse(bytes), "certificate.json")).to.deep.equal({ cid, uri: `ipfs://${cid}` });
    const hit = await ipfs.getBytes(cid);
    expect(hit.bytes.equals(bytes)).to.equal(true);
    expect(hit).to.include({ contentType: "application/json", name: "certificate.json" });
    expect(await ipfs.getBytes(ipfs.rawCid(Buffer.from("absent")))).to.equal(null);
    expect(await ipfs.getBytes("../file")).to.equal(null);
    fs.writeFileSync(path.join(dir, cid), "tampered");
    await assert.rejects(ipfs.getBytes(cid), /cache CID mismatch/);
    expect(requests).to.have.length(0);
  });

  it("uploads multipart bytes, verifies exact CID and recursive pin before caching", async function () {
    configured();
    expect(ipfs.storageMode()).to.equal("ipfs");
    respond = (req, res) => {
      expect(fs.readdirSync(dir)).to.deep.equal([]);
      res.end(JSON.stringify(req.url.includes("block/put") ? { Key: cid } : { Keys: { [cid]: { Type: "recursive" } } }));
    };
    expect(await ipfs.putBytes(bytes)).to.deep.equal({ cid, uri: `ipfs://${cid}` });
    expect(requests.map((req) => [req.method, req.url])).to.deep.equal([
      ["POST", "/api/v0/block/put?cid-codec=raw&mhtype=sha2-256&mhlen=32&pin=true"],
      ["POST", `/api/v0/pin/ls?arg=${cid}&type=recursive`],
    ]);
    for (const req of requests) expect(req.headers.authorization).to.equal(secret);
    const upload = requests[0];
    expect(upload.headers["content-type"]).to.match(/^multipart\/form-data; boundary=/);
    const multipart = await new Response(upload.body, { headers: upload.headers }).formData();
    expect([...multipart.keys()]).to.deep.equal(["file"]);
    expect(Buffer.from(await multipart.get("file").arrayBuffer()).equals(bytes)).to.equal(true);
    expect(fs.readFileSync(path.join(dir, cid)).equals(bytes)).to.equal(true);
  });

  it("accepts an explicit /api/v0 base", async function () {
    process.env.IPFS_API_URL = base + "/api/v0/";
    await ipfs.putBytes(bytes);
    expect(requests[0].url).to.match(/^\/api\/v0\/block\/put\?/);
  });

  it("rejects oversized uploads before contacting Kubo", async function () {
    configured();
    await assert.rejects(ipfs.putBytes(Buffer.alloc(ipfs.MAX_BYTES + 1)), /limit/);
    expect(requests).to.have.length(0);
  });

  for (const [name, response, pattern] of [
    ["mismatched CID", { Key: ipfs.rawCid(Buffer.from("wrong")) }, /CID mismatch/],
    ["missing CID", {}, /CID mismatch/],
    ["null response", null, /CID mismatch/],
  ]) {
    it(`fails closed for ${name}`, async function () {
      configured();
      respond = (req, res) => res.end(JSON.stringify(response));
      await rejectsWrite(pattern);
      expect(requests).to.have.length(1);
    });
  }

  for (const pin of [{}, { Keys: { [cid]: { Type: "direct" } } }]) {
    it("fails closed without explicit recursive pin confirmation", async function () {
      configured();
      respond = (req, res) => res.end(JSON.stringify(req.url.includes("block/put") ? { Key: cid } : pin));
      await rejectsWrite(/recursive pin/);
      expect(requests).to.have.length(2);
    });
  }

  for (const phase of ["block/put", "pin/ls"]) {
    it(`redacts upstream errors and auth at ${phase}`, async function () {
      configured();
      respond = (req, res) => {
        if (req.url.includes(phase)) {
          res.writeHead(500);
          res.end(secret);
        } else res.end(JSON.stringify({ Key: cid }));
      };
      await rejectsWrite(/IPFS API request failed/);
    });
  }

  it("redacts malformed upstream JSON", async function () {
    configured();
    respond = (req, res) => res.end(secret);
    await rejectsWrite(/invalid JSON/);
  });

  it("does not follow redirects with API credentials", async function () {
    configured();
    respond = (req, res) => { res.writeHead(307, { Location: base + "/leak" }); res.end(secret); };
    await rejectsWrite(/request failed/);
    expect(requests).to.have.length(1);
  });

  it("times out while reading a stalled gateway body", async function () {
    process.env.IPFS_GATEWAY_URL = base + "/ipfs/";
    let bodyStarted;
    const partialBody = new Promise((resolve) => { bodyStarted = resolve; });
    respond = (req, res) => { res.writeHead(200); res.write("partial", bodyStarted); };
    const setTimeout = global.setTimeout;
    const deadlines = [];
    global.setTimeout = (callback, ms, ...args) => {
      if (ms === 15000) deadlines.push(() => callback(...args));
      return setTimeout(callback, ms, ...args);
    };
    try {
      let settled = false;
      const pending = ipfs.getBytes(cid).finally(() => { settled = true; });
      pending.catch(() => {});
      await partialBody;
      await new Promise(setImmediate);
      expect(settled).to.equal(false);
      expect(deadlines).to.have.length(1);
      deadlines[0]();
      await assert.rejects(pending, /gateway request failed.*timeout/);
      expect(requests).to.have.length(1);
      expect(fs.readdirSync(dir)).to.deep.equal([]);
    } finally { global.setTimeout = setTimeout; }
  });

  it("fails closed on connection errors even with previously cached content", async function () {
    await ipfs.putBytes(bytes);
    configured();
    await new Promise((resolve) => server.close(resolve));
    await assert.rejects(ipfs.putBytes(bytes), /IPFS API request failed/);
  });

  it("rejects invalid API and gateway URLs without exposing credentials", async function () {
    for (const url of ["not a URL", "file:///tmp/ipfs", "ftp://example.com", "https://user:secret@example.com", "https://example.com/?token=secret", "https://example.com/#secret"]) {
      process.env.IPFS_API_URL = url;
      await rejectsWrite(/IPFS_API_URL must be an HTTP/);
      delete process.env.IPFS_API_URL;
      process.env.IPFS_GATEWAY_URL = url;
      await assert.rejects(ipfs.getBytes(cid), (error) => !error.message.includes(url) && /base URL/.test(error.message));
    }
    expect(requests).to.have.length(0);
  });

  it("fetches missing gateway bytes with no API authorization or cache writes", async function () {
    configured();
    process.env.IPFS_GATEWAY_URL = base + "/ipfs/";
    respond = (req, res) => res.end(bytes);
    const hit = await ipfs.getBytes(cid);
    expect(hit.bytes.equals(bytes)).to.equal(true);
    expect(requests.map((req) => [req.method, req.url, req.headers.authorization])).to.deep.equal([["GET", `/ipfs/${cid}?format=raw`, undefined]]);
    expect(requests[0].headers.accept).to.equal("application/vnd.ipld.raw");
    expect(fs.readdirSync(dir)).to.deep.equal([]);
  });

  it("rejects gateway byte mismatch and HTTP errors", async function () {
    process.env.IPFS_GATEWAY_URL = base + "/ipfs/";
    respond = (req, res) => res.end("wrong bytes");
    await assert.rejects(ipfs.getBytes(cid), /gateway CID mismatch/);
    respond = (req, res) => { res.writeHead(404); res.end(secret); };
    await assert.rejects(ipfs.getBytes(cid), /gateway request failed/);
    expect(fs.readdirSync(dir)).to.deep.equal([]);
  });

  for (const declared of [false, true]) {
    it(`bounds gateway bytes with ${declared ? "Content-Length" : "chunked transfer"}`, async function () {
      process.env.IPFS_GATEWAY_URL = base + "/ipfs/";
      respond = (req, res) => {
        if (declared) res.setHeader("Content-Length", ipfs.MAX_BYTES + 1);
        else res.setHeader("Transfer-Encoding", "chunked");
        res.end(Buffer.alloc(ipfs.MAX_BYTES + 1));
      };
      await assert.rejects(ipfs.getBytes(cid), /exceeds 262144 bytes/);
      expect(fs.readdirSync(dir)).to.deep.equal([]);
    });
  }

  it("accepts exactly 256 KiB from a gateway", async function () {
    const block = Buffer.alloc(ipfs.MAX_BYTES, 7);
    respond = (req, res) => res.end(block);
    const fetched = await ipfs.fetchGateway(ipfs.rawCid(block), base + "/ipfs/");
    expect(fetched.bytes.equals(block)).to.equal(true);
  });

  it("CLI independently verifies gateway content, reports payload, and fails on mismatch", async function () {
    configured();
    await ipfs.putBytes(bytes);
    requests.length = 0;
    respond = (req, res) => res.end(bytes);
    const run = () => promisify(execFile)(process.execPath, [path.join(__dirname, "../scripts/verify-ipfs.js"), cid, base + "/ipfs/"]);
    const result = JSON.parse((await run()).stdout);
    expect(result).to.deep.equal({ cid, url: `${base}/ipfs/${cid}?format=raw`, computedCID: cid, hashVerified: true, payloadType: "RecallMesh/Test", length: bytes.length });
    expect(requests).to.have.length(1);
    expect(requests[0].headers.authorization).to.equal(undefined);
    respond = (req, res) => res.end("wrong");
    await assert.rejects(run(), (error) => error.code === 1 && /CID mismatch/.test(error.stderr) && error.stdout === "");
  });
});

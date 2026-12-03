/**
 * Minimal IPFS content addressing for RecallMesh: lot metadata, lab certificates and
 * dispute evidence live off-chain; only their content IDs (CIDs) go on-chain.
 *
 * CIDs are computed locally as standard CIDv1 (raw codec, sha2-256, base32 — "bafkrei…").
 * For content up to 256 KiB (one IPFS chunk) this is exactly the CID that
 * `ipfs add --cid-version=1 <file>` produces, so anyone can re-derive and check a CID from
 * the bytes, or pin the same file on any IPFS node. Larger inputs are rejected, because IPFS
 * would chunk them into a different (UnixFS) CID.
 *
 * The bytes are kept in a local content-addressed store, served by the oracle service at
 * GET /ipfs/:cid. With IPFS_API_URL set, writes first publish and confirm a recursive
 * pin through Kubo. Public reachability still depends on the configured node's network.
 *
 * Env: IPFS_CACHE_DIR (default offchain/.ipfs-cache), IPFS_API_URL (Kubo origin or
 * /api/v0 base), IPFS_API_AUTHORIZATION (full server-only Authorization header),
 * IPFS_GATEWAY_URL (optional /ipfs/ base for verified cache misses).
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const MAX_BYTES = 256 * 1024; // one IPFS chunk: keeps CIDs identical to `ipfs add --cid-version=1`
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function base32(bytes) {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** CIDv1 (raw codec 0x55, sha2-256 multihash) of `bytes`, multibase base32 ("b…"). */
function rawCid(bytes) {
  const digest = crypto.createHash("sha256").update(bytes).digest();
  const cidBytes = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), digest]);
  return "b" + base32(cidBytes);
}

const storeDir = () => process.env.IPFS_CACHE_DIR || path.join(__dirname, ".ipfs-cache");
const RAW_CID = /^bafkrei[a-z2-7]{52}$/;

function storageMode() {
  return process.env.IPFS_API_URL ? "ipfs" : "local";
}

function baseUrl(value, label) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    url.pathname = url.pathname.replace(/\/+$/, "") + "/";
    return url;
  } catch {
    throw new Error(`${label} must be an HTTP(S) base URL without credentials, query, or fragment`);
  }
}

async function requestBytes(url, options, label) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => { reject(new Error()); controller.abort(); }, 15000);
  });
  try {
    return await Promise.race([deadline, (async () => {
      const res = await fetch(url, { ...options, redirect: "error", signal: controller.signal });
      if (!res.ok) throw new Error();
      if (Number(res.headers.get("content-length")) > MAX_BYTES) throw new Error();
      const chunks = [];
      let size = 0;
      for await (const chunk of res.body) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new Error();
        chunks.push(Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    })()]);
  } catch {
    // Never expose upstream bodies, URLs, or fetch errors: they can contain credentials.
    throw new Error(`${label} request failed (HTTP error, timeout, or response exceeds ${MAX_BYTES} bytes)`);
  } finally {
    controller.abort();
    clearTimeout(timer);
  }
}

async function kubo(base, route, body) {
  const headers = {};
  if (process.env.IPFS_API_AUTHORIZATION) headers.Authorization = process.env.IPFS_API_AUTHORIZATION;
  const bytes = await requestBytes(new URL(route, base), { method: "POST", headers, body }, "IPFS API");
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error("IPFS API returned invalid JSON");
  }
}

/** Fetch directly, without the cache or API credentials; verify before returning bytes. */
async function fetchGateway(cid, gatewayBase) {
  if (!RAW_CID.test(cid)) throw new Error("expected a CIDv1 raw sha2-256 base32 CID");
  const url = new URL(cid, baseUrl(gatewayBase, "IPFS gateway"));
  url.searchParams.set("format", "raw");
  const bytes = await requestBytes(url, { headers: { Accept: "application/vnd.ipld.raw" } }, "IPFS gateway");
  if (rawCid(bytes) !== cid) throw new Error("IPFS gateway CID mismatch");
  return { bytes, url: url.href };
}

/**
 * Store bytes under their CID. Returns { cid, uri: "ipfs://<cid>" }.
 */
async function putBytes(bytes, { name = "file", contentType = "application/octet-stream" } = {}) {
  const buf = Buffer.from(bytes);
  if (buf.length > MAX_BYTES) {
    throw new Error(`content is ${buf.length} bytes; the limit is ${MAX_BYTES} (one IPFS chunk)`);
  }
  const cid = rawCid(buf);
  if (storageMode() === "ipfs") {
    const base = baseUrl(process.env.IPFS_API_URL, "IPFS_API_URL");
    if (base.pathname === "/") base.pathname = "/api/v0/";
    const form = new FormData();
    form.append("file", new Blob([buf]), "block");
    const block = await kubo(base, "block/put?cid-codec=raw&mhtype=sha2-256&mhlen=32&pin=true", form);
    if (block?.Key !== cid) throw new Error("IPFS API CID mismatch");
    const pins = await kubo(base, `pin/ls?arg=${cid}&type=recursive`);
    if (pins?.Keys?.[cid]?.Type !== "recursive") throw new Error("IPFS API did not confirm recursive pin");
  }
  const dir = storeDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, cid), buf);
  fs.writeFileSync(path.join(dir, cid + ".meta.json"), JSON.stringify({ name, contentType }));
  return { cid, uri: `ipfs://${cid}` };
}

/** Store a JSON document (stable key order as given). */
async function putJSON(obj, name = "document.json") {
  return putBytes(Buffer.from(JSON.stringify(obj)), { name, contentType: "application/json" });
}

/** Read verified local bytes, or fetch from the configured gateway (null if absent locally without a gateway). */
async function getBytes(cid) {
  if (!RAW_CID.test(cid)) return null; // Only this module's raw CIDs can pass hash verification.
  const file = path.join(storeDir(), cid);
  if (!fs.existsSync(file)) {
    if (!process.env.IPFS_GATEWAY_URL) return null;
    const { bytes } = await fetchGateway(cid, process.env.IPFS_GATEWAY_URL);
    return { bytes, contentType: "application/octet-stream", name: undefined };
  }
  const bytes = fs.readFileSync(file);
  if (bytes.length > MAX_BYTES || rawCid(bytes) !== cid) throw new Error("IPFS cache CID mismatch");
  let meta = {};
  try {
    meta = JSON.parse(fs.readFileSync(file + ".meta.json", "utf8"));
  } catch {}
  return { bytes, contentType: meta.contentType || "application/octet-stream", name: meta.name };
}

/** "ipfs://<cid>?x" | "<cid>" -> "<cid>" (or null if not an IPFS reference). */
function cidFromUri(uri = "") {
  const m = String(uri).match(/^(?:ipfs:\/\/)?([a-zA-Z0-9]{46,})/);
  return m ? m[1] : null;
}

module.exports = { rawCid, putBytes, putJSON, getBytes, cidFromUri, storageMode, fetchGateway, MAX_BYTES };

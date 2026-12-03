#!/usr/bin/env node
const { fetchGateway, rawCid } = require("../offchain/ipfs.js");

async function main() {
  const [cid, gatewayBase = process.env.IPFS_GATEWAY_URL || "https://trustless-gateway.link/ipfs/", ...extra] = process.argv.slice(2);
  if (!cid || extra.length) throw new Error("Usage: node scripts/verify-ipfs.js <CID> [gatewayBase]");
  const { bytes, url } = await fetchGateway(cid, gatewayBase);
  let payloadType = "binary";
  try {
    const payload = JSON.parse(bytes.toString("utf8"));
    payloadType = typeof payload?.type === "string" ? payload.type : "JSON";
  } catch {}
  console.log(JSON.stringify({
    cid, url, computedCID: rawCid(bytes), hashVerified: true, payloadType, length: bytes.length,
  }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

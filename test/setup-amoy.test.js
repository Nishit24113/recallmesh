const { expect } = require("chai");
const fs = require("fs");
const os = require("os");
const path = require("path");
const dotenv = require("dotenv");
const { ethers } = require("ethers");
const { setupAmoy } = require("../scripts/setup-amoy.js");

describe("Amoy wallet setup", function () {
  let dir;
  beforeEach(function () { dir = fs.mkdtempSync(path.join(os.tmpdir(), "recallmesh-wallet-test-")); });
  afterEach(function () { fs.rmSync(dir, { recursive: true, force: true }); });

  it("creates distinct test wallets and a strong token in an owner-only file", function () {
    const file = path.join(dir, ".env.amoy");
    const result = setupAmoy(file);
    const env = dotenv.parse(fs.readFileSync(file));
    expect(new ethers.Wallet(env.PRIVATE_KEY).address).to.equal(result.deployer);
    expect(new ethers.Wallet(env.ORACLE_PRIVATE_KEY).address).to.equal(result.oracle);
    expect(result.deployer).not.to.equal(result.oracle);
    expect(Buffer.from(env.ORACLE_API_TOKEN, "base64url")).to.have.length(32);
    expect(env.IPFS_API_URL).to.equal("");
    expect(env.AMOY_RPC_URL).to.equal("https://polygon-amoy-bor-rpc.publicnode.com");
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).to.equal(0o600);
    expect(Object.keys(result)).to.deep.equal(["file", "deployer", "oracle"]);
  });

  it("never replaces existing credentials", function () {
    const file = path.join(dir, ".env.amoy");
    setupAmoy(file);
    const before = fs.readFileSync(file);
    expect(() => setupAmoy(file)).to.throw().with.property("code", "EEXIST");
    expect(fs.readFileSync(file).equals(before)).to.equal(true);
  });
});

const { expect } = require("chai");
const { configIndex, failureCause } = require("../scripts/benchmark.js");

describe("Benchmark input and failure reporting", function () {
  it("accepts valid array indices", function () {
    expect(configIndex("0", 10)).to.equal(0);
    expect(configIndex("9", 10)).to.equal(9);
  });

  for (const value of ["NaN", "invalidIndex", "", " ", "-1", "1.5", "2suffix", "10", "Infinity", "9007199254740992"]) {
    it(`rejects invalid CONFIG_INDEX ${JSON.stringify(value)}`, function () {
      expect(() => configIndex(value, 10)).to.throw("expected an integer");
    });
  }

  it("preserves genuine failure reasons without inventing a gas-limit cause", function () {
    expect(failureCause({ reason: "bad oracle sig", message: "verbose error" })).to.equal("bad oracle sig");
    expect(failureCause(new Error("insufficient bond"))).to.equal("insufficient bond");
    expect(failureCause(new Error("maxNodes exceeded"))).not.to.contain("gas limit");
  });

  it("sanitizes URL credentials, transaction hex and multiline diagnostics", function () {
    const result = failureCause(new Error(`provider https://user:secret@example.test/key failed\n${"0x" + "ab".repeat(100)}`));
    expect(result).to.equal("provider [url] failed [hex]");
    expect(failureCause(new Error("x".repeat(1000)))).to.have.lengthOf(600);
  });
});

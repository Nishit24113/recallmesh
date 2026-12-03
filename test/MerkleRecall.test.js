/**
 * Tests for the scalable Merkle-anchored recall path:
 *  - initiation commits off-chain roots and is O(1) (no on-chain traversal/loop)
 *  - lots are quarantined lazily via membership proofs (and bad proofs are rejected)
 *  - downstream holders pull their pro-rata share with a proof (double-claim rejected)
 *  - settlement rules: upheld -> claims only; overturned -> refund, claims blocked
 */
const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { fixture, recallEager, signMerkle, Status, CHALLENGE_WINDOW, CID } = require("./helpers.js");
const { quarantineProof, payoutProof, buildPayoutTree, buildRecallFromChain } = require("../scripts/merkle.js");

const eth = (v) => ethers.parseEther(v);

// Initiate a Merkle recall of root lot 1 with trees computed from chain state.
async function initiate(ctx) {
  const { engine, admin, lots } = ctx;
  const plan = await buildRecallFromChain(lots, 1);
  const sig = await signMerkle(admin, engine, 1, plan.qTree.root, plan.pTree.root, plan.totalWeight);
  const tx = await engine.initiateRecallMerkle(1, plan.qTree.root, plan.pTree.root, plan.totalWeight, CID, sig);
  return { ...plan, receipt: await tx.wait() };
}

describe("RecallMesh — Merkle-anchored scalable recall", function () {
  it("builds the payout table from on-chain balances, excluding the at-fault producer", async function () {
    const ctx = await loadFixture(fixture);
    const plan = await buildRecallFromChain(ctx.lots, 1);
    expect(plan.affected.sort((a, b) => a - b)).to.deep.equal([2, 3, 4, 5]);
    expect(plan.totalWeight).to.equal(170n); // 50 + 50 + 40 + 30
    expect(plan.entries.some((e) => e.holder === ctx.producer.address)).to.equal(false);
  });

  it("initiates with committed roots and writes only the root status while exposing inherited quarantine", async function () {
    const ctx = await loadFixture(fixture);
    const { engine, lots, bond, producer } = ctx;
    const plan = await initiate(ctx);

    expect((await lots.getLot(1)).status).to.equal(Status.Recalled);
    expect(await lots.statusOf(1)).to.equal(Status.Recalled);
    // Stored statuses remain lazy; only the root emits a status write at initiation.
    const statusEvents = plan.receipt.logs
      .filter((log) => log.address === lots.target && log.topics[0] === lots.interface.getEvent("LotStatusChanged").topicHash)
      .map((log) => lots.interface.parseLog(log));
    expect(statusEvents.map((event) => [...event.args])).to.deep.equal([[1n, BigInt(Status.Recalled)]]);
    for (const id of [2, 3, 4, 5]) {
      expect((await lots.getLot(id)).status).to.equal(Status.Quarantined);
      expect(await lots.statusOf(id)).to.equal(Status.Quarantined);
    }
    expect(await bond.escrowOf(1)).to.equal(eth("1")); // L1's lock slashed into escrow
    const r = await engine.getRecall(1);
    expect(r.atFaultActor).to.equal(producer.address);
    expect(r.mode).to.equal(1n); // Merkle
    expect(r.certificateCID).to.equal(CID);
    const [qr, , tw] = await engine.recallRoots(1);
    expect(qr).to.equal(plan.qTree.root);
    expect(tw).to.equal(170n);
  });

  for (const path of ["transferCustody", "safeTransferFrom", "safeBatchTransferFrom"]) {
    it(`blocks ${path} before any quarantine proof, including approved operators`, async function () {
      const ctx = await loadFixture(fixture);
      const { lots, processor, retailer, distributor } = ctx;
      await lots.connect(processor).setApprovalForAll(distributor.address, true);
      await initiate(ctx);
      const transfer = path === "transferCustody"
        ? lots.connect(processor).transferCustody(2, retailer.address, 1)
        : path === "safeTransferFrom"
          ? lots.connect(distributor).safeTransferFrom(processor.address, retailer.address, 2, 1, "0x")
          : lots.connect(distributor).safeBatchTransferFrom(processor.address, retailer.address, [7, 2], [1, 1], "0x");
      await expect(transfer).to.be.revertedWith("lot frozen");
      expect(await lots.balanceOf(retailer.address, 7)).to.equal(0n);
    });
  }

  it("rejects creating lots from unproofed descendants and preserves malformed-parent validation", async function () {
    const ctx = await loadFixture(fixture);
    const { lots, distributor } = ctx;
    await initiate(ctx);
    for (const parents of [[2], [5], [6, 4], [1]]) {
      await expect(lots.connect(distributor).createLot(parents, 1, "ipfs://frozen"))
        .to.be.revertedWith("parent frozen");
    }
    for (const parents of [[0], [8], [999]]) {
      await expect(lots.connect(distributor).createLot(parents, 1, "ipfs://bad"))
        .to.be.revertedWith("bad parent");
    }
    expect(await lots.lotCount()).to.equal(7n);
  });

  it("freezes a child minted after the snapshot but before initiation, without a committed proof", async function () {
    const ctx = await loadFixture(fixture);
    const { lots, engine, admin, processor, retailer } = ctx;
    const plan = await buildRecallFromChain(lots, 1);
    await lots.connect(processor).createLot([5], 1, "ipfs://after-snapshot"); // 8
    expect(await lots.statusOf(8)).to.equal(Status.Active);
    expect(plan.affected).not.to.include(8);
    const sig = await signMerkle(admin, engine, 1, plan.qTree.root, plan.pTree.root, plan.totalWeight);
    await engine.initiateRecallMerkle(1, plan.qTree.root, plan.pTree.root, plan.totalWeight, CID, sig);
    expect(await lots.statusOf(8)).to.equal(Status.Quarantined);
    expect((await lots.getLot(8)).status).to.equal(Status.Quarantined);
    await expect(lots.connect(processor).transferCustody(8, retailer.address, 1)).to.be.revertedWith("lot frozen");
    await expect(lots.connect(processor).createLot([8], 1, "ipfs://escape")).to.be.revertedWith("parent frozen");
    await expect(engine.quarantineWithProof(1, 8, quarantineProof(plan.qTree, 5))).to.be.revertedWith("bad proof");
    await expect(engine.quarantineWithProof(1, 5, quarantineProof(plan.qTree, 5)))
      .to.emit(lots, "LotStatusChanged").withArgs(5, Status.Quarantined);
  });

  it("keeps unrelated creation and every transfer path active before proofs", async function () {
    const ctx = await loadFixture(fixture);
    const { lots, processor, retailer } = ctx;
    await initiate(ctx);
    for (const id of [6, 7]) {
      expect(await lots.statusOf(id)).to.equal(Status.Active);
      expect((await lots.getLot(id)).status).to.equal(Status.Active);
    }
    await lots.connect(processor).createLot([7, 7], 1, "ipfs://unrelated"); // 8
    await lots.connect(processor).transferCustody(7, retailer.address, 1);
    await lots.connect(processor).safeTransferFrom(processor.address, retailer.address, 7, 1, "0x");
    await lots.connect(processor).safeBatchTransferFrom(processor.address, retailer.address, [7, 8], [1, 1], "0x");
    expect(await lots.balanceOf(retailer.address, 7)).to.equal(3n);
    expect(await lots.balanceOf(retailer.address, 8)).to.equal(1n);
    expect(await lots.statusOf(8)).to.equal(Status.Active);
  });

  it("dedupes layered diamonds and finds a frozen non-first ancestor without recursive path explosion", async function () {
    const ctx = await loadFixture(fixture);
    const { lots, processor, retailer, engine, admin } = ctx;
    let parents = [6, 2]; // Active unrelated parent first; frozen ancestry second.
    let next = 8;
    for (let layer = 0; layer < 12; layer++) {
      await lots.connect(processor).createLot([...parents, parents[0]], 1, "ipfs://diamond-a");
      await lots.connect(processor).createLot(parents, 1, "ipfs://diamond-b");
      parents = [next++, next++];
    }
    const leaf = parents[1];
    expect(await lots.statusOf(leaf, { gasLimit: 1000000 })).to.equal(Status.Active);
    await lots.connect(processor).transferCustody(leaf, retailer.address, 1, { gasLimit: 1000000 });
    // Recalling a mid-tier root must freeze only the reachable side of the original diamond.
    const plan = await buildRecallFromChain(lots, 2);
    const sig = await signMerkle(admin, engine, 2, plan.qTree.root, plan.pTree.root, plan.totalWeight);
    await engine.initiateRecallMerkle(2, plan.qTree.root, plan.pTree.root, plan.totalWeight, CID, sig);
    for (const id of [4, 5, leaf]) {
      expect(await lots.statusOf(id, { gasLimit: 1000000 })).to.equal(Status.Quarantined);
      expect((await lots.getLot(id)).status).to.equal(Status.Quarantined);
    }
    for (const id of [1, 3, 6, 7]) expect(await lots.statusOf(id)).to.equal(Status.Active);
    expect(await lots.statusOf(2)).to.equal(Status.Recalled);
    await expect(lots.connect(retailer).transferCustody(leaf, processor.address, 1)).to.be.revertedWith("lot frozen");
  });

  it("keeps Merkle initiation gas independent of root ancestry", async function () {
    const estimates = [];
    for (const depth of [0, 24]) {
      const { lots, engine, admin, processor, retailer } = await loadFixture(fixture);
      let parents = [];
      let root;
      for (let i = 0; i <= depth; i++) {
        root = Number(await lots.lotCount()) + 1;
        await lots.connect(processor).createLot(parents, 1, CID);
        parents = [root];
      }
      await lots.connect(retailer).createLot(parents, 1, CID);
      const plan = await buildRecallFromChain(lots, root);
      const sig = await signMerkle(admin, engine, root, plan.qTree.root, plan.pTree.root, plan.totalWeight);
      estimates.push(await engine.initiateRecallMerkle.estimateGas(
        root, plan.qTree.root, plan.pTree.root, plan.totalWeight, CID, sig
      ));
    }
    // Allow calldata byte differences, not an ancestor walk at initiation.
    expect(estimates[1]).to.be.at.most(estimates[0] + 3000n);
  });

  it("quarantines affected lots by Merkle proof and rejects a bad proof / an unrelated lot", async function () {
    const ctx = await loadFixture(fixture);
    const { engine, lots } = ctx;
    const { qTree } = await initiate(ctx);

    await engine.quarantineWithProof(1, 2, quarantineProof(qTree, 2));
    expect((await lots.getLot(2)).status).to.equal(Status.Quarantined);

    await expect(engine.quarantineWithProof(1, 2, quarantineProof(qTree, 2))).to.be.revertedWith("already quarantined");
    // lot 6 is unrelated and not in the tree -> any proof fails
    await expect(engine.quarantineWithProof(1, 6, quarantineProof(qTree, 3))).to.be.revertedWith("bad proof");
  });

  it("lets anyone submit a holder's claim; the share goes to the holder; double-claims blocked", async function () {
    const ctx = await loadFixture(fixture);
    const { engine, processor, distributor, outsider } = ctx;
    const { pTree } = await initiate(ctx);
    await time.increase(CHALLENGE_WINDOW + 1); // no challenge -> auto-upheld

    const share = (w) => (eth("1") * w) / 170n;
    await expect(
      engine.connect(outsider).claimPayout(1, 2, processor.address, 50, payoutProof(pTree, 2, processor.address, 50))
    ).to.changeEtherBalance(processor, share(50n));
    await expect(
      engine.claimPayout(1, 4, distributor.address, 40, payoutProof(pTree, 4, distributor.address, 40))
    ).to.changeEtherBalance(distributor, share(40n));
    expect(await engine.isClaimed(1, 2, processor.address, 50)).to.equal(true);

    await expect(
      engine.claimPayout(1, 2, processor.address, 50, payoutProof(pTree, 2, processor.address, 50))
    ).to.be.revertedWith("already claimed");
    // inflating the weight breaks the proof
    await expect(
      engine.claimPayout(1, 3, processor.address, 500, payoutProof(pTree, 3, processor.address, 50))
    ).to.be.revertedWith("bad proof");
  });

  for (const reverse of [false, true]) {
    it(`finalizes after all proofs and pays every wei (${reverse ? "reverse" : "forward"} claim order)`, async function () {
      const ctx = await loadFixture(fixture);
      const { engine, bond, processor, distributor, retailer } = ctx;
      const { entries, pTree, totalWeight } = await initiate(ctx);
      await time.increase(CHALLENGE_WINDOW + 1);
      const holders = [processor, distributor, retailer];
      const before = await Promise.all(holders.map((h) => ethers.provider.getBalance(h.address)));
      const ordered = reverse ? [...entries].reverse() : entries;
      const pot = await bond.escrowOf(1);
      let paid = 0n;
      for (const [i, e] of ordered.entries()) {
        const last = i === ordered.length - 1;
        const share = last ? pot - paid : (pot * e.weight) / totalWeight;
        const claim = engine.claimPayout(1, e.lotId, e.holder, e.weight, payoutProof(pTree, e.lotId, e.holder, e.weight));
        await expect(claim).to.emit(engine, "PayoutClaimed").withArgs(1, e.lotId, e.holder, share);
        if (last) {
          await expect(claim).to.emit(engine, "RecallFinalized").withArgs(1, pot);
          const receipt = await (await claim).wait();
          const finalized = receipt.logs.findIndex((log) => log.topics[0] === engine.interface.getEvent("RecallFinalized").topicHash);
          const transferred = receipt.logs.findIndex((log) => log.topics[0] === bond.interface.getEvent("ClaimPaid").topicHash);
          expect(finalized).to.be.lessThan(transferred);
        } else {
          expect((await engine.getRecall(1)).state).to.equal(1n);
          await expect(engine.finalizeRecall(1)).to.be.revertedWith("use claimPayout");
        }
        paid += share;
      }
      expect((await engine.getRecall(1)).state).to.equal(3n);
      expect(await bond.escrowOf(1)).to.equal(0n);
      const after = await Promise.all(holders.map((h) => ethers.provider.getBalance(h.address)));
      expect(after.reduce((sum, balance, i) => sum + balance - before[i], 0n)).to.equal(pot);
      const last = ordered[ordered.length - 1];
      await expect(engine.claimPayout(1, last.lotId, last.holder, last.weight,
        payoutProof(pTree, last.lotId, last.holder, last.weight))).to.be.revertedWith("already claimed");
    });
  }

  it("finalizes a single-entry recall with the whole escrow", async function () {
    const { engine, admin, lots, bond, processor } = await loadFixture(fixture);
    const { qTree, pTree, totalWeight } = await buildRecallFromChain(lots, 6);
    const sig = await signMerkle(admin, engine, 6, qTree.root, pTree.root, totalWeight);
    await engine.initiateRecallMerkle(6, qTree.root, pTree.root, totalWeight, CID, sig);
    await time.increase(CHALLENGE_WINDOW + 1);
    const pot = await bond.escrowOf(1);
    const proof = payoutProof(pTree, 7, processor.address, 5);
    const claim = engine.claimPayout(1, 7, processor.address, 5, proof);
    await expect(claim).to.changeEtherBalance(processor, pot);
    await expect(claim).to.emit(engine, "RecallFinalized").withArgs(1, pot);
    expect((await engine.getRecall(1)).state).to.equal(3n);
    expect(await bond.escrowOf(1)).to.equal(0n);
    await expect(engine.claimPayout(1, 7, processor.address, 5, proof)).to.be.revertedWith("already claimed");
  });

  for (const zeroWeight of [true, false]) {
    it(zeroWeight ? "rejects a valid zero-weight proof" : "rejects cumulative weight above the oracle commitment", async function () {
      const { engine, admin, lots, processor, bond } = await loadFixture(fixture);
      const { qTree } = await buildRecallFromChain(lots, 1);
      const weight = zeroWeight ? 0n : 100n;
      const pTree = buildPayoutTree([
        { lotId: 2, holder: processor.address, weight },
        { lotId: 3, holder: processor.address, weight: 100n },
      ]);
      const sig = await signMerkle(admin, engine, 1, qTree.root, pTree.root, 170);
      await engine.initiateRecallMerkle(1, qTree.root, pTree.root, 170, CID, sig);
      await time.increase(CHALLENGE_WINDOW + 1);
      if (!zeroWeight) {
        await engine.claimPayout(1, 3, processor.address, 100, payoutProof(pTree, 3, processor.address, 100));
      }
      const remaining = await bond.escrowOf(1);
      await expect(engine.claimPayout(1, 2, processor.address, weight,
        payoutProof(pTree, 2, processor.address, weight))).to.be.revertedWith(zeroWeight ? "no weight" : "weight exceeded");
      expect(await engine.isClaimed(1, 2, processor.address, weight)).to.equal(false);
      expect(await bond.escrowOf(1)).to.equal(remaining);
      expect((await engine.getRecall(1)).state).to.equal(1n);
    });
  }

  it("does not let finalizeRecall bypass the proofs when the attribution stands", async function () {
    const ctx = await loadFixture(fixture);
    await initiate(ctx);
    await time.increase(CHALLENGE_WINDOW + 1);
    await expect(ctx.engine.finalizeRecall(1)).to.be.revertedWith("use claimPayout");
  });

  it("refunds on an overturned dispute and then blocks claims", async function () {
    const ctx = await loadFixture(fixture);
    const { engine, admin, producer, processor, disputes, bond } = ctx;
    const { pTree } = await initiate(ctx);

    await disputes.connect(producer).submitChallenge(1, "ipfs://evidence");
    await disputes.connect(admin).resolveDispute(1, false);
    await engine.finalizeRecall(1);
    expect(await bond.bondOf(producer.address)).to.equal(eth("1.9"));

    await expect(
      engine.claimPayout(1, 2, processor.address, 50, payoutProof(pTree, 2, processor.address, 50))
    ).to.be.revertedWith("attribution overturned");
  });

  it("rejects proof operations on an eager recall", async function () {
    const ctx = await loadFixture(fixture);
    await recallEager(ctx.engine, ctx.admin, 1);
    await expect(ctx.engine.quarantineWithProof(1, 2, [])).to.be.revertedWith("not a merkle recall");
    await expect(ctx.engine.claimPayout(1, 2, ctx.processor.address, 50, [])).to.be.revertedWith("not a merkle recall");
  });
});

# Evaluation evidence and limitations

Snapshot: **3 December 2026**, after confirmed Amoy deployment and operational evaluation. This distinguishes implemented code, locally observed execution, and public-network claims that still need evidence. All product, laboratory and dispute inputs are synthetic.

## Status

| Claim | Evidence and current boundary |
|---|---|
| Contracts execute real transactions | Local tests cover custody, collateral, recalls, disputes and settlement. On **Amoy chain 80002**, four actors created eight lots; two recalls then completed uphold/payout and overturn/refund paths with **8 confirmed evaluation receipts**. See the [public evaluation journal](../deployments/amoy-evaluation.json). |
| Separate authenticated oracle | Live loopback service rejects missing bearer credentials, signs synthetic observations, and uses a signer matching `RecallEngine.oracle`. HTTP regressions check rejected requests produce no signing/transaction side effects. |
| CID-bound EIP-712 signatures | The separate Amoy oracle signed two synthetic certificates. Both valid recalls were accepted on-chain. Tampered certificate CIDs, transfers of frozen stock and creation from frozen parents were rejected through six gas-free `eth_call` checks, recorded in the evaluation journal. |
| Real IPFS publication | A dedicated Kubo **v0.43.2** Docker node accepted raw blocks and confirmed recursive pins for the metadata, certificate and dispute evidence below. The admin API and gateway are loopback-only. |
| Independent gateway retrieval | **Not yet verified.** Direct retrieval attempts failed: `ipfs.io` connection/403 failures; `dweb.link` returned 429 with a service-worker migration notice; `trustless-gateway.link` returned 525. A later check from a separate machine returned 521 at `trustless-gateway.link`; restarting Kubo preserved the recursive pin, but a Lighthouse gateway retry also failed. A local pin or a working own-node gateway is not accepted as independent retrieval evidence. |
| Polygon Amoy deployment | **Deployed, seeded and evaluated.** Five contracts and all **13** deployment/wiring receipts were independently re-read from RPC at fixed **100 gwei**. Deployment: **8,498,067 gas / 0.8498067 POL**. Eight evaluation transactions: **1,924,938 gas / 0.1924938 POL**. These fees exclude seeding and recovery. The earlier unmined attempt was cancelled for **0.0063 POL** ([receipt](../deployments/amoy-cancellation.json)). Current state: **8 lots, 2 finalized recalls, zero recall escrow**. [Deployment evidence](../deployments/amoy.json) · [final verification](../deployments/amoy-verification.json). |
| Updated gas evaluation | All ten eager configurations and the 84-descendant Merkle comparison were rerun against the current contract sources. These are local measurements, not Amoy gas receipts. |

## Public Amoy deployment

| Contract | Public explorer |
|---|---|
| ActorRegistry | [0x3b038c4c892cE006e036bB5723904B25238276be](https://amoy.polygonscan.com/address/0x3b038c4c892cE006e036bB5723904B25238276be) |
| LotRegistry | [0xe1Cf8ee1f403F17508aea32b48Db6Aea0b7c4B41](https://amoy.polygonscan.com/address/0xe1Cf8ee1f403F17508aea32b48Db6Aea0b7c4B41) |
| LiabilityBond | [0x1542517b54db496486D3BF1E4570Db729E62Ad72](https://amoy.polygonscan.com/address/0x1542517b54db496486D3BF1E4570Db729E62Ad72) |
| DisputeModule | [0xBEA14F1117EECb1e7Be8d9500E3AA9B7cfaE8c48](https://amoy.polygonscan.com/address/0xBEA14F1117EECb1e7Be8d9500E3AA9B7cfaE8c48) |
| RecallEngine | [0x76223CA088eCfA433BF74579EE475d8FE194C493](https://amoy.polygonscan.com/address/0x76223CA088eCfA433BF74579EE475d8FE194C493) |

The deployed oracle signer is `0x5B7c8B0304ED05de2003AE4b171E46770a3e553F`. Deployment, seeding, gas reallocation and evaluation ran in separately approved phases. Explorer source verification is not claimed.

### Public operational results

| Case | Final result | Settlement receipt |
|---|---|---|
| Recall #1, root L1 | Upheld; **0.01 POL** distributed across six payouts to three downstream holders | [Payout](https://amoy.polygonscan.com/tx/0xa5841e07384651e0ce7c9483510be1ad8ae65f77ef5fee86f85c0f34bcc59173) |
| Recall #2, root L7 | Overturned; **0.003 POL** restored to the producer's free bond balance | [Refund](https://amoy.polygonscan.com/tx/0x2acbe54b620e4c9be4ae2771bcecc19ddbf02b60c579e48983b1cf899c5fb413) |

Both recalls are Finalized with zero escrow. L1/L7 remain Recalled, their descendants Quarantined, and unrelated root L2 Active. Overturning liability does not unfreeze stock. The arbiter ruled within the challenge window; this was not a test of waiting for automatic uphold.

| Public artifact | CID committed on Amoy |
|---|---|
| L1 certificate | `bafkreigfmrvxkxym5ewuovlnu7fwwgvqiulrlrfbd4ysbe6vxhj4sklakm` |
| L1 dispute evidence | `bafkreibbpxveeziq357k4xtih3syplip2c62sbslqhwohw52erc5eirrka` |
| L7 certificate | `bafkreidjztp4ijspfvcfjx7pntixpzkrzbgaubi3cyg3gj7vyca7up7y7m` |
| L7 dispute evidence | `bafkreicxcfv4ki2ymcmlklpj2cvnllpcnq5wtdmb7rck3jtyexojxlfbt4` |

All four artifact byte strings matched their CIDs and their recursive Kubo pins were confirmed. [Byte-exact repository copies and an offline CID check](data/README.md) are available for reviewers; copying these objects into Git does not establish independent public IPFS retrieval. Historical recipient-balance queries were unavailable on the selected RPC; payout evidence instead includes successful receipts, decoded payment events, empty escrow and collateral-balance accounting.

The initial seed created all eight lots but exhausted the processing wallet's gas before the final two custody transfers. A separately approved rebalance and transfer-only recovery completed custody without recreating lots or stakes ([recovery journal](../deployments/amoy-seed-recovery.json)). This demonstrates why local gas rehearsals and initial actor funding are not guarantees of sufficient public-chain gas.

## Published CID references

The bytes were published to Kubo through the authenticated oracle's `/ipfs` route, preserving the CIDs already referenced by the local contracts. These references demonstrate content binding; the links below are retrieval candidates, **not a claim that the public gateway is currently available**.

| Object | Local chain reference | CID |
|---|---|---|
| L1 metadata | `LotCreated`, block **110** | `bafkreifhiysebg22cn5n45vpz4pecsfggkpbuciptqtpm6kxgig2ku35fm` |
| Recall #1 certificate | `RecallInitiated`, block **120** | `bafkreiggfrt676m3svplc3l35qjlvxbct6avbjkk6cw73cfnmnayzdebpi` |
| Recall #1 dispute evidence | `ChallengeSubmitted`, block **121** | `bafkreidyh46k6eywvzoan3dpqfavrixpjxtxqexlahtprqtqike4gbl4ma` |

Local `RecallEngine`: `0x809d550fca64d94Bd9F66E60752A544199cfAC3D`.

Actual local transaction hashes:

```text
Metadata:    0xcd15d39ca23282a45dad5365e703bf399f654324ecec21034b37870f5f55bbd7
Certificate: 0x9461c4caeb1ea8c13eb2c635f6bcba9211ef054473b4560eb5460badd313f317
Evidence:    0x6055b1538f5fce50a26825809e1972885fe3818234fbf65a9effc258e0b72400
```

These are **not public explorer transactions** and disappear if the development chain is reset. The separate-process signature check produced the fresh synthetic certificate CID `bafkreidydgbpefrvstywircwzz3vnlqreph7e6pzdtwx7yrsjo57pucd5m`, signed by local oracle `0x70997970C51812dc3A010C7d01b50e0d17dc79C8`.

Verify independent retrieval without the oracle/cache:

```bash
npm run verify:ipfs -- bafkreiggfrt676m3svplc3l35qjlvxbct6avbjkk6cw73cfnmnayzdebpi https://trustless-gateway.link/ipfs/
```

The verifier requests `format=raw` / `application/vnd.ipld.raw`, bounds the response and recomputes the raw SHA-256 CID. Only successful matching bytes count as verification. Record another direct-byte gateway if this one is unavailable. Keeping a Kubo volume does not guarantee availability when the node is stopped or unreachable.

## Gas results after the contract fixes

See [eager results](benchmark_results.md) and [Merkle results](merkle_results.md) for measurements, source hashes, commands and environment metadata.

For the measured 84-descendant workload:

- Eager initiation plus settlement: **7,460,323 gas**.
- Merkle initiation: **358,778 gas**.
- Merkle initiation plus every claim: **9,448,240 gas**.
- Including all explicit per-lot quarantine writes: **16,473,408 gas**.
- Final Merkle claim finalized the recall, emptied escrow and absorbed **4 wei** of rounding dust.

Merkle reduces the work concentrated in initiation but was **not cheaper in aggregate** for this workload. All descendants were effectively frozen before any membership proof. Ancestry checking makes normal operations depend on graph shape: measured frozen-transfer execution rose from **42,689** at depth 1 to **209,741 gas** at depth 20. These are not universal bounds or maximum supported graph sizes.

## Remaining report evidence

1. Independently retrieve certificate and evidence bytes through a reachable public gateway or hosted replica; verify exact CIDs and record successful URLs. Keep current failures explicit.
2. Retain the completed [Amoy browser verification](../deployments/amoy-verification.json) and project screenshots below. A stalled-RPC browser test showed a visible error after **15.2 seconds** and recovered the real eight-lot/two-recall data after requests resumed; no browser transaction was sent.
3. Keep local gas benchmark results separate from actual Amoy receipts. New transactions require additional test-POL gas; deployed contracts do not need redeployment for each new scenario.

## Verified Amoy UI

Fresh desktop (**1440×1100**) and phone (**390×844**) checks loaded chain 80002 with **8 lots and 2 finalized recalls**, no page errors and no phone page overflow. Captures contain only RecallMesh browser content. Reads use a 15-second RPC deadline and the configured network, avoiding a silent five-minute connection wait.

![Amoy upheld recall and actual payout rows](images/amoy-payout.png)

![Amoy overturned recall and actual refund row](images/amoy-refund.png)

## Trust and scope

The bearer token authenticates an operator, not a real laboratory. No physical sensor or accredited-lab integration was evaluated. A valid signature proves the configured signer authorized specific content; it does not establish that content's truth. Parent relationships and quantities are participant-supplied.

A single oracle and arbiter remain trusted. Snapshot-based Merkle payouts reflect holdings at plan construction, not necessarily at later submission. Large ancestry and holder sets can exceed transaction or RPC limits. Public storage availability depends on live providers. This prototype is unaudited and is not a basis for using real funds.

# RecallMesh — Selected Related Approaches

This note supports the report's related-work section. It compares selected mechanisms, not every feature of every system. It is **not** an exhaustive literature review or evidence that no earlier system combines provenance and liability.

## Mechanism comparison

| Source | What the cited source describes | Relationship to RecallMesh |
|---|---|---|
| Westerkamp, Victor and Küpper: token recipes [1] | Batch-token provenance and manufacturing transformations; applying a recipe consumes ingredient tokens and creates an output token. | RecallMesh records declared parent adjacency and adds collateral/recall settlement. It does **not** consume parent tokens or verify physical conversion quantities. |
| UMA Optimistic Oracle [2] | Bonded assertions, a challenge window and dispute resolution; bond incentives depend on the assertion being challenged and resolved. | RecallMesh uses a related bond/window pattern with its own contracts, one configured signer and one arbiter. It does **not** integrate UMA or its DVM. |
| ERC-3643 / T-REX [3] | Permissioned-token controls including partial/total freezes and forced transfers. | RecallMesh implements its own freeze checks in an ERC-1155 transfer hook. This is a conceptual comparison, not a claim of ERC-3643 interface compliance. |
| Anaka: vehicle recall management [4] | A proposed blockchain vehicle-tracking approach for recall management and fraud prevention; the deposited abstract mentions a mock EVM smart contract. | This is related application-domain work. The metadata/abstract alone does not support a detailed feature-absence or measured-effectiveness comparison. |

## What the prototype investigates

RecallMesh couples three decisions to a declared lot graph:

1. The root lot identifies the producer whose per-lot collateral is charged.
2. Reachable descendants determine which digital lots are frozen.
3. Recorded downstream holdings determine payout weights after an upheld recall.

The implementation and recorded experiments establish that this combination executes under the stated trust assumptions. They do not establish universal novelty, correct physical fault attribution, improved safety outcomes or superior insurance performance.

Oracle-triggered compensation is also related to parametric insurance. Weighting by recorded inventory does not remove oracle error, false lineage, unit-conversion problems or mismatch between token holdings and real losses. No empirical reduction in basis risk was measured.

## Report-use cautions

- Say **“the prototype combines”**, not “the first system to combine,” unless a separate literature review supports that claim.
- Distinguish conceptual inspiration from software integration or standards compliance.
- The losing-party bond rules of an optimistic oracle are not identical to supply-chain collateral slashing. UMA's DVM voter incentives are a separate mechanism.
- Cite original sources, not this table alone. The preprint in [4] is not presented as peer-reviewed evidence.

## References

1. Martin Westerkamp, Friedhelm Victor and Axel Küpper. **Blockchain-based Supply Chain Traceability: Token Recipes model Manufacturing Processes.** arXiv:1810.09843, 15 October 2018. [Metadata](https://arxiv.org/abs/1810.09843) · [paper](https://arxiv.org/html/1810.09843v1).
2. UMA documentation, undated. **Setting Custom Bond and Liveness Parameters**; **Optimistic Oracle v3 Quick Start**; **How does UMA work?** Accessed 3 December 2026. [Bonds and liveness](https://docs.uma.xyz/developers/setting-custom-bond-and-liveness-parameters) · [assertions](https://docs.uma.xyz/developers/optimistic-oracle-v3/quick-start) · [DVM](https://docs.uma.xyz/protocol-overview/how-does-umas-oracle-work).
3. Joachim Lebrun, Tony Malghem, Kevin Thizy, Luc Falempin and Adam Boudjemaa. **ERC-3643: T-REX — Token for Regulated EXchanges.** Created 9 July 2021. [Specification](https://eips.ethereum.org/EIPS/eip-3643).
4. Rukevwe Emmanuel Anaka. **Vehicle Supply Chain Recall Management and Fraud Prevention Using Blockchain.** Preprints.org, 7 February 2024, v1. DOI: [10.20944/preprints202402.0457.v1](https://doi.org/10.20944/preprints202402.0457.v1). [Publisher page](https://www.preprints.org/manuscript/202402.0457/v1) · [deposited metadata](https://api.crossref.org/works/10.20944/preprints202402.0457.v1). Bibliographic metadata and abstract were checked; the publisher's full-text page was access-limited.

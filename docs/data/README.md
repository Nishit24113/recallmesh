# Synthetic Amoy input snapshots

These are byte-exact copies of the certificate and dispute objects used in the recorded Amoy evaluation. They were read from the oracle's content store and their raw SHA-256 CIDs matched the [on-chain references recorded in the evaluation](../../deployments/amoy-evaluation.json).

They contain synthetic observations and statements, public addresses and timestamps—not keys or real laboratory findings. The JSON is deliberately minified **without a trailing newline**: reformatting it changes its CID.

| File | Bytes | Recorded CID |
|---|---:|---|
| [L1 certificate](certificate-l1.json) | 324 | `bafkreigfmrvxkxym5ewuovlnu7fwwgvqiulrlrfbd4ysbe6vxhj4sklakm` |
| [L1 evidence](evidence-l1.json) | 158 | `bafkreibbpxveeziq357k4xtih3syplip2c62sbslqhwohw52erc5eirrka` |
| [L7 certificate](certificate-l7.json) | 324 | `bafkreidjztp4ijspfvcfjx7pntixpzkrzbgaubi3cyg3gj7vyca7up7y7m` |
| [L7 evidence](evidence-l7.json) | 160 | `bafkreicxcfv4ki2ymcmlklpj2cvnllpcnq5wtdmb7rck3jtyexojxlfbt4` |

## Verify offline

From the repository root, with Node.js installed:

```bash
node <<'NODE'
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { rawCid } = require('./offchain/ipfs.js');
const { cases } = require('./deployments/amoy-evaluation.json');
assert.equal(cases.length, 2);
for (const item of cases) {
  for (const [kind, cid] of [['certificate', item.certificateCID], ['evidence', item.evidenceCID]]) {
    const file = `docs/data/${kind}-l${item.rootLotId}.json`;
    assert.equal(rawCid(fs.readFileSync(file)), cid);
    console.log(`${file}: CID matches`);
  }
}
NODE
```

Expected: four `CID matches` lines. This requires no wallet, oracle process, network access or provider token. It checks repository bytes against recorded content identifiers; compare the journals with the public transaction links when reviewing the chain binding.

**This is not independent IPFS retrieval.** Repository copies make the report inputs inspectable offline, but do not establish that a third-party gateway can currently fetch those objects. The [public availability limitation](../evaluation.md#status) remains. These snapshots also do not automatically supply metadata to the read-only UI.

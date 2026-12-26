# Check a snapshot integration

After installing this repository's development dependencies, run the consumer check with Node.js 24 from the source checkout. Supply a trusted Git repository with Project Trace configured and a milestone ID.

```sh
node scripts/check-snapshot-consumer.mjs /work/catalog MVP
```

The check reads a [snapshot](snapshot.md), compares it with the individual status, milestone, workflow and skill commands, matches an [event hint](events.md), then checks that the same cursor suppresses a repeated payload. It runs no test commands in the target repository, creates no approvals, and does not import evidence. Keep the target stable during this check. A concurrent edit, test or skill transition can require another attempt.

A successful comparison prints a compact JSON summary with `compatible: true`. That result concerns the consumer contract only. A valid diagnostic report can also be compatible. The summary may identify the checked-out revision and its progress, so keep it within the repository's authorized audience.

## Delivery states

Use the workflow stage for the next requested action. An implemented milestone can still need approval. A new commit invalidates local test evidence, even when it records only the user's delivery acceptance. The CLI recognizes that specific acceptance edit as stage `accepted` while still reporting the evidence for the old commit as stale. Keep the accepted revision and fresh verification status separate. A subsequent code edit leaves historical decisions intact and requires current evidence again.

The regression test exercises those states in a disposable Git checkout with fixture decisions and local tests. It never accepts a real milestone.

# Resolve, inspect status, and read resources

```ts
import { resolve, status, readResult } from "@astra-spec/sdk/node";
import { indexResolvedAnalysis, selectResult } from "@astra-spec/sdk";

const folder = "/path/to/analysis";
const analysis = await resolve(folder, { offline: true });
const index = indexResolvedAnalysis(analysis);
const selected = selectResult(index, "outputs.fit", "universes.baseline");
const report = await status(folder, { offline: true });
if (selected) {
  console.log(selected.command, selected.places, report.statuses[selected.id]);
  const bytes = await readResult(folder, selected.id, { offline: true });
}
```

## Resolved data

`resolve` returns the same JSON shape as Python's `astra.api.resolve`. Analyses
form a flat declaration graph with `""` as the root key. Declaration cycles
and aliases are retained, while canonical keys choose the shortest declaration
chain with alphabetical tie-breaking. Planned results are ordered after their
result dependencies.

Each working-tree output has one result, or one per root universe in which
its selected branch exists. The report also includes results at commits that
working-tree recipes or evidence need, with their dependencies. Runners choose
which results to build.

For example, the result `stage.fit#baseline` has the local record address
`fit#baseline`. With a JSON output in the `stage` folder, the bytes are at
`stage/results/baseline/fit.json` and the record is at
`stage/.astra/records/baseline/fit.json.json`. A second declaration pointing
to the same folder leads to the same result.

`Result.inputs` lists the effective inputs after resolving switches and pins.
`Output.inputs` and `Analysis.switches` preserve the authored references.
Evidence cites an output, optionally pinned to a universe.

For runners that stage historical files, `resolve(folder, { commits: ".cache/commits" })`
renders working-tree commands using files at
`.cache/commits/<commit>/<repository-relative path>`. Each command's paths are
relative to its recipe's folder. Without this option, a working-tree recipe
that needs a historical file has no rendered command. Committed results are
read-only.

## Status

`status` returns `StatusReport`. Each planned result is `unchanged`, `stale`, or
`missing`; its byte availability is independently `present` or `absent`.
For results, `present` means the recorded content is available, rather than
merely that some file exists at the result path.

The checker validates records, reads the analysis at each record's generation
commit, compares the declaration and directly selected decisions/switch steps,
checks input content, and propagates stale upstream results. Cosmetic label and
description changes do not stale a result. Records retain the recorded execution
environment and runner; the checker never executes recipes.

Missing or unfetched result bytes do not alone stale its record. Git LFS pointers
and git-annex SHA256 or SHA256E keys identify input content without a fetch.
For other git-annex keys, such as MD5E, the runner must fetch the input before
its content can be compared. A DVC sidecar is an ordinary file. An analysis
that declares the data file as an input needs that file at its tracked path.

`resolve` and `status` currently open separate reads. Their `head` fields identify
the Git commit, not uncommitted file contents; equal HEAD does not establish a
single working-tree snapshot.

## Resource reads

`readInput(folder, inputRef, options?)` and `readResult(folder, resultId, options?)`
return actual content bytes. They follow the model's owning repository/commit,
so historical paths are read from Git objects rather than accidentally from the
current working tree. A stand-in whose content is unavailable returns
`undefined`; pointer text is never returned as content.

Each result has one place at `placeIndex: 0`. Resource access
validates/resolves the analysis internally. It reads available content independently
of provenance state; use `status` when deciding whether that content is suitable
for publication or downstream work.

# Resolution and status

Use `resolve` to see which results the analysis describes, `status` to check
their provenance, and the resource functions to read available files.

## Resolved data

`resolve` returns a `ResolvedAnalysis` covering all universes. Its `analyses`
array is a flat graph of declarations. The root has key `""`. Aliases and cycles
are preserved. Each analysis has a canonical key derived from the shortest
chain of declarations, with ties broken alphabetically.

The `results` array lists each result after its dependencies. An output that
varies with a decision has a result in each root universe where the selected
branch exists. An independent output has a single result. Resolution also
includes results at commits needed by working-tree recipes or evidence, along
with their dependencies. A runner decides which results to build.

For example, select the fit from the `stage` sub-analysis in the root
`baseline` universe using the [report index](reports.md#lookups-and-selections).

```ts
import { resolve } from "@astra-spec/sdk/node";
import { indexResolvedAnalysis, selectResult } from "@astra-spec/sdk/reports";

const analysis = await resolve();
const index = indexResolvedAnalysis(analysis);
const fit = selectResult(index, "stage.outputs.fit", "universes.baseline");
if (fit) console.log(fit.id, fit.places[0], fit.command);
```

For a JSON output in the `stage` folder, the selected result has these identifiers
and paths.

| Field | Value |
| --- | --- |
| `id` | `stage.fit#baseline` |
| `places[0].address` | `fit#baseline` |
| `places[0].file_path` | `stage/results/baseline/fit.json` |
| `places[0].record_path` | `stage/.astra/records/baseline/fit.json.json` |

`Result.inputs` lists the effective inputs after resolving switches and pins.
Use the [authored dependencies](reports.md#authored-dependencies) to inspect
other branches.

### Files from other commits

If a recipe needs a historical file, `resolve` omits its command unless
the runner supplies a staging folder. For example,
`resolve(".", { commits: ".cache/commits" })` renders commands that expect files
at `.cache/commits/<commit>/<repository-relative path>`. The runner must put
the files there. Command paths are relative to the recipe's folder.
Results from a commit are read-only.

## Status

`status` returns a `StatusReport`. Look up `statuses` by result ID. Each entry
answers two separate questions.

| Field | What it tells you |
| --- | --- |
| `state` | Whether the provenance record is `unchanged`, `stale` or `missing` |
| `bytes.state` | Whether content matching the record is `present` or `absent`, when checked |

A result can be unchanged even if its file is absent. The checker omits
`bytes` for a result at a commit that no recipe reads. The report also includes
`inputs` keyed by input reference and an `evidence` array with the insight
reference and evidence index of each entry.

```ts
import { status } from "@astra-spec/sdk/node";

const report = await status();
for (const [id, result] of Object.entries(report.statuses)) {
  console.log(id, result.state, result.bytes?.state, result.why);
}
```

The checker validates records against the analysis at each generation commit.
It compares the declaration, selected options, switch cases and input content,
and propagates stale dependencies. Changes to labels and descriptions alone
leave results unchanged. `why` lists diagnostics and `stale_inputs` identifies
affected inputs.

Git LFS pointers and git-annex SHA256 or SHA256E keys identify input content
without a fetch. For other git-annex keys such as MD5E, fetch the input before
comparing its content. A DVC sidecar is an ordinary file. The data file must
be available at its tracked path if the analysis declares it as an input.

`resolve` and `status` read the working tree separately. Even if both reports
give the same `head` commit, uncommitted files may have changed between calls.

## Resource reads

`readInput(path, inputRef)` takes an element reference such as `inputs.catalog`.
`readResult(path, resultId)` takes a result ID such as `stage.fit#baseline`.
Each returns a `Uint8Array` from the appropriate working tree or Git commit.
An unknown reference, missing file, unavailable stand-in or absent place
returns `undefined`. Each result has one place at index `0`.

Resource reads return available content even when the record is stale or
missing. Check [status](#status) before publishing a result.

### Batch reads

Both batch functions resolve once and skip unavailable content. They visit
results in report order and accept a [filter](api.md#options).

- `readResults` buffers one file at a time. Each `ResultContent` holds
  `result`, `placeIndex` and `bytes`.
- `resultResources` yields a `ResultResource` with `result`, `placeIndex`,
  `read()` for the whole file and `chunks()` for a stream of byte arrays.

This example counts the bytes of each fit without holding the entire file
in memory.

```ts
import { resultResources } from "@astra-spec/sdk/node";

for await (const resource of resultResources(".", {
  filter: result => result.output === "stage.outputs.fit",
})) {
  let size = 0;
  for await (const chunk of resource.chunks()) size += chunk.byteLength;
  console.log(resource.result.id, size);
}
```

Enumeration can read a small prefix to identify stand-ins. Handles remain
usable after enumeration. A later read sees working-tree changes and fails
if the content is no longer available. Stopping a Node stream early closes
the file or Git process. Chunk sizes can vary.

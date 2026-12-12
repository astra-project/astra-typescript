# Report contract

`@astra-spec/sdk/reports` provides types, decoders and lookups for the JSON
reports shared by the TypeScript SDK, the Python SDK and the ASTRA CLI.
These functions work without Git or access to the original analysis.

## Decode a report

Pass a parsed JSON object to the decoder for the corresponding report.

| CLI output | Decoder | Type guard |
| --- | --- | --- |
| `astra validate astra.yaml --json` | `parseValidationReport` | `isValidationReport` |
| `astra info --json` | `parseResolvedAnalysis` | `isResolvedAnalysis` |
| `astra status --json` | `parseStatusReport` | `isStatusReport` |

With no file argument, `astra validate --json` returns an array. Decode each
entry separately.

The decoders check JSON values, required collections and the report version.
They return the original object or throw [`ReportValidationError`](#exports).
The type guards perform the same checks and return a boolean. Neither operation
checks reference integrity or repeats [analysis validation](validation.md).

For example, save the output of `astra info --json` as `analysis.json` and
read it in Node.js.

```ts
import { readFile } from "node:fs/promises";
import { parseResolvedAnalysis } from "@astra-spec/sdk/reports";

const text = await readFile("analysis.json", "utf8");
const report = parseResolvedAnalysis(JSON.parse(text));
console.log(report.results);
```

## Lookups and selections

Index a resolved analysis for repeated lookups. The index keeps references to
the original objects. Treat the report and index as read-only after indexing.

```ts
import {
  indexResolvedAnalysis,
  getResultOwner,
  walkResultDependencies,
  type ResolvedAnalysis,
} from "@astra-spec/sdk/reports";

function inspect(report: ResolvedAnalysis, resultId: string) {
  const index = indexResolvedAnalysis(report);
  const result = index.resultById.get(resultId);
  if (!result) return;

  console.log(getResultOwner(index, result.id)?.key, result.places);
  for (const upstream of walkResultDependencies(index, result.id)) {
    console.log(upstream.id);
  }
}
```

In the [sub-analysis example](resolution.md#resolved-data),
`getResultOwner(index, "stage.fit#baseline")` returns the root analysis because
it defines the universe. The files are in `stage`, where the output is declared.
Use `result.places[0]` for their paths.

`ResolvedAnalysisIndex` provides four read-only maps.

| Map | Lookup |
| --- | --- |
| `analysisByKey` | Analysis key to analysis, including root key `""` |
| `elementByRef` | Element ref to an `IndexedElement` with `collection`, declaring `analysis`, and typed `element` |
| `resultById` | Result ID to result |
| `resultsByOutput` | Output ref to all its planned results, in report order |

Use the `collection` field of an `IndexedElement` to narrow its type. The
`ElementCollection` values are `inputs`, `outputs`, `switches`, `decisions`,
`prior_insights`, `findings` and `universes`.

| Helper | Behavior |
| --- | --- |
| `getDeclaredAnalysis(index, analysisKey, declarationId)` | Follow one local declaration, including an alias back to the root |
| `walkAnalyses(index, startKey = "")` | Walk declarations depth first, visiting each analysis once |
| `getResultOwner(index, resultId)` | Find the universe’s analysis for a varying result, or the output’s analysis for a single result |
| `getResult(index, outputRef, universeRef?)` | Look up the exact output and universe. Omit the universe for a result built once |
| `selectResult(index, outputRef, universeRef)` | For a known universe, select the exact result or fall back to that output's result built once |
| `getSelectedOption(index, universeRef, decisionRef)` | Find the selected option or return `undefined` |
| `walkResultDependencies(index, resultId)` | Depth-first walk of upstream results in input order, excluding the starting result and yielding each dependency once |
| `traceResultProvenance(index, resultId)` | Decisions with selected options and terminal inputs, retaining effective universes and every dependency route |
| `getEvidenceBindings(index, insightRef, evidenceIndex, universeRef?)` | Artifact evaluations, optionally filtered by evaluation universe while preserving explicit pins |
| `getEvidence(index, insightRef, evidenceIndex)` | Find an item by its insight ref and zero-based evidence index |
| `getEvidenceOutput(index, insightRef, evidenceIndex)` | Follow the item's authored address through its owner's declarations to a concrete output, even when it has no planned result |
| `getCitedResults(index, insightRef, evidenceIndex)` | Return the item's cited results in citation order, including results from different universes |

### Traversal and evidence

Analysis traversal retains the original `declares` maps, including repeated
aliases. Dependency traversal follows explicit result IDs through pins and
terminates on cycles. It uses depth-first input order. The report's `results`
array retains its dependency-first order.

There is no implicit universe choice or inferred default option. A missing
result does not establish that an output is inactive. `getCitedResults` returns
all effective citations. `getEvidenceBindings` selects bindings by evaluation universe.
Explicitly pinned evidence and universe-independent bindings remain applicable
regardless of the requested universe. It returns `undefined` for older reports
without bindings or for DOI evidence. An empty array means no evaluation matched.

Each binding has an optional `universe` (evaluation context), `output` (canonical
concrete target), `target_universe` (effective context after pins), and `result`
(planned result ID). Earlier v1 reports can contain a binding without an output for an unresolved switch case.
A target without a result is still useful for navigation. `cites` is the ordered
unique list of result IDs from the bindings.

`getEvidenceOutput` follows local output names and declaration chains in the
insight's declaring analysis, including aliases back to the root. A `#universe` pin leaves
the output identity unchanged. It does not
select switch cases. Use bindings for those. Unknown or malformed addresses
return `undefined`.

### Provenance

`traceResultProvenance` returns a `ResultProvenance` with `decisions` and `inputs`
arrays. It includes the selected result’s decisions, then follows effective
result inputs in depth-first order. Each decision occurrence includes its result,
decision, effective universe and selected option (when present). Each terminal
input occurrence includes its result and input. Both retain `route`, the ordered
`{ result, source }` edges from the selected result. Shared dependencies occur once per route.
Two pins never collapse into one decision. Cycles terminate by excluding results
already on the current route. Consumers can group occurrences for display after
tracing, without losing route or universe information.

Selected switch chains also contribute their decisions, following authored input
pins and then case pins. These occurrences belong to the consuming result, and
their route includes the effective input edge on which the switch was evaluated.
Older reports without authored references retain output-decision tracing.

### Authored dependencies

The SDK emits `Output.inputs` and `Analysis.switches`, including branches that
produce no results. Older reports may omit these fields. An `AuthoredReference` contains `entry` (the
address as written), `target` (canonical input/output/switch ref), and optional
`universe` (the resolved pin). A `Switch` contains its canonical `ref`, `decision`
ref and all `cases`, keyed by option ID. Switch refs use the `switches` collection
and are indexed by `elementByRef`. Switches are never concrete outputs or results.
Use these edges for authored graphs and `Result.inputs` for effective execution
provenance. A dependency's presence in the authored graph does not imply a result
is planned or active in any particular universe.

### Index errors

These helpers expect a semantically valid resolved report. Unknown lookups
return `undefined` or an empty collection. Traversals skip dangling references.
Indexing rejects duplicate analysis keys, element refs, and result IDs with
`ReportIndexError`. Its `code` is `DUPLICATE_ANALYSIS_KEY`,
`DUPLICATE_ELEMENT_REF`, or `DUPLICATE_RESULT_ID`, and `key` identifies the
duplicate. `ReportIndexErrorCode` describes these codes.

## JSON conventions

- Field names use `snake_case`.
- Omit absent optional fields. Explicit `null` and `undefined` are invalid for these fields.
- Required arrays and maps remain present when empty.
- Unknown fields are retained for additive compatibility. Their values must be
  JSON data. `null` is allowed in unknown fields.
- Numbers must be finite. Integers outside JavaScript’s safe integer range may lose precision.
- Decoders reject cyclic objects and non-JSON values.
- Types expose readonly fields, arrays, and maps. Decoding does not freeze or
  clone objects.

The version constants exported here identify the report format.

| Constant | Value |
| --- | --- |
| `RESOLVED_ANALYSIS_SCHEMA_VERSION` | `astra-tools.resolved-analysis.v1` |
| `VALIDATION_REPORT_SCHEMA_VERSION` | `astra-tools.validation-report.v1` |
| `STATUS_REPORT_SCHEMA_VERSION` | `astra-tools.status-report.v1` |

These versions are independent of the SDK version and the analysis’s `spec_version`.

## Exports

The generated model names match the Python SDK.

| Group | Types |
| --- | --- |
| Reports | `ResolvedAnalysis`, `ValidationReport`, `StatusReport`, `Report` (their union) |
| Analysis and results | `Analysis`, `Commit`, `Input`, `Output`, `Decision`, `Option`, `Universe`, `Switch`, `AuthoredReference`, `Result`, `Source`, `Place`, `Resources` |
| Claims and evidence | `Insight`, `Evidence`, `EvidenceBinding`, `TextQuoteSelector`, `FragmentSelector` |
| Diagnostics and status | `Diagnostic`, `Location`, `Status`, `Bytes`, `EvidenceStatus` |
| Provenance | `ProvenanceRecord`, `Generation`, `RecordedInput`, `Environment`, `Runner` |

`ReportValidationError` has a `report` kind and an `issues` array. Each
`ReportValidationIssue` has `code`, `path`, and `message`. Paths are JSON
Pointers, with `""` for the root. Codes are `INVALID_JSON`,
`UNSUPPORTED_SCHEMA_VERSION`, or `SCHEMA_<KEYWORD>` for a JSON Schema failure,
such as `SCHEMA_REQUIRED` or `SCHEMA_TYPE`. Missing-field paths include the
missing property. Messages are descriptive. Use the code and path in programs.
`ReportValidationIssueCode` describes these codes.

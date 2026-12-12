# TypeScript API

## Node workflows

Import these functions from `@astra-spec/sdk/node`. They require Node.js 20 or later
and Git. The `path` argument accepts any folder in the working tree. Functions
with an optional path default to the current directory.

| Function | Return type |
| --- | --- |
| `validate(path?, options?)` | `Promise<ValidationReport>` |
| `resolve(path?, options?)` | `Promise<ResolvedAnalysis>` |
| `status(path?, options?)` | `Promise<StatusReport>` |
| `readInput(path, inputRef, options?)` | `Promise<Uint8Array \| undefined>` |
| `readResult(path, resultId, options?)` | `Promise<Uint8Array \| undefined>` |
| `readResults(path?, options?)` | `AsyncGenerator<ResultContent>` |
| `resultResources(path?, options?)` | `AsyncGenerator<ResultResource>` |

### Options

Every Node function accepts `NodeSourceOptions`. Pass any additional options in
the same object.

| Option | Applies to | Meaning |
| --- | --- | --- |
| `offline?: boolean` | All | Disable remote fetches, including lazy Git object fetches. Defaults to `false`. |
| `cacheDir?: string` | All | Absolute path to the Git cache. Overrides `ASTRA_CACHE_DIR` and the platform default. |
| `commits?: string` | `resolve` | Folder where a runner stages [files from other commits](resolution.md#resolved-data). Must be a relative path below the repository root. An empty, absolute or out-of-bounds staging path raises `RangeError`. |
| `placeIndex?: number` | `readResult` | Zero-based place index. Defaults to `0`. Values other than non-negative safe integers raise `RangeError`. |
| `filter?: (result: Result) => boolean` | `readResults`, `resultResources` | Select results before looking up file content. |

See [resource reads](resolution.md#resource-reads) for file availability, streaming and the
difference between `ResultContent` and `ResultResource`.

## Host-neutral workflows

Import the following functions from `@astra-spec/sdk/resolver` or `@astra-spec/sdk`.
They take an [`AnalysisSource`](project-readers.md) instead of a folder.
The source provider controls Git access and caching.

The function names and return types match the [Node workflows](#node-workflows).
Replace the first argument with `source`. The remaining arguments are as follows.

| Function | Arguments after `source` |
| --- | --- |
| `validate`, `status` | None |
| `resolve` | Optional `ResolveOptions` with `commits` |
| `readInput` | `inputRef` |
| `readResult` | `resultId`, then an optional numeric `placeIndex` |
| `readResults`, `resultResources` | Optional `ResultReadOptions` with `filter` |

## Errors

| Error | Meaning |
| --- | --- |
| `InvalidAnalysisError` | Resolution, status or a file read failed validation. Inspect `report` for [diagnostics](validation.md#diagnostics). |
| `NoAnalysisError` | The path is not a folder, or the folder is outside Git and lacks a regular `astra.yaml`. |
| `GitError` | Git could not start or complete a required operation. |
| `CacheError` | The cache configuration or storage is unusable. |
| `ReportValidationError` | The [report decoder](reports.md#decode-a-report) found invalid data. Inspect `issues` for JSON Pointer locations. |
| `ReportIndexError` | Duplicate analysis keys, element references or result IDs would make an [index](reports.md#lookups-and-selections) ambiguous. |

The root package exports all six error classes. The Node entry point exports
the first four and the reports entry point exports the last two.

## Migrating from SDK 0.1

SDK 0.2 reads the ASTRA 0.1 format. Replace `createNodeProjectReader` and
`ProjectReader` with a Node path or an `AnalysisSource`. Replace
`validateAnalysis` and `resolveAnalysis` with `validate` and `resolve`.
The [report types and decoders](reports.md) replace the old authored types,
recursive bundle decoder and artifact bindings. Select a universe with
`selectResult` after resolution. The root analysis key is `""`, and an
evidence item is identified by its insight reference and zero-based index.

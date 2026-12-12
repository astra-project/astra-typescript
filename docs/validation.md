# Validation

`validate` checks the root `astra.yaml` and the analyses it declares,
including sub-analyses and analyses at a commit. It checks YAML 1.2 core
syntax, JSON-compatible values, schema constraints, references and semantic
rules. An explicit `null` is checked as written.

## Validation report

`validate` returns a `ValidationReport` even when an analysis breaks a rule.

| Field | Meaning |
| --- | --- |
| `root` | Repository-relative path to the root analysis document |
| `valid` | `true` when no diagnostic has level `error` |
| `diagnostics` | Errors, warnings and notes with their source locations |
| `unchecked` | Validator rule codes the SDK did not check |
| `schema_version` | [Report format version](reports.md#json-conventions) |

## Diagnostics

A broken `MUST` produces an error. A broken `SHOULD` produces a warning and
leaves the analysis valid if there are no errors. In code, use the diagnostic
`code` and `level`. Message wording can differ across SDKs.

```ts
import { validate } from "@astra-spec/sdk/node";

const report = await validate();
for (const { code, level, location } of report.diagnostics) {
  console.log(level, code, location.file, location.pointer);
}
```

A location gives a repository-relative file and JSON Pointer. It can also give
a line, column, commit and remote URL. The `related` array lists other locations
involved in the same diagnostic.

| Situation | Outcome |
| --- | --- |
| Repository root lacks a regular `astra.yaml` | `MISSING_TOP_ANALYSIS` |
| Folder with `astra.yaml` is outside a Git working tree | `NOT_IN_REPOSITORY` |
| Analysis declares an unsupported specification version | `UNSUPPORTED_SPEC_VERSION` |
| Path is not a folder, or a folder outside Git lacks `astra.yaml` | Throws [`NoAnalysisError`](api.md#errors) |

## Validation during other operations

`resolve`, `status` and [resource reads](resolution.md#resource-reads) validate
internally. If the analysis is invalid, catch `InvalidAnalysisError` to read
the report without a separate call to `validate`.

```ts
import { resolve, InvalidAnalysisError } from "@astra-spec/sdk/node";

try {
  const analysis = await resolve();
  console.log(analysis.results);
} catch (error) {
  if (!(error instanceof InvalidAnalysisError)) throw error;
  console.error(error.report.diagnostics);
}
```

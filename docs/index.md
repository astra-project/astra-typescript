# TypeScript SDK

`@astra-spec/sdk` reads ASTRA 0.1 analyses. It returns the same JSON report
formats as the Python SDK and CLI. It runs no recipes and needs no Python installation.

| Function | What the report tells you |
| --- | --- |
| [`validate`](validation.md) | [`ValidationReport`](validation.md#validation-report) lists errors and warnings in the analysis. |
| [`resolve`](resolution.md#resolved-data) | [`ResolvedAnalysis`](resolution.md#resolved-data) shows results, dependencies and commands across universes. |
| [`status`](resolution.md#status) | [`StatusReport`](resolution.md#status) shows which files are available and whether their provenance records are current. |

## Package entry points

- [`@astra-spec/sdk/node`](api.md#node-workflows) opens a Git repository by path. It can also [read input and result files](resolution.md#resource-reads).
- [`@astra-spec/sdk/reports`](reports.md) decodes JSON reports and looks up results, decisions and evidence without repository access.
- [`@astra-spec/sdk/resolver`](api.md#host-neutral-workflows) accepts an [analysis source](project-readers.md) supplied by your application.
- `@astra-spec/sdk` combines the report and resolver exports and includes `ASTRA_SPEC_VERSION`, the supported value for `spec_version` in `astra.yaml`.

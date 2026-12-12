# ASTRA TypeScript SDK

`@astra-spec/sdk` validates [ASTRA 0.1](https://astra-spec.org/) analyses,
resolves results across universes and checks provenance records. It uses Git
directly and requires no Python installation.

## Use the SDK

For a local analysis, use Node.js 20 or later and Git.

```bash
npm install --save-exact @astra-spec/sdk@0.2.0-rc3
```

Save this as `check.mjs` and run `node check.mjs` in the analysis repository.

```js
import { validate } from "@astra-spec/sdk/node";

const report = await validate();
for (const diagnostic of report.diagnostics) {
  console.log(diagnostic.code, diagnostic.message);
}
console.log(report.valid ? "Valid analysis" : "Invalid analysis");
```

The [SDK reference](docs/index.md) covers the [Node API](docs/api.md),
[validation](docs/validation.md), [resolution and status](docs/resolution.md),
[report decoders and selectors](docs/reports.md) and
[custom repository sources](docs/project-readers.md).

## Development and conformance

```bash
git clone --recurse-submodules https://github.com/astra-project/astra-typescript.git
cd astra-typescript
npm ci
npm run reports:check
npm run spec:check
npm run typecheck
npm test
npm run test:reports:package
npm pack
```

For an existing checkout, initialize both pinned sources with
`git submodule update --init`. The npm package ships the generated
schema data and excludes both upstream repositories.

The SDK generates its report types and JSON Schema from `upstream/astra-tools`
and its ASTRA schemas and rules from `upstream/astra-spec`. To change a pin,
check out the intended commit in that submodule and run `npm run reports:generate`
or `npm run spec:generate`, respectively. Commit the updated submodule pointer
and generated files together. Both generators work offline with initialized
submodules.

Normal tests run without Python. The full spec analysis suite, document fixtures,
portable report goldens, Git/source tests, and status transitions run in Node.
The separate conformance check uses the Python dependencies pinned in
`upstream/astra-tools/uv.lock`.

```bash
uv sync --frozen --project upstream/astra-tools
ASTRA_PYTHON="$PWD/upstream/astra-tools/.venv/bin/python" npm run test:conformance
```

It compares validation diagnostics and resolved/status data against Python on the
same temporary repositories. Human diagnostic wording and diagnostic ordering
are normalized. Semantically ordered arrays and report contents are retained.
It also reuses the pinned Python resolution, switch, and status scenarios,
comparing their public reports with the built TypeScript SDK. Those scenarios
read fixtures from the pinned spec submodule rather than a downloaded archive.

To test the package in another project, install the tarball produced by `npm pack`.

BSD-3-Clause. See [LICENSE](LICENSE).

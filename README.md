# <picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/astra-project/astra-spec/main/docs/assets/brand/astra-compact-dark.svg"><img src="https://raw.githubusercontent.com/astra-project/astra-spec/main/docs/assets/brand/astra-compact.svg" width="28" height="28" alt=""></picture> ASTRA TypeScript SDK

[![CI](https://github.com/astra-project/astra-typescript/actions/workflows/ci.yml/badge.svg)](https://github.com/astra-project/astra-typescript/actions/workflows/ci.yml)
[![Node.js 20+](https://img.shields.io/badge/Node.js-20+-417E38.svg)](https://nodejs.org/en/download)
[![License](https://img.shields.io/badge/license-BSD--3--Clause-blue.svg)](https://github.com/astra-project/astra-typescript/blob/main/LICENSE)

**Which results should your app display for each analysis choice?** Use `@astra-spec/sdk` to read an [ASTRA](https://github.com/astra-project/astra-spec) analysis, locate results and check their provenance in Node.js without installing Python.

[ASTRA 0.1 guide](https://github.com/astra-project/astra-spec/blob/main/docs/getting-started.md) · [TypeScript API](https://github.com/astra-project/astra-typescript/blob/main/docs/api.md) · [Report reference](https://github.com/astra-project/astra-typescript/blob/main/docs/reports.md)

## Quick start

Use Node.js 20+, npm, Git and curl. In a new, empty directory, install the SDK and download the [Iris analysis](https://github.com/astra-project/astra-spec/blob/main/examples/iris/astra.yaml).

```bash
git init
npm install --save-exact @astra-spec/sdk@0.2.0-rc3
curl -fsSLo astra.yaml https://raw.githubusercontent.com/astra-project/astra-spec/v0.1.0rc3/examples/iris/astra.yaml
```

## Locate the accuracy files

The Iris analysis compares a random forest with a support vector machine. Each set of choices is called a **universe**. Save this as `inspect.mjs` next to `astra.yaml` to see where each universe would store its accuracy score.

```js
import { resolve } from "@astra-spec/sdk/node";

const { results } = await resolve();
for (const result of results) {
  if (result.id.startsWith("accuracy#")) {
    console.log(result.id, result.places[0].file_path);
  }
}
```

Run `node inspect.mjs`. The SDK validates the analysis and prints both paths without running the training commands.

```text
accuracy#baseline results/baseline/accuracy.json
accuracy#svm_focused results/svm_focused/accuracy.json
```

In an analysis with recorded results, use `status()` from the same module to check which results need updating.

## Next steps

- [Show validation errors](https://github.com/astra-project/astra-typescript/blob/main/docs/validation.md) with their locations in `astra.yaml`.
- [Read result files](https://github.com/astra-project/astra-typescript/blob/main/docs/resolution.md#resource-reads) or [decode reports](https://github.com/astra-project/astra-typescript/blob/main/docs/reports.md) from the Python SDK and CLI.
- [Supply a repository reader](https://github.com/astra-project/astra-typescript/blob/main/docs/project-readers.md) to use the SDK in a browser.

If you find the SDK useful, [star astra-spec](https://github.com/astra-project/astra-spec) to help other researchers find ASTRA.

/** Reports write each object's keys in the order astra-tools' data model gives its fields. */
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolve, status, validate } from "../src/node.js";
import { digestBytes } from "../src/sources/standins.js";
import { misordered } from "./report-order.js";

// Every mapping is written in the reverse of the data model's field order, so a value
// copied from the document in its author's order shows up as misordered.
const DOCUMENT = `switches:
  pick:
    cases:
      svm: scores
      rf: scores
    decision: model
universes:
  u1:
    tags: [main]
    description: The forest universe.
    label: Forest
    decisions:
      model: rf
findings:
  rf_accuracy:
    evidence:
      - location:
          conforms_to: "http://tools.ietf.org/rfc/rfc7111"
          value: "row=5-7"
        artifact: scores
      - quote: {suffix: " on test", prefix: "acc ", exact: "0.93"}
        artifact: "result#u1"
    tags: [accuracy]
    scope: Tabular data.
    description: Measured on held-out data.
    claim: The forest reaches 0.93 accuracy.
    label: Forest accuracy
prior_insights:
  forests_resist_noise:
    evidence:
      - location: {value: "page=6"}
        quote:
          suffix: " at 20% label noise."
          prefix: "In every experiment, "
          exact: "the forest lost less than one point of accuracy"
        version: 2
        doi: 10.5555/12345678
    tags: [noise]
    description: A prior result.
    claim: Random forests stay accurate as label noise grows.
    label: Forests resist noise
outputs:
  summary:
    recipe: {command: "python summary.py '{inputs.pick}' '{output}'"}
    inputs: [pick]
    format: txt
    type: table
  scores:
    recipe:
      resources: {cpus: 1.5}
      command: python make.py '{output}'
    format: csv
    type: table
  result:
    recipe:
      resources: {gpus: 1, disk: 10Gi, time_limit: 1h, memory: 4Gi, cpus: 2}
      command: python make.py '{inputs.raw}' '{output}'
    inputs: [raw]
    decisions: [model]
    tags: [metric]
    description: Held-out accuracy.
    label: Accuracy
    format: json
    type: metric
decisions:
  model:
    tags: [method]
    rationale: Two common baselines.
    label: Model
    options:
      knn:
        excluded: Too slow on this catalogue.
      svm:
        tags: [kernel]
        description: A support vector machine.
        label: SVM
      rf:
        insights: [forests_resist_noise]
        description: A random forest.
        label: Forest
inputs:
  raw:
    tags: [catalogue]
    description: The raw catalogue.
    label: Raw
    path: data.txt
tags: [example]
description: Every mapping written in the reverse of the data model's field order.
label: Field order
spec_version: "0.1.0"
`;

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "astra-field-order-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
const git = (...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Field order tests",
      "-c",
      "user.email=order@astra.invalid",
      "-c",
      "commit.gpgsign=false",
      "-C",
      root,
      ...args,
    ],
    { encoding: "utf8" },
  ).trim();
const encode = (text: string) => new TextEncoder().encode(text);

describe("report field order", () => {
  it("detects a misordered object", () => {
    const { schema_version, ...rest } = {
      schema_version: "astra-tools.validation-report.v1",
      valid: true,
      diagnostics: [],
      unchecked: [],
    } as const;
    expect(misordered({ schema_version, ...rest })).toEqual([
      "/ (ValidationReport): [schema_version, valid, diagnostics, unchecked], where the model has [valid, diagnostics, unchecked, schema_version]",
    ]);
  });

  it("writes every report in the model's field order, whatever order the files use", async () => {
    git("init", "--quiet");
    await writeFile(join(root, "astra.yaml"), DOCUMENT);
    await writeFile(join(root, "data.txt"), "a,b\n1,2\n");
    git("add", "--all");
    git("commit", "--quiet", "--message", "files");
    const commit = git("rev-parse", "HEAD");
    const analysis = await resolve(root);
    const bytes = new Map(
      analysis.results.map((r) => [r.id, encode(`${r.places[0]!.address}\n`)]),
    );
    for (const result of analysis.results) {
      const read = await Promise.all(
        result.inputs.map(async (source) => ({
          entry: source.entry,
          ...(await digestBytes(
            source.input !== undefined
              ? encode("a,b\n1,2\n")
              : bytes.get(source.result!)!,
          )),
        })),
      );
      const made = await digestBytes(bytes.get(result.id)!);
      for (const place of result.places) {
        await mkdir(dirname(join(root, place.file_path)), { recursive: true });
        await writeFile(join(root, place.file_path), bytes.get(result.id)!);
        await mkdir(dirname(join(root, place.record_path)), {
          recursive: true,
        });
        // The record's keys, too, in the reverse of the model's order.
        await writeFile(
          join(root, place.record_path),
          JSON.stringify({
            spec_version: "0.1.0",
            generated_by: {
              finished: "2026-10-26T14:00:02.000Z",
              started: "2026-10-26T14:00:00.000Z",
              inputs: read.map((r) => ({
                size: r.size,
                content_hash: r.content_hash,
                entry: r.entry,
              })),
              runner: { version: "1.0.0", id: "example-runner" },
              environment: { iri: "urn:example:env:1" },
              commit,
            },
            size: made.size,
            content_hash: made.content_hash,
            address: place.address,
          }),
        );
      }
    }
    const checked = await status(root);
    expect(
      Object.values(checked.statuses).map((s) => [
        s.state,
        s.record !== undefined,
      ]),
    ).toEqual(analysis.results.map(() => ["unchanged", true]));
    const reports = [await validate(root), await resolve(root), checked];
    expect(reports.flatMap((report) => misordered(report))).toEqual([]);
  });
});

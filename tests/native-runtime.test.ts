/** End-to-end native status and resource reads, with real Git records and no recipe execution. */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  readInput,
  readResult,
  readResults,
  resultResources,
  validate,
  NodeSourceProvider,
  resolve,
  status,
} from "../src/node.js";
import { resultResources as resourcesFromSource } from "../src/resolver.js";
import { digestBytes } from "../src/sources/standins.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "astra-native-runtime-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
function git(...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-c",
      "user.name=Runtime tests",
      "-c",
      "user.email=runtime@astra.invalid",
      "-c",
      "commit.gpgsign=false",
      "-C",
      root,
      ...args,
    ],
    { encoding: "utf8" },
  ).trim();
}
const encode = (text: string) => new TextEncoder().encode(text);
const text = (bytes: Uint8Array | undefined) =>
  bytes && new TextDecoder().decode(bytes);
const INPUT = "input\n",
  RESULT = "result\n";
const DOCUMENT = `spec_version: "0.1.0"
inputs:
  raw: {path: data.txt}
outputs:
  result:
    type: data
    format: txt
    inputs: [raw]
    recipe: {command: "cat {inputs.raw} > {output}"}
`;
async function setup(objectFormat?: "sha1" | "sha256"): Promise<string> {
  git(
    "init",
    "--quiet",
    ...(objectFormat ? [`--object-format=${objectFormat}`] : []),
  );
  await writeFile(join(root, "astra.yaml"), DOCUMENT);
  await writeFile(join(root, "data.txt"), INPUT);
  git("add", "--all");
  git("commit", "--quiet", "--message", "source");
  return git("rev-parse", "HEAD");
}
async function record(commit: string): Promise<void> {
  const digest = await digestBytes(encode(RESULT));
  const input = await digestBytes(encode(INPUT));
  const file = join(root, ".astra/records/result.txt.json");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(
    file,
    JSON.stringify({
      address: "result",
      ...digest,
      spec_version: "0.1.0",
      generated_by: {
        commit,
        environment: { iri: "urn:example:test" },
        runner: { id: "native-test", version: "1" },
        inputs: [{ entry: "raw", ...input }],
      },
    }),
  );
  await mkdir(join(root, "results"), { recursive: true });
  await writeFile(join(root, "results/result.txt"), RESULT);
}

describe("native status and resources", () => {
  it("streams one resolved plan while skipping missing resources", async () => {
    await setup();
    await writeFile(
      join(root, "astra.yaml"),
      DOCUMENT +
        `
  second:
    type: data
    format: txt
    recipe: {command: 'second > {output}'}
  unavailable:
    type: data
    format: txt
    recipe: {command: 'unavailable > {output}'}
`,
    );
    await mkdir(join(root, "results"));
    await writeFile(join(root, "results/result.txt"), RESULT);
    await writeFile(join(root, "results/second.txt"), "second bytes\n");
    const stream = readResults(root);
    const first = await stream.next();
    expect(first.value?.result.id).toBe("result");
    expect(text(first.value?.bytes)).toBe(RESULT);
    // A streaming consumer can await between resources. The next item must
    // use the already resolved definitions, rather than reopen the analysis.
    await writeFile(join(root, "astra.yaml"), "spec_version: invalid\n");
    const second = await stream.next();
    expect(second.value?.result.id).toBe("second");
    expect(text(second.value?.bytes)).toBe("second bytes\n");
    expect((await stream.next()).done).toBe(true);
  });

  it("streams an aliased result once from its declaring analysis", async () => {
    git("init", "--quiet");
    await mkdir(join(root, "stage"));
    await writeFile(
      join(root, "stage/astra.yaml"),
      `spec_version: "0.1.0"
label: Shared stage
decisions:
  method: {options: {a: {}}}
  other: {options: {a: {}}}
outputs:
  fit:
    type: metric
    format: json
    decisions: [method, other]
    recipe: {command: 'fit {decisions.method} {decisions.other} > {output}'}
`,
    );
    await writeFile(
      join(root, "astra.yaml"),
      `spec_version: "0.1.0"
analyses:
  stage: {path: stage}
  alias: {path: stage}
outputs:
  comparison:
    type: report
    format: txt
    inputs: [stage.fit, alias.fit]
    recipe: {command: 'cat {inputs} > {output}'}
universes:
  baseline:
    decisions: {stage.method: a, alias.other: a}
`,
    );
    git("add", "--all");
    git("commit", "--quiet", "--message", "aliases");
    const report = await resolve(root);
    const output = report.analyses.find(
      (item) => item.label === "Shared stage",
    )!.outputs[0]!;
    const result = report.results.find((item) => item.output === output.ref)!;
    expect(result.id).toBe("alias.fit#baseline");
    expect(result.places).toEqual([
      {
        address: "fit#baseline",
        file_path: "stage/results/baseline/fit.json",
        record_path: "stage/.astra/records/baseline/fit.json.json",
      },
    ]);
    const available = join(root, result.places[0]!.file_path);
    await mkdir(dirname(available), { recursive: true });
    await writeFile(available, '{"value":7}');
    const contents = [];
    for await (const content of readResults(root)) contents.push(content);
    expect(contents).toHaveLength(1);
    expect(contents[0]).toMatchObject({
      result: { id: result.id },
      placeIndex: 0,
    });
    expect(text(contents[0]!.bytes)).toBe('{"value":7}');
  });
  it("orders status inputs by analysis key in code-point order", async () => {
    git("init", "--quiet");
    const analysis = (analyses = "") =>
      `spec_version: "0.1.0"\ninputs: {raw: {path: raw.txt}}\n${analyses}`;
    const layout: Record<string, string> = {
      "": analysis("analyses: {stage_two: {path: two}, stage: {path: stage}}"),
      two: analysis(),
      stage: analysis("analyses: {inner: {path: inner}}"),
      "stage/inner": analysis(),
    };
    for (const [folder, document] of Object.entries(layout)) {
      await mkdir(join(root, folder), { recursive: true });
      await writeFile(join(root, folder, "astra.yaml"), document);
      await writeFile(join(root, folder, "raw.txt"), INPUT);
    }
    git("add", "--all");
    git("commit", "--quiet", "--message", "nested analyses");
    expect(Object.keys((await status(root)).inputs)).toEqual([
      "inputs.raw",
      "stage.inputs.raw",
      "stage.inner.inputs.raw",
      "stage_two.inputs.raw",
    ]);
  });
  it("resolves SHA-256 repositories locally and imports their recorded results through a remote cache", async () => {
    const sourceCommit = await setup("sha256");
    expect(sourceCommit).toHaveLength(64);
    await record(sourceCommit);
    git("add", "--all");
    git("commit", "--quiet", "--message", "record");
    const historical = git("rev-parse", "HEAD");
    expect((await resolve(root)).head).toBe(historical);
    expect((await status(root)).statuses.result?.state).toBe("unchanged");
    const driver = join(root, "driver");
    await mkdir(driver);
    await writeFile(
      join(driver, "astra.yaml"),
      `spec_version: "0.1.0"
analyses:
  old: {url: ${JSON.stringify(
    pathToFileURL(root).href,
  )}, commit: "${historical}"}
outputs:
  summary:
    type: report
    format: txt
    inputs: [old.result]
    recipe: {command: "cat {inputs.old.result} > {output}"}
`,
    );
    const inDriver = (...args: string[]) =>
      execFileSync("git", [
        "-c",
        "user.name=Runtime tests",
        "-c",
        "user.email=runtime@astra.invalid",
        "-c",
        "commit.gpgsign=false",
        "-C",
        driver,
        ...args,
      ]);
    inDriver("init", "--quiet", "--object-format=sha1");
    inDriver("add", "--all");
    inDriver("commit", "--quiet", "--message", "driver");
    const options = { cacheDir: join(root, "remote-cache") };
    const resolved = await resolve(driver, options);
    const imported = resolved.results.find(
      (result) => result.commit?.id === historical,
    )!;
    expect(imported).toBeDefined();
    expect(text(await readResult(driver, imported.id, options))).toBe(RESULT);
    expect(text(await readInput(driver, "old.inputs.raw", options))).toBe(
      INPUT,
    );
    expect((await status(driver, options)).statuses[imported.id]?.state).toBe(
      "unchanged",
    );
  });

  it("checks records independently from byte availability and reads actual input/result bytes", async () => {
    const commit = await setup();
    expect((await status(root)).statuses.result?.state).toBe("missing");
    await record(commit);
    const report = await status(root);
    expect(report.statuses.result).toMatchObject({
      state: "unchanged",
      bytes: { state: "present" },
    });
    expect(text(await readInput(root, "inputs.raw"))).toBe(INPUT);
    expect(text(await readResult(root, "result"))).toBe(RESULT);
    expect(await readResult(root, "unknown")).toBeUndefined();
    await rm(join(root, "results/result.txt"));
    expect((await status(root)).statuses.result).toMatchObject({
      state: "unchanged",
      bytes: { state: "absent" },
    });
    expect(await readResult(root, "result")).toBeUndefined();
  });

  it("detects uncommitted input changes without treating HEAD as a working snapshot", async () => {
    const commit = await setup();
    await record(commit);
    const before = await resolve(root);
    await writeFile(join(root, "data.txt"), "changed\n");
    const after = await status(root);
    expect(after.head).toBe(before.head);
    expect(after.statuses.result?.state).toBe("stale");
  });

  it("uses an unfetched LFS input's content identity and returns no pointer bytes", async () => {
    const commit = await setup();
    await record(commit);
    const input = await digestBytes(encode(INPUT));
    await writeFile(
      join(root, "data.txt"),
      `version https://git-lfs.github.com/spec/v1\noid ${input.content_hash}\nsize ${input.size}\n`,
    );
    const report = await status(root);
    expect(report.inputs["inputs.raw"]).toEqual({
      state: "absent",
      kept_by: "Git LFS",
    });
    expect(report.statuses.result?.state).toBe("unchanged");
    expect(await readInput(root, "inputs.raw")).toBeUndefined();
  });

  it("requires a staging directory below the repository root", async () => {
    await setup();
    for (const commits of ["", ".", "..", "a/..", "../files", "/files"])
      await expect(resolve(root, { commits })).rejects.toThrow(RangeError);
  });

  it("reads a pinned historical result from its commit rather than the working file", async () => {
    const commit = await setup();
    await record(commit);
    git("add", "--all");
    git("commit", "--quiet", "--message", "record");
    const historical = git("rev-parse", "HEAD");
    await mkdir(join(root, "driver"));
    await writeFile(
      join(root, "astra.yaml"),
      'spec_version: "0.1.0"\nanalyses: {driver: {path: driver}}\n',
    );
    await writeFile(
      join(root, "driver/astra.yaml"),
      `spec_version: "0.1.0"
analyses:
  old: {path: .., commit: "${historical}"}
outputs:
  summary:
    type: report
    format: txt
    inputs: [old.result]
    recipe: {command: "cat {inputs.old.result} > {output}"}
`,
    );
    git("add", "--all");
    git("commit", "--quiet", "--message", "driver");
    await writeFile(join(root, "results/result.txt"), "current bytes\n");
    const resolved = await resolve(join(root, "driver"));
    const imported = resolved.results.find(
      (result) => result.commit?.id === historical,
    )!;
    expect(resolved).toEqual(await resolve(root));
    expect(
      resolved.results.find((r) => r.id === "driver.summary")?.command,
    ).toBeUndefined();
    const staged = await resolve(join(root, "driver"), {
      commits: ".cache/commits",
    });
    expect(staged.results.find((r) => r.id === "driver.summary")?.command).toBe(
      `cat ../.cache/commits/${historical}/results/result.txt > results/summary.txt`,
    );
    expect(staged.results.find((r) => r.commit)?.command).toBeUndefined();
    expect(imported).toBeDefined();
    expect(text(await readResult(join(root, "driver"), imported.id))).toBe(
      RESULT,
    );
    expect(
      text(await readInput(join(root, "driver"), "driver.old.inputs.raw")),
    ).toBe(INPUT);
    const contents = [];
    for await (const content of readResults(join(root, "driver")))
      contents.push(content);
    expect(contents).toHaveLength(1);
    expect(contents[0]?.result.id).toBe(imported.id);
    expect(text(contents[0]?.bytes)).toBe(RESULT);
  });
});

describe("a clone made one commit deep", () => {
  /** Make history in `root`, and clone it as CI checkouts and hosted builds do. */
  async function shallow(
    declared: string,
    depth = ["--depth=1"],
  ): Promise<string> {
    await mkdir(join(root, "driver"), { recursive: true });
    await writeFile(
      join(root, "astra.yaml"),
      `${DOCUMENT}analyses:\n  driver: {path: driver}\n`,
    );
    await writeFile(
      join(root, "driver/astra.yaml"),
      `spec_version: "0.1.0"
analyses:
  old: {path: .., commit: "${declared}"}
outputs:
  summary:
    type: report
    format: txt
    inputs: [old.result]
    recipe: {command: "cat {inputs.old.result} > {output}"}
`,
    );
    git("add", "--all");
    git("commit", "--quiet", "--message", "driver");
    const clone = join(root, "clone");
    execFileSync("git", [
      "clone",
      "--quiet",
      ...depth,
      "--no-local",
      pathToFileURL(root).href,
      clone,
    ]);
    return clone;
  }
  const isShallow = (clone: string) =>
    git("-C", clone, "rev-parse", "--is-shallow-repository");

  it("reads an earlier commit it lacks from its remote, through the cache", async () => {
    const commit = await setup();
    await record(commit);
    git("add", "--all");
    git("commit", "--quiet", "--message", "record");
    const historical = git("rev-parse", "HEAD");
    const clone = await shallow(historical);
    const options = { cacheDir: join(root, "cache") };

    expect((await validate(clone, options)).diagnostics).toEqual([]);
    const resolved = await resolve(clone, options);
    expect(resolved).toEqual(await resolve(root, options));
    const imported = resolved.results.find(
      (result) => result.commit?.id === historical,
    )!;
    expect(text(await readResult(clone, imported.id, options))).toBe(RESULT);
    // The record names a commit beyond the clone's history too.
    const report = await status(clone, options);
    expect(report.statuses.result?.state).toBe("unchanged");
    expect(report).toEqual(await status(root, options));
    expect(isShallow(clone)).toBe("true");

    // A commit made in the clone, which its remote lacks, still descends.
    await writeFile(join(clone, "notes.txt"), "local\n");
    git("-C", clone, "add", "notes.txt");
    git("-C", clone, "commit", "--quiet", "--message", "unpushed");
    expect((await validate(clone, options)).diagnostics).toEqual([]);
  });

  it("finds no earlier commit offline with an empty cache", async () => {
    const historical = await setup();
    const clone = await shallow(historical);
    const report = await validate(clone, {
      cacheDir: join(root, "cache"),
      offline: true,
    });
    expect(report.diagnostics.map((d) => d.code)).toEqual(["COMMIT_NOT_FOUND"]);
  });

  it("leaves a full clone's missing commit to the clone, without the cache", async () => {
    await setup();
    const clone = await shallow("0".repeat(40), []);
    const cacheDir = join(root, "cache");
    const report = await validate(clone, { cacheDir });
    expect(report.diagnostics.map((d) => d.code)).toEqual(["COMMIT_NOT_FOUND"]);
    expect(existsSync(join(cacheDir, "remotes"))).toBe(false);
  });

  it("still reports a commit of its remote that isn't an ancestor", async () => {
    await setup();
    git("switch", "--quiet", "--create", "side");
    await writeFile(join(root, "data.txt"), "side\n");
    git("commit", "--quiet", "--all", "--message", "side");
    const side = git("rev-parse", "HEAD");
    git("switch", "--quiet", "-");
    const clone = await shallow(side);
    const report = await validate(clone, { cacheDir: join(root, "cache") });
    expect(report.diagnostics.map((d) => d.code)).toEqual([
      "COMMIT_NOT_ANCESTOR",
    ]);
  });
});

it("filters lazy resources before content access and streams worktree and historical bytes", async () => {
  await setup();
  await mkdir(join(root, "results"));
  const payload = Buffer.alloc(3 * (1 << 20) + 17, 37);
  await writeFile(join(root, "results/result.txt"), payload);
  const handles = [];
  for await (const resource of resultResources(root)) handles.push(resource);
  expect(handles).toHaveLength(1);
  // The handle is lazy and usable after enumeration ends.
  payload[0] = 99;
  await writeFile(join(root, "results/result.txt"), payload);
  const chunks = [];
  for await (const chunk of handles[0]!.chunks()) chunks.push(chunk);
  expect(chunks.length).toBeGreaterThan(1);
  expect(Buffer.compare(Buffer.concat(chunks), payload)).toBe(0);
  expect(Buffer.compare(Buffer.from(await handles[0]!.read()), payload)).toBe(
    0,
  );
  for await (const chunk of handles[0]!.chunks()) {
    expect(chunk.length).toBeLessThan(payload.length);
    break;
  }
  const omitted = [];
  for await (const content of readResults(root, { filter: () => false }))
    omitted.push(content);
  expect(omitted).toEqual([]);
  git("add", "--all");
  git("commit", "--quiet", "--message", "large result");
  const provider = new NodeSourceProvider({ offline: true });
  const source = await provider.worktree(root);
  const tree = await provider.atCommit(
    source.reader.repo!,
    git("rev-parse", "HEAD"),
  );
  await writeFile(join(root, "results/result.txt"), "changed worktree");
  const historical = [];
  for await (const chunk of tree.chunks!("results/result.txt"))
    historical.push(chunk);
  expect(historical.length).toBeGreaterThan(1);
  expect(Buffer.compare(Buffer.concat(historical), payload)).toBe(0);
  for await (const chunk of tree.chunks!("results/result.txt")) {
    expect(chunk.length).toBeLessThan(payload.length);
    break;
  }
  await expect(async () => {
    for await (const _ of tree.chunks!("missing")) {
    }
  }).rejects.toThrow();
});

it("does not read filtered content or buffer files while enumerating handles", async () => {
  await setup();
  await mkdir(join(root, "results"));
  await writeFile(join(root, "results/result.txt"), RESULT);
  const source = await new NodeSourceProvider().worktree(root);
  const reads = vi.spyOn(source.reader, "read");
  for await (const _ of resourcesFromSource(source, { filter: () => false })) {}
  expect(reads.mock.calls.filter(([path]) => path === "results/result.txt")).toEqual([]);
  reads.mockClear();
  const resources = [];
  for await (const resource of resourcesFromSource(source)) resources.push(resource);
  expect(resources).toHaveLength(1);
  expect(reads.mock.calls.filter(([path]) => path === "results/result.txt").every(([, limit]) => limit !== undefined)).toBe(true);
  // Older custom source providers remain usable without a streaming implementation.
  source.reader.chunks = undefined;
  const chunks = [];
  for await (const chunk of resources[0]!.chunks()) chunks.push(chunk);
  expect(text(Buffer.concat(chunks))).toBe(RESULT);
  reads.mockRestore();
});

it("refreshes stand-ins when a lazy handle is consumed after worktree changes", async () => {
  await setup();
  await mkdir(join(root, "results"));
  const path = join(root, "results/result.txt");
  await writeFile(path, RESULT);
  const handles = [];
  for await (const resource of resultResources(root)) handles.push(resource);
  const resource = handles[0]!;
  const digest = await digestBytes(encode(RESULT));
  await writeFile(path, `version https://git-lfs.github.com/spec/v1\noid ${digest.content_hash}\nsize ${digest.size}\n`);
  expect(await readResult(root, "result")).toBeUndefined();
  await expect(resource.read()).rejects.toThrow("Result content is no longer available");
  await expect(async () => {
    for await (const _ of resource.chunks()) {
    }
  }).rejects.toThrow("Result content is no longer available");
  await writeFile(path, RESULT);
  expect(text(await resource.read())).toBe(RESULT);
  const chunks = [];
  for await (const chunk of resource.chunks()) chunks.push(chunk);
  expect(text(Buffer.concat(chunks))).toBe(RESULT);
});

/** Host-neutral ASTRA 0.1 workflows, driven by an injected repository provider. */
import type { AnalysisSource, Tree } from "./sources/types.js";
import type {
  ResolvedAnalysis,
  Result,
  StatusReport,
  ValidationReport,
} from "./reports/types.js";
import { InvalidAnalysisError } from "./errors.js";
import { validated } from "./engine/validate.js";
import {
  resolve as resolveContext,
  inputPath,
  type Resolved,
} from "./engine/resolve.js";
import { checkStatus } from "./engine/status.js";
import { join } from "./sources/paths.js";
import { place } from "./engine/universes.js";
import { look } from "./sources/standins.js";
export type {
  AnalysisSource,
  SourceProvider,
  Tree,
  Repository,
  Entry,
  EntryKind,
  FollowedFile,
  Digest,
  Declaration,
  DeclarationSource,
  DeclarationOutcome,
} from "./sources/types.js";
export async function validate(
  source: AnalysisSource,
): Promise<ValidationReport> {
  return (await validated(source.reader, source.provider)).report;
}
async function read(
  source: AnalysisSource,
  commits?: string,
): Promise<Resolved> {
  const { report, context } = await validated(source.reader, source.provider);
  if (!report.valid || !context) throw new InvalidAnalysisError(report);
  return resolveContext(context, commits);
}
export interface ResolveOptions {
  /** Repository-relative directory where the runner makes files from other commits available. */
  readonly commits?: string;
}
export async function resolve(
  source: AnalysisSource,
  options: ResolveOptions = {},
): Promise<ResolvedAnalysis> {
  const commits =
    options.commits === undefined ? undefined : join("", options.commits);
  if (
    options.commits !== undefined &&
    (!commits || options.commits.startsWith("/"))
  )
    throw new RangeError(
      "commits must be a relative path to a folder below the repository root",
    );
  return (await read(source, commits)).analysis;
}
export async function status(source: AnalysisSource): Promise<StatusReport> {
  return checkStatus(await read(source), source.provider);
}
async function contentBytes(
  reader: Tree,
  path: string,
): Promise<Uint8Array | undefined> {
  const found = await look(reader, path);
  if (!found.here) return undefined;
  return found.file ? found.file.read() : reader.read(path);
}
/** Read actual result content from a selected place in its worktree or commit tree. */
export async function readResult(
  source: AnalysisSource,
  resultId: string,
  placeIndex = 0,
): Promise<Uint8Array | undefined> {
  if (!Number.isSafeInteger(placeIndex) || placeIndex < 0)
    throw new RangeError("placeIndex must be a non-negative integer");
  const resolved = await read(source);
  const planned = resolved.results.get(resultId);
  if (!planned || placeIndex !== 0) return undefined;
  return contentBytes(
    resolved.context.stack.analyses.get(planned.output.analysis)!.reader,
    place(resolved.context.stack, planned).bytes,
  );
}
/** Available result content from one place, retaining its resolved identity. */
export interface ResultContent {
  readonly result: Result;
  readonly placeIndex: number;
  readonly bytes: Uint8Array;
}
export interface ResultReadOptions {
  /** Applied before looking up or reading content. */
  readonly filter?: (result: Result) => boolean;
}
export interface ResultResource {
  readonly result: Result;
  readonly placeIndex: number;
  read(): Promise<Uint8Array>;
  chunks(): AsyncIterable<Uint8Array>;
}
/** Resolve once and yield lazy handles for each result with available content.
 * Worktree content is read when a handle is consumed, not snapshotted. Custom
 * providers without chunks() fall back to a whole-file read.
 */
export async function* resultResources(
  source: AnalysisSource,
  options: ResultReadOptions = {},
): AsyncGenerator<ResultResource> {
  const resolved = await read(source);
  const stack = resolved.context.stack;
  for (const result of resolved.analysis.results) {
    if (options.filter && !options.filter(result)) continue;
    const planned = resolved.results.get(result.id)!;
    const reader = stack.analyses.get(planned.output.analysis)!.reader;
    const path = place(stack, planned).bytes;
    const found = await look(reader, path);
    if (!found.here) continue;
    const content = async () => {
      const current = await look(reader, path);
      if (!current.here)
        throw new Error(`Result content is no longer available at ${path}`);
      return current;
    };
    const read = async () => {
      const current = await content();
      return current.file ? current.file.read() : reader.read(path);
    };
    yield {
      result,
      placeIndex: 0,
      read,
      async *chunks() {
        const current = await content();
        if (current.file?.chunks) yield* current.file.chunks();
        else if (!current.file && reader.chunks) yield* reader.chunks(path);
        else yield await read();
      },
    };
  }
}
/** Stream whole files from one resolved plan; use resultResources for chunked reads. */
export async function* readResults(
  source: AnalysisSource,
  options: ResultReadOptions = {},
): AsyncGenerator<ResultContent> {
  for await (const resource of resultResources(source, options)) {
    yield {
      result: resource.result,
      placeIndex: resource.placeIndex,
      bytes: await resource.read(),
    };
  }
}
/** Read actual input content; an unfetched stand-in has no bytes to return. */
export async function readInput(
  source: AnalysisSource,
  inputRef: string,
): Promise<Uint8Array | undefined> {
  const resolved = await read(source);
  const stack = resolved.context.stack;
  for (const [identity, key] of resolved.keys) {
    for (const id of Object.keys(stack.analysis(identity).inputs)) {
      if ([key, "inputs", id].filter(Boolean).join(".") !== inputRef) continue;
      return contentBytes(
        stack.analyses.get(identity)!.reader,
        inputPath(stack, stack.element(identity, "input", id)),
      );
    }
  }
  return undefined;
}

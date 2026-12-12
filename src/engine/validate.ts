/** Validate every document and semantic rule in one analysis stack. */
import type { Repository, Tree, SourceProvider } from "../sources/types.js";
import type { Diagnostic, ValidationReport } from "../reports/types.js";
import { VALIDATION_REPORT_SCHEMA_VERSION } from "../reports/types.js";
import { bind } from "./stack.js";
import { Context } from "./universes.js";
import { diagnostic, rules } from "./documents.js";
import type { Declaration, Identity, Stack } from "./model.js";
import { checkBasic, BASIC_CODES } from "./rules/basic.js";
import { checkInputs, INPUT_CODES } from "./rules/inputs.js";
import { checkUniverses, UNIVERSE_CODES } from "./rules/universes.js";

export interface Validated {
  readonly report: ValidationReport;
  readonly context?: Context;
}
const COMMIT_CODES = new Set([
  "COMMIT_NOT_FOUND",
  "COMMIT_NOT_ANCESTOR",
  "REMOTE_UNREACHABLE",
]);
const checked = new Set([
  ...BASIC_CODES,
  ...INPUT_CODES,
  ...UNIVERSE_CODES,
  "MISSING_TOP_ANALYSIS",
  ...COMMIT_CODES,
  "NOT_IN_REPOSITORY",
  "UNSUPPORTED_SPEC_VERSION",
]);
function unchecked(): string[] {
  return [...rules.values()]
    .filter((rule) => rule.layer === "validator" && !checked.has(rule.code))
    .map((rule) => rule.code);
}
function compare(a: Diagnostic, b: Diagnostic): number {
  const x = a.location,
    y = b.location;
  for (const [one, two] of [
    [x.commit === undefined ? 0 : 1, y.commit === undefined ? 0 : 1],
    [x.commit ?? "", y.commit ?? ""],
    [x.file, y.file],
    [x.line ?? 0, y.line ?? 0],
    [x.column ?? 0, y.column ?? 0],
    [a.code, b.code],
  ] as const) {
    if (one < two) return -1;
    if (one > two) return 1;
  }
  return 0;
}
function through(stack: Stack, declaration: Declaration): Identity[] {
  const found = new Set<Identity>(),
    todo = declaration.reached ? [declaration.reached] : [];
  while (todo.length) {
    const id = todo.pop()!;
    if (found.has(id)) continue;
    found.add(id);
    for (const inner of stack.analyses.get(id)?.declarations.values() ?? [])
      if (inner.reached) todo.push(inner.reached);
  }
  return [...found];
}
function unreachable(
  stack: Stack,
  declaration: Declaration,
): (readonly [string | undefined, string])[] {
  const found = new Map<string, readonly [string | undefined, string]>();
  if (declaration.unreachable)
    found.set(JSON.stringify(declaration.unreachable), declaration.unreachable);
  for (const identity of through(stack, declaration))
    for (const inner of stack.analyses.get(identity)?.declarations.values() ??
      [])
      if (inner.unreachable)
        found.set(JSON.stringify(inner.unreachable), inner.unreachable);
  return [...found.values()];
}

export async function validated(
  reader: Tree,
  provider: SourceProvider,
): Promise<Validated> {
  const file = "astra.yaml";
  let context: Context | undefined;
  const diagnostics: Diagnostic[] = [];
  if (reader.repo && (await reader.stat(file))?.kind !== "file") {
    diagnostics.push(
      diagnostic(
        "MISSING_TOP_ANALYSIS",
        "The repository root holds no astra.yaml file",
        { file, pointer: "" },
      ),
    );
  } else {
    const loaded = await bind(reader, provider);
    diagnostics.push(...loaded.diagnostics);
    if (!reader.repo)
      diagnostics.push(
        diagnostic(
          "NOT_IN_REPOSITORY",
          "The analysis's folder is outside a git repository",
          { file, pointer: "" },
        ),
      );
    else if (loaded.stack) {
      context = new Context(loaded.stack);
      diagnostics.push(
        ...checkBasic(context),
        ...(await checkInputs(context)),
        ...checkUniverses(context),
        ...(await checkCommits(context, provider)),
      );
    }
  }
  return {
    context,
    report: {
      root: file,
      valid: diagnostics.every((d) => d.level !== "error"),
      diagnostics: diagnostics.sort(compare),
      unchecked: unchecked(),
      schema_version: VALIDATION_REPORT_SCHEMA_VERSION,
    },
  };
}
/**
 * Whether `ancestor` precedes `descendant` in `repository`. In a shallow
 * clone, history beyond the clone's edge is read from its remote's cache.
 */
async function descends(
  provider: SourceProvider,
  repository: Repository,
  ancestor: string,
  descendant: string,
): Promise<boolean> {
  if (await repository.isAncestor(ancestor, descendant)) return true;
  const edges = (await repository.shallow?.()) ?? [];
  const url = edges.length ? await repository.remoteUrl() : undefined;
  for (const edge of edges) {
    if (!(await repository.isAncestor(edge, descendant))) continue;
    const remote = await provider.remote(url, edge);
    if (remote && (await remote.isAncestor(ancestor, edge))) return true;
  }
  return false;
}
async function checkCommits(
  context: Context,
  provider: SourceProvider,
): Promise<Diagnostic[]> {
  const out: Diagnostic[] = [],
    stack = context.stack;
  for (const [member] of stack.determined())
    for (const declaration of member.declarations.values()) {
      const declared = declaration.declared;
      if (declared.commit === undefined) continue;
      if (declaration.outcome === "absent") {
        out.push(
          context.diagnostic(
            "COMMIT_NOT_FOUND",
            `the repository that holds this file has no commit \`${declared.commit}\``,
            context.at(member.identity, ["analyses", declaration.id, "commit"]),
          ),
        );
        continue;
      }
      const got = declaration.unreachable?.[1] !== declared.commit;
      if (declared.path !== undefined && got && declaration.folder === "") {
        const repository = member.reader.repo!;
        const descendant = member.identity.commit ?? (await repository.head());
        if (
          descendant &&
          !(await descends(provider, repository, declared.commit, descendant))
        )
          out.push(
            context.diagnostic(
              "COMMIT_NOT_ANCESTOR",
              `\`${declared.commit}\` isn't an ancestor of ${member.identity.commit === undefined ? "HEAD" : "the commit this file is in"}, \`${descendant}\``,
              context.at(member.identity, [
                "analyses",
                declaration.id,
                "commit",
              ]),
            ),
          );
      }
      const missing = unreachable(stack, declaration);
      if (member.identity.commit === stack.root.commit)
        for (const [url, commit] of missing)
          out.push(
            context.diagnostic(
              "REMOTE_UNREACHABLE",
              `the commit \`${commit}\` can't be fetched from \`${url ?? "a submodule with no URL"}\``,
              context.at(member.identity, ["analyses", declaration.id]),
            ),
          );
    }
  return out;
}

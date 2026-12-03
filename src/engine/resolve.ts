/** The Python-compatible resolved report, derived from a valid semantic context. */
import type {
  ResolvedAnalysis,
  Analysis,
  AuthoredReference,
  EvidenceBinding,
  Switch,
  Commit,
  Output,
  Universe,
  Insight,
  Evidence,
  Result,
  Diagnostic,
  Source,
  Resources,
  TextQuoteSelector,
  FragmentSelector,
} from "../reports/types.js";
import { RESOLVED_ANALYSIS_SCHEMA_VERSION } from "../reports/types.js";
import {
  type Stack,
  type Identity,
  type Element,
  type At,
  type Resolution,
  type Pointer,
  identityName,
} from "./model.js";
import {
  Context,
  type Identified,
  identified,
  type Selection,
  type Through,
  ownUniverses,
  place,
} from "./universes.js";
import { fill, TEMPLATE } from "./grammar.js";
import type { AuthoredInsight } from "./documents.js";
import { subAnalyses } from "./rules/inputs.js";
import { relativePath } from "../sources/helpers.js";
import { join, liesInside } from "../sources/paths.js";
export interface Resolved {
  readonly context: Context;
  readonly analysis: ResolvedAnalysis;
  readonly keys: Map<Identity, string>;
  readonly results: Map<string, Identified>;
}
export function reads(
  context: Context,
  result: Identified,
): readonly (readonly [Resolution, Through])[] {
  const found: [Resolution, Through][] = [];
  for (const entry of context.written.get(result.output) ?? [])
    if (entry.field === "inputs") {
      const through = context.meaning.through(entry, result.universe);
      if (!through) throw new Error("Undetermined planned input");
      found.push([entry, through]);
    }
  return found;
}
export function inputPath(stack: Stack, input: Element): string {
  const path = join(
    input.analysis.folder,
    stack.analysis(input.analysis).inputs[input.id]!.path,
  );
  if (path === undefined) throw new Error("Input outside repository");
  return path;
}
export function selected(
  entries: readonly Resolution[],
  selection?: Selection,
): Record<string, string | undefined> {
  return Object.fromEntries(
    entries
      .filter((e) => e.field === "decisions")
      .map((e) => [
        e.written,
        selection && e.element
          ? [...selection.options(e.element)].sort()[0]
          : undefined,
      ]),
  );
}
const ref = (key: string, collection: string, id: string) =>
  [key, collection, id].filter(Boolean).join(".");
const defined = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  ) as T;
// Authored objects are rebuilt in the data model's field order, which is the order the
// reports' JSON gives, whatever order their author wrote the keys in.
const resources = (r: Resources | undefined): Resources | undefined =>
  r &&
  defined({
    cpus: r.cpus,
    memory: r.memory,
    time_limit: r.time_limit,
    disk: r.disk,
    gpus: r.gpus,
  });
const quote = (q: TextQuoteSelector | undefined) =>
  q && defined({ exact: q.exact, prefix: q.prefix, suffix: q.suffix });
const fragment = (f: FragmentSelector | undefined) =>
  f && defined({ value: f.value, conforms_to: f.conforms_to });
class Builder {
  readonly stack;
  constructor(
    readonly context: Context,
    readonly keys: Map<Identity, string>,
    readonly ids: Map<At, string>,
    readonly commits?: string,
  ) {
    this.stack = context.stack;
  }
  ref(e: Element): string {
    return ref(
      this.keys.get(e.analysis)!,
      e.kind === "switch" ? "switches" : `${e.kind}s`,
      e.id,
    );
  }
  commit(identity: Identity): Commit | undefined {
    if (identity.commit === this.stack.root.commit) return undefined;
    return defined({
      id: identity.commit!,
      repository: this.stack.analyses.get(identity)?.url,
    });
  }
  analysis(identity: Identity): Analysis {
    const s = this.stack,
      key = this.keys.get(identity)!,
      m = s.analyses.get(identity)!,
      a = s.analysis(identity);
    return defined({
      key,
      folder: identity.folder || ".",
      commit: this.commit(identity),
      label: a.label,
      description: a.description,
      tags: a.tags,
      declares: Object.fromEntries(
        [...m.declarations]
          .filter(([, d]) => d.reached)
          .map(([id, d]) => [id, this.keys.get(d.reached!)!]),
      ),
      inputs: Object.entries(a.inputs).map(([id, e]) =>
        defined({
          ref: ref(key, "inputs", id),
          path: inputPath(s, s.element(identity, "input", id)),
          label: e.label,
          description: e.description,
          tags: e.tags,
        }),
      ),
      decisions: Object.entries(a.decisions).map(([id, e]) =>
        defined({
          ref: ref(key, "decisions", id),
          options: Object.entries(e.options).map(([option, o]) =>
            defined({
              id: option,
              label: o.label,
              description: o.description,
              tags: o.tags,
              excluded: o.excluded,
              insights: o.insights.map((i) => ref(key, "prior_insights", i)),
            }),
          ),
          label: e.label,
          rationale: e.rationale,
          tags: e.tags,
        }),
      ),
      outputs: Object.keys(a.outputs).map((id) =>
        this.output(s.element(identity, "output", id)),
      ),
      prior_insights: this.insights(
        identity,
        "prior_insights",
        a.prior_insights,
      ),
      findings: this.insights(identity, "findings", a.findings),
      universes: ownUniverses(s, identity).map((u) => this.universe(u)),
      switches: Object.keys(a.switches).map((id) =>
        this.switch(s.element(identity, "switch", id)),
      ),
    });
  }
  output(e: Element): Output {
    const o = this.stack.analysis(e.analysis).outputs[e.id]!;
    return defined({
      ref: this.ref(e),
      type: o.type,
      format: o.format,
      label: o.label,
      description: o.description,
      tags: o.tags,
      resources: resources(o.recipe.resources),
      decisions: [
        ...new Set(
          (this.context.written.get(e) ?? [])
            .filter((x) => x.field === "decisions" && x.element)
            .map((x) => this.ref(x.element!)),
        ),
      ],
      inputs: (this.context.written.get(e) ?? [])
        .filter((x) => x.field === "inputs")
        .map((x) => this.reference(x)),
    });
  }
  reference(entry: Resolution): AuthoredReference {
    const pin = this.context.pins.get(entry);
    return defined({
      entry: entry.written,
      target: this.ref(entry.element!),
      universe: pin && this.ref(pin),
    });
  }
  switch(element: Element): Switch {
    const sw = this.stack.switches.get(element)!;
    return {
      ref: this.ref(element),
      decision: this.ref(sw.decision.element!),
      cases: Object.fromEntries(
        [...sw.cases].map(([option, entry]) => [option, this.reference(entry)]),
      ),
    };
  }
  universe(e: Element): Universe {
    const o = this.stack.analysis(e.analysis).universes[e.id]!,
      selection = this.context.selections.get(e)!;
    const chosen = selection.entries
      .map((entry) => [this.ref(entry.element!), entry.option!] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return defined({
      ref: this.ref(e),
      selection: Object.fromEntries(chosen),
      label: o.label,
      description: o.description,
      tags: o.tags,
    });
  }
  insights(
    identity: Identity,
    collection: "prior_insights" | "findings",
    written: Record<string, AuthoredInsight>,
  ): Insight[] {
    return Object.entries(written).map(([id, e]) =>
      defined({
        ref: ref(this.keys.get(identity)!, collection, id),
        kind:
          collection === "findings"
            ? ("finding" as const)
            : ("prior_insight" as const),
        claim: e.claim,
        evidence: e.evidence.map((v, i): Evidence => {
          const bindings =
            v.artifact === undefined
              ? undefined
              : this.bindings(identity, [
                  collection,
                  id,
                  "evidence",
                  i,
                  "artifact",
                ]);
          return defined({
            doi: v.doi,
            version: v.version,
            cites: bindings && [
              ...new Set(
                bindings.flatMap((b) =>
                  b.result === undefined ? [] : [b.result],
                ),
              ),
            ],
            quote: quote(v.quote),
            location: fragment(v.location),
            artifact: v.artifact,
            bindings,
          });
        }),
        label: e.label,
        description: e.description,
        scope: e.scope,
        tags: e.tags,
      }),
    );
  }
  bindings(identity: Identity, pointer: Pointer): EvidenceBinding[] {
    const entry = this.stack.resolutions.find(
      (e) =>
        e.field === "artifact" &&
        e.file === identity &&
        JSON.stringify(e.pointer) === JSON.stringify(pointer),
    )!;
    const e = entry.element!;
    const universes =
      entry.pin === undefined && this.context.perUniverse.has(e)
        ? ownUniverses(this.stack, this.stack.identity("", identity.commit))
        : [this.context.pins.get(entry)];
    return universes.map((u) => {
      // Artifact evidence always names a concrete output in a valid stack.
      const target = this.context.perUniverse.has(e) ? u : undefined;
      return defined({
        universe: u && this.ref(u),
        output: this.ref(e),
        target_universe: target && this.ref(target),
        result: this.ids.get(this.stack.at(e, target)),
      });
    });
  }
  result(planned: Identified): Result {
    const s = this.stack,
      output = planned.output,
      folder = output.analysis.folder,
      own = place(s, planned),
      here = new Set([output.analysis.commit]),
      sources: Source[] = [],
      given: Record<string, string> = Object.create(null);
    for (const [entry, through] of reads(this.context, planned)) {
      const target = through.target;
      let path: string;
      if (target.kind === "input") {
        sources.push({ entry: entry.written, input: this.ref(target) });
        path = inputPath(s, target);
      } else {
        const key = s.at(target, through.universe);
        sources.push({ entry: entry.written, result: this.ids.get(key)! });
        path = place(s, { output: target, universe: through.universe }).bytes;
      }
      const at = target.analysis.commit;
      if (
        at !== undefined &&
        at !== s.root.commit &&
        this.commits !== undefined
      )
        path = join(this.commits, `${at}/${path}`)!;
      else here.add(at);
      given[entry.written] = relativePath(folder, path);
    }
    let command: string | undefined;
    if (here.size === 1 && here.has(s.root.commit)) {
      const recipe = s.analysis(output.analysis).outputs[output.id]!.recipe;
      command = fill(recipe.command, {
        inputs: given,
        decisions: selected(
          this.context.written.get(output) ?? [],
          planned.universe
            ? this.context.selections.get(planned.universe)
            : undefined,
        ),
        output: relativePath(folder, own.bytes),
      });
    }
    return defined({
      id: this.ids.get(s.at(output, planned.universe))!,
      output: this.ref(output),
      places: [
        { address: own.address, record_path: own.record, file_path: own.bytes },
      ],
      universe: planned.universe ? this.ref(planned.universe) : undefined,
      inputs: sources,
      command,
      commit: this.commit(output.analysis),
    });
  }
}
function note(
  context: Context,
  code: string,
  message: string,
  file: Identity,
  pointer: Pointer,
): Diagnostic {
  return {
    code,
    level: "note",
    message,
    location: context.at(file, pointer),
    related: [],
  };
}
function commandPaths(command: string): string[] {
  const marked = command.replace(
    TEMPLATE,
    (text: string, p: string | undefined) =>
      p === undefined ? text[0]! : "\0",
  );
  const found: string[] = [];
  for (const word of marked.match(/[^\s=:;&|<>()'"`,]+/g) ?? [])
    if (!word.includes("\0") && !word.startsWith("/") && !found.includes(word))
      found.push(word);
  return found;
}
function notes(
  context: Context,
  identified: Map<At, Identified>,
): Diagnostic[] {
  const s = context.stack,
    result: Diagnostic[] = [],
    editable = [...s.determined()].filter(
      ([m]) => m.identity.commit === s.root.commit,
    );
  const outputs = new Set([...identified.values()].map((r) => r.output));
  const universes = ownUniverses(s, s.root);
  for (const [member, analysis] of editable) {
    for (const id of Object.keys(analysis.outputs)) {
      if (!outputs.has(s.element(member.identity, "output", id)))
        result.push(
          note(
            context,
            "UNPLANNED_OUTPUT",
            universes.length
              ? `\`${id}\` has no result in any universe`
              : `\`${id}\` has no result: the top has no universes`,
            member.identity,
            ["outputs", id],
          ),
        );
    }
  }
  const named = new Set(
    s.resolutions
      .filter((e) => e.field === "inputs" || e.field === "case")
      .map((e) => e.element),
  );
  for (const [member, analysis] of editable) {
    const elements = [
      ...Object.keys(analysis.outputs).map((id) =>
        s.element(member.identity, "output", id),
      ),
      ...Object.keys(analysis.switches)
        .map((id) => s.element(member.identity, "switch", id))
        .filter((e) => !named.has(e)),
    ];
    for (const element of elements) {
      const causes = new Map<
        string,
        { sw: Element; option: string; universes: Element[] }
      >();
      for (const u of universes) {
        const cause = context.meaning.cause(element, u);
        if (!cause) continue;
        const key = JSON.stringify([cause.switch.key, cause.option]);
        const group = causes.get(key) ?? {
          sw: cause.switch,
          option: cause.option,
          universes: [],
        };
        group.universes.push(u);
        causes.set(key, group);
      }
      for (const { sw, option, universes } of causes.values()) {
        const whose =
          sw.analysis === element.analysis
            ? ""
            : ` of \`${identityName(sw.analysis)}\``;
        const which = sw === element ? "it" : `\`${sw.id}\`${whose}`;
        result.push(
          note(
            context,
            "NOT_BUILT",
            `\`${element.id}\` has no result in ${context.named(universes, s.root)}: ${which} has no case for \`${option}\` there`,
            element.analysis,
            [element.kind === "switch" ? "switches" : "outputs", element.id],
          ),
        );
      }
    }
  }
  for (const [m, a] of editable) {
    const inner = subAnalyses(s, m.identity);
    for (const [id, o] of Object.entries(a.outputs)) {
      const named: string[] = [];
      for (const path of commandPaths(o.recipe.command)) {
        const inside = join("", path);
        if (inside === undefined) {
          named.push(`\`${path}\`, outside its analysis's folder`);
          continue;
        }
        const sub = inner.find((folder) =>
          liesInside(join(m.identity.folder, inside)!, folder),
        );
        if (sub) named.push(`\`${path}\`, in the sub-analysis \`${sub}\``);
      }
      if (named.length)
        result.push(
          context.diagnostic(
            "CODE_OUTSIDE_ANALYSIS",
            `the command names ${named.join("; ")}: a recipe should run only code from its own folder or its inputs`,
            context.at(m.identity, ["outputs", id, "recipe", "command"]),
          ),
        );
    }
  }
  return result;
}
export async function resolve(
  context: Context,
  commits?: string,
): Promise<Resolved> {
  const s = context.stack,
    ks = s.keys(),
    all = identified(context),
    ids = new Map<At, string>();
  for (const [at, p] of all) {
    const address = place(s, p).address,
      key = ks.get(p.output.analysis)!;
    ids.set(at, key ? `${key}.${address}` : address);
  }
  const builder = new Builder(context, ks, ids, commits),
    head = await s.analyses.get(s.root)!.reader.repo!.head();
  const analysis: ResolvedAnalysis = defined({
    spec_version: s.analysis(s.root).spec_version,
    head,
    analyses: [...ks.keys()]
      .sort((a, b) =>
        ks.get(a)! < ks.get(b)! ? -1 : ks.get(a)! > ks.get(b)! ? 1 : 0,
      )
      .map((i) => builder.analysis(i)),
    results: [...all.values()].map((p) => builder.result(p)),
    notes: notes(context, all),
    schema_version: RESOLVED_ANALYSIS_SCHEMA_VERSION,
  });
  return {
    context,
    analysis,
    keys: ks,
    results: new Map([...all].map(([at, p]) => [ids.get(at)!, p])),
  };
}

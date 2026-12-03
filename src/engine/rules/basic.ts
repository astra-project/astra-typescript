/** Reference, option, output, declaration, template and insight rules. */
import type { Context } from "../universes.js";
import { options } from "../universes.js";
import { elements } from "../stack.js";
import { TAKES, type Element, type Resolution } from "../model.js";
import type { Diagnostic, Location } from "../../reports/types.js";

export const BASIC_CODES = new Set([
  "UNRESOLVED_ADDRESS",
  "UNKNOWN_OPTION",
  "AMBIGUOUS_ID",
  "OUTPUT_CYCLE",
  "DECLARATION_OUTSIDE_REPOSITORY",
  "MISSING_DECLARED_ANALYSIS",
  "INVALID_INSIGHT_REF",
  "UNDECLARED_TEMPLATE_REF",
]);
export function checkBasic(context: Context): Diagnostic[] {
  const out: Diagnostic[] = [],
    stack = context.stack;
  const emit = (
    code: string,
    message: string,
    file: Resolution["file"],
    pointer: readonly (string | number)[],
    key?: string,
    related: readonly Location[] = [],
  ) =>
    out.push(
      context.diagnostic(
        code,
        message,
        context.at(file, pointer, key),
        related,
      ),
    );
  function ambiguous(entry: Resolution): boolean {
    if (
      !["inputs", "case"].includes(entry.field) ||
      entry.chain.length < entry.address.declarations.length
    )
      return false;
    const reached = entry.chain.at(-1)?.reached ?? entry.file;
    const analysis = stack.analyses.get(reached)?.analysis;
    return (
      !!analysis &&
      TAKES[entry.field].filter((kind) =>
        Object.hasOwn(elements(analysis, kind), entry.address.id),
      ).length > 1
    );
  }
  for (const entry of stack.resolutions) {
    const committed = entry.chain.find((d) => d.declared.commit !== undefined);
    let problem: string | undefined;
    if (committed && TAKES[entry.field].includes("decision")) {
      problem = `\`${entry.written}\` names a decision through the committed declaration \`${committed.id}\``;
    } else if (!entry.element && !entry.undetermined && !ambiguous(entry)) {
      const missing = entry.address.declarations[entry.chain.length];
      problem = missing
        ? `\`${entry.written}\` goes through an undeclared analysis \`${missing}\``
        : `\`${entry.written}\` names no ${TAKES[entry.field].join(" or ")} here`;
    } else if (
      committed &&
      entry.pin === undefined &&
      entry.element &&
      (entry.element.kind === "switch" ||
        context.perUniverse.has(entry.element))
    ) {
      problem = `\`${entry.written}\` varies by universe at a commit: pin a universe of that repository`;
    }
    if (problem)
      emit("UNRESOLVED_ADDRESS", problem, entry.file, entry.pointer, entry.key);
    if (entry.option !== undefined) {
      let decision = entry,
        pointer = entry.pointer,
        key: string | undefined;
      if (entry.field === "case") {
        decision = stack.switches.get(entry.owner!)!.decision;
        pointer = pointer.slice(0, -1);
        key = entry.option;
      } else if (entry.key !== undefined) pointer = [...pointer, entry.key];
      if (
        decision.element &&
        !Object.hasOwn(options(stack, decision.element), entry.option)
      )
        emit(
          "UNKNOWN_OPTION",
          `\`${decision.address.segments.join(".")}\` has no option \`${entry.option}\`: its options are ${Object.keys(
            options(stack, decision.element),
          )
            .map((id) => `\`${id}\``)
            .join(", ")}`,
          entry.file,
          pointer,
          key,
        );
    }
  }
  for (const [member, analysis] of stack.determined()) {
    for (const declaration of member.declarations.values()) {
      const field = declaration.declared.path === undefined ? "url" : "path",
        at = ["analyses", declaration.id, field];
      if (
        declaration.declared.path !== undefined &&
        declaration.outcome === "outside"
      )
        emit(
          "DECLARATION_OUTSIDE_REPOSITORY",
          `\`${declaration.declared.path}\` leaves the declaring repository`,
          member.identity,
          at,
        );
      else if (declaration.outcome === "missing") {
        const path = declaration.declared.path;
        const committedSubfolder =
          declaration.declared.commit !== undefined && declaration.folder;
        emit(
          "MISSING_DECLARED_ANALYSIS",
          committedSubfolder
            ? `With a commit, the path must reach the repository root. \`${path}\` names a folder below it`
            : `the folder \`${declaration.folder || "."}\` holds no astra.yaml file (a symlink, or a path through one, is never followed)`,
          member.identity,
          at,
        );
      }
    }
    const collections = ["inputs", "outputs", "switches"] as const;
    for (const id of new Set(
      collections.flatMap((field) => Object.keys(analysis[field])),
    )) {
      const shared = collections.filter((field) =>
        Object.hasOwn(analysis[field], id),
      );
      if (shared.length > 1)
        emit(
          "AMBIGUOUS_ID",
          `\`${id}\` occurs in ${shared.join(" and ")}`,
          member.identity,
          [shared.at(-1)!],
          id,
          shared
            .slice(0, -1)
            .map((field) => context.at(member.identity, [field], id)),
        );
    }
    for (const [id, output] of Object.entries(analysis.outputs)) {
      for (const match of output.recipe.command.matchAll(
        /\{\{|\}\}|\{[^}]*\}|\{|\}/g,
      )) {
        const text = match[0],
          at = match.index + 1;
        let problem: string | undefined;
        if (text === "}")
          problem = `the } at character ${at} ends no placeholder: write }} for }`;
        else if (text === "{")
          problem = `the { at character ${at} opens a placeholder that never ends`;
        else if (text !== "{{" && text !== "}}") {
          const inner = text.slice(1, -1),
            dot = inner.indexOf("."),
            field = inner.slice(0, dot),
            entry = inner.slice(dot + 1);
          if (
            inner !== "inputs" &&
            inner !== "output" &&
            !(
              dot >= 0 &&
              (field === "inputs"
                ? output.inputs.includes(entry)
                : field === "decisions" && output.decisions.includes(entry))
            )
          )
            problem = `\`${text}\` isn't a placeholder of this output`;
        }
        if (problem)
          emit("UNDECLARED_TEMPLATE_REF", problem, member.identity, [
            "outputs",
            id,
            "recipe",
            "command",
          ]);
        if (text === "{") break;
      }
    }
    for (const [decisionId, decision] of Object.entries(analysis.decisions))
      for (const [optionId, option] of Object.entries(decision.options))
        for (const [i, id] of option.insights.entries())
          if (!Object.hasOwn(analysis.prior_insights, id))
            emit(
              "INVALID_INSIGHT_REF",
              `\`${id}\` names no prior insight`,
              member.identity,
              ["decisions", decisionId, "options", optionId, "insights", i],
            );
  }
  const graph = new Map<Element, Element[]>();
  for (const [owner, entries] of context.depends)
    graph.set(
      owner,
      entries.map(([target]) => target),
    );
  function back(start: Element, end: Element): boolean {
    const seen = new Set<Element>(),
      todo = [start];
    while (todo.length) {
      const at = todo.shift()!;
      if (at === end) return true;
      if (seen.has(at)) continue;
      seen.add(at);
      todo.push(...(graph.get(at) ?? []));
    }
    return false;
  }
  for (const [owner, entries] of context.depends)
    for (const [target, entry] of entries)
      if (back(target, owner))
        emit(
          "OUTPUT_CYCLE",
          `\`${owner.id}\` depends on itself through \`${entry.written}\``,
          entry.file,
          entry.pointer,
        );
  return out;
}

/** Root universes, effective selections and pins. */
import type { Context, Selection } from "../universes.js";
import { namesOption, ownUniverses, options } from "../universes.js";
import type { Element, Resolution } from "../model.js";
import type { Diagnostic, Location } from "../../reports/types.js";
export const UNIVERSE_CODES = new Set([
  "UNKNOWN_DERIVED_FROM",
  "DERIVED_FROM_CYCLE",
  "UNIVERSES_IN_SUB_ANALYSIS",
  "DUPLICATE_ELEMENT",
  "MISSING_DECISION",
  "UNKNOWN_PIN_UNIVERSE",
  "PIN_NOT_IDENTIFIED",
  "EXCLUDED_OPTION_SELECTED",
]);
export function checkUniverses(context: Context): Diagnostic[] {
  const found: Diagnostic[] = [],
    stack = context.stack;
  const emit = (
    code: string,
    message: string,
    location: Location,
    related: readonly Location[] = [],
  ) => found.push(context.diagnostic(code, message, location, related));
  for (const [member, analysis] of stack.determined())
    for (const [id, universe] of Object.entries(analysis.universes))
      if (universe.derived_from !== undefined) {
        const at = context.at(member.identity, [
            "universes",
            id,
            "derived_from",
          ]),
          parent = analysis.universes[universe.derived_from];
        if (!parent)
          emit(
            "UNKNOWN_DERIVED_FROM",
            `\`${id}\` derives from \`${universe.derived_from}\`, which isn't one of this analysis's own universes`,
            at,
          );
        else {
          const chain = [id];
          while (true) {
            const next = analysis.universes[chain.at(-1)!]?.derived_from,
              entry = next === undefined ? undefined : analysis.universes[next];
            if (!next || !entry) break;
            if (next === id) {
              emit(
                "DERIVED_FROM_CYCLE",
                `\`${id}\`'s chain of derived_from loops (${[...chain, next].join(" → ")})`,
                at,
              );
              break;
            }
            if (chain.includes(next)) break;
            chain.push(next);
          }
        }
      }
  for (const [member] of stack.determined()) {
    const top = member.identity;
    const keys = top.folder ? undefined : stack.keys(top, false);
    for (const universe of ownUniverses(stack, top)) {
      if (top.folder)
        emit(
          "UNIVERSES_IN_SUB_ANALYSIS",
          `Move universe \`${universe.id}\` to the root analysis`,
          context.at(top, ["universes"], universe.id),
        );
      const first = new Map<Element, Resolution>();
      for (const entry of context.written.get(universe)!) {
        if (!entry.element) continue;
        const earlier = first.get(entry.element);
        if (earlier)
          emit(
            "DUPLICATE_ELEMENT",
            `\`${entry.key}\` and \`${earlier.key}\` name the same decision`,
            context.at(top, entry.pointer, entry.key),
            [context.at(top, earlier.pointer, earlier.key)],
          );
        else first.set(entry.element, entry);
      }
      const selection = context.selections.get(universe);
      if (!selection || !keys) continue;
      const pointer = ["universes", universe.id];
      if (context.written.get(universe)!.length) pointer.push("decisions");
      for (const [member, key] of keys) {
        for (const id of Object.keys(stack.analysis(member).decisions)) {
          if (!selection.options(stack.element(member, "decision", id)).size)
            emit(
              "MISSING_DECISION",
              `\`${universe.id}\` selects nothing for \`${[key, id].filter(Boolean).join(".")}\``,
              context.at(top, pointer),
            );
        }
      }
    }
  }
  for (const entry of stack.resolutions) {
    if (entry.pin === undefined || !entry.element) continue;
    const u = context.pins.get(entry);
    if (!u)
      emit(
        "UNKNOWN_PIN_UNIVERSE",
        `The target's repository root has no universe \`${entry.pin}\``,
        context.at(entry.file, entry.pointer),
      );
    else if (context.meaning.hasResult(entry.element, u) === false)
      emit(
        "PIN_NOT_IDENTIFIED",
        `\`${entry.written}\` has no result in the pinned universe`,
        context.at(entry.file, entry.pointer),
      );
  }
  function place(
    selection: Selection,
    entry: Resolution,
  ): [Location, Location[]] {
    const written = context.at(entry.file, entry.pointer, entry.key);
    return selection.own(entry)
      ? [written, []]
      : [
          context.at(selection.universe.analysis, [
            "universes",
            selection.universe.id,
            "derived_from",
          ]),
          [written],
        ];
  }
  for (const selection of context.selections.values())
    if (selection) {
      const universe = selection.universe;
      for (const entry of selection.entries) {
        if (!namesOption(stack, entry)) continue;
        const decision = entry.element!,
          option = entry.option!,
          selected = options(stack, decision)[option]!,
          [at, related] = place(selection, entry);
        const selects = `\`${universe.id}\` ${selection.own(entry) ? "selects" : "inherits"} \`${entry.key}: ${option}\``;
        if (selected.excluded !== undefined)
          emit(
            "EXCLUDED_OPTION_SELECTED",
            `${selects}, which is excluded: ${selected.excluded}`,
            at,
            related,
          );
      }
    }
  return found;
}

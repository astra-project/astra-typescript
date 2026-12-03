/** Pure ASTRA universe, switching and result identity semantics. */
import { diagnostic } from "./documents.js";
import {
  type Stack,
  type Identity,
  type Element,
  type Resolution,
  type At,
  type Pointer,
  identityName,
} from "./model.js";
import type { Diagnostic, Location } from "../reports/types.js";
export type { At } from "./model.js";
export type Truth = boolean | undefined;
export function options(stack: Stack, decision: Element) {
  return stack.analysis(decision.analysis).decisions[decision.id]!.options;
}
export function namesOption(stack: Stack, entry: Resolution): boolean {
  return (
    !!entry.element &&
    entry.option !== undefined &&
    Object.hasOwn(options(stack, entry.element), entry.option)
  );
}
export function ownUniverses(stack: Stack, analysis: Identity): Element[] {
  return Object.keys(stack.analysis(analysis).universes).map((id) =>
    stack.element(analysis, "universe", id),
  );
}
export class Selection {
  constructor(
    readonly universe: Element,
    readonly entries: readonly Resolution[],
  ) {}
  own(entry: Resolution): boolean {
    return entry.owner === this.universe;
  }
  options(decision: Element): Set<string> {
    return new Set(
      this.entries
        .filter((e) => e.element === decision && e.option !== undefined)
        .map((e) => e.option!),
    );
  }
}
export function written(stack: Stack): Map<Element, Resolution[]> {
  const found = new Map<Element, Resolution[]>();
  for (const [m, a] of stack.determined()) {
    for (const id of Object.keys(a.decisions))
      found.set(stack.element(m.identity, "decision", id), []);
    for (const id of Object.keys(a.outputs))
      found.set(stack.element(m.identity, "output", id), []);
    for (const id of Object.keys(a.switches))
      found.set(stack.element(m.identity, "switch", id), []);
    for (const u of ownUniverses(stack, m.identity)) found.set(u, []);
  }
  for (const e of stack.resolutions)
    if (e.owner && found.has(e.owner)) found.get(e.owner)!.push(e);
  return found;
}
export function effectiveSelection(
  stack: Stack,
  universe: Element,
  written: Map<Element, Resolution[]>,
  found: Map<Element, Selection | undefined>,
  deriving: readonly Element[] = [],
): Selection | undefined {
  if (found.has(universe)) return found.get(universe);
  const analysis = stack.analysis(universe.analysis);
  const own = written.get(universe) ?? [];
  const named = analysis.universes[universe.id]!.derived_from;
  let result: Selection | undefined;
  if (named === undefined) result = new Selection(universe, own);
  else {
    const parent = stack.element(universe.analysis, "universe", named);
    const entry = analysis.universes[named];
    if (entry && ![...deriving, universe].includes(parent)) {
      const inherited = effectiveSelection(stack, parent, written, found, [
        ...deriving,
        universe,
      ]);
      if (inherited) {
        const kept = inherited.entries.filter(
          (e) =>
            !own.some(
              (m) =>
                (m.element !== undefined && m.element === e.element) ||
                m.key === e.key,
            ),
        );
        result = new Selection(universe, [...kept, ...own]);
      }
    }
  }
  found.set(universe, result);
  return result;
}
export function selections(
  stack: Stack,
  w: Map<Element, Resolution[]>,
): Map<Element, Selection | undefined> {
  const found = new Map<Element, Selection | undefined>();
  for (const [m] of stack.determined())
    for (const u of ownUniverses(stack, m.identity))
      effectiveSelection(stack, u, w, found);
  return found;
}
function pins(stack: Stack): Map<Resolution, Element> {
  const found = new Map<Resolution, Element>();
  for (const entry of stack.resolutions) {
    if (entry.pin === undefined || !entry.element) continue;
    const top = stack.identity("", entry.element.analysis.commit);
    if (Object.hasOwn(stack.analysis(top).universes, entry.pin))
      found.set(entry, stack.element(top, "universe", entry.pin));
  }
  return found;
}
export function perUniverse(stack: Stack): Set<Element> {
  const found = new Set<Element>();
  for (const [m, a] of stack.determined())
    for (const [id, o] of Object.entries(a.outputs))
      if (o.decisions.length)
        found.add(stack.element(m.identity, "output", id));
  const reads = stack.resolutions.filter(
    (e) => e.field === "inputs" && e.pin === undefined,
  );
  let grown = true;
  while (grown) {
    grown = false;
    for (const e of reads)
      if (
        e.owner &&
        !found.has(e.owner) &&
        e.element &&
        (found.has(e.element) || e.element.kind === "switch")
      ) {
        found.add(e.owner);
        grown = true;
      }
  }
  return found;
}
export type Depends = Map<Element, readonly (readonly [Element, Resolution])[]>;
export function depends(stack: Stack): Depends {
  const found = new Map<Element, [Element, Resolution][]>();
  for (const e of stack.resolutions)
    if (
      (e.field === "inputs" || e.field === "case") &&
      e.element &&
      (e.element.kind === "output" || e.element.kind === "switch")
    ) {
      const list = found.get(e.owner!) ?? [];
      list.push([e.element, e]);
      found.set(e.owner!, list);
    }
  return found;
}
export function cycles(depends: Depends): Set<Element> {
  const found = new Set<Element>();
  for (const start of depends.keys()) {
    const seen = new Set<Element>(),
      todo = (depends.get(start) ?? []).map(([e]) => e);
    while (todo.length) {
      const current = todo.pop()!;
      if (current === start) {
        found.add(start);
        break;
      }
      if (!seen.has(current)) {
        seen.add(current);
        todo.push(...(depends.get(current) ?? []).map(([e]) => e));
      }
    }
  }
  return found;
}
export interface Identified {
  readonly output: Element;
  readonly universe?: Element;
}
export interface Place {
  readonly name: string;
  readonly address: string;
  readonly record: string;
  readonly bytes: string;
}
const join = (...parts: string[]) => parts.filter((p) => p !== "").join("/");
export function place(stack: Stack, result: Identified): Place {
  const { analysis, id } = result.output;
  const format = stack.analysis(analysis).outputs[id]!.format;
  const universe = result.universe?.id;
  const file = join(universe ?? "", `${id}.${format}`);
  return {
    name: id,
    address: universe === undefined ? id : `${id}#${universe}`,
    record: join(analysis.folder, ".astra/records", file + ".json"),
    bytes: join(analysis.folder, "results", file),
  };
}
export function readIn(
  entry: Resolution,
  universe: Element | undefined,
  pinned: Map<Resolution, Element>,
  per: Set<Element>,
): Element | undefined {
  const element = entry.element;
  if (!element || (element.kind !== "switch" && !per.has(element)))
    return undefined;
  return entry.pin === undefined ? universe : pinned.get(entry);
}
export interface Taken {
  readonly option: string;
  readonly case?: Resolution;
}
export interface Step {
  readonly switch: Element;
  readonly universe: Element;
  readonly option: string;
  readonly case: Resolution;
}
export class Through {
  constructor(
    readonly entry: Resolution,
    readonly target: Element,
    readonly universe: Element | undefined,
    readonly steps: readonly Step[],
  ) {}
}
export interface Cause {
  readonly switch: Element;
  readonly universe: Element;
  readonly option: string;
}
export const both = (a: Truth, b: Truth): Truth =>
  a === false || b === false
    ? false
    : a === undefined || b === undefined
      ? undefined
      : true;
export class Meaning {
  private readonly takenCache = new Map<At, Taken | undefined>();
  private readonly resultCache = new Map<At, Truth>();
  constructor(
    readonly stack: Stack,
    readonly written: Map<Element, Resolution[]>,
    readonly selections: Map<Element, Selection | undefined>,
    readonly pinned: Map<Resolution, Element>,
    readonly perUniverse: Set<Element>,
    readonly cycles: Set<Element>,
  ) {}
  taken(switch_: Element, universe?: Element): Taken | undefined {
    const key = this.stack.at(switch_, universe);
    if (!this.takenCache.has(key))
      this.takenCache.set(key, this.take(switch_, universe));
    return this.takenCache.get(key);
  }
  private take(switch_: Element, universe?: Element): Taken | undefined {
    const selection = universe && this.selections.get(universe);
    if (this.cycles.has(switch_) || !selection) return undefined;
    const resolved = this.stack.switches.get(switch_)!,
      decision = resolved.decision.element;
    if (!decision) return undefined;
    const selected = [...selection.options(decision)];
    if (selected.length !== 1) return undefined;
    const option = selected[0]!,
      known = options(this.stack, decision);
    if (!Object.hasOwn(known, option) || known[option]!.excluded !== undefined)
      return undefined;
    const case_ = resolved.cases.get(option);
    if (
      !case_ &&
      [...resolved.cases.keys()].some((k) => !Object.hasOwn(known, k))
    )
      return undefined;
    return { option, ...(case_ ? { case: case_ } : {}) };
  }
  hasResult(element: Element, universe?: Element): Truth {
    const key = this.stack.at(element, universe);
    if (!this.resultCache.has(key)) {
      this.resultCache.set(key, undefined);
      this.resultCache.set(key, this.judged(element, universe));
    }
    return this.resultCache.get(key);
  }
  private judged(element: Element, universe?: Element): Truth {
    if (this.cycles.has(element)) return undefined;
    if (
      element.kind === "input" ||
      (element.kind === "output" && !this.perUniverse.has(element))
    )
      return true;
    if (!universe || !this.selections.get(universe)) return undefined;
    if (element.kind === "switch") {
      const taken = this.taken(element, universe);
      if (!taken) return undefined;
      if (!taken.case) return false;
      // The pinned case is judged at its own reference by PIN_NOT_IDENTIFIED.
      if (taken.case.pin !== undefined)
        return this.pinned.has(taken.case) ? true : undefined;
      return this.reads(taken.case, universe);
    }
    let found: Truth = true;
    for (const e of this.written.get(element) ?? [])
      if (e.field === "inputs" && e.pin === undefined)
        found = both(found, this.reads(e, universe));
    return found;
  }
  private reads(entry: Resolution, universe: Element): Truth {
    if (!entry.element || (entry.pin !== undefined && !this.pinned.get(entry)))
      return undefined;
    return this.hasResult(
      entry.element,
      readIn(entry, universe, this.pinned, this.perUniverse),
    );
  }
  cause(element: Element, universe?: Element): Cause | undefined {
    if (this.hasResult(element, universe) !== false || !universe)
      return undefined;
    if (element.kind === "switch") {
      const taken = this.taken(element, universe)!;
      if (!taken.case)
        return { switch: element, universe, option: taken.option };
      return this.cause(
        taken.case.element!,
        readIn(taken.case, universe, this.pinned, this.perUniverse),
      );
    }
    for (const e of this.written.get(element) ?? [])
      if (
        e.field === "inputs" &&
        e.pin === undefined &&
        this.reads(e, universe) === false
      )
        return this.cause(
          e.element!,
          readIn(e, universe, this.pinned, this.perUniverse),
        );
    return undefined;
  }
  through(entry: Resolution, universe?: Element): Through | undefined {
    const steps: Step[] = [];
    let current = entry,
      at = universe;
    const seen = new Set<Element>();
    while (true) {
      const e = current.element;
      if (!e || (current.pin !== undefined && !this.pinned.get(current)))
        return undefined;
      at = readIn(current, at, this.pinned, this.perUniverse);
      if (e.kind !== "switch") {
        if (this.perUniverse.has(e) && !at) return undefined;
        return new Through(entry, e, at, steps);
      }
      if (seen.has(e)) return undefined;
      seen.add(e);
      const taken = this.taken(e, at);
      if (!at || !taken?.case) return undefined;
      steps.push({
        switch: e,
        universe: at,
        option: taken.option,
        case: taken.case,
      });
      current = taken.case;
    }
  }
}
/** Current outputs and the committed results they read or cite, dependencies first. */
export function identified(context: Context): Map<At, Identified> {
  const { stack, meaning, perUniverse, written } = context;
  const universes = ownUniverses(stack, stack.root);
  const found = new Map<At, Identified>();
  function add(output: Element, universe?: Element) {
    const at = stack.at(output, universe);
    if (found.has(at) || meaning.hasResult(output, universe) !== true) return;
    for (const entry of written.get(output) ?? []) {
      if (entry.field !== "inputs") continue;
      const read = meaning.through(entry, universe);
      if (read?.target.kind === "output") add(read.target, read.universe);
    }
    found.set(at, { output, universe });
  }
  for (const [member, analysis] of stack.determined()) {
    if (member.identity.commit !== stack.root.commit) continue;
    for (const id of Object.keys(analysis.outputs)) {
      const output = stack.element(member.identity, "output", id);
      for (const u of perUniverse.has(output) ? universes : [undefined])
        add(output, u);
    }
  }
  for (const entry of stack.resolutions) {
    if (
      entry.field !== "artifact" ||
      entry.file.commit !== stack.root.commit ||
      !entry.element
    )
      continue;
    for (const u of entry.pin === undefined && perUniverse.has(entry.element)
      ? universes
      : [context.pins.get(entry)]) {
      const read = meaning.through(entry, u);
      if (read) add(read.target, read.universe);
    }
  }
  return found;
}

export class Context {
  readonly written;
  readonly selections;
  readonly pins;
  readonly perUniverse;
  readonly depends;
  readonly cycles;
  readonly meaning;
  constructor(readonly stack: Stack) {
    this.written = written(stack);
    this.selections = selections(stack, this.written);
    this.pins = pins(stack);
    this.perUniverse = perUniverse(stack);
    this.depends = depends(stack);
    this.cycles = cycles(this.depends);
    this.meaning = new Meaning(
      stack,
      this.written,
      this.selections,
      this.pins,
      this.perUniverse,
      this.cycles,
    );
  }
  at(identity: Identity, pointer: Pointer, key?: string): Location {
    return this.stack.location(identity, pointer, key);
  }
  diagnostic(
    code: string,
    message: string,
    location: Location,
    related: readonly Location[] = [],
  ): Diagnostic {
    return diagnostic(code, message, location, related);
  }
  named(universes: Iterable<Element>, file: Identity): string {
    const groups = new Map<Identity, string[]>();
    for (const u of universes) {
      const ids = groups.get(u.analysis) ?? [];
      ids.push("`" + u.id + "`");
      groups.set(u.analysis, ids);
    }
    const list = (xs: string[]) =>
      xs.length < 2
        ? (xs[0] ?? "")
        : xs.slice(0, -1).join(", ") + " and " + xs.at(-1);
    return list(
      [...groups].map(([a, ids]) =>
        a === file ? list(ids) : `${list(ids)} of \`${identityName(a)}\``,
      ),
    );
  }
}

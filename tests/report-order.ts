import { reportSchema } from "../src/reports/schema.js";

type Node = Record<string, any>;
const definitions = reportSchema.$defs as Record<string, Node>;

/**
 * Where a report's objects hold their keys in another order than the data model's fields.
 * The report schema lists each class's fields in the order of the Python dataclass, which
 * is the order astra-tools' `to_json` writes them in. A key the model lacks is reported too.
 */
export function misordered(report: { schema_version: string }): string[] {
  const root = Object.entries(definitions).find(
    ([, node]) =>
      node.properties.schema_version?.const === report.schema_version,
  );
  if (!root) throw new Error(`Unknown report: ${report.schema_version}`);
  const found: string[] = [];
  const walk = (node: Node, value: any, at: string): void => {
    if (node.$ref) {
      const name = node.$ref.slice("#/$defs/".length);
      const fields = Object.keys(definitions[name]!.properties);
      const keys = Object.keys(value);
      const expected = fields.filter((field) => keys.includes(field));
      if (keys.join() !== expected.join())
        found.push(
          `${at || "/"} (${name}): [${keys.join(", ")}], where the model has [${expected.join(", ")}]`,
        );
      for (const field of expected)
        walk(
          definitions[name]!.properties[field],
          value[field],
          `${at}/${field}`,
        );
    } else if (node.type === "array")
      value.forEach((item: unknown, index: number) =>
        walk(node.items, item, `${at}/${index}`),
      );
    else if (node.type === "object")
      for (const [key, item] of Object.entries(value))
        walk(node.additionalProperties, item, `${at}/${key}`);
  };
  walk({ $ref: `#/$defs/${root[0]}` }, report, "");
  return found;
}

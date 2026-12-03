/** POSIX relative path calculation without filesystem access. */
export function relativePath(from: string, to: string): string {
  const source = from === "." || from === "" ? [] : from.split("/");
  const target = to === "." || to === "" ? [] : to.split("/");
  let common = 0;
  while (common < source.length && source[common] === target[common])
    common += 1;
  return (
    [...source.slice(common).map(() => ".."), ...target.slice(common)].join(
      "/",
    ) || "."
  );
}

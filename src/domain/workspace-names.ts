/** The longest name the host keeps for a workspace. */
const longest = 120;

/**
 * `name`, or else the first of `name (2)`, `name (3)`… that no saved workspace has:
 * the name offered for a new workspace never repeats one the host would refuse.
 */
export function freeName(name: string, taken: readonly string[]) {
  const used = new Set(taken);
  const base = name.trim().slice(0, longest);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const numbered = `${base.slice(0, longest - 10).trimEnd()} (${n})`;
    if (!used.has(numbered)) return numbered;
  }
}

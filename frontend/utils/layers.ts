/**
 * Sort services into columns for the dependency graph: those that depend on
 * nothing first, and every other one to the right of all it depends on.
 * In a cycle no such order exists; there, one link points backwards.
 */
export function layers(ids: string[], dependencies: { serviceId: string; dependsOn: string }[]): string[][] {
  const needs = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const { serviceId, dependsOn } of dependencies) needs.get(serviceId)?.push(dependsOn);

  const depth = new Map<string, number>();
  const open = new Set<string>();
  function depthOf(id: string): number {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (open.has(id)) return -1; // back where we started: a cycle
    open.add(id);
    const result = 1 + Math.max(-1, ...(needs.get(id) ?? []).map(depthOf));
    open.delete(id);
    depth.set(id, result);
    return result;
  }

  const columns: string[][] = [];
  for (const id of ids) (columns[depthOf(id)] ??= []).push(id);
  return columns.filter(Boolean);
}

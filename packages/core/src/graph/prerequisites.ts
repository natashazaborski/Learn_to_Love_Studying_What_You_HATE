/**
 * Prerequisite graph utilities. Prerequisite edges used for ordering must form
 * a DAG; general relationships (related, contrasts_with, …) may contain cycles
 * and are ignored here.
 */

export interface Edge {
  from: string;
  to: string;
}

function adjacency(edges: readonly Edge[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const { from, to } of edges) {
    const list = map.get(from);
    if (list) list.push(to);
    else map.set(from, [to]);
  }
  return map;
}

/** True if `to` can already reach `from`, i.e. adding from→to would close a cycle. */
export function wouldCreateCycle(edges: readonly Edge[], candidate: Edge): boolean {
  if (candidate.from === candidate.to) return true;
  const adj = adjacency(edges);
  const stack = [candidate.to];
  const seen = new Set<string>();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node === candidate.from) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const next of adj.get(node) ?? []) stack.push(next);
  }
  return false;
}

/** Returns one cycle (as a node list ending where it started) or null. */
export function findCycle(nodes: readonly string[], edges: readonly Edge[]): string[] | null {
  const adj = adjacency(edges);
  const state = new Map<string, 'visiting' | 'done'>();
  const path: string[] = [];
  const visit = (node: string): string[] | null => {
    state.set(node, 'visiting');
    path.push(node);
    for (const next of adj.get(node) ?? []) {
      if (state.get(next) === 'visiting') return [...path.slice(path.indexOf(next)), next];
      if (!state.has(next)) {
        const found = visit(next);
        if (found) return found;
      }
    }
    path.pop();
    state.set(node, 'done');
    return null;
  };
  for (const node of [...nodes].sort()) {
    if (!state.has(node)) {
      const found = visit(node);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Accepts candidate prerequisite edges in order, skipping duplicates, self
 * loops and any edge that would create a cycle. Earlier candidates win, so
 * callers should pass student and high-confidence edges first.
 */
export function acceptAcyclic<T extends Edge>(existing: readonly Edge[], candidates: readonly T[]): { accepted: T[]; blocked: T[] } {
  const current: Edge[] = [...existing];
  const keys = new Set(current.map((e) => `${e.from}>${e.to}`));
  const accepted: T[] = [];
  const blocked: T[] = [];
  for (const edge of candidates) {
    const keyOf = `${edge.from}>${edge.to}`;
    if (keys.has(keyOf)) continue;
    if (wouldCreateCycle(current, edge)) {
      blocked.push(edge);
      continue;
    }
    current.push(edge);
    keys.add(keyOf);
    accepted.push(edge);
  }
  return { accepted, blocked };
}

/**
 * Deterministic prerequisite-aware order (Kahn's algorithm). Among concepts
 * whose prerequisites are satisfied, `compare` decides (e.g. priority, then title).
 * Throws if the edges contain a cycle.
 */
export function topologicalOrder(nodes: readonly string[], edges: readonly Edge[], compare: (a: string, b: string) => number): string[] {
  const nodeSet = new Set(nodes);
  const relevant = edges.filter((e) => nodeSet.has(e.from) && nodeSet.has(e.to));
  const indegree = new Map(nodes.map((n) => [n, 0]));
  for (const e of relevant) indegree.set(e.to, (indegree.get(e.to) ?? 0) + 1);
  const adj = adjacency(relevant);
  const ready = nodes.filter((n) => indegree.get(n) === 0).sort(compare);
  const order: string[] = [];
  while (ready.length > 0) {
    const node = ready.shift()!;
    order.push(node);
    for (const next of adj.get(node) ?? []) {
      const remaining = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, remaining);
      if (remaining === 0) {
        ready.push(next);
        ready.sort(compare);
      }
    }
  }
  if (order.length !== nodes.length) throw new Error('Prerequisite graph contains a cycle');
  return order;
}

/** Number of concepts that (transitively) depend on each concept. */
export function dependentCounts(nodes: readonly string[], edges: readonly Edge[]): Map<string, number> {
  const adj = adjacency(edges);
  const result = new Map<string, number>();
  for (const node of nodes) {
    const seen = new Set<string>();
    const stack = [...(adj.get(node) ?? [])];
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (seen.has(next)) continue;
      seen.add(next);
      stack.push(...(adj.get(next) ?? []));
    }
    result.set(node, seen.size);
  }
  return result;
}

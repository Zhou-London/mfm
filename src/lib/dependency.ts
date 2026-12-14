/**
 * The one structural rule of a map: it is a dependency tree. A node's parent is something it builds on,
 * and everything a node builds on is one of its ancestors — there are no cross links.
 */

export interface DependencyItem {
  key: string;
  /** resolved parent; null only for the root */
  parent: string | null;
  /** keys this node says it builds on */
  requires: readonly string[];
}

export interface DependencyResult {
  /** parent of every key after restructuring (root → null) */
  parentOf: Map<string, string | null>;
  /** branches moved under a prerequisite they were not below */
  moved: number;
  /** nodes lifted out from under ancestors that nothing in their branch builds on */
  lifted: number;
  /** requirements that cannot hold (unknown key, or a node requiring its own descendant) */
  dropped: number;
}

/**
 * Restructure a tree until every requirement is an ancestor of the node that states it.
 *
 * A requirement in another branch is repaired by moving the requiring node's branch (from just below the
 * point where the two branches meet) under the required node. A move only ever adds ancestors, so
 * requirements that already hold keep holding and one pass over the items is enough. With `tighten`,
 * what remains above a node is there only because something in its branch builds on it.
 *
 * `items` must form a tree rooted at `rootKey`. The root itself is the map's title, never a requirement.
 */
export function enforceDependencies(
  items: readonly DependencyItem[],
  rootKey: string,
  /**
   * Tighten only when the stated requirements have been checked for completeness: lifting a node away
   * from an ancestor it silently relied on would break the very rule this function enforces.
   */
  { tighten = false }: { tighten?: boolean } = {},
): DependencyResult {
  const parentOf = new Map<string, string | null>(items.map((i) => [i.key, i.parent]));
  parentOf.set(rootKey, null);

  const isAncestorOrSelf = (candidate: string, of: string): boolean => {
    for (let cur: string | null = of, guard = 0; cur !== null && guard <= parentOf.size; guard++) {
      if (cur === candidate) return true;
      cur = parentOf.get(cur) ?? null;
    }
    return false;
  };

  let moved = 0;
  let dropped = 0;
  for (const item of items) {
    if (item.key === rootKey) continue;
    for (const required of new Set(item.requires)) {
      if (required === rootKey || required === item.key) continue;
      if (!parentOf.has(required)) {
        dropped++;
        continue;
      }
      if (isAncestorOrSelf(required, item.key)) continue;
      if (isAncestorOrSelf(item.key, required)) {
        // The required node sits below this one: the two claims contradict each other.
        dropped++;
        continue;
      }
      // Top of this node's branch below where it meets the required node's branch.
      let branch = item.key;
      for (;;) {
        const up = parentOf.get(branch) ?? null;
        if (up === null || isAncestorOrSelf(up, required)) break;
        branch = up;
      }
      parentOf.set(branch, required);
      moved++;
    }
  }

  // Tighten: every node sits directly under the deepest ancestor that it, or anything in its branch,
  // builds on. Ancestors nothing in the branch needs were only there by accident of placement, and a
  // chain that is not a dependency chain misleads the learner about what must come first.
  // Skipped when no requirement is stated at all: then the given parents are the only dependencies known.
  let lifted = 0;
  if (tighten && items.some((i) => i.requires.length > 0)) {
    const childrenOf = new Map<string, string[]>();
    for (const [key, parent] of parentOf) {
      if (parent !== null) childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), key]);
    }
    const requiresOf = new Map(items.map((i) => [i.key, i.requires]));
    const needs = new Map<string, Set<string>>();
    const collect = (key: string): Set<string> => {
      const all = new Set(requiresOf.get(key) ?? []);
      for (const child of childrenOf.get(key) ?? []) for (const r of collect(child)) all.add(r);
      needs.set(key, all);
      return all;
    };
    collect(rootKey);
    // Top-down, so a node's ancestors are final when it is placed. Branches move whole, so `needs` stays valid.
    const queue = [...(childrenOf.get(rootKey) ?? [])];
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      const parent = parentOf.get(key) ?? rootKey;
      let target = parent;
      while (target !== rootKey && !needs.get(key)!.has(target)) target = parentOf.get(target) ?? rootKey;
      if (target !== parent) {
        parentOf.set(key, target);
        lifted++;
      }
      queue.push(...(childrenOf.get(key) ?? []));
    }
  }
  return { parentOf, moved, lifted, dropped };
}

/** Requirements that are not ancestors — empty for a valid dependency tree. */
export function dependencyViolations(items: readonly DependencyItem[], rootKey: string): { key: string; requires: string }[] {
  const parentOf = new Map<string, string | null>(items.map((i) => [i.key, i.parent]));
  const out: { key: string; requires: string }[] = [];
  for (const item of items) {
    const ancestors = new Set<string>();
    for (let cur = parentOf.get(item.key) ?? null, guard = 0; cur !== null && guard <= parentOf.size; guard++) {
      ancestors.add(cur);
      cur = parentOf.get(cur) ?? null;
    }
    for (const required of new Set(item.requires)) {
      if (required === rootKey || required === item.key || !parentOf.has(required)) continue;
      if (!ancestors.has(required)) out.push({ key: item.key, requires: required });
    }
  }
  return out;
}

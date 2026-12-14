import type { NodeDTO } from "@/lib/contracts";
import { childrenIndex, nodeSize, type NodeSize } from "@/lib/graph";

export type Positions = Record<string, { x: number; y: number }>;

/** Horizontal gap between depth columns, and vertical gap between neighbouring subtrees. */
const COLUMN_GAP = 72;
const ROW_GAP = 14;

/**
 * Tidy left→right dependency tree: one left-aligned column per depth (how much a node builds on),
 * children stacked in learning order, each parent centred on what it unlocks.
 */
export function layoutTree(nodes: NodeDTO[], hiddenCounts: ReadonlyMap<string, number> = new Map()): Positions {
  if (nodes.length === 0) return {};
  const index = childrenIndex(nodes);
  const ids = new Set(nodes.map((n) => n.id));
  // A node whose parent is not shown is laid out as a root of its own.
  const roots = nodes
    .filter((n) => n.parentId === null || !ids.has(n.parentId))
    .sort((a, b) => a.order - b.order);
  const sizes = new Map<string, NodeSize>(nodes.map((n) => [n.id, nodeSize(n, hiddenCounts.get(n.id) ?? 0)]));

  // Column x per depth: each column is as wide as its widest node.
  const depthOf = new Map<string, number>();
  const columnWidth: number[] = [];
  const visitDepth = (n: NodeDTO, depth: number) => {
    depthOf.set(n.id, depth);
    columnWidth[depth] = Math.max(columnWidth[depth] ?? 0, sizes.get(n.id)!.width);
    for (const c of index.get(n.id) ?? []) visitDepth(c, depth + 1);
  };
  roots.forEach((r) => visitDepth(r, 0));
  const columnX: number[] = [];
  columnWidth.forEach((w, d) => (columnX[d] = d === 0 ? 0 : columnX[d - 1] + columnWidth[d - 1] + COLUMN_GAP));

  // Subtree heights, then top-down placement.
  const span = new Map<string, number>();
  const measure = (n: NodeDTO): number => {
    const kids = index.get(n.id) ?? [];
    const own = sizes.get(n.id)!.height;
    const childSpan = kids.reduce((sum, c, i) => sum + measure(c) + (i ? ROW_GAP : 0), 0);
    const total = Math.max(own, childSpan);
    span.set(n.id, total);
    return total;
  };

  const positions: Positions = {};
  const place = (n: NodeDTO, top: number) => {
    const total = span.get(n.id)!;
    const { height } = sizes.get(n.id)!;
    positions[n.id] = { x: columnX[depthOf.get(n.id)!], y: top + (total - height) / 2 };
    const kids = index.get(n.id) ?? [];
    const childSpan = kids.reduce((sum, c, i) => sum + span.get(c.id)! + (i ? ROW_GAP : 0), 0);
    let y = top + (total - childSpan) / 2;
    for (const c of kids) {
      place(c, y);
      y += span.get(c.id)! + ROW_GAP;
    }
  };

  let top = 0;
  for (const r of roots) {
    measure(r);
    place(r, top);
    top += span.get(r.id)! + ROW_GAP * 4;
  }
  return positions;
}

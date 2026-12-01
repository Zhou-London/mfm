import type { EdgeDTO, NodeDTO } from "@/lib/contracts";

export interface NodeSize {
  width: number;
  height: number;
}

/** Visual width units: CJK glyphs ≈ 1em, latin ≈ 0.55em. */
function textUnits(text: string): number {
  let units = 0;
  for (const ch of text) units += /[⺀-￿]/.test(ch) ? 1 : 0.56;
  return units;
}

export function nodeSize(node: NodeDTO): NodeSize {
  const isRoot = node.parentId === null;
  const font = isRoot ? 17 : 14;
  const maxWidth = isRoot ? 300 : 260;
  const textWidth = textUnits(node.title) * font;
  const width = Math.round(Math.min(maxWidth, Math.max(isRoot ? 180 : 130, textWidth + (isRoot ? 124 : 100))));
  const lines = Math.min(2, Math.ceil(textWidth / (width - (isRoot ? 124 : 100))) || 1);
  const height = (isRoot ? 52 : 40) + (lines - 1) * (font + 4) + 10;
  return { width, height };
}

export function childrenIndex(nodes: NodeDTO[]): Map<string | null, NodeDTO[]> {
  const index = new Map<string | null, NodeDTO[]>();
  for (const n of nodes) {
    const list = index.get(n.parentId) ?? [];
    list.push(n);
    index.set(n.parentId, list);
  }
  for (const list of index.values()) list.sort((a, b) => a.order - b.order);
  return index;
}

/** For every node, number of hidden nodes in its subtree. */
export function hiddenDescendants(nodes: NodeDTO[], isHidden: (n: NodeDTO) => boolean) {
  const index = childrenIndex(nodes);
  const result = new Map<string, number>();
  const visit = (n: NodeDTO): number => {
    let count = 0;
    for (const c of index.get(n.id) ?? []) count += (isHidden(c) ? 1 : 0) + visit(c);
    result.set(n.id, count);
    return count;
  };
  for (const root of index.get(null) ?? []) visit(root);
  return result;
}

export function ancestry(nodes: NodeDTO[], nodeId: string): NodeDTO[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const path: NodeDTO[] = [];
  let cur = byId.get(nodeId);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    path.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return path;
}

export function visibleEdges(edges: EdgeDTO[], visible: Set<string>) {
  return edges.filter((e) => visible.has(e.source) && visible.has(e.target));
}

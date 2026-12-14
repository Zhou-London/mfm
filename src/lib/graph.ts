import type { NodeDTO } from "@/lib/contracts";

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

/** Width of a node's row of stars (12px each, 1px apart); the spinner of a running job takes the same slot. */
const starSlot = (levels: number) => Math.max(16, levels * 13 - 1);

/**
 * Rendered size of a node. Chrome = horizontal padding + border, the slot for the stars (or the spinner,
 * so a running job never reflows the map) and the +N chip when the node has hidden descendants.
 */
export function nodeSize(node: NodeDTO, hiddenCount = 0): NodeSize {
  const isRoot = node.parentId === null;
  const font = isRoot ? 17 : 14;
  const maxWidth = isRoot ? 320 : 280;
  const textWidth = textUnits(node.title) * font;
  const chrome = (isRoot ? 34 : 26) + 8 + starSlot(node.levels) + (hiddenCount > 0 ? 40 : 0);
  const width = Math.round(Math.min(maxWidth, Math.max(isRoot ? 160 : 110, textWidth + chrome)));
  const lines = Math.min(2, Math.ceil(textWidth / (width - chrome)) || 1);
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

/**
 * For every node, the hidden nodes that hang off it with no visible node in between: where the map
 * continues from here. A hidden node further down is counted once, at the visible node it hangs off.
 */
export function hiddenDescendants(nodes: NodeDTO[], isHidden: (n: NodeDTO) => boolean) {
  const index = childrenIndex(nodes);
  const result = new Map<string, number>();
  const visit = (n: NodeDTO): number => {
    let count = 0;
    for (const c of index.get(n.id) ?? []) {
      const below = visit(c);
      if (isHidden(c)) count += 1 + below;
    }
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

/* ---------- Progress: stars, and what they unlock ---------- */

/** What the rules below need to know about a node; rows on the server and DTOs in the browser both fit. */
export interface Progress {
  parentId: string | null;
  levels: number;
  stars: number;
  quizPassed: boolean;
}

/** gold: every level of the lesson is finished · rainbow: gold, and the quiz passed */
export type Tier = "none" | "gold" | "rainbow";

export function tierOf(node: Progress): Tier {
  if (node.levels === 0 || node.stars < node.levels) return "none";
  return node.quizPassed ? "rainbow" : "gold";
}

/**
 * Whether a node can be started: the node it builds on has its first star. Nodes directly under the
 * root (the map's title) are starting points. `parent` is the node it builds on, if it is known.
 */
export function isReady(node: Progress, parent: Progress | undefined): boolean {
  return node.parentId === null || !parent || parent.parentId === null || parent.stars >= 1;
}

/**
 * Whether star `level` can be earned now. Stars come in order, and a level leans on the same level of
 * the node it builds on (or on that node's last level, when its lesson is shorter). So the map can be
 * walked twice: once through the first level of everything, and again deeper.
 */
export function canEarn(node: Progress, level: number, parent: Progress | undefined): boolean {
  if (node.parentId === null || level < 1 || level > node.levels || node.stars !== level - 1) return false;
  return !parent || parent.parentId === null || parent.stars >= Math.min(level, parent.levels);
}

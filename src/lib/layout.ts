import type { ELK as ElkInstance } from "elkjs/lib/elk-api";
import type { EdgeDTO, NodeDTO } from "@/lib/contracts";
import { nodeSize } from "@/lib/graph";

export type Positions = Record<string, { x: number; y: number }>;

let elkPromise: Promise<ElkInstance> | null = null;

function getElk() {
  elkPromise ??= import("elkjs/lib/elk.bundled.js").then(({ default: ELK }) => new ELK());
  return elkPromise;
}

/** Layered left→right layout over tree edges; model order keeps the learning order top→bottom. */
export async function layoutGraph(nodes: NodeDTO[], edges: EdgeDTO[]): Promise<Positions> {
  if (nodes.length === 0) return {};
  const elk = await getElk();
  const ids = new Set(nodes.map((n) => n.id));
  const sorted = [...nodes].sort((a, b) => a.order - b.order);
  const graph = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.layered.spacing.nodeNodeBetweenLayers": "72",
      "elk.spacing.nodeNode": "22",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.separateConnectedComponents": "false",
    },
    children: sorted.map((n) => ({ id: n.id, ...nodeSize(n) })),
    edges: edges
      .filter((e) => e.kind === "tree" && ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  });
  const positions: Positions = {};
  for (const c of graph.children ?? []) positions[c.id] = { x: c.x ?? 0, y: c.y ?? 0 };
  return positions;
}

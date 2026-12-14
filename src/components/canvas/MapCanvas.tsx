"use client";

import {
  Controls,
  getViewportForBounds,
  MarkerType,
  ReactFlow,
  useReactFlow,
  type Edge,
  type NodeTypes,
} from "@xyflow/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ConceptNode, type ConceptNodeType } from "@/components/canvas/ConceptNode";
import type { NodeDTO } from "@/lib/contracts";
import { isReady, nodeSize, tierOf } from "@/lib/graph";
import { layoutTree, type Positions } from "@/lib/layout";

const nodeTypes: NodeTypes = { concept: ConceptNode };
const FIT_PADDING = { top: "76px", bottom: "48px", left: "64px", right: "64px" } as const;
/** Below this zoom node titles stop being readable, so a map that needs less is not shrunk to fit. */
const READABLE_ZOOM = 0.8;
const ARROW = { type: MarkerType.ArrowClosed, width: 14, height: 14 } as const;

function boundsOf(nodes: ConceptNodeType[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) {
    x0 = Math.min(x0, n.position.x);
    y0 = Math.min(y0, n.position.y);
    x1 = Math.max(x1, n.position.x + (n.width ?? 0));
    y1 = Math.max(y1, n.position.y + (n.height ?? 0));
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export interface ViewRequest {
  /** node to pan to; null = fit the whole map */
  nodeId: string | null;
  token: number;
}

interface Props {
  nodes: NodeDTO[];
  hiddenCounts: Map<string, number>;
  busyIds: Set<string>;
  /** Node currently grown into the detail card. */
  expandedId: string | null;
  /** Hold view requests (the last one wins) until released, so the map stays put under the card. */
  holdView: boolean;
  onSelect: (nodeId: string) => void;
  onPaneClick?: () => void;
  view: ViewRequest;
  children?: ReactNode;
}

export function MapCanvas({
  nodes,
  hiddenCounts,
  busyIds,
  expandedId,
  holdView,
  onSelect,
  onPaneClick,
  view,
  children,
}: Props) {
  const flow = useReactFlow();
  // Own measurement: React Flow's store lags behind layout changes such as the node panel opening.
  const wrapper = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setPane((p) => (p.width === width && p.height === height ? p : { width, height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const paneWidth = pane.width;
  const paneHeight = pane.height;
  // Synchronous and cheap; recomputed whenever the visible nodes change.
  const positions = useMemo<Positions>(() => layoutTree(nodes, hiddenCounts), [nodes, hiddenCounts]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  /** The hovered node and everything it builds on: its path back to the root. */
  const chain = useMemo(() => {
    const ids = new Set<string>();
    for (let cur = hoveredId ? byId.get(hoveredId) : undefined; cur && !ids.has(cur.id); ) {
      ids.add(cur.id);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return ids;
  }, [byId, hoveredId]);

  const flowNodes = useMemo<ConceptNodeType[]>(() => {
    const result: ConceptNodeType[] = [];
    for (const n of nodes) {
      const position = positions[n.id];
      if (!position) continue;
      const size = nodeSize(n, hiddenCounts.get(n.id) ?? 0);
      result.push({
        id: n.id,
        type: "concept",
        position,
        width: size.width,
        height: size.height,
        data: {
          title: n.title,
          isRoot: n.parentId === null,
          levels: n.levels,
          stars: n.stars,
          tier: tierOf(n),
          ready: isReady(n, n.parentId ? byId.get(n.parentId) : undefined),
          hiddenCount: hiddenCounts.get(n.id) ?? 0,
          busy: busyIds.has(n.id),
          expanded: n.id === expandedId,
          onChain: chain.has(n.id),
        },
      });
    }
    return result;
  }, [positions, nodes, byId, hiddenCounts, busyIds, expandedId, chain]);

  // One edge per node, from what it builds on. The hovered node's chain back to the root stands out.
  const flowEdges = useMemo<Edge[]>(() => {
    const result: Edge[] = [];
    for (const n of nodes) {
      if (!n.parentId || !positions[n.id] || !positions[n.parentId]) continue;
      const onChain = chain.has(n.id) && chain.has(n.parentId);
      result.push({
        id: n.id,
        source: n.parentId,
        target: n.id,
        type: "default",
        className: onChain ? "mfm-edge mfm-edge-chain" : "mfm-edge",
        markerEnd: { ...ARROW, color: onChain ? "var(--accent)" : "var(--mfm-edge)" },
        zIndex: onChain ? 1 : 0,
      });
    }
    return result;
  }, [nodes, positions, chain]);

  // Pan / fit once the requested target is placed and nothing holds the view.
  const handled = useRef(-1);
  useEffect(() => {
    if (holdView || !paneWidth || handled.current === view.token) return;
    const target = view.nodeId ? flowNodes.find((n) => n.id === view.nodeId) : null;
    if (view.nodeId && !target) return;
    // Nothing to fit yet (e.g. the outline just finished and the map refetch is still in flight):
    // keep the request pending so it applies once the new nodes are laid out.
    if (!view.nodeId && flowNodes.length === 0) return;
    const timer = window.setTimeout(() => {
      handled.current = view.token;
      // Computed from our own layout and pane size, not React Flow's store, which may not hold the new nodes yet.
      if (target) {
        const zoom = Math.max(flow.getZoom(), 0.8);
        const cx = target.position.x + (target.width ?? 0) / 2;
        const cy = target.position.y + (target.height ?? 0) / 2;
        void flow.setViewport(
          { x: paneWidth / 2 - cx * zoom, y: paneHeight / 2 - cy * zoom, zoom },
          { duration: 450 },
        );
      } else {
        // Pixel padding (a bare number is read as px); the top leaves room for the toolbar.
        const bounds = boundsOf(flowNodes);
        let vp = getViewportForBounds(bounds, paneWidth, paneHeight, 0.15, 1.2, FIT_PADDING);
        const root = flowNodes.find((n) => n.data.isRoot);
        if (vp.zoom < READABLE_ZOOM && root) {
          // A long roadmap: show where it starts at a readable size; the rest is a pan away.
          const zoom = READABLE_ZOOM;
          const rootY = root.position.y + (root.height ?? 0) / 2;
          const fitsHeight = bounds.height * zoom <= paneHeight - 124;
          vp = {
            zoom,
            x: 64 - root.position.x * zoom,
            y: fitsHeight
              ? 76 + (paneHeight - 124 - bounds.height * zoom) / 2 - bounds.y * zoom
              : paneHeight / 2 - rootY * zoom,
          };
        }
        void flow.setViewport(vp, { duration: view.token === 0 ? 0 : 450 });
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [holdView, paneWidth, paneHeight, view, flowNodes, flow]);

  return (
    <div ref={wrapper} className="h-full w-full">
      <ReactFlow
        deleteKeyCode={null}
        edges={flowEdges}
        elementsSelectable={false}
        maxZoom={2}
        minZoom={0.15}
        nodeTypes={nodeTypes}
        nodes={flowNodes}
        nodesConnectable={false}
        nodesDraggable={false}
        onNodeClick={(_, node) => onSelect(node.id)}
        onNodeMouseEnter={(_, node) => setHoveredId(node.id)}
        onNodeMouseLeave={() => setHoveredId(null)}
        onPaneClick={onPaneClick}
      >
        {/* Fit lives in the toolbar: it knows how much room the toolbar itself takes. */}
        <Controls position="bottom-left" showFitView={false} showInteractive={false} />
        {children}
      </ReactFlow>
    </div>
  );
}

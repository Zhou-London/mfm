"use client";

import {
  Controls,
  MarkerType,
  getViewportForBounds,
  MiniMap,
  ReactFlow,
  useReactFlow,
  type Edge,
  type NodeTypes,
} from "@xyflow/react";
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { ConceptNode, type ConceptNodeType } from "@/components/canvas/ConceptNode";
import type { EdgeDTO, NodeDTO } from "@/lib/contracts";
import { nodeSize } from "@/lib/graph";
import { layoutGraph, type Positions } from "@/lib/layout";

const nodeTypes: NodeTypes = { concept: ConceptNode };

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
  edges: EdgeDTO[];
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
  edges,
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
  const signature = useMemo(
    () =>
      nodes
        .map((n) => `${n.id}:${n.title.length}`)
        .sort()
        .join("|") +
      "#" +
      edges
        .map((e) => e.id)
        .sort()
        .join("|"),
    [nodes, edges],
  );
  const [layout, setLayout] = useState<{ signature: string; positions: Positions } | null>(null);

  const computeLayout = useEffectEvent(() => layoutGraph(nodes, edges));
  useEffect(() => {
    let cancelled = false;
    computeLayout()
      .then((positions) => {
        if (!cancelled) setLayout({ signature, positions });
      })
      .catch((err) => console.error("layout failed", err));
    return () => {
      cancelled = true;
    };
  }, [signature]);

  const flowNodes = useMemo<ConceptNodeType[]>(() => {
    if (!layout) return [];
    const result: ConceptNodeType[] = [];
    for (const n of nodes) {
      const position = layout.positions[n.id];
      if (!position) continue;
      const size = nodeSize(n);
      result.push({
        id: n.id,
        type: "concept",
        position,
        width: size.width,
        height: size.height,
        data: {
          title: n.title,
          state: n.state,
          isRoot: n.parentId === null,
          complexity: n.complexity,
          hiddenCount: hiddenCounts.get(n.id) ?? 0,
          busy: busyIds.has(n.id),
          expanded: n.id === expandedId,
        },
      });
    }
    return result;
  }, [layout, nodes, hiddenCounts, busyIds, expandedId]);

  const flowEdges = useMemo<Edge[]>(() => {
    const placed = new Set(flowNodes.map((n) => n.id));
    return edges
      .filter((e) => placed.has(e.source) && placed.has(e.target))
      .map((e) =>
        e.kind === "tree"
          ? { id: e.id, source: e.source, target: e.target, type: "smoothstep" }
          : {
              id: e.id,
              source: e.source,
              target: e.target,
              label: e.label ?? undefined,
              labelBgPadding: [4, 2] as [number, number],
              labelBgBorderRadius: 4,
              style: { strokeDasharray: "5 4" },
              markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
            },
      );
  }, [edges, flowNodes]);

  // Pan / fit once the layout that contains the requested target is in place and nothing holds the view.
  const handled = useRef(-1);
  useEffect(() => {
    if (holdView || !paneWidth || !layout || layout.signature !== signature || handled.current === view.token) return;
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
        const vp = getViewportForBounds(boundsOf(flowNodes), paneWidth, paneHeight, 0.15, 1.2, 0.2);
        void flow.setViewport(vp, { duration: view.token === 0 ? 0 : 450 });
      }
    }, 40);
    return () => window.clearTimeout(timer);
  }, [holdView, paneWidth, paneHeight, layout, signature, view, flowNodes, flow]);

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
        onPaneClick={onPaneClick}
      >
        <Controls position="bottom-left" showInteractive={false} />
        <MiniMap
          pannable
          zoomable
          nodeBorderRadius={6}
          nodeColor={(n) =>
            (n.data as ConceptNodeType["data"]).state === "learned"
              ? "var(--success)"
              : "var(--color-separator-tertiary)"
          }
          position="bottom-right"
        />
        {children}
      </ReactFlow>
    </div>
  );
}

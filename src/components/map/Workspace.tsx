"use client";

import { Alert, Button, Spinner, toast } from "@heroui/react";
import { Panel, ReactFlowProvider } from "@xyflow/react";
import { RotateCw } from "lucide-react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useSWRConfig } from "swr";
import { MapCanvas, type ViewRequest } from "@/components/canvas/MapCanvas";
import { MapToolbar } from "@/components/canvas/MapToolbar";
import { JobsProvider, useJobs, useNodeJobs, type TrackedJob } from "@/components/map/JobsProvider";
import { ActivityLines } from "@/components/panel/ActivityLines";
import { DetailCard, nodeRectIn, type Rect } from "@/components/panel/DetailCard";
import { NodePanel } from "@/components/panel/NodePanel";
import { useMap } from "@/hooks/useData";
import { api, ApiError, errorMessage, keys } from "@/lib/api";
import type { MapDetail, MapMode } from "@/lib/contracts";
import { hiddenDescendants, visibleEdges } from "@/lib/graph";
import { sandboxOrigin } from "@/lib/sandbox";

const REVEAL_STEP_MS = 250;
const CARD_GAP = 16;
const CARD_MAX = { width: 880, height: 720 };
/** Time for the map to pan an off-screen node into view before it grows. */
const PAN_MS = 480;

/** Viewport rect of an element and of the window, kept current. */
function useBoxes() {
  const ref = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<{ el: Rect; win: Rect } | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const next = {
        el: { left: r.left, top: r.top, width: r.width, height: r.height },
        win: { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight },
      };
      setBoxes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  return [ref, boxes] as const;
}

interface Point {
  x: number;
  y: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** The grown node: centred on where the node sits, pushed inwards to stay inside the canvas. */
function grownRect(canvas: Rect, at: Point): Rect {
  const width = Math.min(CARD_MAX.width, canvas.width - 2 * CARD_GAP);
  const height = Math.min(CARD_MAX.height, canvas.height - 2 * CARD_GAP);
  return {
    left: clamp(at.x - width / 2, canvas.left + CARD_GAP, canvas.left + canvas.width - CARD_GAP - width),
    top: clamp(at.y - height / 2, canvas.top + CARD_GAP, canvas.top + canvas.height - CARD_GAP - height),
    width,
    height,
  };
}

/** Centre of a node relative to the canvas, if the whole node is inside it. */
function anchorIn(canvas: Rect, nodeId: string): Point | null {
  const r = nodeRectIn(nodeId, canvas);
  return r ? { x: r.left + r.width / 2 - canvas.left, y: r.top + r.height / 2 - canvas.top } : null;
}

export function Workspace() {
  const { mapId } = useParams<{ mapId: string }>();
  return <MapWorkspace key={mapId} mapId={mapId} />;
}

function MapWorkspace({ mapId }: { mapId: string }) {
  const { data: map, error } = useMap(mapId);
  const [view, setView] = useState<ViewRequest>({ nodeId: null, token: 0 });
  const requestView = useCallback(
    (nodeId: string | null) => setView((v) => ({ nodeId, token: v.token + 1 })),
    [],
  );

  const onJobFinish = useCallback(
    (job: TrackedJob, ok: boolean) => {
      if (!ok) return;
      if (job.kind === "outline") requestView(null);
      else if (job.kind === "expand") requestView(job.nodeId);
    },
    [requestView],
  );

  if (error) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <Alert className="max-w-md" status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>
              {error instanceof ApiError && error.status === 404 ? "导图不存在" : errorMessage(error)}
            </Alert.Title>
          </Alert.Content>
        </Alert>
      </div>
    );
  }

  if (!map) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <JobsProvider activeJobs={map.activeJobs} mapId={mapId} onFinish={onJobFinish}>
      <ReactFlowProvider>
        <WorkspaceBody map={map} requestView={requestView} view={view} />
      </ReactFlowProvider>
    </JobsProvider>
  );
}

function WorkspaceBody({
  map,
  view,
  requestView,
}: {
  map: MapDetail;
  view: ViewRequest;
  requestView: (nodeId: string | null) => void;
}) {
  const { mutate } = useSWRConfig();
  const { jobs, track } = useJobs();
  const outlineJobs = useNodeJobs(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Where the node sat when it grew, relative to the canvas. */
  const [anchor, setAnchor] = useState<Point | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [canvasRef, boxes] = useBoxes();
  /** Each grow mounts a fresh card; switching nodes in fullscreen keeps the same one. */
  const [cardKey, setCardKey] = useState(0);
  /** Node to grow once the current one has shrunk back. */
  const pendingId = useRef<string | null>(null);
  /** A grow waiting for the map to pan an off-screen node into view. */
  const growTimer = useRef<number | null>(null);
  const [suppressed, setSuppressed] = useState<ReadonlySet<string>>(new Set());
  const [revealing, setRevealing] = useState(false);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const pending = timers.current;
    const grow = growTimer;
    return () => {
      pending.forEach((t) => window.clearTimeout(t));
      if (grow.current !== null) window.clearTimeout(grow.current);
    };
  }, []);

  const progressive = map.mode === "progressive";
  const isHidden = useCallback(
    (n: { id: string; state: string }) => n.state === "hidden" || suppressed.has(n.id),
    [suppressed],
  );

  const visibleNodes = useMemo(() => map.nodes.filter((n) => !isHidden(n)), [map.nodes, isHidden]);
  const edges = useMemo(
    () => visibleEdges(map.edges, new Set(visibleNodes.map((n) => n.id))),
    [map.edges, visibleNodes],
  );
  const hiddenCounts = useMemo(
    () => (progressive ? hiddenDescendants(map.nodes, isHidden) : new Map<string, number>()),
    [progressive, map.nodes, isHidden],
  );
  const busyIds = useMemo(
    () => new Set(jobs.flatMap((j) => (j.nodeId ? [j.nodeId] : []))),
    [jobs],
  );
  const hiddenTotal = useMemo(
    () => map.nodes.filter((n) => n.state === "hidden").length,
    [map.nodes],
  );
  const selected = map.nodes.find((n) => n.id === selectedId && !isHidden(n)) ?? null;

  /** Reveal ids one by one (they are already revealed server-side). */
  const animateReveal = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      setSuppressed(new Set(ids));
      ids.forEach((id, i) => {
        const t = window.setTimeout(
          () => {
            setSuppressed((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
            if (i === ids.length - 1) requestView(null);
          },
          REVEAL_STEP_MS * (i + 1),
        );
        timers.current.push(t);
      });
    },
    [requestView],
  );

  const revealNext = useCallback(async () => {
    if (revealing) return;
    setRevealing(true);
    try {
      const { revealed } = await api.reveal(map.id, "next");
      await mutate(keys.map(map.id));
      if (revealed[0]) requestView(revealed[0]);
    } catch (err) {
      toast.danger(errorMessage(err));
    } finally {
      setRevealing(false);
    }
  }, [revealing, map.id, mutate, requestView]);

  const revealAll = async () => {
    if (revealing) return;
    setRevealing(true);
    try {
      const { revealed } = await api.reveal(map.id, "all");
      animateReveal(revealed);
      await mutate(keys.map(map.id));
    } catch (err) {
      toast.danger(errorMessage(err));
    } finally {
      setRevealing(false);
    }
  };

  const changeMode = async (mode: MapMode) => {
    const hiddenBefore = map.nodes
      .filter((n) => n.state === "hidden")
      .sort((a, b) => a.order - b.order);
    try {
      const detail = await api.patchMap(map.id, { mode });
      const now = new Map(detail.nodes.map((n) => [n.id, n.state]));
      animateReveal(hiddenBefore.filter((n) => now.get(n.id) !== "hidden").map((n) => n.id));
      await mutate(keys.map(map.id), detail, { revalidate: false });
      void mutate(keys.maps);
    } catch (err) {
      toast.danger(errorMessage(err));
    }
  };

  const cancelGrow = () => {
    if (growTimer.current !== null) window.clearTimeout(growTimer.current);
    growTimer.current = null;
  };

  const closeCard = () => {
    cancelGrow();
    pendingId.current = null;
    setCardOpen(false);
  };

  const regenerate = async () => {
    try {
      const { jobId } = await api.regenerate(map.id);
      track({ id: jobId, kind: "outline", nodeId: null });
      closeCard();
      await mutate(keys.map(map.id));
      void mutate(keys.maps);
    } catch (err) {
      toast.danger(errorMessage(err));
    }
  };

  /** Esc steps back one level: fullscreen → grown → map. */
  const escape = () => {
    if (fullscreen && cardOpen) setFullscreen(false);
    else closeCard();
  };

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const target = e.target instanceof Element ? e.target : null;
    const inCard = target?.closest("[data-mfm-card]");
    const inOverlay = !inCard && target?.closest('[role="dialog"],[role="alertdialog"],[role="menu"]');
    if (e.key === "Escape") {
      if (inOverlay || target?.closest("input,textarea")) return;
      escape();
      return;
    }
    if (e.key !== "ArrowRight" && e.key !== " ") return;
    // While a node is grown the keys belong to the card (e.g. Space scrolls it).
    if (selected) return;
    if (
      inOverlay ||
      target?.closest('input,textarea,select,button,[contenteditable="true"],[role="tab"]')
    )
      return;
    if (!progressive || map.status !== "ready" || hiddenTotal === 0) return;
    e.preventDefault();
    void revealNext();
  });

  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKeyDown(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Esc pressed inside a visualization frame.
  const onFrameMessage = useEffectEvent((e: MessageEvent) => {
    if (e.origin !== sandboxOrigin(window.location)) return;
    if ((e.data as { mfm?: string } | null)?.mfm === "escape") escape();
  });
  useEffect(() => {
    const handler = (e: MessageEvent) => onFrameMessage(e);
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, []);

  const grow = (id: string, at: Point) => {
    setSelectedId(id);
    setAnchor(at);
    setFullscreen(false);
    setCardKey((k) => k + 1);
    setCardOpen(true);
  };

  /** Grow a node where it is; an off-screen node is panned into view first. */
  const openNode = (id: string) => {
    cancelGrow();
    const canvas = canvasRef.current?.getBoundingClientRect();
    if (!canvas) return;
    const at = anchorIn(canvas, id);
    if (at) return grow(id, at);
    requestView(id);
    growTimer.current = window.setTimeout(() => {
      growTimer.current = null;
      const now = canvasRef.current?.getBoundingClientRect();
      if (!now) return;
      grow(id, anchorIn(now, id) ?? { x: now.width / 2, y: now.height / 2 });
    }, PAN_MS);
  };

  const selectNode = (id: string) => {
    cancelGrow();
    if (selected && fullscreen && cardOpen) {
      // Fullscreen stays fullscreen: swap the content and re-anchor for the way back.
      const canvas = canvasRef.current?.getBoundingClientRect();
      const at = canvas && anchorIn(canvas, id);
      setSelectedId(id);
      if (at) setAnchor(at);
      return;
    }
    if (selected) {
      if (id === selected.id) {
        // Clicking the node that is shrinking back grows it again.
        pendingId.current = null;
        setCardOpen(true);
        return;
      }
      pendingId.current = id;
      setCardOpen(false);
      return;
    }
    openNode(id);
  };

  const onCardExited = () => {
    setSelectedId(null);
    setAnchor(null);
    setFullscreen(false);
    const next = pendingId.current;
    pendingId.current = null;
    if (next) openNode(next);
  };

  const cardRect =
    boxes && anchor
      ? fullscreen
        ? boxes.win
        : grownRect(boxes.el, { x: boxes.el.left + anchor.x, y: boxes.el.top + anchor.y })
      : null;

  const outline = outlineJobs.find((j) => j.kind === "outline");

  return (
    <div className="h-full">
      <div ref={canvasRef} className="relative h-full">
        <MapCanvas
          busyIds={busyIds}
          edges={edges}
          hiddenCounts={hiddenCounts}
          expandedId={cardOpen ? (selected?.id ?? null) : null}
          holdView={selected !== null}
          nodes={visibleNodes}
          view={view}
          onPaneClick={closeCard}
          onSelect={selectNode}
        >
          {map.status === "ready" && (
            <Panel position="top-center">
              <MapToolbar
                hiddenCount={hiddenTotal}
                learned={map.learnedCount}
                mode={map.mode}
                revealing={revealing}
                total={map.nodeCount}
                onFit={() => requestView(null)}
                onModeChange={changeMode}
                onRevealAll={revealAll}
                onRevealNext={revealNext}
              />
            </Panel>
          )}
        </MapCanvas>

        {map.status === "generating" && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-5 px-8">
            <Spinner size="lg" />
            <div className="w-full max-w-md">
              <ActivityLines lines={outline?.lines ?? []} />
            </div>
          </div>
        )}

        {map.status === "error" && (
          <div className="absolute inset-x-0 top-6 flex justify-center px-6">
            <Alert className="max-w-lg" status="danger">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>生成失败</Alert.Title>
              </Alert.Content>
              <Button size="sm" variant="danger" onPress={regenerate}>
                <RotateCw className="size-4" />
                重试
              </Button>
            </Alert>
          </div>
        )}
      </div>

      {selected && cardRect && boxes && (
        <DetailCard
          key={cardKey}
          bounds={boxes.el}
          label={selected.title}
          layout={fullscreen ? "full" : "grown"}
          nodeId={selected.id}
          open={cardOpen}
          radius={fullscreen ? 0 : 20}
          rect={cardRect}
          onExited={onCardExited}
        >
          <NodePanel
            key={selected.id}
            fullscreen={fullscreen}
            map={map}
            node={selected}
            onClose={closeCard}
            onFullscreenChange={setFullscreen}
            onRevealed={(ids) => ids[0] && requestView(ids[0])}
            onSelect={selectNode}
          />
        </DetailCard>
      )}
    </div>
  );
}

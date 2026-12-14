"use client";

import { Chip, Spinner } from "@heroui/react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { Star } from "lucide-react";
import { memo, useState } from "react";
import type { Tier } from "@/lib/graph";

export type ConceptData = {
  title: string;
  /** The map's title rather than something to learn. */
  isRoot: boolean;
  /** Levels of the node's lesson, and how many of them are finished: one star each. */
  levels: number;
  stars: number;
  /** gold: every star earned · rainbow: and the quiz passed */
  tier: Tier;
  /** What it builds on has its first star, so it can be started. */
  ready: boolean;
  hiddenCount: number;
  busy: boolean;
  /** Grown into the detail card; the card stands in for it. */
  expanded: boolean;
  /** On the hovered node's path back to the root: the hovered node and what it builds on. */
  onChain: boolean;
};

export type ConceptNodeType = Node<ConceptData, "concept">;

const handleClass = "!pointer-events-none !min-h-0 !min-w-0 !border-0 !bg-transparent";
const RANK: Record<Tier, number> = { none: 0, gold: 1, rainbow: 2 };

function surface(data: ConceptData): string {
  if (data.isRoot) return "border-transparent bg-foreground text-background";
  if (data.tier === "rainbow") return "mfm-rainbow";
  if (data.tier === "gold") return "mfm-gold";
  if (data.ready || data.stars > 0) return "border-border bg-surface hover:bg-surface-secondary";
  // Not reachable yet: recedes until what it builds on has its first star.
  return "border-dashed border-border bg-transparent text-muted hover:bg-surface-secondary";
}

function Stars({ levels, stars }: { levels: number; stars: number }) {
  return (
    <span aria-label={`${stars}/${levels} 颗星`} className="mfm-stars flex shrink-0 items-center gap-px" role="img">
      {Array.from({ length: levels }, (_, i) => (
        <Star
          key={i}
          className={i < stars ? "mfm-star size-3" : "size-3 opacity-35"}
          fill={i < stars ? "currentColor" : "none"}
          strokeWidth={2}
        />
      ))}
    </span>
  );
}

function ConceptNodeImpl({ data }: NodeProps<ConceptNodeType>) {
  // Stars are earned inside the detail card, which covers the node. The node celebrates a new tier once
  // the learner sees it again: `shown` is the tier it had when it was last visible.
  const [shown, setShown] = useState(data.tier);
  const [celebrating, setCelebrating] = useState(false);
  if (!data.expanded && shown !== data.tier) {
    setShown(data.tier);
    setCelebrating(RANK[data.tier] > RANK[shown]);
  }
  const raised = !data.isRoot && (data.ready || data.stars > 0);

  return (
    // Hidden at once when the card takes over; reappears while the shrinking card fades out.
    // Handles sit on this untransformed wrapper, so edges meet the node's real edge (not the popping box).
    <div className={`relative h-full w-full ${data.expanded ? "opacity-0" : "mfm-reappear"}`}>
      <Handle className={handleClass} isConnectable={false} position={Position.Left} type="target" />
      <Handle className={handleClass} isConnectable={false} position={Position.Right} type="source" />
      {data.tier === "rainbow" && <span aria-hidden className="mfm-rainbow-glow" />}
      <div
        className={[
          "mfm-pop relative flex h-full w-full cursor-pointer items-center gap-2 border transition-colors",
          data.isRoot ? "rounded-2xl px-4 text-[17px] font-semibold" : "rounded-xl px-3 text-sm",
          raised || data.isRoot ? "shadow-surface" : "",
          surface(data),
          celebrating ? "mfm-celebrate" : "",
          data.onChain && !data.isRoot ? "!border-solid !border-accent" : "",
        ].join(" ")}
      >
        <span className="line-clamp-2 min-w-0 flex-1 leading-snug">{data.title}</span>
        {/* One slot for the spinner and the stars: a running job never changes the node's width. */}
        {data.busy ? (
          <Spinner className="shrink-0" color={data.isRoot ? "current" : undefined} size="sm" />
        ) : (
          data.levels > 0 && <Stars levels={data.levels} stars={data.stars} />
        )}
        {data.hiddenCount > 0 && (
          <Chip aria-label={`${data.hiddenCount} 个未解锁`} className="shrink-0" size="sm" variant="soft">
            +{data.hiddenCount}
          </Chip>
        )}
        {celebrating && (
          <span
            aria-hidden
            className="mfm-sheen"
            onAnimationEnd={(e) => e.animationName === "mfm-celebration" && setCelebrating(false)}
          />
        )}
      </div>
    </div>
  );
}

export const ConceptNode = memo(ConceptNodeImpl);

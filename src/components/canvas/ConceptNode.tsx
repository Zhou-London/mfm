"use client";

import { Chip, Spinner } from "@heroui/react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { Check } from "lucide-react";
import { memo } from "react";
import type { NodeState } from "@/lib/contracts";

export type ConceptData = {
  title: string;
  state: NodeState;
  isRoot: boolean;
  complexity: number;
  hiddenCount: number;
  busy: boolean;
  /** Grown into the detail card; the card stands in for it. */
  expanded: boolean;
};

export type ConceptNodeType = Node<ConceptData, "concept">;

const handleClass = "!pointer-events-none !min-h-0 !min-w-0 !border-0 !bg-transparent";

function ConceptNodeImpl({ data }: NodeProps<ConceptNodeType>) {
  const learned = data.state === "learned";
  return (
    // Hidden at once when the card takes over; reappears while the shrinking card fades out.
    <div className={`h-full w-full ${data.expanded ? "opacity-0" : "mfm-reappear"}`}>
      <div
        className={[
          "mfm-pop flex h-full w-full cursor-pointer items-center gap-2 border shadow-surface transition-colors",
          data.isRoot ? "rounded-2xl px-4 text-[17px] font-semibold" : "rounded-xl px-3 text-sm",
          learned ? "border-success/60 bg-success-soft" : "border-border bg-surface hover:bg-surface-secondary",
        ].join(" ")}
      >
        <Handle className={handleClass} isConnectable={false} position={Position.Left} type="target" />
        {data.busy ? (
          <Spinner className="shrink-0" size="sm" />
        ) : learned ? (
          <Check aria-label="已掌握" className="size-4 shrink-0 text-success" />
        ) : null}
        <span className="line-clamp-2 min-w-0 flex-1 leading-snug">{data.title}</span>
        {data.complexity > 0 && <ComplexityDots value={data.complexity} />}
        {data.hiddenCount > 0 && (
          <Chip aria-label={`${data.hiddenCount} 个未展开`} className="shrink-0" size="sm" variant="soft">
            +{data.hiddenCount}
          </Chip>
        )}
        <Handle className={handleClass} isConnectable={false} position={Position.Right} type="source" />
      </div>
    </div>
  );
}

function ComplexityDots({ value }: { value: number }) {
  return (
    <span aria-label={`难度 ${value}/3`} className="flex shrink-0 gap-0.5" role="img">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={`size-1 rounded-full ${i < value ? "bg-foreground/60" : "bg-foreground/15"}`}
        />
      ))}
    </span>
  );
}

export const ConceptNode = memo(ConceptNodeImpl);

"use client";

import { Button, Meter, Separator, Toolbar, Tooltip } from "@heroui/react";
import { ListChevronsDownUp, Maximize, Star, StepForward } from "lucide-react";
import type { ReactNode } from "react";

interface Props {
  /** nodes not unlocked yet */
  hiddenCount: number;
  /** stars earned, out of one per lesson level on the map */
  stars: number;
  starTotal: number;
  revealing: boolean;
  onRevealNext: () => void;
  onRevealAll: () => void;
  onFit: () => void;
}

export function MapToolbar(props: Props) {
  const { hiddenCount, stars, starTotal, revealing } = props;
  return (
    <Toolbar isAttached aria-label="导图工具" className="items-center shadow-surface">
      {hiddenCount > 0 && (
        <>
          <Tip label="解锁下一个 (→ / 空格)">
            <Button
              isIconOnly
              aria-label="解锁下一个"
              isDisabled={revealing}
              size="sm"
              variant="ghost"
              onPress={props.onRevealNext}
            >
              <StepForward className="size-4" />
            </Button>
          </Tip>
          <Tip label="全部解锁">
            <Button
              isIconOnly
              aria-label="全部解锁"
              isDisabled={revealing}
              size="sm"
              variant="ghost"
              onPress={props.onRevealAll}
            >
              <ListChevronsDownUp className="size-4" />
            </Button>
          </Tip>
          <Separator className="h-5" orientation="vertical" />
        </>
      )}
      <Tip label="适应画布">
        <Button isIconOnly aria-label="适应画布" size="sm" variant="ghost" onPress={props.onFit}>
          <Maximize className="size-4" />
        </Button>
      </Tip>
      {starTotal > 0 && (
        <>
          <Separator className="h-5" orientation="vertical" />
          <Meter
            aria-label="星星"
            className="flex w-36 flex-row items-center gap-2 px-1"
            color="warning"
            maxValue={starTotal}
            size="sm"
            value={stars}
          >
            <Star className="mfm-star size-3.5 shrink-0" fill="currentColor" />
            <Meter.Track className="flex-1">
              <Meter.Fill />
            </Meter.Track>
            <span className="text-xs text-muted tabular-nums">
              {stars}/{starTotal}
            </span>
          </Meter>
        </>
      )}
    </Toolbar>
  );
}

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip delay={300}>
      {children}
      <Tooltip.Content placement="bottom">{label}</Tooltip.Content>
    </Tooltip>
  );
}

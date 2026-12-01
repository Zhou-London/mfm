"use client";

import {
  Button,
  Meter,
  Separator,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Tooltip,
} from "@heroui/react";
import { EyeOff, ListChevronsDownUp, Maximize, Network, StepForward } from "lucide-react";
import type { ReactNode } from "react";
import type { MapMode } from "@/lib/contracts";

interface Props {
  mode: MapMode;
  hiddenCount: number;
  learned: number;
  total: number;
  revealing: boolean;
  onRevealNext: () => void;
  onRevealAll: () => void;
  onFit: () => void;
  onModeChange: (mode: MapMode) => void;
}

export function MapToolbar(props: Props) {
  const { mode, hiddenCount, learned, total, revealing } = props;
  const canReveal = hiddenCount > 0 && !revealing;
  return (
    <Toolbar isAttached aria-label="导图工具" className="items-center shadow-surface">
      {mode === "progressive" && (
        <>
          <Tip label="下一个 (→ / 空格)">
            <Button
              isIconOnly
              aria-label="显示下一个"
              isDisabled={!canReveal}
              size="sm"
              variant="ghost"
              onPress={props.onRevealNext}
            >
              <StepForward className="size-4" />
            </Button>
          </Tip>
          <Tip label="全部显示">
            <Button
              isIconOnly
              aria-label="全部显示"
              isDisabled={!canReveal}
              size="sm"
              variant="ghost"
              onPress={props.onRevealAll}
            >
              <ListChevronsDownUp className="size-4" />
            </Button>
          </Tip>
        </>
      )}
      <Tip label="适应画布">
        <Button isIconOnly aria-label="适应画布" size="sm" variant="ghost" onPress={props.onFit}>
          <Maximize className="size-4" />
        </Button>
      </Tip>
      <Separator orientation="vertical" className="h-5" />
      <ToggleButtonGroup
        disallowEmptySelection
        aria-label="展开方式"
        selectedKeys={[mode]}
        selectionMode="single"
        size="sm"
        onSelectionChange={(keys) => {
          const next = [...keys][0] as MapMode | undefined;
          if (next && next !== mode) props.onModeChange(next);
        }}
      >
        <Tip label="渐进展开">
          <ToggleButton isIconOnly aria-label="渐进展开" id="progressive">
            <EyeOff className="size-4" />
          </ToggleButton>
        </Tip>
        <Tip label="完整导图">
          <ToggleButton isIconOnly aria-label="完整导图" id="full">
            <ToggleButtonGroup.Separator />
            <Network className="size-4" />
          </ToggleButton>
        </Tip>
      </ToggleButtonGroup>
      {total > 0 && (
        <>
          <Separator orientation="vertical" className="h-5" />
          <Meter
              aria-label="已掌握"
              className="flex w-28 flex-row items-center gap-2 px-1"
              color="success"
              maxValue={total}
              size="sm"
              value={learned}
            >
              <Meter.Track className="flex-1">
                <Meter.Fill />
              </Meter.Track>
              <span className="text-xs text-muted tabular-nums">
                {learned}/{total}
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

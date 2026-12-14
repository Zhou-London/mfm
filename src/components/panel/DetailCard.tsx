"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Tier } from "@/lib/graph";

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const MORPH_MS = 480;
const CLOSE_MS = 360;
const NODE_RADIUS = 12;
const RANK: Record<Tier, number> = { none: 0, gold: 1, rainbow: 2 };
const TIER_CLASS: Record<Tier, string> = { none: "", gold: "mfm-card-gold", rainbow: "mfm-card-rainbow" };

/** Screen rect of a rendered map node. */
function nodeElementRect(nodeId: string): Rect | null {
  const el = document.querySelector<HTMLElement>(
    `.react-flow__node[data-id="${CSS.escape(nodeId)}"]`,
  );
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width === 0 ? null : { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** Screen rect of a map node, if the whole node lies inside `bounds`. */
export function nodeRectIn(nodeId: string, bounds: Rect): Rect | null {
  const r = nodeElementRect(nodeId);
  if (!r) return null;
  const inside =
    r.left >= bounds.left &&
    r.top >= bounds.top &&
    r.left + r.width <= bounds.left + bounds.width &&
    r.top + r.height <= bounds.top + bounds.height;
  return inside ? r : null;
}

/** A slightly shrunken copy of `r`, used when the node itself is not on screen. */
function shrink(r: Rect, f = 0.94): Rect {
  return {
    left: r.left + (r.width * (1 - f)) / 2,
    top: r.top + (r.height * (1 - f)) / 2,
    width: r.width * f,
    height: r.height * f,
  };
}

const frame = (r: Rect, radius: number): Keyframe => ({
  left: `${r.left}px`,
  top: `${r.top}px`,
  width: `${r.width}px`,
  height: `${r.height}px`,
  borderRadius: `${radius}px`,
});

const toRect = (d: DOMRect): Rect => ({ left: d.left, top: d.top, width: d.width, height: d.height });

interface Props {
  nodeId: string;
  label: string;
  open: boolean;
  /** Target geometry; changes of `layout` animate, plain size changes (window resize) snap. */
  rect: Rect;
  radius: number;
  layout: string;
  /** Where the node is visible (the map canvas); a node outside it is not grown from or shrunk into. */
  bounds: Rect;
  /** The node's tier: a gold or rainbow node grows into a gold or rainbow card. */
  tier: Tier;
  onExited: () => void;
  children: ReactNode;
}

/** A map node grown in place: grows out of the node, morphs between layouts and shrinks back into it. */
export function DetailCard({
  nodeId,
  label,
  open,
  rect,
  radius,
  layout,
  bounds,
  tier,
  onExited,
  children,
}: Props) {
  // The card is where stars are earned: reaching gold or rainbow is celebrated here, as it happens.
  const [shown, setShown] = useState(tier);
  const [celebrating, setCelebrating] = useState(false);
  if (shown !== tier) {
    setShown(tier);
    setCelebrating(RANK[tier] > RANK[shown]);
  }
  const shell = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const last = useRef<{ rect: Rect; radius: number; open: boolean; layout: string } | null>(null);
  const running = useRef<Animation[]>([]);
  const current = useEffectEvent(() => ({ rect, radius }));
  const nodeRect = useEffectEvent((id: string) => nodeRectIn(id, bounds));
  const exited = useEffectEvent(onExited);

  const latestNodeId = useRef(nodeId);
  useLayoutEffect(() => {
    latestNodeId.current = nodeId;
  }, [nodeId]);

  // Keyboard users land in the card and return to the node it shrinks into.
  useEffect(() => {
    const el = shell.current;
    if (!el) return;
    const before = document.activeElement;
    if (!el.contains(before)) el.focus({ preventScroll: true });
    return () => {
      if (!document.activeElement || document.activeElement === document.body || el.contains(document.activeElement)) {
        const node = document.querySelector<HTMLElement>(
          `.react-flow__node[data-id="${CSS.escape(latestNodeId.current)}"]`,
        );
        (node ?? (before instanceof HTMLElement ? before : null))?.focus({ preventScroll: true });
      }
    };
  }, []);

  useLayoutEffect(() => {
    const el = shell.current;
    const content = body.current;
    if (!el || !content) return;
    const prev = last.current;
    const to = current();
    last.current = { ...to, open, layout };
    if (prev && prev.open === open && prev.layout === layout) return;

    const inFlight = running.current.some((a) => a.playState === "running");
    const here = inFlight ? toRect(el.getBoundingClientRect()) : (prev?.rect ?? null);
    const hereRadius = inFlight ? parseFloat(getComputedStyle(el).borderRadius) || to.radius : (prev?.radius ?? NODE_RADIUS);
    running.current.forEach((a) => a.cancel());
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ms = (n: number) => (reduce ? 0 : n);

    if (!open) {
      const from = here ?? to.rect;
      const into = nodeRect(nodeId);
      const end = into ?? shrink(from);
      const finish = el.animate([frame(from, hereRadius), frame(end, into ? NODE_RADIUS : hereRadius)], {
        duration: ms(CLOSE_MS),
        easing: EASE,
        fill: "forwards",
      });
      running.current = [
        finish,
        el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }], {
          duration: ms(CLOSE_MS),
          fill: "forwards",
        }),
        content.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms(120), fill: "forwards" }),
      ];
      finish.onfinish = () => exited();
      return;
    }

    const opening = !prev || !prev.open;
    const origin = opening ? (here ?? nodeRect(nodeId)) : here;
    const from = origin ?? shrink(to.rect);
    const fromRadius = opening && !here ? (origin ? NODE_RADIUS : to.radius) : hereRadius;
    running.current = [
      el.animate([frame(from, fromRadius), frame(to.rect, to.radius)], {
        duration: ms(MORPH_MS),
        easing: EASE,
      }),
    ];
    if (opening) {
      running.current.push(
        // Starting exactly on the node needs no fade; growing from nowhere does.
        el.animate([{ opacity: origin ? 1 : 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1 }], {
          duration: ms(MORPH_MS),
        }),
        content.animate(
          [
            { opacity: 0, transform: "translateY(8px)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: ms(320), delay: ms(160), easing: EASE, fill: "backwards" },
        ),
      );
    }
  }, [open, layout, nodeId]);

  return (
    <section
      ref={shell}
      aria-label={label}
      data-mfm-card=""
      role="dialog"
      tabIndex={-1}
      className={`fixed z-40 overflow-hidden border border-border bg-surface shadow-overlay outline-none ${TIER_CLASS[tier]}`}
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        borderRadius: radius,
        pointerEvents: open ? undefined : "none",
      }}
    >
      <div
        ref={body}
        // Centred, so content stays put inside the shell while it morphs between sizes.
        className="absolute"
        style={{
          width: rect.width,
          height: rect.height,
          left: `calc(50% - ${rect.width / 2}px)`,
          top: `calc(50% - ${rect.height / 2}px)`,
        }}
      >
        {children}
      </div>
      {celebrating && (
        <span
          aria-hidden
          className="mfm-sheen mfm-card-sheen"
          onAnimationEnd={(e) => e.animationName === "mfm-celebration" && setCelebrating(false)}
        />
      )}
    </section>
  );
}

"use client";

import { useSyncExternalStore } from "react";
import { sandboxOrigin } from "@/lib/sandbox";

const noopSubscribe = () => () => {};

function useOrigin() {
  return useSyncExternalStore(
    noopSubscribe,
    () => sandboxOrigin(window.location),
    () => "",
  );
}

export function SandboxFrame({ contentId, title }: { contentId: string; title: string }) {
  const origin = useOrigin();
  if (!origin) return null;
  return (
    <iframe
      className="h-full w-full rounded-xl border-0"
      sandbox="allow-scripts allow-same-origin"
      src={`${origin}/api/sandbox/${contentId}`}
      title={title}
    />
  );
}

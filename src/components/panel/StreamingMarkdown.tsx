"use client";

import { useMemo } from "react";
import { Markdown } from "@/components/panel/Markdown";
import { renderable, splitSections } from "@/lib/streamingMarkdown";

/**
 * A Markdown text that is still being written. Finished sections keep their rendering (Markdown is
 * memoised on its text), so only the section being written is rendered again as it grows.
 */
export function StreamingMarkdown({ text }: { text: string }) {
  const sections = useMemo(() => {
    const parts = splitSections(text);
    if (parts.length) parts[parts.length - 1] = renderable(parts[parts.length - 1]);
    return parts;
  }, [text]);
  return (
    <div aria-busy className="mfm-md-stream">
      {sections.map((section, i) => (
        <Markdown key={i}>{section}</Markdown>
      ))}
    </div>
  );
}

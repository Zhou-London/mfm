"use client";

export function ActivityLines({
  lines,
  max = 6,
  centered = false,
}: {
  lines: string[];
  max?: number;
  centered?: boolean;
}) {
  const shown = lines.slice(-max);
  if (shown.length === 0) return null;
  return (
    <ul aria-live="polite" className={`flex w-full flex-col gap-0.5 font-mono text-[11px] text-muted ${centered ? "text-center" : ""}`}>
      {shown.map((line, i) => (
        <li
          key={`${lines.length - shown.length + i}`}
          className="truncate"
          style={{ opacity: 0.35 + (0.65 * (i + 1)) / shown.length }}
        >
          {line}
        </li>
      ))}
    </ul>
  );
}

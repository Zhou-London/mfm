"use client";

export function ActivityLines({ lines, max = 6 }: { lines: string[]; max?: number }) {
  const shown = lines.slice(-max);
  if (shown.length === 0) return null;
  return (
    <ul aria-live="polite" className="flex w-full flex-col gap-0.5 font-mono text-[11px] text-muted">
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

/**
 * Split a command-line string into arguments, shell-style: whitespace separates, '…' and "…" group
 * (so `--tools ""` yields an empty argument); inside "…" only \" escapes, so Windows paths are literal.
 */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let started = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
      // Inside "…" only \" is an escape, so Windows paths keep their backslashes.
      else if (c === "\\" && quote === '"' && line[i + 1] === '"') cur += line[++i];
      else cur += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      started = true;
    } else if (/\s/.test(c)) {
      if (started) out.push(cur);
      cur = "";
      started = false;
    } else {
      cur += c;
      started = true;
    }
  }
  if (quote) throw new Error(`unclosed ${quote}`);
  if (started) out.push(cur);
  return out;
}

/** Flags MFM sets itself to talk to Claude (print mode, streamed JSON, schema output, sessions, plugin prompt). */
export const CLAUDE_RESERVED_FLAGS = [
  "-p",
  "--print",
  "--output-format",
  "--input-format",
  "--json-schema",
  "--session-id",
  "-r",
  "--resume",
  "-c",
  "--continue",
  "--fork-session",
  "--no-session-persistence",
  "--append-system-prompt",
  "--append-system-prompt-file",
] as const;

export const RESERVED_FLAGS = CLAUDE_RESERVED_FLAGS;

/** Flags MFM sets itself to talk to Antigravity CLI (`agy`). */
export const AGY_RESERVED_FLAGS = [
  "-p",
  "--print",
  "--prompt",
  "-i",
  "--prompt-interactive",
  "--output-format",
  "--input-format",
  "--json-schema",
  "--conversation",
  "-r",
  "--resume",
  "-c",
  "--continue",
  "--settings",
] as const;

/** Parse a user argument line; throws a readable message for bad quoting or reserved flags. */
export function parseUserArgs(line: string, reservedFlags: readonly string[] = CLAUDE_RESERVED_FLAGS): string[] {
  const args = splitArgs(line);
  const reserved = args.filter((a) => reservedFlags.includes(a.split("=")[0]));
  if (reserved.length) throw new Error(`${[...new Set(reserved)].join(" ")} 由 MFM 设置，不能修改`);
  return args;
}

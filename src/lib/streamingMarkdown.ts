/**
 * Helpers for showing a Markdown text while it is still being written. The text is cut into sections so
 * that finished ones are rendered once, and the end of the last one is held back while a construct is
 * half-typed — it would otherwise show as raw symbols and then jump into its rendered form.
 */

const FENCE = /^\s{0,3}(```|~~~)/;
const HEADING = /^#{1,6}\s/;

/** Sections of a text, each starting at a heading line (outside code fences). Joined, they are the text. */
export function splitSections(text: string): string[] {
  const sections: string[] = [];
  let current = "";
  let inFence = false;
  for (const line of text.split(/(?<=\n)/)) {
    if (FENCE.test(line)) inFence = !inFence;
    else if (!inFence && HEADING.test(line) && current.trim()) {
      sections.push(current);
      current = "";
    }
    current += line;
  }
  if (current) sections.push(current);
  return sections;
}

/** Index of the last unescaped `mark` in `line` when it occurs an odd number of times, else -1. */
function unclosed(line: string, mark: string): number {
  let count = 0;
  let last = -1;
  for (let i = line.indexOf(mark); i >= 0; i = line.indexOf(mark, i + mark.length)) {
    if (i > 0 && line[i - 1] === "\\") continue;
    count++;
    last = i;
  }
  return count % 2 === 1 ? last : -1;
}

/**
 * The part of a text still being written that can be rendered now. Held back, until they are complete:
 * an open `$$` block, a table whose first rows are still arriving, and on the line being typed an
 * unclosed inline `$…$`, code span, `**…**` or link.
 */
export function renderable(text: string): string {
  const lines = text.split(/(?<=\n)/);
  let inFence = false;
  /** line index where an unclosed `$$` block opened */
  let mathFrom = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (mathFrom < 0 && FENCE.test(line)) inFence = !inFence;
    if (inFence) continue;
    // Every `$$` on the line opens or closes display math.
    for (let at = line.indexOf("$$"); at >= 0; at = line.indexOf("$$", at + 2)) {
      mathFrom = mathFrom < 0 ? i : -1;
    }
  }
  // An unclosed fence is fine as it is: Markdown runs a code block to the end of the text.
  if (inFence) return text;
  if (mathFrom >= 0) return lines.slice(0, mathFrom).join("");

  const last = lines[lines.length - 1] ?? "";
  const typing = last.endsWith("\n") ? "" : last;
  const done = typing ? lines.slice(0, -1) : lines;

  // A table is a table only from its second line on (the |---| row); until then it reads as text.
  const isRow = (l: string) => l.trimStart().startsWith("|");
  let rows = 0;
  while (rows < done.length && isRow(done[done.length - 1 - rows])) rows++;
  if (isRow(typing) || rows === 1) {
    const keep = rows === 1 ? done.length - 1 : done.length;
    return done.slice(0, keep).join("");
  }

  let cut = typing.length;
  for (const mark of ["`", "$", "**"]) {
    const at = unclosed(typing.slice(0, cut), mark);
    if (at >= 0) cut = at;
  }
  // A link or image whose target is still being typed: "[text](htt"
  const link = typing.slice(0, cut).match(/!?\[[^\]]*(\]\([^)]*)?$/);
  if (link?.index !== undefined) cut = link.index;
  return done.join("") + typing.slice(0, cut);
}

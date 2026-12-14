const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", "/": "/", "\\": "\\", '"': '"' };

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/**
 * The value so far of a top-level string property of a JSON object that is still being written.
 * `json` is a prefix of the object's text; the result is null until the property's value has begun.
 * The value only ever grows as the prefix grows: an escape or a surrogate pair cut off by the end of
 * the prefix is held back until the rest of it has arrived.
 */
export function partialStringField(json: string, field: string): string | null {
  const n = json.length;
  let i = 0;

  const skipSpace = () => {
    while (i < n && (json[i] === " " || json[i] === "\n" || json[i] === "\r" || json[i] === "\t")) i++;
  };

  /** Reads the string starting at the quote under `i`. `closed` is false when the prefix ends inside it. */
  const readString = (): { value: string; closed: boolean } => {
    let value = "";
    i++;
    while (i < n) {
      const ch = json[i];
      if (ch === '"') {
        i++;
        return { value, closed: true };
      }
      if (ch !== "\\") {
        // A raw astral character can be cut between its two halves.
        if (isHigh(ch.charCodeAt(0)) && i + 1 >= n) break;
        value += ch;
        i++;
        continue;
      }
      if (i + 1 >= n) break;
      const esc = json[i + 1];
      if (esc !== "u") {
        value += ESCAPES[esc] ?? esc;
        i += 2;
        continue;
      }
      if (i + 6 > n) break;
      const code = parseInt(json.slice(i + 2, i + 6), 16);
      if (Number.isNaN(code)) {
        i += 6;
        continue;
      }
      if (isHigh(code)) {
        // Wait for the low half: "\uXXXX" again, 6 more characters.
        const rest = json.slice(i + 6, i + 12);
        if (rest.length < 6 && "\\u".startsWith(rest.slice(0, 2))) break;
        const low = rest.startsWith("\\u") ? parseInt(rest.slice(2), 16) : NaN;
        if (isLow(low)) {
          value += String.fromCharCode(code, low);
          i += 12;
          continue;
        }
      }
      value += String.fromCharCode(code);
      i += 6;
    }
    i = n;
    return { value, closed: false };
  };

  /** Skips one value; false when the prefix ends before the value does. */
  const skipValue = (): boolean => {
    if (i >= n) return false;
    if (json[i] === '"') return readString().closed;
    if (json[i] === "{" || json[i] === "[") {
      let depth = 0;
      while (i < n) {
        const ch = json[i];
        if (ch === '"') {
          if (!readString().closed) return false;
          continue;
        }
        if (ch === "{" || ch === "[") depth++;
        else if (ch === "}" || ch === "]") depth--;
        i++;
        if (depth === 0) return true;
      }
      return false;
    }
    // number, true, false, null: ends at the next delimiter
    while (i < n && json[i] !== "," && json[i] !== "}") i++;
    return i < n;
  };

  skipSpace();
  if (json[i] !== "{") return null;
  i++;
  for (;;) {
    skipSpace();
    if (json[i] === ",") {
      i++;
      continue;
    }
    if (json[i] !== '"') return null; // end of the prefix, end of the object, or not JSON
    const key = readString();
    if (!key.closed) return null;
    skipSpace();
    if (json[i] !== ":") return null;
    i++;
    skipSpace();
    if (key.value === field) return json[i] === '"' ? readString().value : null;
    if (!skipValue()) return null;
  }
}

import fs from "node:fs";
import path from "node:path";
import { jsonError } from "@/server/http";


const PKG_ROOT = path.join(process.cwd(), "node_modules", "three");
const ALLOWED = [path.join(PKG_ROOT, "build"), path.join(PKG_ROOT, "examples", "jsm")];

const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
};

const CORS = { "Access-Control-Allow-Origin": "*" };

export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: segments } = await ctx.params;
  if (segments[0] !== "three" || segments.length < 2) return jsonError(404, "not found");
  const rest = segments.slice(1);
  if (rest.some((s) => !s || s === "." || s === ".." || s.includes("\\") || s.includes("\0"))) {
    return jsonError(400, "bad path");
  }
  const file = path.resolve(PKG_ROOT, ...rest);
  if (!ALLOWED.some((dir) => file.startsWith(dir + path.sep))) return jsonError(404, "not found");
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) return jsonError(404, "not found");

  let data: Buffer;
  try {
    const real = await fs.promises.realpath(file);
    if (!ALLOWED.some((dir) => real.startsWith(dir + path.sep))) return jsonError(404, "not found");
    data = await fs.promises.readFile(real);
  } catch {
    return new Response("not found", { status: 404, headers: CORS });
  }
  return new Response(new Uint8Array(data), {
    headers: {
      ...CORS,
      "Content-Type": type,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}

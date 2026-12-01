import { ZodError, type ZodType } from "zod";
import { HttpError } from "./maps";

export function jsonError(status: number, error: string) {
  return Response.json({ error }, { status });
}

/** Wrap a route handler: maps HttpError/ZodError/unknown errors to `{ error }` JSON responses. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof HttpError) return jsonError(err.status, err.message);
    if (err instanceof ZodError) return jsonError(400, err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
    console.error("[mfm] route error:", err);
    return jsonError(500, err instanceof Error ? err.message : String(err));
  }
}

/** Parse a JSON body (empty body = `{}`) with a zod schema. */
export async function readJson<T>(req: Request, schema: ZodType<T>): Promise<T> {
  const text = await req.text();
  let data: unknown = {};
  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new HttpError(400, "invalid JSON body");
    }
  }
  return schema.parse(data);
}

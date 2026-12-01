import { injectImportMap } from "@/lib/sandbox";
import { handle } from "@/server/http";
import { getVisualHtml } from "@/server/maps";

/**
 * Claude-generated HTML runs here. The frame is same-origin with this server's API, so the CSP is the
 * isolation boundary: scripts only from self/inline, and no fetch/XHR/WebSocket, images or forms out.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "worker-src blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors http://localhost:* http://127.0.0.1:*",
].join("; ");

export async function GET(_req: Request, ctx: { params: Promise<{ contentId: string }> }) {
  return handle(async () => {
    const { contentId } = await ctx.params;
    const html = injectImportMap(await getVisualHtml(contentId));
    return new Response(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": CSP,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}

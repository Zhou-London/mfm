import { connection } from "next/server";
import type { JobEvent } from "@/lib/contracts";
import { jsonError } from "@/server/http";
import { getJob, subscribeJob } from "@/server/jobs";


const HEARTBEAT_MS = 15_000;

export async function GET(req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  await connection();
  const { jobId } = await ctx.params;
  const job = await getJob(jobId);
  if (!job) return jsonError(404, "job not found");

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        cleanup();
        try {
          controller.close();
        } catch {}
      };
      const send = (e: JobEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          close();
          return;
        }
        if (e.type === "done" || e.type === "error") close();
      };

      const sub = subscribeJob(jobId, send);
      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          close();
        }
      }, HEARTBEAT_MS);
      const onAbort = () => close();
      req.signal.addEventListener("abort", onAbort);
      cleanup = () => {
        clearInterval(heartbeat);
        sub?.unsubscribe();
        req.signal.removeEventListener("abort", onAbort);
      };

      if (sub) {
        for (const e of sub.replay) send(e);
        if (sub.finished && !closed) {
          // finished but terminal event was trimmed from the buffer: fall back to DB
          void getJob(jobId).then((j) => {
            if (!j) return close();
            send(j.status === "error" ? { type: "error", job: j, message: j.error ?? "error" } : { type: "done", job: j });
          });
        }
        return;
      }

      // not live in this process: report the persisted state
      if (job.status === "running") {
        send({ type: "status", job });
        send({ type: "error", job: { ...job, status: "error", error: "interrupted" }, message: "interrupted" });
      } else if (job.status === "error") {
        send({ type: "error", job, message: job.error ?? "error" });
      } else {
        send({ type: "done", job });
      }
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

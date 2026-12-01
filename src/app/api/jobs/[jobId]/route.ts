import { connection } from "next/server";
import { handle, jsonError } from "@/server/http";
import { getJob } from "@/server/jobs";


export async function GET(_req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  await connection();
  return handle(async () => {
    const { jobId } = await ctx.params;
    const job = await getJob(jobId);
    return job ? Response.json(job) : jsonError(404, "job not found");
  });
}

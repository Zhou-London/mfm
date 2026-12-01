import { startExpand } from "@/server/actions";
import { handle } from "@/server/http";


export async function POST(_req: Request, ctx: { params: Promise<{ mapId: string; nodeId: string }> }) {
  return handle(async () => {
    const { mapId, nodeId } = await ctx.params;
    const job = await startExpand(mapId, nodeId);
    return Response.json({ jobId: job.id });
  });
}

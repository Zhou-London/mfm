import { visualizeBody } from "@/lib/contracts";
import { startVisualize } from "@/server/actions";
import { handle, readJson } from "@/server/http";


export async function POST(req: Request, ctx: { params: Promise<{ mapId: string; nodeId: string }> }) {
  return handle(async () => {
    const { mapId, nodeId } = await ctx.params;
    const { kind, hint } = await readJson(req, visualizeBody);
    const job = await startVisualize(mapId, nodeId, kind, hint || undefined);
    return Response.json({ jobId: job.id });
  });
}

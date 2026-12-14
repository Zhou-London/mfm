import { explainBody } from "@/lib/contracts";
import { startExplain } from "@/server/actions";
import { handle, readJson } from "@/server/http";


export async function POST(req: Request, ctx: { params: Promise<{ mapId: string; nodeId: string }> }) {
  return handle(async () => {
    const { mapId, nodeId } = await ctx.params;
    const job = await startExplain(mapId, nodeId, await readJson(req, explainBody));
    return Response.json({ jobId: job.id });
  });
}

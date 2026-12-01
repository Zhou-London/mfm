import { regenerateMap } from "@/server/actions";
import { handle } from "@/server/http";


export async function POST(_req: Request, ctx: { params: Promise<{ mapId: string }> }) {
  return handle(async () => {
    const { mapId } = await ctx.params;
    const job = await regenerateMap(mapId);
    return Response.json({ jobId: job.id });
  });
}

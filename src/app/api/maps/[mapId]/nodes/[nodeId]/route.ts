import { patchNodeBody } from "@/lib/contracts";
import { handle, readJson } from "@/server/http";
import { setNodeProgress } from "@/server/maps";


export async function PATCH(req: Request, ctx: { params: Promise<{ mapId: string; nodeId: string }> }) {
  return handle(async () => {
    const { mapId, nodeId } = await ctx.params;
    const patch = await readJson(req, patchNodeBody);
    return Response.json(await setNodeProgress(mapId, nodeId, patch));
  });
}

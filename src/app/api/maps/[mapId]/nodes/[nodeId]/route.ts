import { patchNodeBody } from "@/lib/contracts";
import { handle, readJson } from "@/server/http";
import { setNodeState } from "@/server/maps";


export async function PATCH(req: Request, ctx: { params: Promise<{ mapId: string; nodeId: string }> }) {
  return handle(async () => {
    const { mapId, nodeId } = await ctx.params;
    const { state } = await readJson(req, patchNodeBody);
    return Response.json(await setNodeState(mapId, nodeId, state));
  });
}

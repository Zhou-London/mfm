import { revealBody } from "@/lib/contracts";
import { handle, readJson } from "@/server/http";
import { getMapRow, revealAll, revealNext } from "@/server/maps";


export async function POST(req: Request, ctx: { params: Promise<{ mapId: string }> }) {
  return handle(async () => {
    const { mapId } = await ctx.params;
    const { scope } = await readJson(req, revealBody);
    await getMapRow(mapId);
    const revealed = scope === "all" ? await revealAll(mapId) : await revealNext(mapId);
    return Response.json({ revealed });
  });
}

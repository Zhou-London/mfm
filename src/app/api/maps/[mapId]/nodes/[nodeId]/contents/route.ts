import { connection } from "next/server";
import { handle } from "@/server/http";
import { listContents } from "@/server/maps";


export async function GET(_req: Request, ctx: { params: Promise<{ mapId: string; nodeId: string }> }) {
  await connection();
  return handle(async () => {
    const { mapId, nodeId } = await ctx.params;
    return Response.json(await listContents(mapId, nodeId));
  });
}

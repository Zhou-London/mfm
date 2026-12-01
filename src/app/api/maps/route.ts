import { connection } from "next/server";
import { createMap } from "@/server/actions";
import { handle } from "@/server/http";
import { listMaps } from "@/server/maps";


export async function GET() {
  await connection();
  return handle(async () => Response.json(await listMaps()));
}

export async function POST(req: Request) {
  return handle(async () => {
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      return Response.json({ error: "expected multipart/form-data" }, { status: 400 });
    }
    return Response.json(await createMap(form), { status: 201 });
  });
}

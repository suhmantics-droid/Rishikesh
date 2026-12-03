import { z } from "zod";
import { isAdmin } from "@/lib/admin";
import { hasAdminPush, removeAdminPush, saveAdminPush } from "@/lib/push";

const Sub = z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) });

/** Is this phone getting new-flyer alerts? */
export async function GET(req: Request) {
  if (!(await isAdmin())) return Response.json({ error: "Admins only" }, { status: 403 });
  const endpoint = new URL(req.url).searchParams.get("endpoint");
  return Response.json({ on: endpoint ? await hasAdminPush(endpoint) : false });
}

/** Alert this phone whenever a flyer comes in for review. */
export async function POST(req: Request) {
  if (!(await isAdmin())) return Response.json({ error: "Admins only" }, { status: 403 });
  const parsed = Sub.safeParse((await req.json().catch(() => null))?.subscription);
  if (!parsed.success) return Response.json({ error: "Invalid subscription" }, { status: 400 });
  await saveAdminPush(parsed.data);
  return Response.json({ ok: true });
}

export async function DELETE(req: Request) {
  if (!(await isAdmin())) return Response.json({ error: "Admins only" }, { status: 403 });
  const { endpoint } = (await req.json().catch(() => ({}))) as { endpoint?: string };
  if (endpoint) await removeAdminPush(endpoint);
  return Response.json({ ok: true });
}

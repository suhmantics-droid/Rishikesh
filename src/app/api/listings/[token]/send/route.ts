import { inBackground } from "@/lib/background";
import { getEventByToken } from "@/lib/data";
import { addDays, todayIST } from "@/lib/dates";
import { publishOrRenew, sendForReview } from "@/lib/listings";
import { pushAdmins } from "@/lib/push";

// Posting is free. "review": the organiser sends a new flyer to be checked (the admin's phone hears).
// "renew": a flyer that's been up keeps going for another four weeks, no second check.
export async function POST(req: Request, ctx: RouteContext<"/api/listings/[token]/send">) {
  const d = await getEventByToken((await ctx.params).token);
  if (!d) return Response.json({ error: "Not found" }, { status: 404 });
  const { action } = (await req.json().catch(() => ({}))) as { action?: string };
  if (action === "review") {
    if (await sendForReview(d.event.id)) inBackground("admin push", () => pushAdmins(d.event.id, "new"));
    return Response.json({ ok: true });
  }
  if (action === "renew") {
    if (d.event.status !== "live") return Response.json({ error: "Only a flyer that's been up can be renewed." }, { status: 400 });
    // One renewal at a time: from its last week on the wall, or after it has come down.
    if (d.isLive && d.event.live_until && d.event.live_until > addDays(todayIST(), 7)) {
      return Response.json({ error: "You can renew it in its last week on the wall." }, { status: 400 });
    }
    const { liveUntil } = await publishOrRenew(d.event.id);
    return Response.json({ ok: true, liveUntil });
  }
  return Response.json({ error: "Unknown action" }, { status: 400 });
}

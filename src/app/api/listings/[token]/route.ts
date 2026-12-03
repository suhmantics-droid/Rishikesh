import { isAdmin } from "@/lib/admin";
import { inBackground } from "@/lib/background";
import { getEventByToken } from "@/lib/data";
import { pushAdmins } from "@/lib/push";
import { flyerUrl } from "@/lib/util";
import { backToReview, ListingError, ListingInput, updateListing } from "@/lib/listings";

// The manage token is the organiser's key: whoever has the link can edit the listing.

export async function GET(_req: Request, ctx: RouteContext<"/api/listings/[token]">) {
  const d = await getEventByToken((await ctx.params).token);
  if (!d) return Response.json({ error: "Not found" }, { status: 404 });
  const { event, venue, dates, artists, schedule, links } = d;
  return Response.json({
    uploadId: event.flyer,
    title: event.title,
    description: event.description,
    category: event.category,
    kind: event.kind,
    // Listings made before schedules were stored only have their generated dates.
    schedule: schedule ?? { dates, sessions: [], until: null },
    venue: { slug: venue.slug },
    price_type: event.price_type,
    price_min: event.price_min,
    price_max: event.price_max,
    price_note: event.price_note,
    artists: artists.map((a) => a.name),
    contact_phone: event.contact_phone,
    contact_instagram: event.contact_instagram,
    booking_url: event.booking_url,
    links,
    organiser_name: event.organiser_name,
    organiser_email: event.organiser_email,
    organiser_whatsapp: event.organiser_whatsapp ?? null,
    // For "My flyers" on the organiser's phone.
    slug: event.slug,
    status: event.status,
    review_note: event.review_note ?? null,
    live_until: event.live_until,
    is_live: d.isLive,
    views: event.views,
    thumb: event.flyer ? flyerUrl(event.flyer, "sm") : null,
  });
}

export async function PUT(req: Request, ctx: RouteContext<"/api/listings/[token]">) {
  const d = await getEventByToken((await ctx.params).token);
  if (!d) return Response.json({ error: "Not found" }, { status: 404 });
  const parsed = ListingInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return Response.json({ error: `Check "${issue.path.join(".") || "form"}": ${issue.message}` }, { status: 400 });
  }
  try {
    await updateListing(d.event.id, parsed.data);
    // Fixed after we asked a question: back into review, and the admin's phone hears.
    await backToReview(d.event.id);
    if (d.event.status === "changes_needed" && !(await isAdmin())) inBackground("admin push", () => pushAdmins(d.event.id, "fixed"));
    return Response.json({ slug: d.event.slug, manageToken: d.event.manage_token });
  } catch (e) {
    if (e instanceof ListingError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

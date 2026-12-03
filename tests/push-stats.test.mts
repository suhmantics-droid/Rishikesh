// Phone notifications and analytics against a throwaway database. Push delivery is captured
// by swapping the transport, so nothing is sent to real push services.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { before, test } from "node:test";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "pinned-push-"));

const { db } = await import("../src/lib/db");
const { addDays, todayIST } = await import("../src/lib/dates");
const { saveFlyer } = await import("../src/lib/images");
const { createListing, ListingInput } = await import("../src/lib/listings");
const { adminPublish } = await import("../src/lib/payments");
const push = await import("../src/lib/push");
const stats = await import("../src/lib/stats");
const sharp = (await import("sharp")).default;

const today = todayIST();
let uploadId = "";
const sent: { endpoint: string; title: string; url: string }[] = [];
let failWith: number | null = null;

before(async () => {
  const png = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#0f6e6e" } }).png().toBuffer();
  uploadId = (await saveFlyer(png)).id;
  push.transport.send = async (row, payload) => {
    if (failWith) throw Object.assign(new Error("push service"), { statusCode: failWith });
    sent.push({ endpoint: row.endpoint, title: payload.title, url: payload.url });
    return 201;
  };
});

const listing = (o: Record<string, unknown>) =>
  ListingInput.parse({
    uploadId,
    title: "Gong bath",
    category: "sound",
    dates: [{ date: addDays(today, 2), start_time: "18:00" }],
    venue: { slug: "aavya" },
    price_type: "paid",
    price_min: 500,
    artists: ["Test Healer"],
    organiser_email: "org@example.com",
    ...o,
  });

const fakeSub = (n: number) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: "p".repeat(20), auth: "a".repeat(10) } });

async function settle() {
  await new Promise((r) => setTimeout(r, 150)); // onPublished runs in the background
}

test("VAPID keys are generated once and reused", async () => {
  const a = await push.vapidPublicKey();
  assert.ok(a.length > 60);
  assert.equal(await push.vapidPublicKey(), a);
});

test("followers of an artist get one notification when the flyer goes live", async () => {
  await push.savePushSubscription(fakeSub(1), [{ kind: "artist", target: "test-healer" }], false);
  await push.savePushSubscription(fakeSub(2), [{ kind: "category", target: "party" }], false); // not a match
  const { id, slug } = await createListing(listing({}));
  await adminPublish(id, 5000);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].endpoint, "https://push.example.com/1");
  assert.match(sent[0].title, /Gong bath/);
  assert.equal(sent[0].url, `/e/${slug}`);

  await adminPublish(id, 5000); // renewal: no repeat notification
  await settle();
  assert.equal(sent.length, 1);
});

test("a phone that unsubscribed (410) is forgotten", async () => {
  await push.savePushSubscription(fakeSub(3), [{ kind: "venue", target: "12-monks" }], false);
  failWith = 410;
  const { id } = await createListing(listing({ title: "Open mic", category: "comedy", venue: { slug: "12-monks" }, artists: [] }));
  await adminPublish(id, 0);
  await settle();
  failWith = null;
  assert.equal(await db().prepare("SELECT 1 FROM push_subscriptions WHERE endpoint = ?").get(fakeSub(3).endpoint), undefined);
});

test("morning digest goes out once per day, only when something is on", async () => {
  await push.savePushSubscription(fakeSub(4), [], true);
  assert.equal(await push.sendPushDigests(), 0, "nothing on today yet");
  const { id } = await createListing(listing({ title: "Sunset jam", category: "music", artists: [], dates: [{ date: today, start_time: "23:00" }] }));
  await adminPublish(id, 0);
  await settle();
  const before = sent.length;
  assert.equal(await push.sendPushDigests(), 1);
  assert.match(sent[sent.length - 1].title, /Today in Tapovan/);
  assert.equal(await push.sendPushDigests(), 0, "not twice in a day");
  assert.equal(sent.length, before + 1);
});

test("visitors are counted once per day; page views every time", async () => {
  await stats.recordPageview("1.2.3.4", "Mozilla/5.0 phone");
  await stats.recordPageview("1.2.3.4", "Mozilla/5.0 phone");
  await stats.recordPageview("5.6.7.8", "Mozilla/5.0 laptop");
  const day = (await stats.dailySeries(1))[0];
  assert.equal(day.visitors, 2);
  assert.equal(day.pageviews, 3);
});

test("flyer clicks are counted per flyer", async () => {
  const { id } = await createListing(listing({ title: "Counted", artists: [] }));
  await stats.recordEventClick(id, "view");
  await stats.recordEventClick(id, "view");
  await stats.recordEventClick(id, "directions");
  await stats.recordEventClick(id, "interested");
  assert.deepEqual(await stats.eventStats(id), { view: 2, directions: 1, interested: 1 });
  assert.equal(((await db().prepare("SELECT views FROM events WHERE id = ?").get(id)) as { views: number }).views, 2);
  await stats.recordEventClick(999999, "view"); // unknown flyer: ignored, no crash
});

test("a saved flyer sends one 'starting soon' reminder about an hour before", async () => {
  const tomorrow = addDays(today, 1);
  const { id, slug } = await createListing(listing({ title: "Sunset kirtan", artists: [], dates: [{ date: tomorrow, start_time: "18:00" }] }));
  await adminPublish(id, 0);
  await settle();
  await push.savePushSubscription(fakeSub(77), [], false);
  sent.length = 0;

  const at = await push.setReminder(fakeSub(77).endpoint, slug, true, { date: today, time: "09:00" });
  assert.deepEqual(at, { date: tomorrow, start_time: "18:00" });
  assert.equal(await push.setReminder("https://push.example.com/unknown", slug, true), null, "only subscribed phones");

  assert.equal(await push.sendPlanReminders({ date: tomorrow, time: "16:30" }), 0, "too early");
  assert.equal(await push.sendPlanReminders({ date: tomorrow, time: "17:00" }), 1);
  assert.match(sent[0].title, /Starting soon: Sunset kirtan/);
  assert.equal(await push.sendPlanReminders({ date: tomorrow, time: "17:15" }), 0, "only once");

  // Unsaving removes it.
  await push.setReminder(fakeSub(77).endpoint, slug, true, { date: today, time: "09:00" });
  await push.setReminder(fakeSub(77).endpoint, slug, false);
  assert.equal(await push.sendPlanReminders({ date: tomorrow, time: "17:00" }), 0);
});

test("sending a flyer for review alerts the admin's phones, once; a gone phone is forgotten", async () => {
  const { sendForReview } = await import("../src/lib/listings");
  const sub = (n: string) => ({ endpoint: `https://push.example/admin-${n}`, keys: { p256dh: "p", auth: "a" } });
  await push.saveAdminPush(sub("1"));
  await push.saveAdminPush(sub("2"));
  const { id } = await createListing(listing({ title: "Fire circle" }));
  assert.equal((await db().prepare("SELECT status FROM events WHERE id = ?").get(id) as { status: string }).status, "pending_payment");

  sent.length = 0;
  assert.equal(await sendForReview(id), true);
  assert.equal((await db().prepare("SELECT status FROM events WHERE id = ?").get(id) as { status: string }).status, "pending_review");
  assert.equal(await push.pushAdmins(id, "new"), 2);
  assert.ok(sent.every((s) => s.title === "New flyer to check: Fire circle" && s.url === "/admin?tab=queue#check"));
  assert.equal(await sendForReview(id), false, "sending twice doesn't send again");

  failWith = 410;
  assert.equal(await push.pushAdmins(id, "fixed"), 0);
  failWith = null;
  assert.equal(await push.hasAdminPush(sub("1").endpoint), false);
});

"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LISTING } from "@/lib/site";
import { PayWidget } from "./PayWidget";

/** What the organiser can do next: send a new flyer for review, or keep one up longer. Admins publish directly. */
export function ManageActions({
  token,
  purpose,
  priceLabel,
  isAdmin,
  mode,
}: {
  token: string;
  purpose: "new" | "renew";
  priceLabel: string;
  isAdmin: boolean;
  mode: "cash" | "upi" | "razorpay";
}) {
  const router = useRouter();
  const done = (r: "paid" | "pending") => {
    router.replace(`/manage/${token}?${r === "paid" ? "paid" : "pending"}=1`);
    router.refresh();
  };
  if (isAdmin) return <PayWidget token={token} purpose={purpose} priceLabel={priceLabel} isAdmin mode={mode} onDone={done} />;
  return <SendButton token={token} purpose={purpose} onDone={() => done(purpose === "new" ? "pending" : "paid")} />;
}

/** Posting is free: a new flyer goes to a person for review; a flyer that's been up renews for another four weeks. */
export function SendButton({ token, purpose, onDone }: { token: string; purpose: "new" | "renew"; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const weeks = LISTING.days / 7;

  async function send() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/listings/${token}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: purpose === "new" ? "review" : "renew" }),
    }).catch(() => null);
    const data = await res?.json().catch(() => ({}));
    if (res?.ok) return onDone();
    setError(data?.error || "That didn't go through. Check your connection and try again.");
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-2">
      <button type="button" disabled={busy} onClick={send} className="min-h-[52px] w-full bg-act px-5 text-[17px] font-bold text-on-act disabled:opacity-60">
        {busy ? "Sending…" : purpose === "new" ? "Send it for review" : `Keep it up ${weeks} more weeks`}
      </button>
      <p className="text-center text-[15px] text-muted">
        {purpose === "new" ? "Free. A person checks it the same day and messages you on WhatsApp." : "Free. Nothing renews by itself."}
      </p>
      {error ? (
        <p role="alert" className="text-[15px] font-bold text-warn">
          {error}
        </p>
      ) : null}
    </div>
  );
}

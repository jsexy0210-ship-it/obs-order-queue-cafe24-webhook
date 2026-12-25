import { after, NextResponse } from "next/server";
import { resolveLiveBuyerNames } from "@/lib/buyerNames";
import { sanitizeLiveOverlayState } from "@/lib/liveOverlayPrivacy";
import { getOverlayRelease } from "@/lib/overlayRelease";
import { getLiveState } from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let refreshingBuyers = false;
let nextBuyerRefreshAt = 0;

export async function GET() {
  const state = getLiveState();
  if (state.opening || state.waiting.length) {
    after(async () => {
      if (refreshingBuyers || Date.now() < nextBuyerRefreshAt) return;
      refreshingBuyers = true;
      try {
        await resolveLiveBuyerNames({ ...state, completed: null, pendingPayments: [], cancelledOrders: [] });
      } finally {
        nextBuyerRefreshAt = Date.now() + 15_000;
        refreshingBuyers = false;
      }
    });
  }

  const headers = new Headers({ "Cache-Control": "no-store" });
  const release = getOverlayRelease();
  if (release) headers.set("X-Overlay-Release", release);
  return NextResponse.json(sanitizeLiveOverlayState(await resolveLiveBuyerNames(state, { cachedOnly: true })), { headers });
}

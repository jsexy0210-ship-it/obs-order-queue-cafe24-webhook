"use client";

import { useEffect, useState } from "react";
import { DEFAULT_OVERLAY_SETTINGS, type OverlaySettings } from "@/lib/overlaySettings";

export type OrderStatus = "waiting" | "opening" | "done" | "cancelled";

export type LiveOrder = {
  id: number;
  source: string;
  external_order_id: string | null;
  user_id: string;
  product: string;
  product_image_url: string | null;
  quantity: number;
  unit_price: number;
  actual_amount?: number | null;
  points_spent_amount?: number | null;
  final_payment_amount?: number | null;
  include_revenue?: boolean;
  tier: string;
  status: OrderStatus;
  prev_status: string | null;
  cancel_reason: string | null;
  cancelled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  timer_seconds: number | null;
  youtube_nickname: string | null;
  card_receipt_method?: string | null;
  paid_at: string | null;
  payment_method: string | null;
  payment_gateway_name: string | null;
  easypay_name: string | null;
  created_at: string;
  is_first_order?: boolean;
  order_count?: number;
  ranking_rank?: number | null;
};

export type LiveHitCard = {
  id: number;
  user_id: string;
  card: string;
  youtube_nickname: string | null;
  created_at: string;
};

export type LiveState = {
  loading: boolean;
  opening: LiveOrder | null;
  completed: LiveOrder | null;
  waiting: LiveOrder[];
  pendingPayments: LiveOrder[];
  cancelledOrders: LiveOrder[];
  hitCards: LiveHitCard[];
  overlaySettings: OverlaySettings;
};

const EMPTY_STATE: LiveState = {
  loading: true,
  opening: null,
  completed: null,
  waiting: [],
  pendingPayments: [],
  cancelledOrders: [],
  hitCards: [],
  overlaySettings: DEFAULT_OVERLAY_SETTINGS,
};

/**
 * 개인정보를 제거한 공개 오버레이 API에서 초기 상태와 SSE를 구독해서
 * 웹훅으로 새 주문이 들어오거나 관리자가 상태를 바꿀 때마다 자동으로 갱신됩니다.
 */
// SSE가 끊긴 동안에도 최신 주문과 배포 버전을 확인합니다.
const FALLBACK_POLL_MS = 3000;

export function useLiveCardBreak(overlayRelease?: string): LiveState {
  const [state, setState] = useState<LiveState>(EMPTY_STATE);
  useEffect(() => {
    let cancelled = false;
    let request: AbortController | undefined;
    let streamUpdates = 0;

    const refetch = async () => {
      if (request) return;
      const controller = new AbortController();
      request = controller;
      const updatesAtStart = streamUpdates;
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch("/api/overlay-live", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Overlay state request failed");
        const data: Omit<LiveState, "loading"> = await response.json();
        if (cancelled) return;

        const liveRelease = response.headers.get("X-Overlay-Release");
        if (overlayRelease && liveRelease && liveRelease !== overlayRelease) {
          window.location.reload();
          return;
        }

        if (updatesAtStart === streamUpdates) setState({ ...data, loading: false });
      } catch {
        if (!cancelled) setState((current) => current.loading ? { ...current, loading: false } : current);
      } finally {
        clearTimeout(timeout);
        request = undefined;
      }
    };

    refetch();
    const source = new EventSource("/api/overlay-stream");
    source.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as Omit<LiveState, "loading">;
        streamUpdates++;
        setState({ ...data, loading: false });
      } catch {
        // ping 등 JSON이 아닌 메시지는 무시
      }
    };

    const pollTimer = setInterval(refetch, FALLBACK_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(pollTimer);
      request?.abort();
      source.close();
    };
  }, [overlayRelease]);

  return state;
}

import { listCafe24Orders, type Cafe24RewardOrder } from "./cafe24Admin";
import { cafe24OrderAmount, pointsSpentAmount, saveCafe24OrderFinancials } from "./cafe24OrderFinancials";
import { getCafe24RetryAt } from "./cafe24RequestLimit";
import { extractCafe24YoutubeNickname } from "./cafe24";
import type { OrderRow } from "./store";

export type CurrentOrder = OrderRow & { actual_amount: number; points_spent_amount: number | null; remote_only?: true };

const ACTIVE_MONTH_CACHE_MS = 90_000;
const PAST_MONTH_CACHE_MS = 20 * 60_000;
type MonthResult = { orders: Cafe24RewardOrder[]; syncError: boolean };
type MonthCache = { expiresAt: number; orders: Cafe24RewardOrder[] };
type MonthRetry = { retryAt: number; delay: number };

declare global {
  var __cafe24OrderMonthCache: {
    cached: Map<string, MonthCache>;
    retries: Map<string, MonthRetry>;
    pending: Map<string, Promise<MonthResult>>;
  } | undefined;
}
const { cached, retries, pending } = globalThis.__cafe24OrderMonthCache ??= {
  cached: new Map(), retries: new Map(), pending: new Map(),
};

async function getMonth(year: number, month: number): Promise<MonthResult> {
  const todayKst = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const start = `${year}-${String(month).padStart(2, "0")}-01`;
  if (start > todayKst) return { orders: [], syncError: false };
  const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const end = monthEnd < todayKst ? monthEnd : todayKst;
  const previous = cached.get(start);
  if (previous && previous.expiresAt > Date.now()) return { orders: previous.orders, syncError: false };
  const ongoing = pending.get(start);
  if (ongoing) return ongoing;

  const retry = retries.get(start);
  if (Date.now() < Math.max(retry?.retryAt ?? 0, getCafe24RetryAt())) {
    return { orders: previous?.orders ?? [], syncError: true };
  }

  const request = listCafe24Orders(start, end).then((orders) => {
    saveCafe24OrderFinancials(orders);
    const ttl = end === todayKst ? ACTIVE_MONTH_CACHE_MS : PAST_MONTH_CACHE_MS;
    cached.set(start, { orders, expiresAt: Date.now() + ttl });
    retries.delete(start);
    return { orders, syncError: false };
  }).catch(() => {
    const delay = Math.min((retry?.delay ?? 15_000) * 2, 5 * 60_000);
    retries.set(start, { delay, retryAt: Math.max(Date.now() + delay, getCafe24RetryAt()) });
    return { orders: previous?.orders ?? [], syncError: true };
  }).finally(() => pending.delete(start));

  pending.set(start, request);
  return request;
}

export async function getCafe24OrdersForMonths(year: number, months: number[]) {
  const pages = await Promise.all(months.map((month) => getMonth(year, month)));
  return mergeMonths(year, months, pages);
}

export function readCafe24OrdersForMonths(year: number, months: number[]) {
  const pages = months.map((month) => {
    const start = `${year}-${String(month).padStart(2, "0")}-01`;
    return {
      orders: cached.get(start)?.orders ?? [],
      syncError: retries.has(start) || getCafe24RetryAt() > Date.now(),
    };
  });
  return mergeMonths(year, months, pages);
}

function mergeMonths(year: number, months: number[], pages: MonthResult[]): MonthResult {
  return {
    orders: pages.flatMap((page) => page.orders).filter((order) => {
      const date = order.order_date ? Date.parse(order.order_date) : NaN;
      if (!Number.isFinite(date)) return false;
      const kst = new Date(date + 9 * 60 * 60 * 1000);
      return kst.getUTCFullYear() === year && months.includes(kst.getUTCMonth() + 1);
    }),
    syncError: pages.some((page) => page.syncError),
  };
}

function sqliteUtc(value: string | null | undefined, fallback: string | null) {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString().slice(0, 19).replace("T", " ") : fallback;
}

function localActualAmount(order: OrderRow) {
  return order.actual_amount ?? order.unit_price * order.quantity;
}

function paymentMethod(order: Cafe24RewardOrder, fallback: string | null) {
  if (Array.isArray(order.payment_method)) return order.payment_method.join(",");
  return order.payment_method || fallback;
}

/** 원본 주문 DB는 유지하고, 화면·집계에 쓰는 주문 정보를 카페24 현재값으로 합칩니다. */
export function currentOrderView(
  localOrders: OrderRow[],
  cafe24Orders: Cafe24RewardOrder[],
  hiddenOrderIds: ReadonlySet<string> = new Set()
): CurrentOrder[] {
  const visibleLocalOrders = localOrders.filter((order) =>
    !order.external_order_id || !hiddenOrderIds.has(order.external_order_id)
  );
  const localById = new Map(visibleLocalOrders.flatMap((order) =>
    order.source === "cafe24" && order.external_order_id ? [[order.external_order_id, order] as const] : []
  ));
  const remoteById = new Map(cafe24Orders.flatMap((order) => order.order_id ? [[order.order_id, order] as const] : []));
  const current = visibleLocalOrders.map((order): CurrentOrder => {
    const remote = order.external_order_id ? remoteById.get(order.external_order_id) : undefined;
    if (!remote || order.source !== "cafe24") {
      return { ...order, actual_amount: order.status === "cancelled" ? 0 : localActualAmount(order), points_spent_amount: order.source === "cafe24" ? null : 0 };
    }
    const items = remote.items;
    const productNames = items?.map((item) => item.product_name).filter((name): name is string => Boolean(name));
    return {
      ...order,
      youtube_nickname: order.youtube_nickname || extractCafe24YoutubeNickname(remote.additional_order_info_list),
      user_id: remote.buyer?.name || remote.billing_name || order.user_id,
      member_id: remote.member_id || remote.buyer?.member_id || order.member_id,
      product: productNames?.length ? productNames.join(" · ") : order.product,
      quantity: items?.length ? items.reduce((total, item) => total + Number(item.quantity || 0), 0) : order.quantity,
      created_at: sqliteUtc(remote.order_date, order.created_at)!,
      paid_at: remote.paid === "T" ? sqliteUtc(remote.payment_date, order.paid_at) : null,
      payment_method: paymentMethod(remote, order.payment_method),
      status: remote.canceled === "T" ? "cancelled"
        : order.status === "cancelled" ? (order.prev_status === "done" ? "done" : "waiting") : order.status,
      cancel_reason: remote.canceled === "T" ? order.cancel_reason ?? "cancelled" : null,
      cancelled_at: remote.canceled === "T" ? sqliteUtc(remote.cancel_date, order.cancelled_at) : null,
      actual_amount: cafe24OrderAmount(remote) ?? localActualAmount(order),
      points_spent_amount: pointsSpentAmount(remote),
    };
  });

  for (const remote of cafe24Orders) {
    if (!remote.order_id || hiddenOrderIds.has(remote.order_id) || localById.has(remote.order_id)) continue;
    const items = remote.items ?? [];
    current.push({
      id: -current.length - 1,
      source: "cafe24",
      external_order_id: remote.order_id,
      user_id: remote.buyer?.name || remote.billing_name || "구매자 확인 불가",
      member_id: remote.member_id?.trim() || remote.buyer?.member_id?.trim() || null,
      product: items.map((item) => item.product_name).filter(Boolean).join(" · ") || "카페24 주문",
      product_image_url: null,
      quantity: items.reduce((total, item) => total + Number(item.quantity || 0), 0) || 1,
      unit_price: 0,
      tier: "",
      status: remote.canceled === "T" ? "cancelled" : "waiting",
      prev_status: null,
      cancel_reason: remote.canceled === "T" ? "cancelled" : null,
      cancelled_at: sqliteUtc(remote.cancel_date, null),
      started_at: null,
      completed_at: null,
      paid_at: remote.paid === "T" ? sqliteUtc(remote.payment_date, null) : null,
      payment_method: paymentMethod(remote, null),
      payment_gateway_name: null,
      easypay_name: null,
      youtube_nickname: extractCafe24YoutubeNickname(remote.additional_order_info_list),
      timer_seconds: null,
      created_at: sqliteUtc(remote.order_date, new Date().toISOString().slice(0, 19).replace("T", " "))!,
      actual_amount: cafe24OrderAmount(remote) ?? 0,
      points_spent_amount: pointsSpentAmount(remote),
      remote_only: true,
    });
  }
  return current.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

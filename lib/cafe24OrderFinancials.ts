import { db } from "./db";
import type { Cafe24RewardOrder } from "./cafe24Admin";

export function pointsSpentAmount(order: Cafe24RewardOrder): number | null {
  const raw = order.actual_order_amount?.points_spent_amount;
  if (raw == null || String(raw).trim() === "") return null;
  const amount = Number(raw);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount) : null;
}

export function cafe24OrderAmount(order: Cafe24RewardOrder): number | null {
  if (order.canceled === "T") return 0;
  const raw = order.paid === "T" ? order.payment_amount
    : order.actual_order_amount?.total_amount_due
      ?? order.actual_order_amount?.order_price_amount
      ?? order.initial_order_amount?.payment_amount;
  if (raw == null || String(raw).trim() === "") return null;
  const amount = Number(raw);
  return Number.isFinite(amount) && amount >= 0 ? Math.round(amount) : null;
}

export type Cafe24OrderFinancials = { actual_amount: number; points_spent_amount: number };

export function saveCafe24OrderFinancials(orders: Cafe24RewardOrder[]) {
  const save = db.prepare(`
    INSERT INTO cafe24_order_financials (order_id, actual_amount, points_spent_amount)
    VALUES (?, ?, ?)
    ON CONFLICT(order_id) DO UPDATE SET
      actual_amount = excluded.actual_amount, points_spent_amount = excluded.points_spent_amount
    WHERE actual_amount <> excluded.actual_amount OR points_spent_amount <> excluded.points_spent_amount
  `);
  db.transaction(() => {
    for (const order of orders) {
      const amount = cafe24OrderAmount(order);
      const points = pointsSpentAmount(order);
      if (order.order_id && order.canceled !== "T" && amount !== null && points !== null) {
        save.run(order.order_id, amount, points);
      }
    }
  })();
}

export function getSavedCafe24OrderFinancials() {
  const rows = db.prepare("SELECT order_id, actual_amount, points_spent_amount FROM cafe24_order_financials")
    .all() as Array<Cafe24OrderFinancials & { order_id: string }>;
  return new Map(rows.map(({ order_id, actual_amount, points_spent_amount }) =>
    [order_id, { actual_amount, points_spent_amount }] as const));
}

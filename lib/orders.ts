import { doc, updateDoc, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { Order, OrderItem } from "@/types";

export function createOrderCode() {
  return `ORD-${Date.now().toString().slice(-6)}`;
}

export function createReservationCode() {
  return `RES-${Date.now().toString().slice(-6)}`;
}

export function deriveOrderStatus(items: OrderItem[], current: Order["status"]): Order["status"] {
  if (current === "completed" || current === "cancelled") return current;
  const active = items.filter((item) => item.status !== "cancelled");
  if (active.length === 0) return "cancelled";
  if (active.every((item) => item.status === "served")) return "completed";
  if (active.some((item) => item.status !== "pending")) return "preparing";
  if (current === "pending") return "pending";
  return "preparing";
}

export function advanceOrder(order: Order): { status: Order["status"]; items: OrderItem[] } | null {
  if (order.status === "pending") {
    return {
      status: "preparing",
      items: order.items.map((item) => (item.status === "pending" ? { ...item, status: "preparing" } : item)),
    };
  }
  if (order.status === "confirmed" || order.status === "preparing" || order.status === "ready") {
    return {
      status: "completed",
      items: order.items.map((item) => (item.status === "cancelled" ? item : { ...item, status: "served" })),
    };
  }
  return null;
}

export async function saveOrderState(
  orderId: string,
  status: Order["status"],
  items: OrderItem[],
  paymentStatus?: Order["paymentStatus"],
) {
  const activeTotal = items
    .filter((item) => item.status !== "cancelled")
    .reduce((sum, item) => sum + (Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity), 0);

  await updateDoc(doc(db, "orders", orderId), {
    status,
    items,
    subtotal: activeTotal,
    totalAmount: activeTotal,
    ...(paymentStatus ? { paymentStatus } : {}),
    updatedAt: serverTimestamp(),
  });
}

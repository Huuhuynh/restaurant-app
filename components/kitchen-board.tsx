"use client";

import { useEffect, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { StaffHeader } from "@/components/staff-header";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { createdSeconds, formatAge } from "@/lib/format";
import { advanceLabel, itemStatusLabel, orderStatusLabel } from "@/lib/labels";
import { advanceOrder, deriveOrderStatus, saveOrderState } from "@/lib/orders";
import type { Order, OrderItem } from "@/types";

const openStatuses = ["pending", "confirmed", "preparing", "ready"] as const;

export function KitchenBoard() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState<string | null>(firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }));
  const [now, setNow] = useState(() => Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!firebaseReady) return;
    const ordersQuery = query(collection(db, "orders"), where("status", "in", [...openStatuses]));
    const unsub = onSnapshot(
      ordersQuery,
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order);
        setOrders(data.sort((a, b) => createdSeconds(a.createdAt) - createdSeconds(b.createdAt)));
        setError(null);
      },
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    return () => unsub();
  }, []);

  const run = async (order: Order, items: OrderItem[], status = deriveOrderStatus(items, order.status)) => {
    setBusyId(order.id);
    try {
      ensureFirebase();
      await saveOrderState(order.id, status, items);
      setError(null);
    } catch (updateError) {
      setError(firebaseMessage(updateError));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      <StaffHeader subtitle={`${orders.length} đơn đang xử lý`} title="Bếp" tone="dark" />
      <main className="mx-auto grid max-w-5xl gap-4 p-4 md:grid-cols-2">
        {error && <p className="rounded-xl bg-red-500/20 px-4 py-3 text-sm text-red-200 md:col-span-2">{error}</p>}
        {orders.map((order) => {
          const next = advanceOrder(order);
          return (
            <article className="rounded-xl bg-gray-800 p-4" key={order.id}>
              <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold">Bàn {order.tableNumber}</h2>
                  <p className="text-xs text-gray-400">
                    {order.orderCode} · {formatAge(order.createdAt, now)}
                  </p>
                </div>
                <span className={statusClass(order.status)}>{orderStatusLabel[order.status]}</span>
              </div>
              {order.note && <p className="mb-3 text-sm text-amber-200">Ghi chú: {order.note}</p>}
              <div className="space-y-2">
                {order.items.map((item, index) => (
                  <button
                    className="flex w-full items-center justify-between gap-3 rounded-lg bg-gray-900 px-3 py-2 text-left text-sm disabled:opacity-60"
                    disabled={busyId === order.id || item.status === "cancelled"}
                    key={`${item.productId}-${index}`}
                    type="button"
                    onClick={() => {
                      const items = order.items.map((current, itemIndex) =>
                        itemIndex === index ? { ...current, status: nextItemStatus(current.status) } : current,
                      );
                      void run(order, items);
                    }}
                  >
                    <span>
                      {item.quantity}× {item.productName}
                      {item.note ? <span className="mt-0.5 block text-xs text-gray-400">{item.note}</span> : null}
                    </span>
                    <span className="text-gray-400">{itemStatusLabel[item.status]}</span>
                  </button>
                ))}
              </div>
              <div className="mt-4 flex gap-2">
                {next && (
                  <button
                    className="flex-1 rounded-lg bg-emerald-500 py-2 text-sm font-medium text-black disabled:opacity-60"
                    disabled={busyId === order.id}
                    type="button"
                    onClick={() => void run(order, next.items, next.status)}
                  >
                    {advanceLabel[order.status]}
                  </button>
                )}
                <button
                  className="rounded-lg bg-gray-700 px-3 py-2 text-sm disabled:opacity-60"
                  disabled={busyId === order.id}
                  type="button"
                  onClick={() =>
                    void run(
                      order,
                      order.items.map((item) => ({ ...item, status: "cancelled" })),
                      "cancelled",
                    )
                  }
                >
                  Hủy
                </button>
              </div>
            </article>
          );
        })}
        {orders.length === 0 && !error && <p className="py-20 text-center text-gray-500 md:col-span-2">Không có đơn nào</p>}
      </main>
    </div>
  );
}

function nextItemStatus(status: OrderItem["status"]): OrderItem["status"] {
  if (status === "pending") return "preparing";
  if (status === "preparing") return "ready";
  if (status === "ready") return "served";
  return status;
}

function statusClass(status: Order["status"]) {
  if (status === "pending") return "rounded bg-yellow-400 px-2 py-1 text-xs font-medium text-black";
  if (status === "confirmed") return "rounded bg-sky-400 px-2 py-1 text-xs font-medium text-black";
  if (status === "preparing") return "rounded bg-orange-400 px-2 py-1 text-xs font-medium text-black";
  return "rounded bg-emerald-400 px-2 py-1 text-xs font-medium text-black";
}

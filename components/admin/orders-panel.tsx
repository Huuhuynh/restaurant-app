"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { createdSeconds, formatMoney, timestampKey, todayKey } from "@/lib/format";
import { orderStatusLabel } from "@/lib/labels";
import { saveOrderState } from "@/lib/orders";
import type { Order } from "@/types";

type Scope = "open" | "today" | "all";

export function OrdersPanel() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [scope, setScope] = useState<Scope>("open");
  const [tableFilter, setTableFilter] = useState("");
  const [error, setError] = useState<string | null>(firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }));
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!firebaseReady) return;
    const unsub = onSnapshot(
      collection(db, "orders"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order);
        setOrders(data.sort((a, b) => createdSeconds(b.createdAt) - createdSeconds(a.createdAt)));
      },
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    return () => unsub();
  }, []);

  const visible = useMemo(() => {
    const today = todayKey();
    return orders.filter((order) => {
      if (tableFilter && !order.tableNumber.toLowerCase().includes(tableFilter.trim().toLowerCase())) return false;
      if (scope === "open") return order.status !== "completed" && order.status !== "cancelled";
      if (scope === "today") return timestampKey(order.createdAt) === today;
      return true;
    });
  }, [orders, scope, tableFilter]);

  const update = async (order: Order, paymentStatus: Order["paymentStatus"] | "cancel") => {
    setBusyId(order.id);
    try {
      ensureFirebase();
      if (paymentStatus === "cancel") {
        await saveOrderState(
          order.id,
          "cancelled",
          order.items.map((item) => ({ ...item, status: "cancelled" })),
        );
      } else if (paymentStatus === "paid") {
        await saveOrderState(
          order.id,
          "completed",
          order.items.map((item) => (item.status === "cancelled" ? item : { ...item, status: "served" })),
          "paid",
        );
      } else {
        await saveOrderState(order.id, order.status === "completed" ? "ready" : order.status, order.items, "unpaid");
      }
      setError(null);
    } catch (updateError) {
      setError(firebaseMessage(updateError));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="flex gap-2">
          {(["open", "today", "all"] as const).map((item) => (
            <button
              className={scope === item ? "rounded-lg bg-blue-500 px-3 py-1.5 text-sm text-white" : "rounded-lg bg-white px-3 py-1.5 text-sm"}
              key={item}
              type="button"
              onClick={() => setScope(item)}
            >
              {item === "open" ? "Đang mở" : item === "today" ? "Hôm nay" : "Tất cả"}
            </button>
          ))}
        </div>
        <input
          className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-orange-400"
          placeholder="Lọc số bàn"
          value={tableFilter}
          onChange={(event) => setTableFilter(event.target.value)}
        />
      </div>

      {visible.map((order) => (
        <article className="rounded-2xl bg-white p-4 shadow-sm" key={order.id}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">Bàn {order.tableNumber}</h2>
              <p className="text-sm text-gray-500">
                {order.orderCode} · {orderStatusLabel[order.status]} · {order.paymentStatus === "paid" ? "Đã thu" : "Chưa thu"}
              </p>
            </div>
            <div className="font-semibold text-orange-600">{formatMoney(order.totalAmount)}</div>
          </div>
          <ul className="mt-3 space-y-1 text-sm">
            {order.items.map((item, index) => (
              <li key={`${item.productId}-${index}`}>
                {item.quantity}× {item.productName}
                {item.note ? ` (${item.note})` : ""}
              </li>
            ))}
          </ul>
          {order.note && <p className="mt-2 text-sm text-amber-700">Ghi chú: {order.note}</p>}
          <div className="mt-3 flex gap-2 text-sm">
            {order.paymentStatus !== "paid" && order.status !== "cancelled" && (
              <button className="rounded-lg bg-emerald-500 px-3 py-1.5 text-white disabled:opacity-50" disabled={busyId === order.id} type="button" onClick={() => void update(order, "paid")}>
                Đã thanh toán
              </button>
            )}
            {order.paymentStatus === "paid" && (
              <button className="rounded-lg bg-gray-100 px-3 py-1.5 disabled:opacity-50" disabled={busyId === order.id} type="button" onClick={() => void update(order, "unpaid")}>
                Hoàn chưa thu
              </button>
            )}
            {order.status !== "cancelled" && order.status !== "completed" && (
              <button className="rounded-lg bg-gray-100 px-3 py-1.5 disabled:opacity-50" disabled={busyId === order.id} type="button" onClick={() => void update(order, "cancel")}>
                Hủy đơn
              </button>
            )}
          </div>
        </article>
      ))}
      {visible.length === 0 && <p className="py-12 text-center text-gray-500">Không có đơn nào</p>}
    </div>
  );
}

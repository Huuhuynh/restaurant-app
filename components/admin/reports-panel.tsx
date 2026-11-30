"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { db, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { formatMoney, timestampKey, todayKey } from "@/lib/format";
import type { Order } from "@/types";

export function ReportsPanel() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [day, setDay] = useState(todayKey);
  const [error, setError] = useState<string | null>(firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }));

  useEffect(() => {
    if (!firebaseReady) return;
    const unsub = onSnapshot(
      collection(db, "orders"),
      (snap) => setOrders(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order)),
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    return () => unsub();
  }, []);

  const report = useMemo(() => {
    const dayOrders = orders.filter((order) => timestampKey(order.createdAt) === day && order.status !== "cancelled");
    const paid = dayOrders.filter((order) => order.paymentStatus === "paid");
    const unpaid = dayOrders.filter((order) => order.paymentStatus !== "paid");
    const dishes = new Map<string, { name: string; qty: number; amount: number }>();
    for (const order of dayOrders) {
      for (const item of order.items) {
        if (item.status === "cancelled") continue;
        const current = dishes.get(item.productId) ?? { name: item.productName, qty: 0, amount: 0 };
        current.qty += item.quantity;
        current.amount += item.totalPrice;
        dishes.set(item.productId, current);
      }
    }
    return {
      count: dayOrders.length,
      paidTotal: paid.reduce((sum, order) => sum + order.totalAmount, 0),
      unpaidTotal: unpaid.reduce((sum, order) => sum + order.totalAmount, 0),
      top: [...dishes.entries()]
        .map(([id, item]) => ({ id, ...item }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 5),
    };
  }, [day, orders]);

  return (
    <div className="space-y-4">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      <label className="block text-sm">
        Ngày
        <input className="mt-1 rounded-lg border border-gray-200 bg-white px-3 py-2" type="date" value={day} onChange={(event) => setDay(event.target.value)} />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Đơn" value={String(report.count)} />
        <Stat label="Đã thu" value={formatMoney(report.paidTotal)} />
        <Stat label="Chưa thu" value={formatMoney(report.unpaidTotal)} />
      </div>
      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <h2 className="font-semibold">Món bán chạy</h2>
        <div className="mt-3 space-y-2 text-sm">
          {report.top.map((item) => (
            <div className="flex justify-between gap-3" key={item.id}>
              <span>
                {item.name} · {item.qty}
              </span>
              <span>{formatMoney(item.amount)}</span>
            </div>
          ))}
          {report.top.length === 0 && <p className="text-gray-500">Chưa có món trong ngày này.</p>}
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm">
      <div className="text-sm text-gray-500">{label}</div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
    </div>
  );
}

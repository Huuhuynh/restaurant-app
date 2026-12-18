"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { Award, Calendar, Clock, Receipt, TrendingUp, Wallet } from "lucide-react";
import { db, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import {
  createdSeconds,
  dominantCurrency,
  formatCurrencyTotals,
  formatMoney,
  timestampKey,
  todayKey,
} from "@/lib/format";
import { orderStatusLabel } from "@/lib/labels";
import type { Currency, Order, Product } from "@/types";

type ReportScope = "day" | "all";

export function ReportsPanel() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [scope, setScope] = useState<ReportScope>("day");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubOrders = onSnapshot(
      collection(db, "orders"),
      (snap) => setOrders(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order)),
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    const unsubProducts = onSnapshot(collection(db, "products"), (snap) => {
      setProducts(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product));
    });
    return () => {
      unsubOrders();
      unsubProducts();
    };
  }, []);

  const productCurrencyMap = useMemo(() => {
    const map = new Map<string, Currency>();
    for (const product of products) {
      if (product.currency) map.set(product.id, product.currency);
    }
    return map;
  }, [products]);
  const productNameJaMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const product of products) {
      if (product.nameJa) map.set(product.id, product.nameJa);
    }
    return map;
  }, [products]);
  const defaultCurrency = useMemo(() => dominantCurrency(products), [products]);

  const latestOrderDay = useMemo(() => {
    const valid = orders
      .filter((order) => order.status !== "cancelled")
      .sort((a, b) => createdSeconds(b.createdAt ?? b.updatedAt) - createdSeconds(a.createdAt ?? a.updatedAt));
    return valid[0] ? timestampKey(valid[0].createdAt ?? valid[0].updatedAt) : "";
  }, [orders]);

  const effectiveDay = useMemo(() => {
    if (selectedDay !== null) return selectedDay;
    const today = todayKey();
    const hasTodayOrders = orders.some(
      (order) => order.status !== "cancelled" && timestampKey(order.createdAt ?? order.updatedAt) === today,
    );
    if (hasTodayOrders || !latestOrderDay) return today;
    return latestOrderDay;
  }, [latestOrderDay, orders, selectedDay]);

  const report = useMemo(() => {
    const filteredOrders = orders
      .filter((order) => {
        if (order.status === "cancelled") return false;
        if (scope === "all") return true;
        return timestampKey(order.createdAt ?? order.updatedAt) === effectiveDay;
      })
      .sort((a, b) => createdSeconds(b.createdAt ?? b.updatedAt) - createdSeconds(a.createdAt ?? a.updatedAt));

    const paidEntries: { amount: number; currency?: Currency }[] = [];
    const unpaidEntries: { amount: number; currency?: Currency }[] = [];
    const dishes = new Map<string, { name: string; nameJa?: string; qty: number; amount: number; currency: Currency }>();
    let paidOrderCount = 0;
    let unpaidOrderCount = 0;
    let totalAmountRaw = 0;

    const orderSummaries: {
      id: string;
      orderCode: string;
      tableNumber: string;
      status: Order["status"];
      paymentStatus: Order["paymentStatus"];
      totalLabel: string;
    }[] = [];

    for (const order of filteredOrders) {
      const isPaid = order.paymentStatus === "paid";
      if (isPaid) paidOrderCount += 1;
      else unpaidOrderCount += 1;

      const activeItems = order.items.filter((item) => item.status !== "cancelled");
      const orderCurrency: Currency =
        (activeItems[0]
          ? productCurrencyMap.get(activeItems[0].productId) ?? activeItems[0].currency
          : undefined) ??
        order.currency ??
        defaultCurrency;

      let orderGross = 0;
      if (activeItems.length > 0) {
        for (const item of activeItems) {
          const currency: Currency =
            productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency;
          const lineAmount = Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity;
          orderGross += lineAmount;

          const dishKey = `${item.productId}::${currency}`;
          const nameJa = item.productNameJa ?? productNameJaMap.get(item.productId);
          const current = dishes.get(dishKey) ?? { name: item.productName, nameJa, qty: 0, amount: 0, currency };
          if (!current.nameJa && nameJa) current.nameJa = nameJa;
          current.qty += item.quantity;
          current.amount += lineAmount;
          dishes.set(dishKey, current);
        }
      } else {
        orderGross = Number.isFinite(order.subtotal)
          ? order.subtotal
          : Number.isFinite(order.totalAmount)
            ? order.totalAmount
            : 0;
      }

      const discount = Math.max(0, order.discount ?? Math.max(0, (order.subtotal ?? orderGross) - order.totalAmount));
      const netAmount =
        isPaid && typeof order.paidAmount === "number" && Number.isFinite(order.paidAmount)
          ? Math.max(0, order.paidAmount)
          : Math.max(0, orderGross - discount);

      const targetEntries = isPaid ? paidEntries : unpaidEntries;
      targetEntries.push({ amount: netAmount, currency: orderCurrency });
      totalAmountRaw += netAmount;

      orderSummaries.push({
        id: order.id,
        orderCode: order.orderCode,
        tableNumber: order.tableNumber,
        status: order.status,
        paymentStatus: order.paymentStatus,
        totalLabel: formatMoney(netAmount, orderCurrency),
      });
    }

    const top = [...dishes.entries()]
      .map(([id, item]) => ({ id, ...item }))
      .sort((a, b) => b.qty - a.qty || b.amount - a.amount)
      .slice(0, 6);

    const maxTopQty = Math.max(...top.map((item) => item.qty), 1);
    const paidRatio = filteredOrders.length > 0 ? Math.round((paidOrderCount / filteredOrders.length) * 100) : 0;
    const avgOrder = filteredOrders.length > 0 ? totalAmountRaw / filteredOrders.length : 0;

    return {
      count: filteredOrders.length,
      paidOrderCount,
      unpaidOrderCount,
      paidRatio,
      paidLabel: formatCurrencyTotals(paidEntries, defaultCurrency),
      unpaidLabel: formatCurrencyTotals(unpaidEntries, defaultCurrency),
      avgOrderLabel: formatMoney(avgOrder, defaultCurrency),
      top,
      maxTopQty,
      recentOrders: orderSummaries.slice(0, 8),
    };
  }, [defaultCurrency, effectiveDay, orders, productCurrencyMap, productNameJaMap, scope]);

  return (
    <div className="space-y-5">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {/* Header & Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-gray-900">Báo cáo doanh thu</h2>
          <p className="text-xs text-gray-500">
            {scope === "day" ? `Dữ liệu ngày ${effectiveDay}` : "Tổng hợp toàn bộ lịch sử đơn hàng"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-gray-100 p-1 text-xs font-semibold">
            <button
              className={
                scope === "day"
                  ? "rounded-lg bg-white px-3 py-1.5 text-blue-600 shadow-sm"
                  : "rounded-lg px-3 py-1.5 text-gray-600 hover:text-gray-900"
              }
              type="button"
              onClick={() => setScope("day")}
            >
              Theo ngày
            </button>
            <button
              className={
                scope === "all"
                  ? "rounded-lg bg-white px-3 py-1.5 text-blue-600 shadow-sm"
                  : "rounded-lg px-3 py-1.5 text-gray-600 hover:text-gray-900"
              }
              type="button"
              onClick={() => setScope("all")}
            >
              Tất cả
            </button>
          </div>

          {scope === "day" && (
            <label className="relative inline-flex items-center">
              <Calendar className="pointer-events-none absolute left-3 h-4 w-4 text-gray-400" />
              <input
                aria-label="Chọn ngày báo cáo"
                className="rounded-xl border border-gray-200 bg-gray-50 py-1.5 pr-3 pl-9 text-xs font-medium text-gray-800 outline-none focus:border-blue-400 focus:bg-white"
                type="date"
                value={effectiveDay}
                onChange={(event) => setSelectedDay(event.target.value)}
              />
            </label>
          )}
        </div>
      </div>

      {/* 4 Pastel-Gradient KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-blue-100/80 bg-gradient-to-br from-white via-white to-blue-50/90 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-blue-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Tổng đơn</span>
                <Receipt className="h-4 w-4 text-blue-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{report.count}</div>
              <p className="mt-0.5 text-xs text-gray-500">
                {report.paidOrderCount} đã thu · {report.unpaidOrderCount} chưa thu
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-gradient-to-br from-white via-white to-emerald-50/90 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-emerald-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Đã thu</span>
                <Wallet className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{report.paidLabel}</div>
              <p className="mt-0.5 text-xs text-emerald-700">{report.paidRatio}% đơn đã thanh toán</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-100/80 bg-gradient-to-br from-white via-white to-amber-50/90 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-amber-500" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Chưa thu</span>
                <Clock className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{report.unpaidLabel}</div>
              <p className="mt-0.5 text-xs text-gray-500">{report.unpaidOrderCount} đơn đang chờ thu</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-violet-100/80 bg-gradient-to-br from-white via-white to-violet-50/90 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-violet-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Trung bình / đơn</span>
                <TrendingUp className="h-4 w-4 text-violet-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{report.avgOrderLabel}</div>
              <p className="mt-0.5 text-xs text-gray-500">Giá trị bình quân hóa đơn</p>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom 2-Column Details */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Top Selling Dishes */}
        <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2 border-b border-gray-100 pb-3">
            <h3 className="flex items-center gap-2 text-sm font-bold text-gray-900">
              <Award className="h-4 w-4 text-orange-500" />
              Món bán chạy
            </h3>
            <span className="text-xs text-gray-400">Top {report.top.length}</span>
          </div>

          <div className="mt-4 space-y-3.5">
            {report.top.map((item, index) => {
              const widthPct = Math.max(8, Math.round((item.qty / report.maxTopQty) * 100));
              return (
                <div key={item.id}>
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={
                          index === 0
                            ? "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-orange-500 text-xs font-bold text-white"
                            : index === 1
                              ? "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-700"
                              : "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-bold text-gray-600"
                        }
                      >
                        {index + 1}
                      </span>
                      <div className="min-w-0">
                        <span className="block truncate font-medium text-gray-900">{item.name}</span>
                        {item.nameJa && <span className="block truncate text-sm text-amber-800/90">{item.nameJa}</span>}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span className="font-semibold text-gray-900">{formatMoney(item.amount, item.currency)}</span>
                      <span className="ml-1.5 text-xs text-gray-400">({item.qty} phần)</span>
                    </div>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-gray-100">
                    <div
                      className={index === 0 ? "h-full rounded-full bg-orange-500" : "h-full rounded-full bg-blue-500/80"}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {report.top.length === 0 && (
              <p className="py-10 text-center text-sm text-gray-400">Chưa có món trong khoảng thời gian này.</p>
            )}
          </div>
        </section>

        {/* Payment Progress & Orders List */}
        <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2 border-b border-gray-100 pb-3">
            <h3 className="text-sm font-bold text-gray-900">Tỷ lệ thu & Danh sách đơn</h3>
            <span className="text-xs font-semibold text-emerald-600">{report.paidRatio}% đã thu</span>
          </div>

          <div className="mt-3">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-amber-100">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${report.paidRatio}%` }}
              />
            </div>
            <div className="mt-1.5 flex justify-between text-xs text-gray-500">
              <span>Đã thu: {report.paidLabel}</span>
              <span>Chưa thu: {report.unpaidLabel}</span>
            </div>
          </div>

          <div className="mt-4 divide-y divide-gray-100">
            {report.recentOrders.map((order) => (
              <div className="flex items-center justify-between gap-3 py-2.5 text-sm" key={order.id}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-gray-900">Bàn {order.tableNumber}</span>
                    <span className="text-xs text-gray-400">{order.orderCode}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                    <span className="text-gray-500">{orderStatusLabel[order.status]}</span>
                    <span className="text-gray-300">·</span>
                    <span className={order.paymentStatus === "paid" ? "font-medium text-emerald-600" : "font-medium text-amber-600"}>
                      {order.paymentStatus === "paid" ? "Đã thu" : "Chưa thu"}
                    </span>
                  </div>
                </div>
                <span className="whitespace-nowrap font-semibold text-gray-900">{order.totalLabel}</span>
              </div>
            ))}
            {report.recentOrders.length === 0 && (
              <p className="py-10 text-center text-sm text-gray-400">Chưa có đơn hàng nào trong khoảng này.</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

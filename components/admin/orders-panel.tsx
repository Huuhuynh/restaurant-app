"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { Calendar, ChevronDown, ChevronRight, Printer, Receipt, Search, Tag, Wallet } from "lucide-react";
import { db, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import {
  createdSeconds,
  dominantCurrency,
  formatCurrencyTotals,
  formatMoney,
  todayKey,
} from "@/lib/format";
import { printK80Receipt } from "@/lib/print-receipt";
import { useSession } from "@/lib/session";
import type { Currency, Order, Product } from "@/types";

type PeriodFilter = "day" | "month" | "year" | "custom";

function parseTimestampDate(value: { toDate?: () => Date; seconds?: number } | null | undefined): Date | null {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (typeof value.seconds === "number") return new Date(value.seconds * 1000);
  return null;
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function formatDateDisplay(date: Date | null) {
  if (!date) return "—";
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

function formatTimeDisplay(date: Date | null) {
  if (!date) return "—";
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function dateKeyOf(date: Date | null) {
  return date ? todayKey(date) : "";
}

function monthKeyOf(date: Date | null) {
  return date ? `${date.getFullYear()}-${pad2(date.getMonth() + 1)}` : "";
}

function yearKeyOf(date: Date | null) {
  return date ? String(date.getFullYear()) : "";
}

export function OrdersPanel() {
  const profile = useSession((state) => state.profile);
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [period, setPeriod] = useState<PeriodFilter>("day");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubOrders = onSnapshot(
      collection(db, "orders"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order);
        setOrders(data.sort((a, b) => createdSeconds(b.createdAt ?? b.updatedAt) - createdSeconds(a.createdAt ?? a.updatedAt)));
      },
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

  // Only paid, non-cancelled bills
  const paidOrders = useMemo(
    () => orders.filter((order) => order.paymentStatus === "paid" && order.status !== "cancelled"),
    [orders],
  );

  // Reference date: local today if any paid order exists today, else latest paid order's date
  const refDate = useMemo(() => {
    const now = new Date();
    const localToday = todayKey(now);
    if (paidOrders.some((order) => dateKeyOf(parseTimestampDate(order.createdAt ?? order.updatedAt)) === localToday)) {
      return now;
    }
    const latestDate =
      paidOrders.length > 0 ? parseTimestampDate(paidOrders[0].createdAt ?? paidOrders[0].updatedAt) : null;
    return latestDate ?? now;
  }, [paidOrders]);

  const refDayKey = useMemo(() => todayKey(refDate), [refDate]);
  const refMonthKey = useMemo(() => monthKeyOf(refDate), [refDate]);
  const refYearKey = useMemo(() => yearKeyOf(refDate), [refDate]);

  const effectiveFrom = fromDate || refDayKey;
  const effectiveTo = toDate || refDayKey;

  const periodCounts = useMemo(() => {
    let day = 0;
    let month = 0;
    let year = 0;
    for (const order of paidOrders) {
      const d = parseTimestampDate(order.createdAt ?? order.updatedAt);
      if (dateKeyOf(d) === refDayKey) day += 1;
      if (monthKeyOf(d) === refMonthKey) month += 1;
      if (yearKeyOf(d) === refYearKey) year += 1;
    }
    return { day, month, year };
  }, [paidOrders, refDayKey, refMonthKey, refYearKey]);

  const computeAmounts = useMemo(() => {
    return (order: Order) => {
      const activeItems = order.items.filter((item) => item.status !== "cancelled");
      const currency =
        (activeItems[0]
          ? productCurrencyMap.get(activeItems[0].productId) ?? activeItems[0].currency
          : undefined) ??
        order.currency ??
        defaultCurrency;

      const subtotal =
        activeItems.length > 0
          ? activeItems.reduce(
              (sum, item) => sum + (Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity),
              0,
            )
          : order.subtotal ?? order.totalAmount;

      const discount = Math.max(0, order.discount ?? Math.max(0, (order.subtotal ?? subtotal) - order.totalAmount));
      const afterDiscount = Math.max(0, subtotal - discount);
      const paidAmount = order.paidAmount ?? afterDiscount;
      const dishCount = activeItems.reduce((sum, item) => sum + item.quantity, 0);

      return { currency, subtotal, discount, afterDiscount, paidAmount, dishCount, activeItems };
    };
  }, [defaultCurrency, productCurrencyMap]);

  const visible = useMemo(() => {
    const queryText = searchQuery.trim().toLowerCase();
    return paidOrders.filter((order) => {
      const d = parseTimestampDate(order.createdAt ?? order.updatedAt);
      const dKey = dateKeyOf(d);

      if (period === "day" && dKey !== refDayKey) return false;
      if (period === "month" && monthKeyOf(d) !== refMonthKey) return false;
      if (period === "year" && yearKeyOf(d) !== refYearKey) return false;
      if (period === "custom") {
        if (effectiveFrom && dKey < effectiveFrom) return false;
        if (effectiveTo && dKey > effectiveTo) return false;
      }

      if (queryText) {
        const matchCode = order.orderCode.toLowerCase().includes(queryText);
        const matchTable = order.tableNumber.toLowerCase().includes(queryText);
        const matchDate = formatDateDisplay(d).toLowerCase().includes(queryText);
        if (!matchCode && !matchTable && !matchDate) return false;
      }
      return true;
    });
  }, [effectiveFrom, effectiveTo, paidOrders, period, refDayKey, refMonthKey, refYearKey, searchQuery]);

  const summary = useMemo(() => {
    const subtotalEntries: { amount: number; currency: Currency }[] = [];
    const discountEntries: { amount: number; currency: Currency }[] = [];
    const paidEntries: { amount: number; currency: Currency }[] = [];
    let totalDishes = 0;

    for (const order of visible) {
      const calc = computeAmounts(order);
      subtotalEntries.push({ amount: calc.subtotal, currency: calc.currency });
      discountEntries.push({ amount: calc.discount, currency: calc.currency });
      paidEntries.push({ amount: calc.paidAmount, currency: calc.currency });
      totalDishes += calc.dishCount;
    }

    return {
      count: visible.length,
      totalDishes,
      subtotalLabel: formatCurrencyTotals(subtotalEntries, defaultCurrency),
      discountLabel: formatCurrencyTotals(discountEntries, defaultCurrency),
      paidLabel: formatCurrencyTotals(paidEntries, defaultCurrency),
    };
  }, [computeAmounts, defaultCurrency, visible]);

  const handleSelectPeriod = (next: PeriodFilter) => {
    setPeriod(next);
    if (next === "custom") {
      if (!fromDate) setFromDate(refDayKey);
      if (!toDate) setToDate(refDayKey);
    }
  };

  return (
    <div className="space-y-4">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {/* Compact 3 KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-blue-100/80 bg-gradient-to-br from-white via-white to-blue-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 h-9 w-1 shrink-0 rounded-full bg-blue-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Hóa đơn đã thanh toán</span>
                <Receipt className="h-4 w-4 text-blue-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.count}</div>
              <p className="mt-0.5 text-xs text-gray-500">{summary.totalDishes} món đã phục vụ</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-100/80 bg-gradient-to-br from-white via-white to-amber-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 h-9 w-1 shrink-0 rounded-full bg-amber-500" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Tổng tiền / Giảm giá</span>
                <Tag className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.subtotalLabel}</div>
              <p className="mt-0.5 text-xs text-gray-500">Giảm giá: {summary.discountLabel}</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-gradient-to-br from-white via-white to-emerald-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 h-9 w-1 shrink-0 rounded-full bg-emerald-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Tổng khách đã trả</span>
                <Wallet className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-emerald-700">{summary.paidLabel}</div>
              <p className="mt-0.5 text-xs text-gray-500">Doanh thu thực thu</p>
            </div>
          </div>
        </div>
      </div>

      {/* Period Filter + Custom Date Range + Search */}
      <div className="space-y-3 rounded-2xl border border-gray-100 bg-white p-3.5 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "day", label: "Trong ngày", count: periodCounts.day },
                { id: "month", label: "Trong tháng", count: periodCounts.month },
                { id: "year", label: "Trong năm", count: periodCounts.year },
                { id: "custom", label: "Tùy chỉnh", count: null },
              ] as const
            ).map((item) => (
              <button
                className={
                  period === item.id
                    ? "inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm"
                    : "inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
                }
                key={item.id}
                type="button"
                onClick={() => handleSelectPeriod(item.id)}
              >
                {item.id === "custom" && <Calendar className="h-3.5 w-3.5" />}
                <span>{item.label}</span>
                {item.count !== null && (
                  <span
                    className={
                      period === item.id
                        ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[11px]"
                        : "rounded-full bg-white px-1.5 py-0.5 text-[11px] text-gray-500"
                    }
                  >
                    {item.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              className="w-full rounded-xl border border-gray-200 bg-gray-50 py-1.5 pr-3 pl-9 text-sm outline-none focus:border-blue-400 focus:bg-white"
              placeholder="Tìm bàn, mã đơn, ngày..."
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </div>
        </div>

        {period === "custom" && (
          <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-3 text-xs">
            <label className="flex items-center gap-2 font-medium text-gray-600">
              <span>Từ ngày</span>
              <input
                className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium text-gray-800 outline-none focus:border-blue-400 focus:bg-white"
                type="date"
                value={effectiveFrom}
                onChange={(event) => setFromDate(event.target.value)}
              />
            </label>
            <label className="flex items-center gap-2 font-medium text-gray-600">
              <span>Đến ngày</span>
              <input
                className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium text-gray-800 outline-none focus:border-blue-400 focus:bg-white"
                type="date"
                value={effectiveTo}
                onChange={(event) => setToDate(event.target.value)}
              />
            </label>
          </div>
        )}
      </div>

      {/* Compact 1-Line-Per-Bill Table */}
      <div className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50/90 text-xs font-semibold uppercase tracking-wide text-gray-500">
                <th className="w-8 py-3 pl-3 pr-1" />
                <th className="px-3 py-3">Ngày tháng</th>
                <th className="px-3 py-3">Giờ</th>
                <th className="px-3 py-3">Bàn / Mã đơn</th>
                <th className="px-3 py-3 text-right">Số tiền</th>
                <th className="px-3 py-3 text-right">Giảm giá</th>
                <th className="px-3 py-3 text-right">Sau giảm giá</th>
                <th className="py-3 pl-3 pr-4 text-right">Khách đã trả</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visible.map((order) => {
                const date = parseTimestampDate(order.createdAt ?? order.updatedAt);
                const calc = computeAmounts(order);
                const isExpanded = expandedId === order.id;

                return (
                  <Fragment key={order.id}>
                    <tr
                      className={`cursor-pointer transition ${
                        isExpanded ? "bg-blue-50/60" : "hover:bg-gray-50/90"
                      }`}
                      onClick={() => setExpandedId(isExpanded ? null : order.id)}
                    >
                      <td className="py-3 pl-3 pr-1 text-gray-400">
                        {isExpanded ? <ChevronDown className="h-4 w-4 text-blue-600" /> : <ChevronRight className="h-4 w-4" />}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-medium text-gray-800">
                        {formatDateDisplay(date)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 tabular-nums text-gray-600">
                        {formatTimeDisplay(date)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="rounded-md bg-gray-900 px-1.5 py-0.5 text-xs font-bold text-white">
                            Bàn {order.tableNumber}
                          </span>
                          <span className="text-xs text-gray-500">{order.orderCode}</span>
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-gray-700">
                        {formatMoney(calc.subtotal, calc.currency)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-amber-700">
                        {calc.discount > 0 ? `-${formatMoney(calc.discount, calc.currency)}` : formatMoney(0, calc.currency)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-gray-900">
                        {formatMoney(calc.afterDiscount, calc.currency)}
                      </td>
                      <td className="whitespace-nowrap py-3 pl-3 pr-4 text-right font-bold tabular-nums text-emerald-700">
                        {formatMoney(calc.paidAmount, calc.currency)}
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-slate-50/70">
                        <td className="px-4 py-4" colSpan={8}>
                          <div className="rounded-xl border border-gray-200/80 bg-white p-4 shadow-xs">
                            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2.5">
                              <div className="text-xs font-semibold text-gray-600">
                                Chi tiết món · {calc.dishCount} món · Bàn {order.tableNumber} ({order.orderCode})
                              </div>
                              <button
                                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700"
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  printK80Receipt({
                                    tableNumber: order.tableNumber,
                                    orderCodes: [order.orderCode],
                                    lines: calc.activeItems.map((item) => ({
                                      name: item.productName,
                                      nameJa: item.productNameJa ?? productNameJaMap.get(item.productId),
                                      quantity: item.quantity,
                                      unitPrice: item.unitPrice,
                                      totalPrice: item.totalPrice,
                                      currency:
                                        productCurrencyMap.get(item.productId) ??
                                        item.currency ??
                                        order.currency ??
                                        defaultCurrency,
                                      note: item.note,
                                    })),
                                    generalNote: order.note,
                                    paid: true,
                                    cashierName: profile?.displayName,
                                    defaultCurrency,
                                    discount: calc.discount,
                                    paymentMethod: order.paymentMethod,
                                    cashReceived: order.cashReceived,
                                    changeAmount: order.changeAmount,
                                  });
                                }}
                              >
                                <Printer className="h-3.5 w-3.5" />
                                In bill K80
                              </button>
                            </div>

                            <div className="divide-y divide-gray-100">
                              {order.items.map((item, index) => {
                                const itemCurrency =
                                  productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency;
                                const nameJa = item.productNameJa ?? productNameJaMap.get(item.productId);
                                const cancelled = item.status === "cancelled";

                                return (
                                  <div
                                    className={`flex items-center justify-between gap-3 py-2 text-sm ${
                                      cancelled ? "text-gray-400 line-through" : "text-gray-800"
                                    }`}
                                    key={`${item.productId}-${index}`}
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="inline-block rounded bg-gray-100 px-1.5 py-0.5 text-xs font-bold text-gray-700">
                                          {item.quantity}×
                                        </span>
                                        <span className="font-medium">{item.productName}</span>
                                        {cancelled && (
                                          <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-600 no-underline">
                                            Đã hủy món
                                          </span>
                                        )}
                                      </div>
                                      {nameJa && <div className="mt-0.5 text-xs text-amber-800/90">{nameJa}</div>}
                                      {item.note && <div className="mt-0.5 text-xs text-amber-700">Ghi chú: {item.note}</div>}
                                    </div>
                                    <div className="whitespace-nowrap text-right text-xs">
                                      <div className="font-semibold text-gray-800">
                                        {formatMoney(item.totalPrice, itemCurrency)}
                                      </div>
                                      <div className="text-[11px] text-gray-400">
                                        {item.quantity} × {formatMoney(item.unitPrice, itemCurrency)}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {order.note && (
                              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                                Ghi chú đơn: {order.note}
                              </p>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        {visible.length === 0 && (
          <div className="py-14 text-center text-sm text-gray-500">
            Không có hóa đơn đã thanh toán nào trong khoảng thời gian này.
          </div>
        )}
      </div>
    </div>
  );
}

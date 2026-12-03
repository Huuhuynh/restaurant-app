"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, deleteField, doc, onSnapshot, updateDoc } from "firebase/firestore";
import { CheckCircle2, Clock, Printer, Receipt, RotateCcw, Search, Wallet, XCircle } from "lucide-react";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import {
  createdSeconds,
  dominantCurrency,
  formatAge,
  formatCurrencyTotals,
  formatMoney,
  timestampKey,
  todayKey,
} from "@/lib/format";
import { itemStatusLabel, orderStatusLabel } from "@/lib/labels";
import { saveOrderState } from "@/lib/orders";
import { printK80Receipt } from "@/lib/print-receipt";
import { useSession } from "@/lib/session";
import type { Currency, Order, Product } from "@/types";

type Scope = "open" | "today" | "all";
type PaymentFilter = "all" | "unpaid" | "paid";

export function OrdersPanel() {
  const profile = useSession((state) => state.profile);
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [scope, setScope] = useState<Scope>("open");
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>("all");
  const [tableFilter, setTableFilter] = useState("");
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubOrders = onSnapshot(
      collection(db, "orders"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order);
        setOrders(data.sort((a, b) => createdSeconds(b.createdAt) - createdSeconds(a.createdAt)));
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

  const refToday = useMemo(() => {
    const localToday = todayKey();
    if (orders.some((order) => timestampKey(order.createdAt ?? order.updatedAt) === localToday)) return localToday;
    const latest = orders[0];
    return latest ? timestampKey(latest.createdAt ?? latest.updatedAt) : localToday;
  }, [orders]);

  const orderEntries = useMemo(() => {
    return (order: Order) => {
      if (order.items.length === 0) {
        return [{ amount: order.totalAmount, currency: order.currency ?? defaultCurrency }];
      }
      return order.items
        .filter((item) => item.status !== "cancelled")
        .map((item) => ({
          amount: Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity,
          currency: productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency,
        }));
    };
  }, [defaultCurrency, productCurrencyMap]);

  const scopeCounts = useMemo(() => {
    let open = 0;
    let today = 0;
    for (const order of orders) {
      if (order.status !== "completed" && order.status !== "cancelled") open += 1;
      if (timestampKey(order.createdAt ?? order.updatedAt) === refToday) today += 1;
    }
    return { open, today, all: orders.length };
  }, [orders, refToday]);

  const visible = useMemo(() => {
    const queryText = tableFilter.trim().toLowerCase();
    return orders.filter((order) => {
      if (
        queryText &&
        !order.tableNumber.toLowerCase().includes(queryText) &&
        !order.orderCode.toLowerCase().includes(queryText)
      ) {
        return false;
      }
      if (paymentFilter !== "all" && order.paymentStatus !== paymentFilter) return false;
      if (scope === "open") return order.status !== "completed" && order.status !== "cancelled";
      if (scope === "today") return timestampKey(order.createdAt ?? order.updatedAt) === refToday;
      return true;
    });
  }, [orders, paymentFilter, refToday, scope, tableFilter]);

  const summary = useMemo(() => {
    const valid = visible.filter((order) => order.status !== "cancelled");
    const paid = valid.filter((order) => order.paymentStatus === "paid");
    const unpaid = valid.filter((order) => order.paymentStatus !== "paid");
    return {
      totalCount: visible.length,
      paidCount: paid.length,
      unpaidCount: unpaid.length,
      paidLabel: formatCurrencyTotals(paid.flatMap(orderEntries), defaultCurrency),
      unpaidLabel: formatCurrencyTotals(unpaid.flatMap(orderEntries), defaultCurrency),
    };
  }, [defaultCurrency, orderEntries, visible]);

  const update = async (order: Order, paymentStatus: Order["paymentStatus"] | "cancel") => {
    if (paymentStatus === "cancel" && !window.confirm(`Hủy đơn ${order.orderCode} của Bàn ${order.tableNumber}?`)) {
      return;
    }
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
      if ((paymentStatus === "paid" || paymentStatus === "cancel") && order.tableId && order.tableId !== "manual") {
        const hasOtherActive = orders.some(
          (other) =>
            other.id !== order.id &&
            (other.tableId === order.tableId || other.tableNumber === order.tableNumber) &&
            other.status !== "cancelled" &&
            other.paymentStatus !== "paid",
        );
        if (!hasOtherActive) {
          try {
            await updateDoc(doc(db, "tables", order.tableId), {
              status: "available",
              currentOrderId: deleteField(),
            });
          } catch {
            // Cashiers may not have write permission on tables; ignore.
          }
        }
      }
      setError(null);
    } catch (updateError) {
      setError(firebaseMessage(updateError));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {/* Top 3 KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-blue-100/80 bg-gradient-to-br from-white via-white to-blue-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-blue-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Đơn đang hiển thị</span>
                <Receipt className="h-4 w-4 text-blue-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.totalCount}</div>
              <p className="mt-0.5 text-xs text-gray-500">
                {summary.paidCount} đã thu · {summary.unpaidCount} chưa thu
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-gradient-to-br from-white via-white to-emerald-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-emerald-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Đã thanh toán</span>
                <Wallet className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.paidLabel}</div>
              <p className="mt-0.5 text-xs text-gray-500">{summary.paidCount} đơn đã thu tiền</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-100/80 bg-gradient-to-br from-white via-white to-amber-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-amber-500" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Chưa thanh toán</span>
                <Clock className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.unpaidLabel}</div>
              <p className="mt-0.5 text-xs text-gray-500">{summary.unpaidCount} đơn chờ thu</p>
            </div>
          </div>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-3.5 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "open", label: "Đang mở", count: scopeCounts.open },
              { id: "today", label: "Hôm nay", count: scopeCounts.today },
              { id: "all", label: "Tất cả", count: scopeCounts.all },
            ] as const
          ).map((item) => (
            <button
              className={
                scope === item.id
                  ? "inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm"
                  : "inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
              }
              key={item.id}
              type="button"
              onClick={() => setScope(item.id)}
            >
              <span>{item.label}</span>
              <span
                className={
                  scope === item.id
                    ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[11px]"
                    : "rounded-full bg-white px-1.5 py-0.5 text-[11px] text-gray-500"
                }
              >
                {item.count}
              </span>
            </button>
          ))}

          <span className="mx-1 hidden h-5 w-px bg-gray-200 sm:inline-block" />

          <select
            aria-label="Lọc trạng thái thanh toán"
            className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium text-gray-700 outline-none focus:border-blue-400"
            value={paymentFilter}
            onChange={(event) => setPaymentFilter(event.target.value as PaymentFilter)}
          >
            <option value="all">Mọi thanh toán</option>
            <option value="unpaid">Chưa thu</option>
            <option value="paid">Đã thu</option>
          </select>
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            className="w-full rounded-xl border border-gray-200 bg-gray-50 py-1.5 pr-3 pl-9 text-sm outline-none focus:border-blue-400 focus:bg-white"
            placeholder="Tìm số bàn hoặc mã đơn..."
            value={tableFilter}
            onChange={(event) => setTableFilter(event.target.value)}
          />
        </div>
      </div>

      {/* Order Cards */}
      <div className="space-y-3">
        {visible.map((order) => {
          const theme = orderCardTheme(order.status);
          const totalLabel =
            order.items.length > 0
              ? formatCurrencyTotals(orderEntries(order), defaultCurrency)
              : formatMoney(order.totalAmount, order.currency ?? defaultCurrency);
          const age = formatAge(order.createdAt);

          return (
            <article
              className={`overflow-hidden rounded-2xl border border-gray-100 border-l-4 bg-white p-4 shadow-sm transition hover:shadow-md ${theme.border}`}
              key={order.id}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-gray-900 px-2.5 py-0.5 text-sm font-bold text-white">
                      Bàn {order.tableNumber}
                    </span>
                    <span className="text-xs font-medium text-gray-500">{order.orderCode}</span>
                    <span className={theme.badge}>{orderStatusLabel[order.status]}</span>
                    <span
                      className={
                        order.paymentStatus === "paid"
                          ? "rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700"
                          : "rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800"
                      }
                    >
                      {order.paymentStatus === "paid" ? "Đã thu" : "Chưa thu"}
                    </span>
                  </div>
                  {age && (
                    <p className="mt-1 inline-flex items-center gap-1 text-xs text-gray-400">
                      <Clock className="h-3 w-3" />
                      {age} trước
                    </p>
                  )}
                </div>

                <div className="text-right">
                  <div className="text-lg font-bold text-orange-600">{totalLabel}</div>
                  <div className="text-xs text-gray-400">
                    {order.items.reduce((sum, item) => sum + (item.status === "cancelled" ? 0 : item.quantity), 0)} món
                  </div>
                </div>
              </div>

              {/* Items List */}
              <div className="mt-3 divide-y divide-gray-100 rounded-xl bg-gray-50/80 px-3 py-1">
                {order.items.map((item, index) => {
                  const currency = productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency;
                  const nameJa = item.productNameJa ?? productNameJaMap.get(item.productId);
                  return (
                    <div
                      className={`flex items-center justify-between gap-3 py-2 text-sm ${
                        item.status === "cancelled" ? "text-gray-400 line-through" : "text-gray-800"
                      }`}
                      key={`${item.productId}-${index}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div>
                          <span className="mr-1.5 inline-block rounded bg-white px-1.5 py-0.5 text-xs font-bold text-gray-700 ring-1 ring-gray-200">
                            {item.quantity}×
                          </span>
                          <span className="font-medium">{item.productName}</span>
                          <span className="ml-2 text-xs text-gray-400">({itemStatusLabel[item.status]})</span>
                        </div>
                        {nameJa && <span className="mt-0.5 block text-sm text-amber-800/90">{nameJa}</span>}
                        {item.note && <span className="mt-0.5 block text-xs text-amber-700">Ghi chú: {item.note}</span>}
                      </div>
                      <span className="whitespace-nowrap text-xs font-semibold text-gray-700">
                        {formatMoney(item.totalPrice, currency)}
                      </span>
                    </div>
                  );
                })}
              </div>

              {order.note && (
                <p className="mt-2.5 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Ghi chú chung: {order.note}
                </p>
              )}

              {/* Actions */}
              <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-3 text-xs font-semibold">
                {order.status !== "cancelled" && (
                  <button
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-2 text-gray-700 transition hover:bg-gray-200"
                    type="button"
                    onClick={() =>
                      printK80Receipt({
                        tableNumber: order.tableNumber,
                        orderCodes: [order.orderCode],
                        lines: order.items
                          .filter((item) => item.status !== "cancelled")
                          .map((item) => ({
                            name: item.productName,
                            nameJa: item.productNameJa ?? productNameJaMap.get(item.productId),
                            quantity: item.quantity,
                            unitPrice: item.unitPrice,
                            totalPrice: item.totalPrice,
                            currency:
                              productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency,
                            note: item.note,
                          })),
                        generalNote: order.note,
                        paid: order.paymentStatus === "paid",
                        cashierName: profile?.displayName,
                        defaultCurrency,
                      })
                    }
                  >
                    <Printer className="h-3.5 w-3.5" />
                    In bill K80
                  </button>
                )}
                {order.paymentStatus !== "paid" && order.status !== "cancelled" && (
                  <>
                    <button
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-100 px-3 py-2 text-emerald-800 transition hover:bg-emerald-200 disabled:opacity-50"
                      disabled={busyId === order.id}
                      type="button"
                      onClick={() => void update(order, "paid")}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Đã thanh toán
                    </button>
                    <button
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
                      disabled={busyId === order.id}
                      type="button"
                      onClick={() => {
                        printK80Receipt({
                          tableNumber: order.tableNumber,
                          orderCodes: [order.orderCode],
                          lines: order.items
                            .filter((item) => item.status !== "cancelled")
                            .map((item) => ({
                              name: item.productName,
                              nameJa: item.productNameJa ?? productNameJaMap.get(item.productId),
                              quantity: item.quantity,
                              unitPrice: item.unitPrice,
                              totalPrice: item.totalPrice,
                              currency:
                                productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency,
                              note: item.note,
                            })),
                          generalNote: order.note,
                          paid: true,
                          cashierName: profile?.displayName,
                          defaultCurrency,
                        });
                        void update(order, "paid");
                      }}
                    >
                      <Printer className="h-3.5 w-3.5" />
                      Thanh toán & In bill
                    </button>
                  </>
                )}
                {order.paymentStatus === "paid" && (
                  <button
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-2 text-gray-700 transition hover:bg-gray-200 disabled:opacity-50"
                    disabled={busyId === order.id}
                    type="button"
                    onClick={() => void update(order, "unpaid")}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Hoàn chưa thu
                  </button>
                )}
                {order.status !== "cancelled" && order.status !== "completed" && (
                  <button
                    className="inline-flex items-center gap-1.5 rounded-xl bg-red-50 px-3 py-2 text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                    disabled={busyId === order.id}
                    type="button"
                    onClick={() => void update(order, "cancel")}
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Hủy đơn
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {visible.length === 0 && (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white py-14 text-center text-sm text-gray-500">
          Không có đơn nào phù hợp với bộ lọc hiện tại.
        </div>
      )}
    </div>
  );
}

function orderCardTheme(status: Order["status"]) {
  if (status === "pending") {
    return {
      border: "border-l-yellow-400",
      badge: "rounded-full bg-yellow-100 px-2.5 py-0.5 text-xs font-semibold text-yellow-800",
    };
  }
  if (status === "confirmed") {
    return {
      border: "border-l-sky-400",
      badge: "rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-700",
    };
  }
  if (status === "preparing") {
    return {
      border: "border-l-orange-400",
      badge: "rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-semibold text-orange-700",
    };
  }
  if (status === "ready") {
    return {
      border: "border-l-emerald-500",
      badge: "rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700",
    };
  }
  if (status === "cancelled") {
    return {
      border: "border-l-red-400",
      badge: "rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700",
    };
  }
  return {
    border: "border-l-gray-300",
    badge: "rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-600",
  };
}

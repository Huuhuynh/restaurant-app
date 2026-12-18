"use client";

import { useEffect, useMemo, useState } from "react";
import { addDoc, collection, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import {
  BarChart3,
  Calendar,
  CheckCircle2,
  ChefHat,
  Clock,
  Phone,
  Search,
  Users,
  XCircle,
} from "lucide-react";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { createdSeconds, dominantCurrency, formatCurrencyTotals, formatMoney, todayKey } from "@/lib/format";
import { reservationStatusLabel } from "@/lib/labels";
import { createOrderCode } from "@/lib/orders";
import type { Currency, OrderItem, Product, Reservation, Table } from "@/types";

type ReservationFilter = "all" | "pending" | "confirmed" | "arrived" | "cancelled";
type DateScope = "day" | "all";

export function ReservationsPanel() {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [dateScope, setDateScope] = useState<DateScope>("day");
  const [selectedDate, setSelectedDate] = useState<string>(() => todayKey());
  const [filter, setFilter] = useState<ReservationFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [tableChoice, setTableChoice] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubRes = onSnapshot(
      collection(db, "reservations"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Reservation);
        setReservations(data.sort((a, b) => createdSeconds(b.createdAt) - createdSeconds(a.createdAt)));
      },
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    const unsubTables = onSnapshot(collection(db, "tables"), (snap) => {
      const data = snap.docs
        .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Table)
        .filter((item) => item.isActive)
        .sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, "vi", { numeric: true }));
      setTables(data);
    });
    const unsubProducts = onSnapshot(collection(db, "products"), (snap) => {
      setProducts(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product));
    });
    return () => {
      unsubRes();
      unsubTables();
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

  const scopedReservations = useMemo(() => {
    if (dateScope === "all") return reservations;
    return reservations.filter((item) => item.arrivalDate === selectedDate);
  }, [dateScope, reservations, selectedDate]);

  const counts = useMemo(() => {
    let pending = 0;
    let pendingGuests = 0;
    let confirmed = 0;
    let confirmedGuests = 0;
    let arrived = 0;
    let arrivedGuests = 0;
    let cancelled = 0;
    let totalGuests = 0;
    const preorderEntries: { amount: number; currency: Currency }[] = [];
    const dishTotals = new Map<string, { name: string; qty: number }>();

    for (const item of scopedReservations) {
      const guests = Number.isFinite(item.guestCount) ? item.guestCount : 0;
      if (item.status !== "cancelled") totalGuests += guests;
      if (item.status === "pending") {
        pending += 1;
        pendingGuests += guests;
      } else if (item.status === "confirmed") {
        confirmed += 1;
        confirmedGuests += guests;
      } else if (item.status === "arrived") {
        arrived += 1;
        arrivedGuests += guests;
      } else if (item.status === "cancelled") {
        cancelled += 1;
      }

      if (item.status !== "cancelled" && item.items.length > 0) {
        for (const dish of item.items) {
          const currency = productCurrencyMap.get(dish.productId) ?? dish.currency ?? item.currency ?? defaultCurrency;
          preorderEntries.push({ amount: dish.totalPrice, currency });
          const cur = dishTotals.get(dish.productName) ?? { name: dish.productName, qty: 0 };
          cur.qty += dish.quantity;
          dishTotals.set(dish.productName, cur);
        }
      }
    }

    const topPreorderDishes = [...dishTotals.values()].sort((a, b) => b.qty - a.qty).slice(0, 8);
    const activeCount = pending + confirmed + arrived;
    const arrivedRate = activeCount > 0 ? Math.round((arrived / activeCount) * 100) : 0;

    return {
      pending,
      pendingGuests,
      confirmed,
      confirmedGuests,
      arrived,
      arrivedGuests,
      cancelled,
      totalGuests,
      arrivedRate,
      preorderLabel:
        preorderEntries.length > 0
          ? formatCurrencyTotals(preorderEntries, defaultCurrency)
          : formatMoney(0, defaultCurrency),
      topPreorderDishes,
      all: scopedReservations.length,
    };
  }, [defaultCurrency, productCurrencyMap, scopedReservations]);

  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedReservations.filter((item) => {
      if (filter !== "all" && item.status !== filter) return false;
      if (
        q &&
        !item.customerName.toLowerCase().includes(q) &&
        !item.phone.toLowerCase().includes(q) &&
        !item.reservationCode.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [filter, scopedReservations, searchQuery]);

  const updateStatus = async (res: Reservation, status: Reservation["status"]) => {
    if (status === "cancelled" && !window.confirm(`Hủy đặt bàn ${res.reservationCode} của ${res.customerName}?`)) {
      return;
    }
    setBusyId(res.id);
    setNotice(null);
    try {
      ensureFirebase();
      await updateDoc(doc(db, "reservations", res.id), {
        status,
        updatedAt: serverTimestamp(),
      });
      setError(null);
    } catch (updateError) {
      setError(firebaseMessage(updateError));
    } finally {
      setBusyId(null);
    }
  };

  const checkInToTable = async (res: Reservation) => {
    const chosenTableId = tableChoice[res.id] || tables[0]?.id || "";
    const chosenTable = tables.find((item) => item.id === chosenTableId);
    if (!chosenTable) {
      setError("Vui lòng tạo ít nhất 1 bàn trước khi gắn khách vào bàn.");
      return;
    }

    setBusyId(res.id);
    setNotice(null);
    try {
      ensureFirebase();
      let convertedOrderId: string | undefined;

      if (res.items.length > 0) {
        const orderItems: OrderItem[] = res.items.map((item) => ({
          productId: item.productId,
          productName: item.productName,
          ...(item.productNameJa ? { productNameJa: item.productNameJa } : {}),
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          totalPrice: item.totalPrice,
          currency: productCurrencyMap.get(item.productId) ?? item.currency ?? res.currency ?? defaultCurrency,
          ...(item.note ? { note: item.note } : {}),
          status: "pending",
        }));
        const total = orderItems.reduce((sum, item) => sum + item.totalPrice, 0);
        const orderCode = createOrderCode();
        const orderRef = await addDoc(collection(db, "orders"), {
          orderCode,
          tableId: chosenTable.id,
          tableNumber: chosenTable.tableNumber,
          status: "pending",
          items: orderItems,
          subtotal: total,
          totalAmount: total,
          ...(res.currency ? { currency: res.currency } : {}),
          paymentStatus: "unpaid",
          note: `Đặt bàn ${res.reservationCode} · ${res.customerName} (${res.guestCount} khách)${res.note ? ` · ${res.note}` : ""}`.slice(0, 300),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        convertedOrderId = orderRef.id;
      }

      try {
        await updateDoc(doc(db, "tables", chosenTable.id), {
          status: "occupied",
          ...(convertedOrderId ? { currentOrderId: convertedOrderId } : {}),
        });
      } catch {
        // Cashiers may not have write permission on tables; ignore.
      }

      await updateDoc(doc(db, "reservations", res.id), {
        status: "arrived",
        tableId: chosenTable.id,
        tableNumber: chosenTable.tableNumber,
        ...(convertedOrderId ? { convertedOrderId } : {}),
        updatedAt: serverTimestamp(),
      });

      setError(null);
      setNotice(
        convertedOrderId
          ? `Đã gắn ${res.customerName} vào Bàn ${chosenTable.tableNumber} và chuyển món đặt trước sang Bếp.`
          : `Đã gắn ${res.customerName} vào Bàn ${chosenTable.tableNumber} (Có khách).`,
      );
    } catch (checkInError) {
      setError(firebaseMessage(checkInError));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {notice && <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}

      {/* Header & Date Scope Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <div>
          <h2 className="text-base font-bold text-gray-900">Quản lý đặt bàn &amp; Thống kê</h2>
          <p className="text-xs text-gray-500">
            {dateScope === "day" ? `Lịch đặt bàn ngày ${selectedDate}` : "Tổng hợp toàn bộ lịch đặt bàn"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-gray-100 p-1 text-xs font-semibold">
            <button
              className={
                dateScope === "day"
                  ? "rounded-lg bg-white px-3 py-1.5 text-blue-600 shadow-sm"
                  : "rounded-lg px-3 py-1.5 text-gray-600 hover:text-gray-900"
              }
              type="button"
              onClick={() => setDateScope("day")}
            >
              Theo ngày
            </button>
            <button
              className={
                dateScope === "all"
                  ? "rounded-lg bg-white px-3 py-1.5 text-blue-600 shadow-sm"
                  : "rounded-lg px-3 py-1.5 text-gray-600 hover:text-gray-900"
              }
              type="button"
              onClick={() => setDateScope("all")}
            >
              Tất cả ({reservations.length})
            </button>
          </div>

          {dateScope === "day" && (
            <label className="relative inline-flex items-center">
              <Calendar className="pointer-events-none absolute left-3 h-4 w-4 text-gray-400" />
              <input
                aria-label="Chọn ngày đặt bàn"
                className="rounded-xl border border-gray-200 bg-gray-50 py-1.5 pr-3 pl-9 text-xs font-medium text-gray-800 outline-none focus:border-blue-400 focus:bg-white"
                type="date"
                value={selectedDate}
                onChange={(event) => setSelectedDate(event.target.value)}
              />
            </label>
          )}
        </div>
      </div>

      {/* Top 4 KPI Statistics Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-violet-100/80 bg-gradient-to-br from-white via-white to-violet-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-violet-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Tổng đặt bàn</span>
                <BarChart3 className="h-4 w-4 text-violet-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{counts.all}</div>
              <p className="mt-0.5 text-xs text-gray-500">
                {counts.totalGuests} khách · Tỷ lệ đến {counts.arrivedRate}%
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-100/80 bg-gradient-to-br from-white via-white to-amber-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-amber-500" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Chờ xác nhận</span>
                <Clock className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{counts.pending}</div>
              <p className="mt-0.5 text-xs text-gray-500">{counts.pendingGuests} khách đang chờ duyệt</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-blue-100/80 bg-gradient-to-br from-white via-white to-blue-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-blue-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Đã xác nhận</span>
                <Calendar className="h-4 w-4 text-blue-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{counts.confirmed}</div>
              <p className="mt-0.5 text-xs text-gray-500">{counts.confirmedGuests} khách sắp đến</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-gradient-to-br from-white via-white to-emerald-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-emerald-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Đã đến / Đã hủy</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">
                {counts.arrived}
                <span className="ml-1.5 text-sm font-semibold text-red-500">/ {counts.cancelled} hủy</span>
              </div>
              <p className="mt-0.5 text-xs text-gray-500">{counts.arrivedGuests} khách đã nhận bàn</p>
            </div>
          </div>
        </div>
      </div>

      {/* Pre-order Dishes Statistics (when any pre-ordered dishes exist in scope) */}
      {counts.topPreorderDishes.length > 0 && (
        <div className="rounded-2xl border border-orange-100 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-bold uppercase tracking-wide text-orange-700">
              Thống kê món đặt trước ({dateScope === "day" ? selectedDate : "Tất cả"})
            </div>
            <div className="text-xs font-semibold text-gray-600">
              Ước tính giá trị đặt trước: <strong className="text-orange-600">{counts.preorderLabel}</strong>
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {counts.topPreorderDishes.map((dish) => (
              <span
                className="inline-flex items-center gap-1 rounded-lg bg-orange-50 px-2.5 py-1 text-xs font-medium text-gray-800 ring-1 ring-orange-200/70"
                key={dish.name}
              >
                <strong className="text-orange-700">{dish.qty}×</strong>
                <span>{dish.name}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-3.5 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "all", label: "Tất cả", count: counts.all },
              { id: "pending", label: "Chờ xác nhận", count: counts.pending },
              { id: "confirmed", label: "Đã xác nhận", count: counts.confirmed },
              { id: "arrived", label: "Đã đến", count: counts.arrived },
              { id: "cancelled", label: "Đã hủy", count: counts.cancelled },
            ] as const
          ).map((item) => (
            <button
              className={
                filter === item.id
                  ? "inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm"
                  : "inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
              }
              key={item.id}
              type="button"
              onClick={() => setFilter(item.id)}
            >
              <span>{item.label}</span>
              <span
                className={
                  filter === item.id
                    ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[11px]"
                    : "rounded-full bg-white px-1.5 py-0.5 text-[11px] text-gray-500"
                }
              >
                {item.count}
              </span>
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            className="w-full rounded-xl border border-gray-200 bg-gray-50 py-1.5 pr-3 pl-9 text-sm outline-none focus:border-blue-400 focus:bg-white"
            placeholder="Tìm tên, SĐT, mã đặt bàn..."
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
          />
        </div>
      </div>

      {/* Reservations List */}
      <div className="space-y-3">
        {visible.map((res) => {
          const theme = reservationTheme(res.status);
          const totalLabel =
            res.items.length > 0
              ? formatCurrencyTotals(
                  res.items.map((item) => ({
                    amount: item.totalPrice,
                    currency: productCurrencyMap.get(item.productId) ?? item.currency ?? res.currency ?? defaultCurrency,
                  })),
                  defaultCurrency,
                )
              : null;
          const selectedTableId = tableChoice[res.id] ?? tables[0]?.id ?? "";

          return (
            <article
              className={`overflow-hidden rounded-2xl border border-gray-100 border-l-4 bg-white p-4 shadow-sm ${theme.border}`}
              key={res.id}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-gray-900">{res.customerName}</h3>
                    <span className="text-xs font-medium text-gray-400">{res.reservationCode}</span>
                    <span className={theme.badge}>{reservationStatusLabel[res.status]}</span>
                    {res.tableNumber && (
                      <span className="rounded-full bg-gray-900 px-2.5 py-0.5 text-xs font-semibold text-white">
                        Bàn {res.tableNumber}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
                    <a className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline" href={`tel:${res.phone}`}>
                      <Phone className="h-3.5 w-3.5" />
                      {res.phone}
                    </a>
                    <span className="inline-flex items-center gap-1 font-semibold text-gray-800">
                      <Calendar className="h-3.5 w-3.5 text-orange-500" />
                      {res.arrivalTime} · {res.arrivalDate}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3.5 w-3.5 text-gray-400" />
                      {res.guestCount} khách
                    </span>
                  </div>
                </div>

                {totalLabel && (
                  <div className="text-right">
                    <div className="text-xs text-gray-400">Đặt trước ({res.items.reduce((s, i) => s + i.quantity, 0)} món)</div>
                    <div className="text-lg font-bold text-orange-600">{totalLabel}</div>
                  </div>
                )}
              </div>

              {res.note && (
                <p className="mt-2.5 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">Ghi chú: {res.note}</p>
              )}

              {res.items.length > 0 && (
                <div className="mt-3 divide-y divide-gray-100 rounded-xl bg-gray-50/80 px-3 py-1">
                  {res.items.map((item, idx) => {
                    const currency = productCurrencyMap.get(item.productId) ?? item.currency ?? res.currency ?? defaultCurrency;
                    const nameJa = item.productNameJa ?? productNameJaMap.get(item.productId);
                    return (
                      <div className="flex items-center justify-between gap-3 py-2 text-sm" key={`${item.productId}-${idx}`}>
                        <div className="min-w-0 flex-1">
                          <div>
                            <span className="mr-1.5 inline-block rounded bg-white px-1.5 py-0.5 text-xs font-bold text-gray-700 ring-1 ring-gray-200">
                              {item.quantity}×
                            </span>
                            <span className="font-medium text-gray-900">{item.productName}</span>
                          </div>
                          {nameJa && <span className="mt-0.5 block text-xs text-amber-800/80">{nameJa}</span>}
                        </div>
                        <span className="whitespace-nowrap text-xs font-semibold text-gray-700">
                          {formatMoney(item.totalPrice, currency)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Actions */}
              {res.status !== "cancelled" && res.status !== "arrived" && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {tables.length > 0 && (
                      <>
                        <select
                          aria-label="Chọn bàn nhận khách"
                          className="rounded-xl border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs font-medium text-gray-800 outline-none focus:border-blue-400"
                          value={selectedTableId}
                          onChange={(event) =>
                            setTableChoice((prev) => ({ ...prev, [res.id]: event.target.value }))
                          }
                        >
                          {tables.map((t) => (
                            <option key={t.id} value={t.id}>
                              Bàn {t.tableNumber} ({t.tableName})
                            </option>
                          ))}
                        </select>
                        <button
                          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                          disabled={busyId === res.id}
                          type="button"
                          onClick={() => void checkInToTable(res)}
                        >
                          <ChefHat className="h-3.5 w-3.5" />
                          {res.items.length > 0 ? "Khách đến → Gắn bàn & chuyển Bếp" : "Khách đến → Gắn bàn"}
                        </button>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {res.status === "pending" && (
                      <button
                        className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                        disabled={busyId === res.id}
                        type="button"
                        onClick={() => void updateStatus(res, "confirmed")}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Xác nhận
                      </button>
                    )}
                    <button
                      className="inline-flex items-center gap-1.5 rounded-xl bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-100 disabled:opacity-50"
                      disabled={busyId === res.id}
                      type="button"
                      onClick={() => void updateStatus(res, "cancelled")}
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Hủy
                    </button>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {visible.length === 0 && (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white py-14 text-center text-sm text-gray-500">
          Chưa có yêu cầu đặt bàn nào.
        </div>
      )}
    </div>
  );
}

function reservationTheme(status: Reservation["status"]) {
  if (status === "pending") {
    return {
      border: "border-l-amber-400",
      badge: "rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800",
    };
  }
  if (status === "confirmed") {
    return {
      border: "border-l-blue-500",
      badge: "rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-700",
    };
  }
  if (status === "arrived") {
    return {
      border: "border-l-emerald-500",
      badge: "rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700",
    };
  }
  return {
    border: "border-l-red-400",
    badge: "rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-700",
  };
}

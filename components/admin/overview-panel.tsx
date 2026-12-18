"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { Info, TrendingDown, TrendingUp } from "lucide-react";
import { db, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import {
  createdSeconds,
  dominantCurrency,
  formatCurrencyTotals,
  formatMoney,
  orderMatchesTable,
  timestampKey,
  todayKey,
} from "@/lib/format";
import type { Currency, Order, Product, Table } from "@/types";

type RevenuePeriod = "today" | "yesterday" | "7days" | "month" | "all";
type CustomerPeriod = "today" | "7days" | "thisMonth" | "lastMonth" | "all";
type CustomerGroupBy = "hour" | "day" | "weekday";

interface ChartPoint {
  label: string;
  value: number;
  subLabel?: string;
}

export function OverviewPanel() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [revenuePeriod, setRevenuePeriod] = useState<RevenuePeriod>("today");
  const [customerPeriod, setCustomerPeriod] = useState<CustomerPeriod>("thisMonth");
  const [customerGroupBy, setCustomerGroupBy] = useState<CustomerGroupBy>("hour");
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
    const unsubTables = onSnapshot(
      collection(db, "tables"),
      (snap) => setTables(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Table)),
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    const unsubProducts = onSnapshot(collection(db, "products"), (snap) => {
      setProducts(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product));
    });
    return () => {
      unsubOrders();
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

  const defaultCurrency = useMemo(() => dominantCurrency(products), [products]);

  const referenceDate = useMemo(() => {
    const localToday = todayKey();
    const hasLocalToday = orders.some((order) => timestampKey(order.createdAt ?? order.updatedAt) === localToday);
    if (hasLocalToday || orders.length === 0) return new Date();
    const latest = [...orders].sort(
      (a, b) => createdSeconds(b.createdAt ?? b.updatedAt) - createdSeconds(a.createdAt ?? a.updatedAt),
    )[0];
    return orderDate(latest) ?? new Date();
  }, [orders]);

  const refTodayKey = useMemo(() => todayKey(referenceDate), [referenceDate]);
  const refYesterdayKey = useMemo(() => {
    const d = new Date(referenceDate);
    d.setDate(d.getDate() - 1);
    return todayKey(d);
  }, [referenceDate]);

  const orderRevenue = useMemo(() => {
    return (order: Order) => {
      const activeItems = order.items.filter((item) => item.status !== "cancelled");
      const currency: Currency =
        (activeItems[0]
          ? productCurrencyMap.get(activeItems[0].productId) ?? activeItems[0].currency
          : undefined) ??
        order.currency ??
        defaultCurrency;

      const gross =
        activeItems.length > 0
          ? activeItems.reduce(
              (sum, item) => sum + (Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity),
              0,
            )
          : Number.isFinite(order.subtotal)
            ? order.subtotal
            : Number.isFinite(order.totalAmount)
              ? order.totalAmount
              : 0;

      const discount = Math.max(0, order.discount ?? Math.max(0, (order.subtotal ?? gross) - order.totalAmount));
      const net =
        order.paymentStatus === "paid" && typeof order.paidAmount === "number" && Number.isFinite(order.paidAmount)
          ? Math.max(0, order.paidAmount)
          : Math.max(0, gross - discount);

      const cancelledGross = order.items
        .filter((item) => item.status === "cancelled")
        .reduce(
          (sum, item) => sum + (Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity),
          0,
        );

      return {
        currency,
        gross,
        discount,
        net,
        cancelledGross,
        netEntries: [{ amount: net, currency }],
        discountEntries: discount > 0 ? [{ amount: discount, currency }] : [],
        cancelledEntries: cancelledGross > 0 ? [{ amount: cancelledGross, currency }] : [],
      };
    };
  }, [defaultCurrency, productCurrencyMap]);

  const kpis = useMemo(() => {
    const todayOrders = orders.filter((order) => timestampKey(order.createdAt ?? order.updatedAt) === refTodayKey);
    const yesterdayOrders = orders.filter((order) => timestampKey(order.createdAt ?? order.updatedAt) === refYesterdayKey);

    const todayPaid = todayOrders.filter((order) => order.status !== "cancelled" && order.paymentStatus === "paid");
    const todayCancelled = todayOrders.filter((order) => order.status === "cancelled");
    const yesterdayPaid = yesterdayOrders.filter(
      (order) => order.status !== "cancelled" && order.paymentStatus === "paid",
    );

    const todayEntries = todayPaid.flatMap((order) => orderRevenue(order).netEntries);
    const todayDiscountEntries = todayPaid.flatMap((order) => orderRevenue(order).discountEntries);
    const todayAmount = todayPaid.reduce((sum, order) => sum + orderRevenue(order).net, 0);
    const yesterdayAmount = yesterdayPaid.reduce((sum, order) => sum + orderRevenue(order).net, 0);

    const cancelledEntries = todayOrders.flatMap((order) => orderRevenue(order).cancelledEntries);

    const revenueGrowth = calcGrowth(todayAmount, yesterdayAmount);
    const orderGrowth = calcGrowth(todayPaid.length, yesterdayPaid.length);
    const avgOrder = todayPaid.length > 0 ? todayAmount / todayPaid.length : 0;

    const activeTables = tables.filter((table) => table.isActive);
    const openOrders = orders.filter((order) => order.status !== "cancelled" && order.paymentStatus !== "paid");
    const openEntries = openOrders.flatMap((order) => orderRevenue(order).netEntries);

    const occupiedCount = activeTables.filter(
      (table) =>
        table.status === "occupied" ||
        table.status === "waiting_payment" ||
        openOrders.some((order) => orderMatchesTable(order, table)),
    ).length;
    const occupancyRate = activeTables.length > 0 ? Math.round((occupiedCount / activeTables.length) * 100) : 0;

    const avgItemsPerOrder =
      todayPaid.length > 0
        ? Math.max(
            1,
            Math.round(
              todayPaid.reduce(
                (sum, order) =>
                  sum + order.items.filter((item) => item.status !== "cancelled").reduce((s, item) => s + item.quantity, 0),
                0,
              ) / todayPaid.length,
            ),
          )
        : 0;

    return {
      todayRevenueLabel: formatCurrencyTotals(todayEntries, defaultCurrency),
      todayDiscountLabel:
        todayDiscountEntries.length > 0 ? formatCurrencyTotals(todayDiscountEntries, defaultCurrency) : formatMoney(0, defaultCurrency),
      revenueGrowth,
      cancelledCount: todayCancelled.length,
      cancelledLabel:
        cancelledEntries.length > 0 ? formatCurrencyTotals(cancelledEntries, defaultCurrency) : formatMoney(0, defaultCurrency),
      todayOrderCount: todayPaid.length,
      orderGrowth,
      avgOrderLabel: formatMoney(avgOrder, defaultCurrency),
      avgItemsPerOrder,
      occupancyRate,
      occupiedCount,
      totalActiveTables: activeTables.length,
      openOrderCount: openOrders.length,
      openOrderLabel: formatCurrencyTotals(openEntries, defaultCurrency),
    };
  }, [defaultCurrency, orderRevenue, orders, refTodayKey, refYesterdayKey, tables]);

  const revenueChart = useMemo(() => {
    const filtered = orders.filter((order) => {
      if (order.status === "cancelled" || order.paymentStatus !== "paid") return false;
      const d = orderDate(order);
      if (!d) return revenuePeriod === "all";
      const key = todayKey(d);
      if (revenuePeriod === "today") return key === refTodayKey;
      if (revenuePeriod === "yesterday") return key === refYesterdayKey;
      if (revenuePeriod === "7days") {
        const diff = (referenceDate.getTime() - d.getTime()) / 86400000;
        return diff >= -1 && diff < 7;
      }
      if (revenuePeriod === "month") {
        return d.getFullYear() === referenceDate.getFullYear() && d.getMonth() === referenceDate.getMonth();
      }
      return true;
    });

    const entries = filtered.flatMap((order) => orderRevenue(order).netEntries);
    const totalLabel = formatCurrencyTotals(entries, defaultCurrency);

    const byHour = revenuePeriod === "today" || revenuePeriod === "yesterday";
    const buckets = new Map<string, { value: number; count: number; sortKey: number }>();

    for (const order of filtered) {
      const d = orderDate(order);
      if (!d) continue;
      const amount = orderRevenue(order).net;
      if (byHour) {
        const hour = d.getHours();
        const label = `${String(hour).padStart(2, "0")}:00`;
        const current = buckets.get(label) ?? { value: 0, count: 0, sortKey: hour };
        current.value += amount;
        current.count += 1;
        buckets.set(label, current);
      } else {
        const label = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
        const sortKey = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
        const current = buckets.get(label) ?? { value: 0, count: 0, sortKey };
        current.value += amount;
        current.count += 1;
        buckets.set(label, current);
      }
    }

    const points: ChartPoint[] = [...buckets.entries()]
      .sort((a, b) => a[1].sortKey - b[1].sortKey)
      .map(([label, item]) => ({
        label,
        value: item.value,
        subLabel: `${formatMoney(item.value, defaultCurrency)} · ${item.count} đơn`,
      }));

    return {
      totalLabel,
      count: filtered.length,
      byHour,
      points,
    };
  }, [defaultCurrency, orderRevenue, orders, refTodayKey, refYesterdayKey, referenceDate, revenuePeriod]);

  const customerChart = useMemo(() => {
    const filtered = orders.filter((order) => {
      if (order.status === "cancelled") return false;
      const d = orderDate(order);
      if (!d) return customerPeriod === "all";
      const key = todayKey(d);
      if (customerPeriod === "today") return key === refTodayKey;
      if (customerPeriod === "7days") {
        const diff = (referenceDate.getTime() - d.getTime()) / 86400000;
        return diff >= -1 && diff < 7;
      }
      if (customerPeriod === "thisMonth") {
        return d.getFullYear() === referenceDate.getFullYear() && d.getMonth() === referenceDate.getMonth();
      }
      if (customerPeriod === "lastMonth") {
        const prev = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - 1, 1);
        return d.getFullYear() === prev.getFullYear() && d.getMonth() === prev.getMonth();
      }
      return true;
    });

    let points: ChartPoint[] = [];

    if (customerGroupBy === "hour") {
      const counts = new Map<number, number>();
      let minHour = 8;
      let maxHour = 22;
      for (const order of filtered) {
        const d = orderDate(order);
        if (!d) continue;
        const h = d.getHours();
        counts.set(h, (counts.get(h) ?? 0) + 1);
        if (h < minHour) minHour = h;
        if (h > maxHour) maxHour = h;
      }
      points = [];
      for (let h = minHour; h <= maxHour; h += 1) {
        const val = counts.get(h) ?? 0;
        points.push({
          label: `${String(h).padStart(2, "0")}:00`,
          value: val,
          subLabel: `${val} lượt khách`,
        });
      }
    } else if (customerGroupBy === "weekday") {
      const weekdayLabels = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
      const counts = [0, 0, 0, 0, 0, 0, 0];
      for (const order of filtered) {
        const d = orderDate(order);
        if (!d) continue;
        const idx = (d.getDay() + 6) % 7;
        counts[idx] += 1;
      }
      points = weekdayLabels.map((label, idx) => ({
        label,
        value: counts[idx],
        subLabel: `${counts[idx]} lượt khách`,
      }));
    } else {
      const buckets = new Map<string, { value: number; sortKey: number }>();
      for (const order of filtered) {
        const d = orderDate(order);
        if (!d) continue;
        const label = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
        const sortKey = d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
        const current = buckets.get(label) ?? { value: 0, sortKey };
        current.value += 1;
        buckets.set(label, current);
      }
      points = [...buckets.entries()]
        .sort((a, b) => a[1].sortKey - b[1].sortKey)
        .map(([label, item]) => ({
          label,
          value: item.value,
          subLabel: `${item.value} lượt khách`,
        }));
    }

    return {
      totalCount: filtered.length,
      points,
    };
  }, [customerGroupBy, customerPeriod, orders, refTodayKey, referenceDate]);

  return (
    <div className="space-y-5">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-gray-900">Bức tranh kinh doanh</h2>
        {refTodayKey !== todayKey() && (
          <span className="text-xs text-gray-500">Đang hiển thị theo ngày có đơn gần nhất: {refTodayKey}</span>
        )}
      </div>

      {/* 3 KPI Cards */}
      <div className="grid gap-4 md:grid-cols-3">
        {/* Card 1: Doanh thu hôm nay */}
        <section className="relative overflow-hidden rounded-2xl border border-blue-100/80 bg-gradient-to-br from-white via-white to-blue-50/90 p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-12 w-1 shrink-0 rounded-full bg-blue-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-gray-700">Doanh thu hôm nay</span>
                <span className="inline-flex items-center gap-1 text-xs text-gray-500" title="Tổng giá trị hóa đơn trong ngày">
                  Bao gồm VAT
                  <Info className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="mt-1 text-2xl font-bold tracking-tight text-gray-900">{kpis.todayRevenueLabel}</div>
              <GrowthBadge growth={kpis.revenueGrowth} />
            </div>
          </div>
          <div className="mt-4 space-y-2 border-t border-blue-100/60 pt-3 text-sm">
            <div className="flex items-center justify-between text-gray-600">
              <span>Giảm giá hóa đơn</span>
              <span className="font-semibold text-gray-900">{kpis.todayDiscountLabel}</span>
            </div>
            <div className="flex items-center justify-between text-gray-600">
              <span>Trả hàng / Hủy ({kpis.cancelledCount})</span>
              <span className="font-semibold text-gray-900">{kpis.cancelledLabel}</span>
            </div>
          </div>
        </section>

        {/* Card 2: Số lượng đơn hôm nay */}
        <section className="relative overflow-hidden rounded-2xl border border-emerald-100/80 bg-gradient-to-br from-white via-white to-emerald-50/90 p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-12 w-1 shrink-0 rounded-full bg-emerald-600" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-gray-700">Số lượng đơn hôm nay</div>
              <div className="mt-1 text-2xl font-bold tracking-tight text-gray-900">{kpis.todayOrderCount}</div>
              <GrowthBadge growth={kpis.orderGrowth} />
            </div>
          </div>
          <div className="mt-4 space-y-2 border-t border-emerald-100/60 pt-3 text-sm">
            <div className="flex items-center justify-between text-gray-600">
              <span>Trung bình đơn</span>
              <span className="font-semibold text-gray-900">{kpis.avgOrderLabel}</span>
            </div>
            <div className="flex items-center justify-between text-gray-600">
              <span>Số món/đơn</span>
              <span className="inline-flex items-center gap-1 font-semibold text-gray-900">
                {kpis.avgItemsPerOrder}
                <Info className="h-3.5 w-3.5 text-gray-400" />
              </span>
            </div>
          </div>
        </section>

        {/* Card 3: Tỷ lệ phủ bàn */}
        <section className="relative overflow-hidden rounded-2xl border border-amber-100/80 bg-gradient-to-br from-white via-white to-amber-50/90 p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-12 w-1 shrink-0 rounded-full bg-amber-500" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-gray-700">Tỷ lệ phủ bàn</div>
              <div className="mt-1 text-2xl font-bold tracking-tight text-gray-900">{kpis.occupancyRate}%</div>
              <p className="mt-1 text-xs text-gray-600">
                {kpis.occupiedCount}/{kpis.totalActiveTables} bàn đang sử dụng
              </p>
            </div>
          </div>
          <div className="mt-4 space-y-2 border-t border-amber-100/60 pt-3 text-sm">
            <div className="flex items-center justify-between text-gray-600">
              <span>Đơn đang phục vụ ({kpis.openOrderCount})</span>
              <span className="font-semibold text-gray-900">{kpis.openOrderLabel}</span>
            </div>
            <div className="flex items-center justify-between text-gray-600">
              <span>Bàn đang phục vụ</span>
              <span className="font-semibold text-gray-900">{kpis.occupiedCount}</span>
            </div>
          </div>
        </section>
      </div>

      {/* 2 Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Left Chart: Doanh thu thuần */}
        <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-sm font-semibold text-gray-800">
                Doanh thu thuần
                <Info className="h-3.5 w-3.5 text-gray-400" />
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-xl font-bold text-gray-900">{revenueChart.totalLabel}</span>
                <span className="text-xs text-gray-500">({revenueChart.count} hóa đơn)</span>
              </div>
            </div>
            <select
              aria-label="Khoảng thời gian doanh thu"
              className="rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 outline-none hover:bg-gray-200/70"
              value={revenuePeriod}
              onChange={(event) => setRevenuePeriod(event.target.value as RevenuePeriod)}
            >
              <option value="today">Hôm nay</option>
              <option value="yesterday">Hôm qua</option>
              <option value="7days">7 ngày qua</option>
              <option value="month">Tháng này</option>
              <option value="all">Tất cả</option>
            </select>
          </div>

          <div className="mt-4 border-b border-gray-100">
            <span className="inline-block border-b-2 border-blue-600 pb-2 text-xs font-semibold text-blue-600">
              {revenueChart.byHour ? "Theo giờ" : "Theo ngày"}
            </span>
          </div>

          <div className="mt-4">
            <BarChart points={revenueChart.points} />
          </div>
        </section>

        {/* Right Chart: Lượng khách hàng */}
        <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-gray-800">Lượng khách hàng</div>
              <div className="mt-1 text-xl font-bold text-gray-900">{customerChart.totalCount} lượt khách</div>
            </div>
            <select
              aria-label="Khoảng thời gian lượng khách"
              className="rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 outline-none hover:bg-gray-200/70"
              value={customerPeriod}
              onChange={(event) => setCustomerPeriod(event.target.value as CustomerPeriod)}
            >
              <option value="today">Hôm nay</option>
              <option value="7days">7 ngày qua</option>
              <option value="thisMonth">Tháng này</option>
              <option value="lastMonth">Tháng trước</option>
              <option value="all">Tất cả</option>
            </select>
          </div>

          <div className="mt-4 flex gap-5 border-b border-gray-100 text-xs font-medium">
            {(
              [
                { id: "hour", label: "Theo giờ" },
                { id: "day", label: "Theo ngày" },
                { id: "weekday", label: "Theo thứ" },
              ] as const
            ).map((item) => (
              <button
                className={
                  customerGroupBy === item.id
                    ? "border-b-2 border-blue-600 pb-2 font-semibold text-blue-600"
                    : "pb-2 text-gray-500 hover:text-gray-800"
                }
                key={item.id}
                type="button"
                onClick={() => setCustomerGroupBy(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="mt-4">
            <AreaChart points={customerChart.points} />
          </div>
        </section>
      </div>
    </div>
  );
}

function GrowthBadge({ growth }: { growth: { pct: number; direction: "up" | "down" | "flat" } }) {
  if (growth.direction === "down") {
    return (
      <div className="mt-1 flex items-center gap-1 text-xs">
        <span className="inline-flex items-center gap-0.5 font-semibold text-red-600">
          {growth.pct}%
          <TrendingDown className="h-3.5 w-3.5" />
        </span>
        <span className="text-gray-500">So với Hôm qua</span>
      </div>
    );
  }
  return (
    <div className="mt-1 flex items-center gap-1 text-xs">
      <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-600">
        {growth.pct}%
        <TrendingUp className="h-3.5 w-3.5" />
      </span>
      <span className="text-gray-500">So với Hôm qua</span>
    </div>
  );
}

function BarChart({ points }: { points: ChartPoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="flex h-60 items-center justify-center text-sm text-gray-400">
        Chưa có dữ liệu doanh thu trong khoảng này.
      </div>
    );
  }

  const width = 480;
  const height = 240;
  const pad = { top: 14, right: 16, bottom: 30, left: 48 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const rawMax = Math.max(...points.map((p) => p.value), 1);
  const { maxVal, ticks } = niceScale(rawMax, 5);
  const slotW = plotW / points.length;
  const barW = Math.min(26, Math.max(10, slotW * 0.32));

  return (
    <div className="relative">
      <svg className="h-60 w-full" viewBox={`0 0 ${width} ${height}`}>
        {ticks.map((tick) => {
          const y = pad.top + plotH - (tick / maxVal) * plotH;
          return (
            <g key={tick}>
              <line
                stroke={tick === 0 ? "#cbd5e1" : "#e5e7eb"}
                strokeDasharray={tick === 0 ? undefined : "3 3"}
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
              />
              <text
                className="fill-gray-500 text-[10px]"
                dominantBaseline="middle"
                textAnchor="end"
                x={pad.left - 8}
                y={y}
              >
                {compactAxisNumber(tick)}
              </text>
            </g>
          );
        })}

        {points.map((point, index) => {
          const cx = pad.left + slotW * index + slotW / 2;
          const barH = Math.max(4, (point.value / maxVal) * plotH);
          const y = pad.top + plotH - barH;
          const isHovered = hovered === index;
          const showLabel = points.length <= 8 || index % Math.ceil(points.length / 7) === 0 || index === points.length - 1;

          return (
            <g
              className="cursor-pointer"
              key={point.label}
              onMouseEnter={() => setHovered(index)}
              onMouseLeave={() => setHovered(null)}
            >
              <rect
                fill={isHovered ? "#1d4ed8" : "#2563eb"}
                height={barH}
                rx={Math.min(6, barW / 2)}
                width={barW}
                x={cx - barW / 2}
                y={y}
              />
              {showLabel && (
                <text className="fill-gray-500 text-[10px]" textAnchor="middle" x={cx} y={height - 10}>
                  {point.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hovered !== null && points[hovered] && (
        <div className="pointer-events-none absolute top-2 right-2 rounded-lg bg-gray-900/90 px-2.5 py-1.5 text-xs text-white shadow">
          <div className="font-medium">{points[hovered].label}</div>
          <div>{points[hovered].subLabel}</div>
        </div>
      )}
    </div>
  );
}

function AreaChart({ points }: { points: ChartPoint[] }) {
  const [hovered, setHovered] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="flex h-60 items-center justify-center text-sm text-gray-400">
        Chưa có dữ liệu khách hàng trong khoảng này.
      </div>
    );
  }

  const width = 480;
  const height = 240;
  const pad = { top: 14, right: 16, bottom: 30, left: 38 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const rawMax = Math.max(...points.map((p) => p.value), 1);
  const { maxVal, ticks } = niceScale(rawMax, 5);

  const coords = points.map((point, index) => {
    const x = points.length === 1 ? pad.left + plotW / 2 : pad.left + (index / (points.length - 1)) * plotW;
    const y = pad.top + plotH - (point.value / maxVal) * plotH;
    return { x, y, point };
  });

  const linePath = buildSmoothPath(coords);
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x} ${pad.top + plotH} L ${coords[0].x} ${pad.top + plotH} Z`
      : "";

  return (
    <div className="relative">
      <svg className="h-60 w-full" viewBox={`0 0 ${width} ${height}`}>
        <defs>
          <linearGradient id="overviewAreaFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {ticks.map((tick) => {
          const y = pad.top + plotH - (tick / maxVal) * plotH;
          return (
            <g key={tick}>
              <line
                stroke={tick === 0 ? "#cbd5e1" : "#e5e7eb"}
                strokeDasharray={tick === 0 ? undefined : "3 3"}
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
              />
              <text
                className="fill-gray-500 text-[10px]"
                dominantBaseline="middle"
                textAnchor="end"
                x={pad.left - 8}
                y={y}
              >
                {compactAxisNumber(tick)}
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#overviewAreaFill)" />}
        {linePath && <path d={linePath} fill="none" stroke="#2563eb" strokeLinecap="round" strokeWidth={2} />}

        {coords.map(({ x, y, point }, index) => {
          const showLabel =
            points.length <= 8 || index % Math.ceil(points.length / 7) === 0 || index === points.length - 1;
          const isHovered = hovered === index;

          return (
            <g
              className="cursor-pointer"
              key={point.label}
              onMouseEnter={() => setHovered(index)}
              onMouseLeave={() => setHovered(null)}
            >
              <circle
                cx={x}
                cy={y}
                fill={isHovered ? "#1d4ed8" : "#2563eb"}
                opacity={isHovered || points.length === 1 ? 1 : 0}
                r={isHovered ? 4.5 : 3.5}
              />
              <rect
                fill="transparent"
                height={plotH}
                width={Math.max(16, plotW / Math.max(points.length, 1))}
                x={x - Math.max(8, plotW / Math.max(points.length, 1) / 2)}
                y={pad.top}
              />
              {showLabel && (
                <text className="fill-gray-500 text-[10px]" textAnchor="middle" x={x} y={height - 10}>
                  {point.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {hovered !== null && points[hovered] && (
        <div className="pointer-events-none absolute top-2 right-2 rounded-lg bg-gray-900/90 px-2.5 py-1.5 text-xs text-white shadow">
          <div className="font-medium">{points[hovered].label}</div>
          <div>{points[hovered].subLabel}</div>
        </div>
      )}
    </div>
  );
}

function orderDate(order: Order | undefined): Date | null {
  const ts = order?.createdAt ?? order?.updatedAt;
  if (!ts) return null;
  if (typeof ts.toDate === "function") return ts.toDate();
  if (typeof ts.seconds === "number") return new Date(ts.seconds * 1000);
  return null;
}

function calcGrowth(current: number, previous: number): { pct: number; direction: "up" | "down" | "flat" } {
  if (previous <= 0) {
    if (current <= 0) return { pct: 0, direction: "flat" };
    return { pct: 100, direction: "up" };
  }
  const diff = ((current - previous) / previous) * 100;
  return {
    pct: Math.round(Math.abs(diff)),
    direction: diff < 0 ? "down" : diff > 0 ? "up" : "flat",
  };
}

function niceScale(maxValue: number, tickCount: number) {
  const safeMax = Math.max(maxValue, 1);
  const rawStep = safeMax / tickCount;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const residual = rawStep / magnitude;
  const niceResidual = residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 5 ? 5 : 10;
  const step = niceResidual * magnitude;
  const maxVal = Math.ceil(safeMax / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= maxVal + step * 0.001; v += step) {
    ticks.push(Math.round(v * 100) / 100);
  }
  return { maxVal: ticks[ticks.length - 1] || safeMax, ticks };
}

function compactAxisNumber(value: number) {
  if (value === 0) return "0";
  if (value >= 1_000_000) {
    const m = value / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)} Tr`;
  }
  if (value >= 1_000) {
    const k = value / 1_000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)} N`;
  }
  return String(value);
}

function buildSmoothPath(coords: { x: number; y: number }[]) {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  let path = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    // Clamp control points vertically so curve doesn't dip below the X-axis
    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    const clampedCp1y = Math.max(minY - 8, Math.min(maxY, cp1y));
    const clampedCp2y = Math.max(minY - 8, Math.min(maxY, cp2y));

    path += ` C ${cp1x} ${clampedCp1y}, ${cp2x} ${clampedCp2y}, ${p2.x} ${p2.y}`;
  }
  return path;
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { addDoc, collection, deleteDoc, deleteField, doc, onSnapshot, setDoc, updateDoc } from "firebase/firestore";
import { useForm } from "react-hook-form";
import {
  Check,
  Copy,
  Download,
  LayoutGrid,
  List,
  Lock,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Trash2,
  Unlock,
  Users,
  Utensils,
  Wallet,
  X,
} from "lucide-react";
import { CheckoutModal, type CheckoutResult } from "@/components/admin/checkout-modal";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import {
  createdSeconds,
  dominantCurrency,
  formatCurrencyTotals,
  formatMoney,
  orderMatchesTable,
} from "@/lib/format";
import { itemStatusLabel, orderStatusLabel, tableStatusLabel } from "@/lib/labels";
import { saveOrderState } from "@/lib/orders";
import { printK80Receipt } from "@/lib/print-receipt";
import { downloadAllTableQrsZip, downloadTableQr } from "@/lib/qr-download";
import { tableSchema, type TableForm } from "@/lib/schemas";
import { useSession } from "@/lib/session";
import type { Currency, Order, Product, Table } from "@/types";
import { inputClass, primaryButtonClass } from "@/components/ui";

const TableQr = dynamic(() => import("@/components/admin/table-qr").then((mod) => mod.TableQr), { ssr: false });

type TableFilter = "all" | "occupied" | "available" | "waiting_payment";
type TableViewMode = "grid" | "list";

export function TablesPanel() {
  const profile = useSession((state) => state.profile);
  const isAdmin = profile?.role === "owner" || profile?.role === "admin";
  const [tables, setTables] = useState<Table[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [filter, setFilter] = useState<TableFilter>("all");
  const [viewMode, setViewMode] = useState<TableViewMode>("grid");
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [payingTableId, setPayingTableId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );
  const [copied, setCopied] = useState<string | null>(null);
  const syncedQrRef = useRef<Map<string, string>>(new Map());
  const form = useForm<TableForm>({ defaultValues: { tableNumber: "", tableName: "" } });

  const syncTableQr = async (entry: {
    id: string;
    tableNumber: string;
    tableName: string;
    qrToken: string;
    isActive: boolean;
  }) => {
    if (!entry.qrToken) return;
    try {
      await setDoc(doc(db, "tableQrs", entry.qrToken), {
        tableId: entry.id,
        tableNumber: entry.tableNumber,
        tableName: entry.tableName,
        isActive: entry.isActive,
      });
    } catch {
      // Ignore if Firestore rules for `tableQrs` have not been published yet.
    }
  };

  const removeTableQr = async (qrToken: string) => {
    if (!qrToken) return;
    try {
      await deleteDoc(doc(db, "tableQrs", qrToken));
    } catch {
      // Ignore if Firestore rules for `tableQrs` have not been published yet.
    }
  };

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubTables = onSnapshot(
      collection(db, "tables"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Table);
        setTables(data.sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, "vi", { numeric: true })));
        if (isAdmin) {
          for (const item of data) {
            if (!item.qrToken) continue;
            const signature = `${item.qrToken}|${item.tableNumber}|${item.tableName}|${item.isActive}`;
            if (syncedQrRef.current.get(item.id) !== signature) {
              syncedQrRef.current.set(item.id, signature);
              void syncTableQr(item);
            }
          }
        }
      },
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    const unsubOrders = onSnapshot(
      collection(db, "orders"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order);
        setOrders(data.sort((a, b) => createdSeconds(a.createdAt) - createdSeconds(b.createdAt)));
      },
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    const unsubProducts = onSnapshot(collection(db, "products"), (snap) => {
      setProducts(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product));
    });
    return () => {
      unsubTables();
      unsubOrders();
      unsubProducts();
    };
  }, [isAdmin]);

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

  const activeOrdersByTable = useMemo(() => {
    const map = new Map<string, Order[]>();
    const activeOrders = orders.filter((order) => order.status !== "cancelled" && order.paymentStatus !== "paid");
    for (const table of tables) {
      const matched = activeOrders.filter((order) => orderMatchesTable(order, table));
      if (matched.length > 0) map.set(table.id, matched);
    }
    return map;
  }, [orders, tables]);

  useEffect(() => {
    if (!firebaseReady) return;
    for (const table of tables) {
      const matched = activeOrdersByTable.get(table.id);
      if (matched && matched.length > 0 && table.status === "available") {
        const latestOrder = matched[matched.length - 1];
        void updateDoc(doc(db, "tables", table.id), {
          status: "occupied",
          currentOrderId: latestOrder.id,
        }).catch(() => {});
      }
    }
  }, [activeOrdersByTable, tables]);

  const summary = useMemo(() => {
    const activeTables = tables.filter((table) => table.isActive);
    let occupied = 0;
    let available = 0;
    let waiting = 0;
    const allOpenEntries: { amount: number; currency?: Currency }[] = [];

    for (const table of tables) {
      const tableOrders = activeOrdersByTable.get(table.id) ?? [];
      const effective: Table["status"] = tableOrders.length > 0 && table.status === "available" ? "occupied" : table.status;
      if (effective === "occupied") occupied += 1;
      else if (effective === "waiting_payment") waiting += 1;
      else available += 1;

      for (const order of tableOrders) {
        for (const item of order.items) {
          if (item.status === "cancelled") continue;
          allOpenEntries.push({
            amount: Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity,
            currency: productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency,
          });
        }
      }
    }

    const inUse = occupied + waiting;
    const rate = activeTables.length > 0 ? Math.round((inUse / activeTables.length) * 100) : 0;

    return {
      total: tables.length,
      activeCount: activeTables.length,
      lockedCount: tables.length - activeTables.length,
      occupied,
      available,
      waiting,
      inUse,
      rate,
      openTotalLabel: formatCurrencyTotals(allOpenEntries, defaultCurrency),
    };
  }, [activeOrdersByTable, defaultCurrency, productCurrencyMap, tables]);

  const visibleTables = useMemo(() => {
    if (filter === "all") return tables;
    return tables.filter((table) => {
      const hasOrders = (activeOrdersByTable.get(table.id)?.length ?? 0) > 0;
      const effective: Table["status"] = hasOrders && table.status === "available" ? "occupied" : table.status;
      return effective === filter;
    });
  }, [activeOrdersByTable, filter, tables]);

  const selectedTable = tables.find((table) => table.id === selectedTableId) ?? null;
  const selectedOrders = selectedTable ? activeOrdersByTable.get(selectedTable.id) ?? [] : [];

  const payTableBill = async (table: Table, tableOrders: Order[], checkout?: CheckoutResult) => {
    setPayingTableId(table.id);
    try {
      ensureFirebase();
      let remainingDiscount = checkout?.discount ?? 0;
      await Promise.all(
        tableOrders.map((order, idx) => {
          const servedItems = order.items.map((item) =>
            item.status === "cancelled" ? item : { ...item, status: "served" as const },
          );
          const orderSub = servedItems
            .filter((item) => item.status !== "cancelled")
            .reduce(
              (s, item) => s + (Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity),
              0,
            );
          const appliedDiscount = Math.min(orderSub, remainingDiscount);
          remainingDiscount = Math.max(0, remainingDiscount - appliedDiscount);
          const orderPaid = Math.max(0, orderSub - appliedDiscount);

          return saveOrderState(
            order.id,
            "completed",
            servedItems,
            "paid",
            checkout
              ? {
                  discount: appliedDiscount,
                  paidAmount: orderPaid,
                  paymentMethod: checkout.paymentMethod,
                  ...(idx === 0
                    ? { cashReceived: checkout.cashReceived, changeAmount: checkout.changeAmount }
                    : {}),
                }
              : undefined,
          );
        }),
      );
      try {
        await updateDoc(doc(db, "tables", table.id), {
          status: "available",
          currentOrderId: deleteField(),
        });
      } catch {
        // Orders are already marked paid; table status requires updated firestore.rules for cashier.
      }
      setSelectedTableId(null);
      setError(null);
    } catch (payError) {
      setError(firebaseMessage(payError));
    } finally {
      setPayingTableId(null);
    }
  };

  const changeTableStatus = async (table: Table, nextStatus: Table["status"]) => {
    const tableOrders = activeOrdersByTable.get(table.id) ?? [];
    if (nextStatus === "available" && tableOrders.length > 0) {
      const ok = window.confirm(
        `Bàn ${table.tableNumber} đang có ${tableOrders.length} đơn chưa thanh toán. Chuyển sang Trống sẽ hủy toàn bộ đơn chưa thanh toán của khách cũ để khách mới quét QR không thấy món cũ. Tiếp tục?`,
      );
      if (!ok) return;
    }
    try {
      ensureFirebase();
      if (nextStatus === "available" && tableOrders.length > 0) {
        await Promise.all(
          tableOrders.map((order) =>
            saveOrderState(
              order.id,
              "cancelled",
              order.items.map((item) => ({ ...item, status: "cancelled" as const })),
            ),
          ),
        );
      }
      await updateDoc(doc(db, "tables", table.id), {
        status: nextStatus,
        ...(nextStatus === "available" ? { currentOrderId: deleteField() } : {}),
      });
      setError(null);
    } catch (updateError) {
      setError(firebaseMessage(updateError));
    }
  };

  const saveTable = form.handleSubmit(async (values) => {
    form.clearErrors();
    const parsed = tableSchema.safeParse(values);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "tableNumber" || key === "tableName") form.setError(key, { message: issue.message });
      }
      return;
    }
    if (tables.some((table) => table.tableNumber === parsed.data.tableNumber)) {
      form.setError("tableNumber", { message: "Số bàn này đã có" });
      return;
    }
    try {
      ensureFirebase();
      const qrToken = crypto.randomUUID();
      const tableRef = await addDoc(collection(db, "tables"), {
        ...parsed.data,
        qrToken,
        status: "available",
        isActive: true,
      });
      await syncTableQr({
        id: tableRef.id,
        tableNumber: parsed.data.tableNumber,
        tableName: parsed.data.tableName,
        qrToken,
        isActive: true,
      });
      form.reset();
      setError(null);
    } catch (saveError) {
      setError(firebaseMessage(saveError));
    }
  });

  return (
    <div className="space-y-5">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      {/* Top KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-blue-100/80 bg-gradient-to-br from-white via-white to-blue-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-blue-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Tổng số bàn</span>
                <Utensils className="h-4 w-4 text-blue-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.total}</div>
              <p className="mt-0.5 text-xs text-gray-500">
                {summary.activeCount} đang mở{summary.lockedCount > 0 ? ` · ${summary.lockedCount} khóa` : ""}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-100/80 bg-gradient-to-br from-white via-white to-amber-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-amber-500" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Bàn đang sử dụng</span>
                <Users className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">
                {summary.inUse}/{summary.activeCount}
              </div>
              <p className="mt-0.5 text-xs text-gray-500">Tỷ lệ phủ bàn {summary.rate}%</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-gradient-to-br from-white via-white to-emerald-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-emerald-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Tạm tính đang phục vụ</span>
                <Wallet className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.openTotalLabel}</div>
              <p className="mt-0.5 text-xs text-gray-500">Bấm vào bàn có khách để xem bill</p>
            </div>
          </div>
        </div>
      </div>

      {/* Add Table Form (Admin & Owner only) */}
      {isAdmin && (
        <section className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-gray-800">
            <Plus className="h-4 w-4 text-orange-500" />
            Thêm bàn mới
          </div>
          <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]" onSubmit={saveTable}>
            <label className="text-sm text-gray-700">
              Số bàn
              <input className={inputClass} placeholder="Ví dụ: 1, 2, A1" {...form.register("tableNumber")} />
              {form.formState.errors.tableNumber && (
                <span className="mt-1 block text-xs text-red-600">{form.formState.errors.tableNumber.message}</span>
              )}
            </label>
            <label className="text-sm text-gray-700">
              Tên bàn / Khu vực
              <input className={inputClass} placeholder="Ví dụ: Bàn cửa sổ, Tầng 2" {...form.register("tableName")} />
              {form.formState.errors.tableName && (
                <span className="mt-1 block text-xs text-red-600">{form.formState.errors.tableName.message}</span>
              )}
            </label>
            <button
              className={`${primaryButtonClass} inline-flex items-center justify-center gap-1.5 self-end`}
              disabled={form.formState.isSubmitting}
              type="submit"
            >
              <Plus className="h-4 w-4" />
              Tạo bàn
            </button>
          </form>
        </section>
      )}

      {/* Filter, View Switcher & Bulk QR Download Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-3.5 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "all", label: "Tất cả", count: summary.total },
              { id: "occupied", label: "Có khách", count: summary.occupied },
              { id: "waiting_payment", label: "Chờ thanh toán", count: summary.waiting },
              { id: "available", label: "Trống", count: summary.available },
            ] as const
          ).map((item) => (
            <button
              className={
                filter === item.id
                  ? "inline-flex items-center gap-2 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm"
                  : "inline-flex items-center gap-2 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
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

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-gray-100 p-1 text-xs font-semibold">
            <button
              className={
                viewMode === "grid"
                  ? "inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-blue-600 shadow-sm"
                  : "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-gray-600 hover:text-gray-900"
              }
              type="button"
              onClick={() => setViewMode("grid")}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              Thẻ
            </button>
            <button
              className={
                viewMode === "list"
                  ? "inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-blue-600 shadow-sm"
                  : "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-gray-600 hover:text-gray-900"
              }
              type="button"
              onClick={() => setViewMode("list")}
            >
              <List className="h-3.5 w-3.5" />
              Danh sách
            </button>
          </div>

          {visibleTables.length > 0 && (
            <button
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#9E1B16] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#861612] disabled:opacity-50"
              disabled={downloadingAll}
              type="button"
              onClick={async () => {
                setDownloadingAll(true);
                setError(null);
                try {
                  await downloadAllTableQrsZip(visibleTables);
                } catch (downloadError) {
                  setError(downloadError instanceof Error ? downloadError.message : "Không thể tải tất cả QR.");
                } finally {
                  setDownloadingAll(false);
                }
              }}
            >
              <Download className="h-3.5 w-3.5" />
              {downloadingAll ? "Đang tạo file ZIP..." : `Tải tất cả QR (${visibleTables.length})`}
            </button>
          )}
        </div>
      </div>

      {/* Tables Grid or List */}
      <div className={viewMode === "grid" ? "grid gap-4 md:grid-cols-2" : "space-y-2.5"}>
        {visibleTables.map((table) => {
          const tableOrders = activeOrdersByTable.get(table.id) ?? [];
          const hasOrders = tableOrders.length > 0;
          const activeItems = tableOrders.flatMap((order) =>
            order.items
              .filter((item) => item.status !== "cancelled")
              .map((item) => ({
                item,
                currency: productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency,
              })),
          );
          const itemCount = activeItems.reduce((sum, entry) => sum + entry.item.quantity, 0);
          const billTotal = formatCurrencyTotals(
            activeItems.map((entry) => ({ amount: entry.item.totalPrice, currency: entry.currency })),
            defaultCurrency,
          );
          const effectiveStatus: Table["status"] = hasOrders && table.status === "available" ? "occupied" : table.status;
          const theme = tableCardTheme(effectiveStatus);

          const handleDownloadOne = async () => {
            setDownloadingId(table.id);
            setError(null);
            try {
              await downloadTableQr(table);
            } catch (downloadError) {
              setError(downloadError instanceof Error ? downloadError.message : "Không thể tải mã QR.");
            } finally {
              setDownloadingId(null);
            }
          };

          if (viewMode === "list") {
            return (
              <article
                className={`flex flex-col justify-between gap-3 rounded-2xl border bg-white p-3.5 shadow-sm transition lg:flex-row lg:items-center ${
                  hasOrders ? "cursor-pointer border-orange-200 hover:border-orange-400 hover:shadow-md" : "border-gray-100"
                } ${!table.isActive ? "opacity-75" : ""}`}
                key={table.id}
                onClick={() => {
                  if (hasOrders) setSelectedTableId(table.id);
                }}
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <div className="shrink-0 rounded-xl border border-gray-100 bg-gray-50 p-1">
                    <TableQr id={`table-qr-${table.id}`} size={56} token={table.qrToken} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-bold text-gray-900">Bàn {table.tableNumber}</h2>
                      <span className="truncate text-xs text-gray-500">{table.tableName}</span>
                      <span className={theme.badge}>
                        <span className={`h-1.5 w-1.5 rounded-full ${theme.dot}`} />
                        {tableStatusLabel[effectiveStatus]}
                      </span>
                      {!table.isActive && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-0.5 text-[11px] text-gray-500">
                          <Lock className="h-3 w-3" /> Khóa
                        </span>
                      )}
                    </div>
                    {hasOrders && (
                      <div className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-orange-50 px-2 py-0.5 text-xs text-orange-800">
                        <Receipt className="h-3.5 w-3.5 text-orange-600" />
                        <span>
                          {itemCount} món · <strong>{billTotal}</strong>
                        </span>
                        <span className="font-semibold text-orange-600 underline">Xem bill</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
                  <select
                    aria-label={`Trạng thái bàn ${table.tableNumber}`}
                    className="rounded-lg border border-gray-200 bg-gray-50 px-2 py-1.5 text-xs font-medium text-gray-800 outline-none focus:border-orange-400"
                    value={effectiveStatus}
                    onChange={(event) => void changeTableStatus(table, event.target.value as Table["status"])}
                  >
                    <option value="available">Trống</option>
                    <option value="occupied">Có khách</option>
                    <option value="waiting_payment">Chờ thanh toán</option>
                  </select>
                  {table.isActive && (
                    <Link
                      className="inline-flex items-center gap-1 rounded-lg bg-orange-500 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-orange-600"
                      href={`/customer?tableId=${table.id}`}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Lên đơn
                    </Link>
                  )}
                  <button
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100 disabled:opacity-50"
                    disabled={downloadingId === table.id}
                    type="button"
                    onClick={() => void handleDownloadOne()}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {downloadingId === table.id ? "Đang tải..." : "Tải QR"}
                  </button>
                  <button
                    className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-200"
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(`${window.location.origin}/customer?t=${table.qrToken}`);
                      setCopied(table.id);
                      setTimeout(() => setCopied((prev) => (prev === table.id ? null : prev)), 2000);
                    }}
                  >
                    {copied === table.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied === table.id ? "Đã chép" : "Link"}
                  </button>
                  {isAdmin && (
                    <>
                      <button
                        className="rounded-lg bg-gray-100 p-1.5 text-gray-700 transition hover:bg-gray-200"
                        title="Đổi QR mới"
                        type="button"
                        onClick={async () => {
                          try {
                            ensureFirebase();
                            const nextToken = crypto.randomUUID();
                            await updateDoc(doc(db, "tables", table.id), { qrToken: nextToken });
                            await syncTableQr({ ...table, qrToken: nextToken });
                            await removeTableQr(table.qrToken);
                          } catch (updateError) {
                            setError(firebaseMessage(updateError));
                          }
                        }}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        className="rounded-lg bg-gray-100 p-1.5 text-gray-700 transition hover:bg-gray-200"
                        title={table.isActive ? "Khóa bàn" : "Mở bàn"}
                        type="button"
                        onClick={async () => {
                          try {
                            ensureFirebase();
                            const nextActive = !table.isActive;
                            await updateDoc(doc(db, "tables", table.id), { isActive: nextActive });
                            await syncTableQr({ ...table, isActive: nextActive });
                          } catch (updateError) {
                            setError(firebaseMessage(updateError));
                          }
                        }}
                      >
                        {table.isActive ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        className="rounded-lg bg-red-50 p-1.5 text-red-600 transition hover:bg-red-100"
                        title="Xóa bàn"
                        type="button"
                        onClick={async () => {
                          if (!window.confirm(`Xóa bàn ${table.tableNumber}? QR cũ sẽ không dùng được.`)) return;
                          try {
                            ensureFirebase();
                            await deleteDoc(doc(db, "tables", table.id));
                            await removeTableQr(table.qrToken);
                          } catch (deleteError) {
                            setError(firebaseMessage(deleteError));
                          }
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </article>
            );
          }

          return (
            <article
              className={`overflow-hidden rounded-2xl border bg-white shadow-sm transition ${
                hasOrders
                  ? "cursor-pointer border-orange-200 hover:-translate-y-0.5 hover:border-orange-400 hover:shadow-md"
                  : "border-gray-100"
              } ${!table.isActive ? "opacity-75" : ""}`}
              key={table.id}
              onClick={() => {
                if (hasOrders) setSelectedTableId(table.id);
              }}
            >
              {/* Top status strip */}
              <div className={`h-1.5 w-full ${theme.strip}`} />

              <div className="p-4">
                <div className="flex gap-4">
                  <div className="shrink-0 rounded-xl border border-gray-100 bg-gray-50/70 p-2">
                    <TableQr id={`table-qr-${table.id}`} token={table.qrToken} />
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h2 className="text-base font-bold text-gray-900">Bàn {table.tableNumber}</h2>
                          <p className="truncate text-xs text-gray-500">{table.tableName}</p>
                        </div>
                        <span className={theme.badge}>
                          <span className={`h-1.5 w-1.5 rounded-full ${theme.dot}`} />
                          {tableStatusLabel[effectiveStatus]}
                        </span>
                      </div>

                      {!table.isActive && (
                        <span className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-0.5 text-[11px] text-gray-500">
                          <Lock className="h-3 w-3" /> Đang khóa QR
                        </span>
                      )}

                      {hasOrders && (
                        <div className="mt-2.5 flex items-center justify-between rounded-xl border border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 px-3 py-2 text-xs text-orange-900">
                          <span className="inline-flex items-center gap-1.5">
                            <Receipt className="h-3.5 w-3.5 text-orange-600" />
                            <span>
                              {itemCount} món · <strong className="text-orange-700">{billTotal}</strong>
                            </span>
                          </span>
                          <span className="font-semibold text-orange-600">Xem bill →</span>
                        </div>
                      )}
                    </div>

                    {/* Action buttons */}
                    <div className="mt-3 flex flex-wrap gap-1.5" onClick={(event) => event.stopPropagation()}>
                      {table.isActive && (
                        <Link
                          className="inline-flex items-center gap-1 rounded-lg bg-orange-500 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-orange-600"
                          href={`/customer?tableId=${table.id}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Lên đơn
                        </Link>
                      )}
                      <button
                        className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100 disabled:opacity-50"
                        disabled={downloadingId === table.id}
                        type="button"
                        onClick={() => void handleDownloadOne()}
                      >
                        <Download className="h-3.5 w-3.5" />
                        {downloadingId === table.id ? "Đang tải..." : "Tải QR"}
                      </button>
                      <button
                        className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-200"
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(`${window.location.origin}/customer?t=${table.qrToken}`);
                          setCopied(table.id);
                          setTimeout(() => setCopied((prev) => (prev === table.id ? null : prev)), 2000);
                        }}
                      >
                        {copied === table.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        {copied === table.id ? "Đã chép" : "Link QR"}
                      </button>
                      {isAdmin && (
                        <>
                          <button
                            className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-200"
                            type="button"
                            onClick={async () => {
                              try {
                                ensureFirebase();
                                const nextToken = crypto.randomUUID();
                                await updateDoc(doc(db, "tables", table.id), { qrToken: nextToken });
                                await syncTableQr({ ...table, qrToken: nextToken });
                                await removeTableQr(table.qrToken);
                              } catch (updateError) {
                                setError(firebaseMessage(updateError));
                              }
                            }}
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Đổi QR
                          </button>
                          <button
                            className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-200"
                            type="button"
                            onClick={async () => {
                              try {
                                ensureFirebase();
                                const nextActive = !table.isActive;
                                await updateDoc(doc(db, "tables", table.id), { isActive: nextActive });
                                await syncTableQr({ ...table, isActive: nextActive });
                              } catch (updateError) {
                                setError(firebaseMessage(updateError));
                              }
                            }}
                          >
                            {table.isActive ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                            {table.isActive ? "Khóa" : "Mở"}
                          </button>
                          <button
                            className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-600 transition hover:bg-red-100"
                            type="button"
                            onClick={async () => {
                              if (!window.confirm(`Xóa bàn ${table.tableNumber}? QR cũ sẽ không dùng được.`)) return;
                              try {
                                ensureFirebase();
                                await deleteDoc(doc(db, "tables", table.id));
                                await removeTableQr(table.qrToken);
                              } catch (deleteError) {
                                setError(firebaseMessage(deleteError));
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Xóa
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Footer status selector */}
                <div
                  className="mt-3 flex items-center justify-between gap-3 border-t border-gray-100 pt-3"
                  onClick={(event) => event.stopPropagation()}
                >
                  <span className="text-xs font-medium text-gray-500">Trạng thái bàn</span>
                  <select
                    aria-label={`Trạng thái bàn ${table.tableNumber}`}
                    className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs font-medium text-gray-800 outline-none focus:border-orange-400"
                    value={effectiveStatus}
                    onChange={(event) => void changeTableStatus(table, event.target.value as Table["status"])}
                  >
                    <option value="available">Trống</option>
                    <option value="occupied">Có khách</option>
                    <option value="waiting_payment">Chờ thanh toán</option>
                  </select>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {visibleTables.length === 0 && (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white py-12 text-center text-sm text-gray-500">
          Không có bàn nào ở trạng thái này.
        </div>
      )}

      {selectedTable && selectedOrders.length > 0 && (
        <TableBillModal
          busy={payingTableId === selectedTable.id}
          cashierName={profile?.displayName}
          defaultCurrency={defaultCurrency}
          orders={selectedOrders}
          productCurrencyMap={productCurrencyMap}
          productNameJaMap={productNameJaMap}
          table={selectedTable}
          onClose={() => setSelectedTableId(null)}
          onPay={(checkout) => {
            if (checkout.printReceipt) {
              const receiptLines = selectedOrders.flatMap((order) =>
                order.items
                  .filter((item) => item.status !== "cancelled")
                  .map((item) => ({
                    name: item.productName,
                    nameJa: item.productNameJa ?? productNameJaMap.get(item.productId),
                    quantity: item.quantity,
                    unitPrice: item.unitPrice,
                    totalPrice: item.totalPrice,
                    currency: productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency,
                    note: item.note,
                  })),
              );
              const notes = selectedOrders.map((order) => order.note?.trim()).filter(Boolean);
              printK80Receipt({
                tableNumber: selectedTable.tableNumber,
                tableName: selectedTable.tableName,
                orderCodes: selectedOrders.map((o) => o.orderCode),
                lines: receiptLines,
                generalNote: notes.join(" · ") || undefined,
                paid: true,
                cashierName: profile?.displayName,
                defaultCurrency,
                discount: checkout.discount,
                paymentMethod: checkout.paymentMethod,
                cashReceived: checkout.cashReceived,
                changeAmount: checkout.changeAmount,
              });
            }
            void payTableBill(selectedTable, selectedOrders, checkout);
          }}
        />
      )}
    </div>
  );
}

function tableCardTheme(status: Table["status"]) {
  if (status === "occupied") {
    return {
      strip: "bg-orange-500",
      dot: "bg-orange-500",
      badge: "inline-flex items-center gap-1.5 rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-semibold text-orange-700",
    };
  }
  if (status === "waiting_payment") {
    return {
      strip: "bg-amber-400",
      dot: "bg-amber-500",
      badge: "inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800",
    };
  }
  return {
    strip: "bg-emerald-400",
    dot: "bg-emerald-500",
    badge: "inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700",
  };
}

function TableBillModal({
  table,
  orders,
  productCurrencyMap,
  productNameJaMap,
  defaultCurrency,
  cashierName,
  busy,
  onClose,
  onPay,
}: {
  table: Table;
  orders: Order[];
  productCurrencyMap: Map<string, Currency>;
  productNameJaMap: Map<string, string>;
  defaultCurrency: Currency;
  cashierName?: string;
  busy: boolean;
  onClose: () => void;
  onPay: (checkout: CheckoutResult) => void;
}) {
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [discountMode, setDiscountMode] = useState<"percent" | "amount">("percent");
  const [discountInput, setDiscountInput] = useState("");
  const lines = orders.flatMap((order) =>
    order.items
      .filter((item) => item.status !== "cancelled")
      .map((item, index) => ({
        key: `${order.id}-${item.productId}-${index}`,
        orderCode: order.orderCode,
        item,
        nameJa: item.productNameJa ?? productNameJaMap.get(item.productId),
        currency: productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency,
      })),
  );
  const totalQty = lines.reduce((sum, line) => sum + line.item.quantity, 0);
  const rawSubtotal = lines.reduce((sum, line) => sum + line.item.totalPrice, 0);
  const primaryCurrency = lines[0]?.currency ?? defaultCurrency;
  const discountRaw = Number(discountInput.replace(/[^\d.]/g, "")) || 0;
  const discountPct = discountMode === "percent" ? Math.min(100, Math.max(0, discountRaw)) : 0;
  const discountAmount =
    discountRaw > 0
      ? discountMode === "percent"
        ? primaryCurrency === "USD"
          ? Math.round(rawSubtotal * discountPct) / 100
          : Math.round((rawSubtotal * discountPct) / 100)
        : Math.min(rawSubtotal, discountRaw)
      : 0;
  const finalAfterDiscount = Math.max(0, rawSubtotal - discountAmount);
  const grandTotal = formatCurrencyTotals(
    lines.map((line) => ({ amount: line.item.totalPrice, currency: line.currency })),
    defaultCurrency,
  );
  const notes = orders.map((order) => order.note?.trim()).filter(Boolean);

  const printTempBill = (appliedDiscount: number) =>
    printK80Receipt({
      tableNumber: table.tableNumber,
      tableName: table.tableName,
      orderCodes: orders.map((order) => order.orderCode),
      lines: lines.map((line) => ({
        name: line.item.productName,
        nameJa: line.nameJa,
        quantity: line.item.quantity,
        unitPrice: line.item.unitPrice,
        totalPrice: line.item.totalPrice,
        currency: line.currency,
        note: line.item.note,
      })),
      generalNote: notes.join(" · ") || undefined,
      paid: false,
      cashierName,
      defaultCurrency,
      discount: appliedDiscount,
    });

  if (checkoutOpen) {
    return (
      <CheckoutModal
        busy={busy}
        currency={primaryCurrency}
        dishCount={totalQty}
        initialDiscountMode={discountMode}
        initialDiscountValue={discountInput}
        subtotal={rawSubtotal}
        title={`Bàn ${table.tableNumber}`}
        onClose={() => setCheckoutOpen(false)}
        onConfirm={(result) => onPay(result)}
        onPrintTemp={(modalDiscount) => printTempBill(modalDiscount)}
      />
    );
  }

  return (
    <div
      aria-labelledby="table-bill-title"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <Receipt className="h-5 w-5 text-orange-600" />
              <h3 className="text-lg font-bold text-gray-900" id="table-bill-title">
                Bill Bàn {table.tableNumber}
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-gray-600">
              {table.tableName} · {orders.map((order) => `${order.orderCode} (${orderStatusLabel[order.status]})`).join(", ")}
            </p>
          </div>
          <button
            aria-label="Đóng"
            className="rounded-lg p-1.5 text-gray-500 transition hover:bg-white/80"
            type="button"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5">
          <div className="divide-y divide-dashed divide-gray-200">
            {lines.map(({ key, item, nameJa, currency }) => (
              <div className="flex items-start justify-between gap-3 py-2.5 text-sm" key={key}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 font-medium text-gray-900">
                    <span className="rounded bg-orange-100 px-1.5 py-0.5 text-xs font-bold text-orange-700">
                      {item.quantity}×
                    </span>
                    <span>{item.productName}</span>
                    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-normal text-gray-500">
                      {itemStatusLabel[item.status]}
                    </span>
                  </div>
                  {nameJa && <div className="mt-0.5 text-sm font-medium text-amber-800/90">{nameJa}</div>}
                  <div className="mt-0.5 text-xs text-gray-500">Đơn giá: {formatMoney(item.unitPrice, currency)}</div>
                  {item.note && <div className="mt-0.5 text-xs text-amber-700">Ghi chú: {item.note}</div>}
                </div>
                <div className="whitespace-nowrap font-semibold text-gray-900">
                  {formatMoney(item.totalPrice, currency)}
                </div>
              </div>
            ))}
          </div>

          {notes.length > 0 && (
            <div className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Ghi chú chung: {notes.join(" · ")}
            </div>
          )}

          <div className="mt-4 space-y-3 rounded-xl bg-gray-50 px-4 py-3">
            {/* Quick % or Amount Discount for Temp Bill & Checkout */}
            <div className="space-y-1.5 border-b border-gray-200/70 pb-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-gray-600">Giảm giá</span>
                  <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 text-[11px] font-bold">
                    <button
                      className={
                        discountMode === "percent"
                          ? "rounded-md bg-orange-600 px-2 py-0.5 text-white"
                          : "rounded-md px-2 py-0.5 text-gray-500 hover:text-gray-800"
                      }
                      type="button"
                      onClick={() => {
                        setDiscountMode("percent");
                        setDiscountInput("");
                      }}
                    >
                      %
                    </button>
                    <button
                      className={
                        discountMode === "amount"
                          ? "rounded-md bg-orange-600 px-2 py-0.5 text-white"
                          : "rounded-md px-2 py-0.5 text-gray-500 hover:text-gray-800"
                      }
                      type="button"
                      onClick={() => {
                        setDiscountMode("amount");
                        setDiscountInput("");
                      }}
                    >
                      {primaryCurrency}
                    </button>
                  </div>
                </div>
                <div className="relative w-24">
                  <input
                    className="w-full rounded-lg border border-gray-200 bg-white py-1 pr-6 pl-2 text-right text-xs font-bold text-gray-900 outline-none focus:border-orange-500"
                    inputMode="numeric"
                    placeholder="0"
                    value={discountInput}
                    onChange={(event) => setDiscountInput(event.target.value)}
                  />
                  <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px] font-bold text-gray-400">
                    {discountMode === "percent"
                      ? "%"
                      : primaryCurrency === "JPY"
                        ? "¥"
                        : primaryCurrency === "USD"
                          ? "$"
                          : "đ"}
                  </span>
                </div>
              </div>
              {discountMode === "percent" && (
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="flex flex-wrap gap-1">
                    {[0, 5, 10, 15, 20].map((pct) => (
                      <button
                        className={
                          discountPct === pct && (pct > 0 || !discountInput)
                            ? "rounded-lg bg-orange-600 px-2 py-0.5 text-[11px] font-bold text-white"
                            : "rounded-lg border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-gray-600 hover:bg-gray-100"
                        }
                        key={pct}
                        type="button"
                        onClick={() => setDiscountInput(pct === 0 ? "" : String(pct))}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                  {discountAmount > 0 && (
                    <span className="text-xs font-semibold text-amber-700">
                      -{formatMoney(discountAmount, primaryCurrency)}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between">
              <div className="text-xs text-gray-500">
                {discountAmount > 0 ? `Sau giảm giá (${totalQty} món)` : `Tổng cộng (${totalQty} món)`}
              </div>
              <div className="text-xl font-bold text-orange-600">
                {discountAmount > 0 ? formatMoney(finalAfterDiscount, primaryCurrency) : grandTotal}
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 ring-1 ring-gray-200 hover:bg-gray-100"
                type="button"
                onClick={() => printTempBill(discountAmount)}
              >
                <Printer className="h-4 w-4" />
                In tạm tính K80
              </button>
              <button
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                disabled={busy}
                type="button"
                onClick={() => setCheckoutOpen(true)}
              >
                <Printer className="h-4 w-4" />
                {busy ? "Đang xử lý..." : "Thanh toán & In bill"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

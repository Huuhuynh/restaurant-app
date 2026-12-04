"use client";

import { useEffect, useMemo, useState } from "react";
import {
  addDoc,
  collection,
  deleteField,
  doc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import {
  Bell,
  CheckCircle2,
  ClipboardList,
  LayoutGrid,
  Minus,
  Plus,
  Printer,
  Receipt,
  Search,
  Send,
  ShoppingBag,
  Trash2,
  Utensils,
  UtensilsCrossed,
} from "lucide-react";
import { CheckoutModal, type CheckoutResult } from "@/components/admin/checkout-modal";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import {
  bySortName,
  createdSeconds,
  dominantCurrency,
  formatCurrencyTotals,
  formatMoney,
  orderMatchesTable,
} from "@/lib/format";
import { itemStatusLabel } from "@/lib/labels";
import { createOrderCode, deriveOrderStatus, saveOrderState } from "@/lib/orders";
import { printK80Receipt } from "@/lib/print-receipt";
import { useSession } from "@/lib/session";
import type { Category, Currency, Order, OrderItem, Product, Table } from "@/types";

type LeftMode = "tables" | "menu";
type TableUsageFilter = "all" | "occupied" | "available";

interface DraftItem {
  product: Product;
  quantity: number;
  note: string;
}

const TAKEAWAY_ID = "__takeaway__";
const TAKEAWAY_NUMBER = "Mang về";
const EMPTY_DRAFT: DraftItem[] = [];

function elapsedMinutes(orders: Order[], nowMs: number): number | null {
  if (orders.length === 0 || nowMs <= 0) return null;
  let earliestSec = Infinity;
  for (const order of orders) {
    const sec = createdSeconds(order.createdAt ?? order.updatedAt);
    if (sec > 0 && sec < earliestSec) earliestSec = sec;
  }
  if (!Number.isFinite(earliestSec)) return null;
  return Math.max(1, Math.floor((nowMs - earliestSec * 1000) / 60000));
}

function formatDuration(mins: number | null) {
  if (mins == null) return "";
  if (mins < 60) return `${mins}p`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}g${m}p` : `${h}g`;
}

export function PosPanel() {
  const profile = useSession((state) => state.profile);
  const [tables, setTables] = useState<Table[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  const [leftMode, setLeftMode] = useState<LeftMode>("tables");
  const [tableFilter, setTableFilter] = useState<TableUsageFilter>("all");
  const [selectedId, setSelectedId] = useState<string>(TAKEAWAY_ID);

  const [menuSearch, setMenuSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");

  // Draft carts & pending discount (% or fixed amount) keyed by tableId (or TAKEAWAY_ID)
  const [draftsByTarget, setDraftsByTarget] = useState<Record<string, DraftItem[]>>({});
  const [noteByTarget, setNoteByTarget] = useState<Record<string, string>>({});
  const [discountByTarget, setDiscountByTarget] = useState<
    Record<string, { mode: "percent" | "amount"; value: string }>
  >({});

  const [submitting, setSubmitting] = useState(false);
  const [paying, setPaying] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [cancellingKey, setCancellingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    const init = setTimeout(tick, 0);
    const interval = setInterval(tick, 30000);
    return () => {
      clearTimeout(init);
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubTables = onSnapshot(
      collection(db, "tables"),
      (snap) => {
        const list = snap.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Table)
          .filter((t) => t.isActive)
          .sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, "vi", { numeric: true }));
        setTables(list);
      },
      (err) => setError(firebaseMessage(err)),
    );
    const unsubOrders = onSnapshot(
      collection(db, "orders"),
      (snap) => {
        const list = snap.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order)
          .sort((a, b) => createdSeconds(a.createdAt) - createdSeconds(b.createdAt));
        setOrders(list);
      },
      (err) => setError(firebaseMessage(err)),
    );
    const unsubProducts = onSnapshot(collection(db, "products"), (snap) => {
      const list = snap.docs
        .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product)
        .filter((p) => p.isActive && p.isAvailable)
        .sort(bySortName);
      setProducts(list);
    });
    const unsubCategories = onSnapshot(collection(db, "categories"), (snap) => {
      const list = snap.docs
        .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Category)
        .filter((c) => c.isActive)
        .sort(bySortName);
      setCategories(list);
    });
    return () => {
      unsubTables();
      unsubOrders();
      unsubProducts();
      unsubCategories();
    };
  }, []);

  const defaultCurrency = useMemo(() => dominantCurrency(products), [products]);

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

  const activeOrders = useMemo(
    () => orders.filter((order) => order.status !== "cancelled" && order.paymentStatus !== "paid"),
    [orders],
  );

  const activeOrdersByTarget = useMemo(() => {
    const map = new Map<string, Order[]>();
    const takeaway = activeOrders.filter(
      (order) =>
        order.tableId === TAKEAWAY_ID ||
        order.tableNumber.trim().toLowerCase() === TAKEAWAY_NUMBER.toLowerCase(),
    );
    if (takeaway.length > 0) map.set(TAKEAWAY_ID, takeaway);

    for (const table of tables) {
      const matched = activeOrders.filter((order) => orderMatchesTable(order, table));
      if (matched.length > 0) map.set(table.id, matched);
    }
    return map;
  }, [activeOrders, tables]);

  const tableStats = useMemo(() => {
    let occupied = 0;
    let available = 0;
    let pendingQrCount = 0;
    for (const table of tables) {
      const tableOrders = activeOrdersByTarget.get(table.id) ?? [];
      const inUse = tableOrders.length > 0 || table.status !== "available";
      if (inUse) occupied += 1;
      else available += 1;
      if (tableOrders.some((o) => o.status === "pending")) pendingQrCount += 1;
    }
    return { total: tables.length, occupied, available, pendingQrCount };
  }, [activeOrdersByTarget, tables]);

  const visibleTables = useMemo(() => {
    if (tableFilter === "all") return tables;
    return tables.filter((table) => {
      const inUse = (activeOrdersByTarget.get(table.id)?.length ?? 0) > 0 || table.status !== "available";
      return tableFilter === "occupied" ? inUse : !inUse;
    });
  }, [activeOrdersByTarget, tableFilter, tables]);

  const selectedTable = tables.find((t) => t.id === selectedId) ?? null;
  const isTakeaway = selectedId === TAKEAWAY_ID || !selectedTable;
  const activeTargetId = isTakeaway ? TAKEAWAY_ID : selectedTable.id;
  const targetLabel = isTakeaway
    ? "Mang về"
    : selectedTable.tableName &&
        selectedTable.tableName.toLowerCase() !== `bàn ${selectedTable.tableNumber}`.toLowerCase()
      ? `Bàn ${selectedTable.tableNumber} (${selectedTable.tableName})`
      : `Bàn ${selectedTable.tableNumber}`;

  const currentOrders = activeOrdersByTarget.get(activeTargetId) ?? [];
  const currentDraft = draftsByTarget[activeTargetId] ?? EMPTY_DRAFT;
  const currentNote = noteByTarget[activeTargetId] ?? "";
  const currentDiscountEntry = discountByTarget[activeTargetId] ?? { mode: "percent" as const, value: "" };

  const filteredProducts = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    return products.filter((product) => {
      if (selectedCategory !== "all" && product.categoryId !== selectedCategory) return false;
      if (!q) return true;
      return (
        product.name.toLowerCase().includes(q) ||
        (product.nameJa ?? "").toLowerCase().includes(q) ||
        (product.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [menuSearch, products, selectedCategory]);

  const draftQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of currentDraft) {
      map.set(item.product.id, item.quantity);
    }
    return map;
  }, [currentDraft]);

  const summarizeOrders = (list: Order[]) => {
    const entries: { amount: number; currency: Currency }[] = [];
    let dishCount = 0;
    let rawTotal = 0;
    for (const order of list) {
      for (const item of order.items) {
        if (item.status === "cancelled") continue;
        const lineAmount = Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity;
        dishCount += item.quantity;
        rawTotal += lineAmount;
        entries.push({
          amount: lineAmount,
          currency: productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency,
        });
      }
    }
    return {
      dishCount,
      orderCount: list.length,
      rawTotal,
      currency: entries[0]?.currency ?? defaultCurrency,
      totalLabel: formatCurrencyTotals(entries, defaultCurrency),
    };
  };

  const currentOrdersSummary = summarizeOrders(currentOrders);
  const currentDiscountRaw = Number(currentDiscountEntry.value.replace(/[^\d.]/g, "")) || 0;
  const currentDiscountPct =
    currentDiscountEntry.mode === "percent" ? Math.min(100, Math.max(0, currentDiscountRaw)) : 0;
  const currentDiscountAmount =
    currentDiscountRaw > 0
      ? currentDiscountEntry.mode === "percent"
        ? currentOrdersSummary.currency === "USD"
          ? Math.round(currentOrdersSummary.rawTotal * currentDiscountPct) / 100
          : Math.round((currentOrdersSummary.rawTotal * currentDiscountPct) / 100)
        : Math.min(currentOrdersSummary.rawTotal, currentDiscountRaw)
      : 0;
  const currentFinalTotal = Math.max(0, currentOrdersSummary.rawTotal - currentDiscountAmount);

  const draftSummary = useMemo(() => {
    const entries = currentDraft.map((item) => ({
      amount: item.product.price * item.quantity,
      currency: item.product.currency ?? defaultCurrency,
    }));
    const count = currentDraft.reduce((sum, item) => sum + item.quantity, 0);
    return { count, totalLabel: formatCurrencyTotals(entries, defaultCurrency) };
  }, [currentDraft, defaultCurrency]);

  const addDraftDish = (product: Product) => {
    setDraftsByTarget((prev) => {
      const list = prev[activeTargetId] ?? [];
      const existing = list.find((item) => item.product.id === product.id);
      const next = existing
        ? list.map((item) =>
            item.product.id === product.id ? { ...item, quantity: item.quantity + 1 } : item,
          )
        : [...list, { product, quantity: 1, note: "" }];
      return { ...prev, [activeTargetId]: next };
    });
  };

  const updateDraftQty = (productId: string, delta: number) => {
    setDraftsByTarget((prev) => {
      const list = prev[activeTargetId] ?? [];
      const next = list
        .map((item) =>
          item.product.id === productId ? { ...item, quantity: item.quantity + delta } : item,
        )
        .filter((item) => item.quantity > 0);
      return { ...prev, [activeTargetId]: next };
    });
  };

  const updateDraftNote = (productId: string, note: string) => {
    setDraftsByTarget((prev) => {
      const list = prev[activeTargetId] ?? [];
      const next = list.map((item) => (item.product.id === productId ? { ...item, note } : item));
      return { ...prev, [activeTargetId]: next };
    });
  };

  const clearDraft = () => {
    setDraftsByTarget((prev) => ({ ...prev, [activeTargetId]: [] }));
    setNoteByTarget((prev) => ({ ...prev, [activeTargetId]: "" }));
  };

  const cancelPendingDish = async (order: Order, itemIndex: number) => {
    const targetItem = order.items[itemIndex];
    if (!targetItem || targetItem.status !== "pending") return;
    if (!window.confirm(`Hủy món "${targetItem.productName}" (${targetItem.quantity}×) khỏi ${targetLabel}?`)) {
      return;
    }
    const key = `${order.id}:${itemIndex}`;
    setCancellingKey(key);
    setError(null);
    try {
      ensureFirebase();
      const nextItems = order.items.map((item, idx) =>
        idx === itemIndex ? { ...item, status: "cancelled" as const } : item,
      );
      const nextStatus = deriveOrderStatus(nextItems, order.status);
      await saveOrderState(order.id, nextStatus, nextItems);
      setFeedback(`Đã hủy món "${targetItem.productName}" — bill và bếp đã được cập nhật.`);
    } catch (cancelError) {
      setError(firebaseMessage(cancelError));
    } finally {
      setCancellingKey(null);
    }
  };

  const sendDraftToKitchen = async () => {
    if (currentDraft.length === 0) return;
    setSubmitting(true);
    setFeedback(null);
    setError(null);
    try {
      ensureFirebase();
      const items: OrderItem[] = currentDraft.map((entry) => ({
        productId: entry.product.id,
        productName: entry.product.name,
        ...(entry.product.nameJa ? { productNameJa: entry.product.nameJa } : {}),
        quantity: entry.quantity,
        unitPrice: entry.product.price,
        totalPrice: entry.product.price * entry.quantity,
        currency: entry.product.currency ?? defaultCurrency,
        ...(entry.note.trim() ? { note: entry.note.trim() } : {}),
        status: "pending",
      }));

      const subtotal = items.reduce((sum, item) => sum + item.totalPrice, 0);
      const orderCurrency = items[0]?.currency ?? defaultCurrency;
      const orderCode = createOrderCode();

      const created = await addDoc(collection(db, "orders"), {
        orderCode,
        tableId: isTakeaway ? TAKEAWAY_ID : selectedTable.id,
        tableNumber: isTakeaway ? TAKEAWAY_NUMBER : selectedTable.tableNumber,
        ...(!isTakeaway && selectedTable.qrToken ? { tableToken: selectedTable.qrToken } : {}),
        status: "pending",
        items,
        subtotal,
        totalAmount: subtotal,
        currency: orderCurrency,
        paymentStatus: "unpaid",
        ...(currentNote.trim() ? { note: currentNote.trim() } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (!isTakeaway && selectedTable) {
        try {
          await updateDoc(doc(db, "tables", selectedTable.id), {
            status: "occupied",
            currentOrderId: created.id,
          });
        } catch {
          // Ignore if cashier doesn't have table write permission.
        }
      }

      clearDraft();
      setFeedback(`Đã gửi đơn ${orderCode} (${items.reduce((s, i) => s + i.quantity, 0)} món) cho ${targetLabel} xuống bếp.`);
    } catch (submitError) {
      setError(firebaseMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  };

  const buildReceiptLines = (list: Order[]) =>
    list.flatMap((order) =>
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

  const printCurrentBill = (paid: boolean, checkout?: CheckoutResult, tempDiscount?: number) => {
    if (currentOrders.length === 0) return;
    const appliedDiscount = checkout ? checkout.discount : (tempDiscount ?? currentDiscountAmount);
    printK80Receipt({
      tableNumber: isTakeaway ? TAKEAWAY_NUMBER : selectedTable.tableNumber,
      tableName: !isTakeaway ? selectedTable?.tableName : undefined,
      orderCodes: currentOrders.map((o) => o.orderCode),
      lines: buildReceiptLines(currentOrders),
      generalNote: currentOrders
        .map((o) => o.note)
        .filter(Boolean)
        .join(" · "),
      paid,
      cashierName: profile?.displayName,
      defaultCurrency,
      discount: appliedDiscount,
      ...(checkout
        ? {
            paymentMethod: checkout.paymentMethod,
            cashReceived: checkout.cashReceived,
            changeAmount: checkout.changeAmount,
          }
        : {}),
    });
  };

  const confirmCheckout = async (checkout: CheckoutResult) => {
    if (currentOrders.length === 0) return;
    if (checkout.printReceipt) printCurrentBill(true, checkout);
    setPaying(true);
    setFeedback(null);
    setError(null);
    try {
      ensureFirebase();
      let remainingDiscount = checkout.discount;
      await Promise.all(
        currentOrders.map((order, idx) => {
          const servedItems = order.items.map((item) =>
            item.status === "cancelled" ? item : { ...item, status: "served" as const },
          );
          const orderSub = servedItems
            .filter((item) => item.status !== "cancelled")
            .reduce((s, item) => s + (Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity), 0);
          const appliedDiscount = Math.min(orderSub, remainingDiscount);
          remainingDiscount = Math.max(0, remainingDiscount - appliedDiscount);
          const orderPaid = Math.max(0, orderSub - appliedDiscount);

          return saveOrderState(order.id, "completed", servedItems, "paid", {
            discount: appliedDiscount,
            paidAmount: orderPaid,
            paymentMethod: checkout.paymentMethod,
            ...(idx === 0
              ? { cashReceived: checkout.cashReceived, changeAmount: checkout.changeAmount }
              : {}),
          });
        }),
      );
      if (!isTakeaway && selectedTable) {
        try {
          await updateDoc(doc(db, "tables", selectedTable.id), {
            status: "available",
            currentOrderId: deleteField(),
          });
        } catch {
          // Ignore if cashier doesn't have table write permission.
        }
      }
      setCheckoutOpen(false);
      setDiscountByTarget((prev) => ({ ...prev, [activeTargetId]: { mode: "percent", value: "" } }));
      setFeedback(
        `Đã thanh toán xong cho ${targetLabel}${
          checkout.changeAmount > 0
            ? ` · Tiền thối lại: ${formatMoney(checkout.changeAmount, currentOrdersSummary.currency)}`
            : ""
        }.`,
      );
    } catch (payError) {
      setError(firebaseMessage(payError));
    } finally {
      setPaying(false);
    }
  };

  const resetTableToEmpty = async () => {
    if (currentOrders.length === 0) return;
    const ok = window.confirm(
      `Hủy toàn bộ ${currentOrders.length} đơn chưa thanh toán của ${targetLabel} và chuyển bàn về Trống?`,
    );
    if (!ok) return;
    setPaying(true);
    setFeedback(null);
    setError(null);
    try {
      ensureFirebase();
      await Promise.all(
        currentOrders.map((order) =>
          saveOrderState(
            order.id,
            "cancelled",
            order.items.map((item) => ({ ...item, status: "cancelled" as const })),
          ),
        ),
      );
      if (!isTakeaway && selectedTable) {
        try {
          await updateDoc(doc(db, "tables", selectedTable.id), {
            status: "available",
            currentOrderId: deleteField(),
          });
        } catch {
          // Ignore if cashier doesn't have table write permission.
        }
      }
      setDiscountByTarget((prev) => ({ ...prev, [activeTargetId]: { mode: "percent", value: "" } }));
      setFeedback(`Đã hủy đơn và chuyển ${targetLabel} về Trống.`);
    } catch (resetError) {
      setError(firebaseMessage(resetError));
    } finally {
      setPaying(false);
    }
  };

  const handleSelectTableCard = (targetId: string) => {
    if (selectedId === targetId) {
      // Second click on already-selected table jumps straight to Menu picker
      setLeftMode("menu");
    } else {
      setSelectedId(targetId);
    }
  };

  const jumpToPendingQrTable = () => {
    const found = tables.find((t) =>
      (activeOrdersByTarget.get(t.id) ?? []).some((o) => o.status === "pending"),
    );
    if (found) {
      setSelectedId(found.id);
      setLeftMode("tables");
    }
  };

  const takeawayOrders = activeOrdersByTarget.get(TAKEAWAY_ID) ?? [];
  const takeawaySummary = summarizeOrders(takeawayOrders);
  const takeawayInUse = takeawayOrders.length > 0;
  const takeawaySelected = activeTargetId === TAKEAWAY_ID;

  return (
    <div className="space-y-4">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {feedback && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-medium text-emerald-800">
          <span>{feedback}</span>
          <button
            className="text-xs font-semibold text-emerald-700 hover:underline"
            type="button"
            onClick={() => setFeedback(null)}
          >
            Đóng
          </button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        {/* LEFT COLUMN: Floor Plan / Menu Switcher */}
        <section className="flex flex-col rounded-2xl border border-gray-200/80 bg-white shadow-sm">
          {/* Mode Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
            <div className="inline-flex rounded-xl bg-gray-100 p-1">
              <button
                className={
                  leftMode === "tables"
                    ? "inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs"
                    : "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-gray-600 hover:text-gray-900"
                }
                type="button"
                onClick={() => setLeftMode("tables")}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Phòng bàn
              </button>
              <button
                className={
                  leftMode === "menu"
                    ? "inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs"
                    : "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold text-gray-600 hover:text-gray-900"
                }
                type="button"
                onClick={() => setLeftMode("menu")}
              >
                <UtensilsCrossed className="h-3.5 w-3.5" />
                Thực đơn ({products.length})
              </button>
            </div>

            {tableStats.pendingQrCount > 0 && (
              <button
                className="inline-flex items-center gap-1.5 rounded-full border border-orange-300 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-700 transition hover:bg-orange-100"
                type="button"
                onClick={jumpToPendingQrTable}
              >
                <Bell className="h-3.5 w-3.5 animate-bounce text-orange-500" />
                <span>Gọi món qua QR ({tableStats.pendingQrCount})</span>
              </button>
            )}
          </div>

          {leftMode === "tables" ? (
            <div className="p-4">
              {/* Radio Filter Bar (KiotViet style) */}
              <div className="mb-4 flex flex-wrap items-center gap-4 text-xs font-medium text-gray-700">
                {(
                  [
                    { id: "all", label: `Tất cả (${tableStats.total})` },
                    { id: "occupied", label: `Sử dụng (${tableStats.occupied})` },
                    { id: "available", label: `Còn trống (${tableStats.available})` },
                  ] as const
                ).map((item) => (
                  <label className="inline-flex cursor-pointer items-center gap-1.5" key={item.id}>
                    <input
                      checked={tableFilter === item.id}
                      className="h-4 w-4 accent-blue-600"
                      name="pos-table-filter"
                      type="radio"
                      onChange={() => setTableFilter(item.id)}
                    />
                    <span className={tableFilter === item.id ? "font-semibold text-blue-700" : ""}>
                      {item.label}
                    </span>
                  </label>
                ))}
              </div>

              {/* Visual Floor Plan Grid */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {/* Mang về Tile */}
                <button
                  className={`group relative flex flex-col items-center justify-between rounded-2xl p-3 text-center transition ${
                    takeawaySelected
                      ? "bg-blue-600 text-white shadow-md ring-2 ring-blue-600 ring-offset-1"
                      : takeawayInUse
                        ? "bg-sky-100/90 text-gray-900 hover:bg-sky-200/80"
                        : "border border-gray-100 bg-white text-gray-800 hover:border-blue-200 hover:bg-gray-50"
                  }`}
                  type="button"
                  onClick={() => handleSelectTableCard(TAKEAWAY_ID)}
                >
                  <div className="flex h-20 w-full flex-col items-center justify-center">
                    <span
                      className={`flex h-12 w-12 items-center justify-center rounded-2xl ${
                        takeawaySelected
                          ? "bg-white/20 text-white"
                          : takeawayInUse
                            ? "bg-blue-600/15 text-blue-700"
                            : "bg-sky-100 text-blue-500"
                      }`}
                    >
                      <ShoppingBag className="h-6 w-6" />
                    </span>
                    {takeawayInUse && (
                      <div
                        className={`mt-1.5 text-[11px] font-bold ${
                          takeawaySelected ? "text-blue-100" : "text-blue-700"
                        }`}
                      >
                        {takeawaySummary.totalLabel} · {takeawaySummary.dishCount} món
                      </div>
                    )}
                  </div>
                  <div className="mt-2 text-xs font-bold uppercase tracking-wide">Mang về</div>
                </button>

                {/* Table Cards */}
                {visibleTables.map((table) => {
                  const tableOrders = activeOrdersByTarget.get(table.id) ?? [];
                  const inUse = tableOrders.length > 0 || table.status !== "available";
                  const selected = activeTargetId === table.id;
                  const hasPendingQr = tableOrders.some((o) => o.status === "pending");
                  const draftCount = (draftsByTarget[table.id] ?? []).reduce((s, i) => s + i.quantity, 0);
                  const stats = summarizeOrders(tableOrders);
                  const dur = formatDuration(elapsedMinutes(tableOrders, nowMs));

                  return (
                    <button
                      className={`group relative flex flex-col items-center justify-between rounded-2xl p-3 text-center transition ${
                        selected
                          ? "bg-blue-600 text-white shadow-md ring-2 ring-blue-600 ring-offset-1"
                          : inUse
                            ? "bg-sky-100/90 text-gray-900 hover:bg-sky-200/80"
                            : "border border-gray-100 bg-white text-gray-800 hover:border-blue-200 hover:bg-gray-50"
                      }`}
                      key={table.id}
                      type="button"
                      onClick={() => handleSelectTableCard(table.id)}
                    >
                      {/* Orange QR bell notification */}
                      {hasPendingQr && (
                        <span
                          className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-orange-500 text-white shadow-xs"
                          title="Có đơn mới từ QR"
                        >
                          <Bell className="h-3 w-3" />
                        </span>
                      )}

                      {/* Draft badge if staff added dishes not yet sent */}
                      {draftCount > 0 && (
                        <span
                          className="absolute top-1.5 left-1.5 rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-gray-900 shadow-xs"
                          title="Món mới chưa gửi bếp"
                        >
                          +{draftCount}
                        </span>
                      )}

                      {/* Table-with-chairs graphic */}
                      <div className="relative mt-1 flex h-20 w-full items-center justify-center">
                        {/* Top 2 chairs */}
                        <span
                          className={`absolute top-0.5 left-[28%] h-1.5 w-6 rounded-full ${
                            selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                          }`}
                        />
                        <span
                          className={`absolute top-0.5 right-[28%] h-1.5 w-6 rounded-full ${
                            selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                          }`}
                        />
                        {/* Bottom 2 chairs */}
                        <span
                          className={`absolute bottom-0.5 left-[28%] h-1.5 w-6 rounded-full ${
                            selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                          }`}
                        />
                        <span
                          className={`absolute right-[28%] bottom-0.5 h-1.5 w-6 rounded-full ${
                            selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                          }`}
                        />
                        {/* Left & Right chairs */}
                        <span
                          className={`absolute top-1/2 left-1 h-7 w-1.5 -translate-y-1/2 rounded-full ${
                            selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                          }`}
                        />
                        <span
                          className={`absolute top-1/2 right-1 h-7 w-1.5 -translate-y-1/2 rounded-full ${
                            selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                          }`}
                        />

                        {/* Table top surface */}
                        <div
                          className={`flex h-14 w-[82%] flex-col justify-between rounded-2xl border-2 px-2 py-1.5 ${
                            selected
                              ? "border-white bg-blue-500/40 text-white"
                              : inUse
                                ? "border-blue-500 bg-sky-50/70 text-gray-900"
                                : "border-slate-300 bg-white text-gray-400"
                          }`}
                        >
                          {inUse && tableOrders.length > 0 ? (
                            <>
                              <div className="flex items-center justify-between gap-1 text-[11px] font-bold">
                                <span className="truncate">{stats.totalLabel}</span>
                                {dur && (
                                  <span className={selected ? "text-blue-100" : "text-gray-600"}>{dur}</span>
                                )}
                              </div>
                              <div
                                className={`flex items-center gap-2 text-[10px] font-medium ${
                                  selected ? "text-blue-100" : "text-gray-600"
                                }`}
                              >
                                <span className="inline-flex items-center gap-0.5">
                                  <Utensils className="h-2.5 w-2.5" />
                                  {stats.dishCount}
                                </span>
                                <span>·</span>
                                <span className="inline-flex items-center gap-0.5">
                                  <Receipt className="h-2.5 w-2.5" />
                                  {stats.orderCount}
                                </span>
                              </div>
                            </>
                          ) : (
                            <div className="flex h-full items-center justify-center text-[10px] font-medium">
                              {inUse ? "Đang mở" : ""}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="mt-2 truncate text-xs font-bold uppercase tracking-wide">
                        {table.tableName &&
                        !table.tableName.toLowerCase().startsWith("bàn ") &&
                        table.tableName.toLowerCase() !== table.tableNumber.toLowerCase()
                          ? table.tableName
                          : `BÀN ${table.tableNumber}`}
                      </div>
                    </button>
                  );
                })}
              </div>

              <p className="mt-4 text-center text-xs text-gray-400">
                Chọn bàn để xem hóa đơn, nhấn lần 2 vào bàn (hoặc bấm tab Thực đơn) để chọn món nhanh.
              </p>
            </div>
          ) : (
            /* MENU PICKER VIEW */
            <div className="flex flex-1 flex-col p-4">
              <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    className="w-full rounded-xl border border-gray-200 bg-gray-50 py-2 pr-3 pl-9 text-sm outline-none focus:border-blue-400 focus:bg-white"
                    placeholder="Tìm tên món (Việt / Nhật)..."
                    value={menuSearch}
                    onChange={(event) => setMenuSearch(event.target.value)}
                  />
                </div>
              </div>

              {/* Category Pills */}
              <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1">
                <button
                  className={
                    selectedCategory === "all"
                      ? "shrink-0 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                      : "shrink-0 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
                  }
                  type="button"
                  onClick={() => setSelectedCategory("all")}
                >
                  Tất cả
                </button>
                {categories.map((cat) => (
                  <button
                    className={
                      selectedCategory === cat.id
                        ? "shrink-0 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white"
                        : "shrink-0 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
                    }
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>

              {/* Dishes Grid */}
              <div className="grid max-h-[540px] grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3">
                {filteredProducts.map((product) => {
                  const qty = draftQtyMap.get(product.id) ?? 0;
                  return (
                    <button
                      className={`group relative flex flex-col justify-between overflow-hidden rounded-xl border text-left transition ${
                        qty > 0
                          ? "border-blue-500 bg-blue-50/40 shadow-xs"
                          : "border-gray-200/80 bg-white hover:border-blue-300 hover:shadow-xs"
                      }`}
                      key={product.id}
                      type="button"
                      onClick={() => addDraftDish(product)}
                    >
                      {qty > 0 && (
                        <span className="absolute top-2 right-2 z-10 flex h-6 min-w-6 items-center justify-center rounded-full bg-blue-600 px-1.5 text-xs font-bold text-white shadow-sm">
                          {qty}
                        </span>
                      )}

                      {product.imageUrl ? (
                        <div className="aspect-[4/3] w-full overflow-hidden bg-gray-100">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            alt={product.name}
                            className="h-full w-full object-cover transition group-hover:scale-105"
                            referrerPolicy="no-referrer"
                            src={product.imageUrl}
                          />
                        </div>
                      ) : (
                        <div className="flex aspect-[4/3] w-full items-center justify-center bg-amber-50/70 text-amber-300">
                          <UtensilsCrossed className="h-7 w-7" />
                        </div>
                      )}

                      <div className="p-2.5">
                        <div className="line-clamp-2 text-xs font-bold text-gray-900">{product.name}</div>
                        {product.nameJa && (
                          <div className="mt-0.5 truncate text-[11px] text-amber-800/80">{product.nameJa}</div>
                        )}
                        <div className="mt-1.5 text-xs font-bold text-blue-700">
                          {formatMoney(product.price, product.currency ?? defaultCurrency)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {filteredProducts.length === 0 && (
                <div className="py-12 text-center text-sm text-gray-400">Không tìm thấy món phù hợp.</div>
              )}
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Selected Table Order & Checkout Panel */}
        <aside className="flex flex-col rounded-2xl border border-gray-200/80 bg-white shadow-sm">
          {/* Selected Table Header */}
          <div className="flex items-center justify-between gap-2 border-b border-gray-100 bg-gradient-to-r from-blue-600 to-blue-500 px-4 py-3 text-white rounded-t-2xl">
            <div className="flex items-center gap-2">
              {isTakeaway ? <ShoppingBag className="h-4 w-4" /> : <ClipboardList className="h-4 w-4" />}
              <div>
                <h2 className="text-sm font-bold leading-tight">{targetLabel}</h2>
                <p className="text-[11px] text-blue-100">
                  {currentOrders.length > 0
                    ? `${currentOrdersSummary.dishCount} món đã gọi · ${currentOrders.length} đơn`
                    : "Chưa có đơn đang mở"}
                </p>
              </div>
            </div>
            <button
              className="inline-flex items-center gap-1 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/25"
              type="button"
              onClick={() => setLeftMode(leftMode === "menu" ? "tables" : "menu")}
            >
              {leftMode === "menu" ? (
                <>
                  <LayoutGrid className="h-3.5 w-3.5" />
                  Đổi bàn
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  Chọn món
                </>
              )}
            </button>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4 max-h-[580px]">
            {/* Draft Cart (new dishes to send to kitchen) */}
            {currentDraft.length > 0 && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold text-blue-800">
                    Món mới đang chọn ({draftSummary.count} món)
                  </span>
                  <button
                    className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline"
                    type="button"
                    onClick={clearDraft}
                  >
                    <Trash2 className="h-3 w-3" />
                    Xóa chọn
                  </button>
                </div>

                <div className="divide-y divide-blue-100">
                  {currentDraft.map((entry) => {
                    const currency = entry.product.currency ?? defaultCurrency;
                    return (
                      <div className="py-2" key={entry.product.id}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold text-gray-900">{entry.product.name}</div>
                            {entry.product.nameJa && (
                              <div className="text-[11px] text-amber-800/80">{entry.product.nameJa}</div>
                            )}
                            <div className="text-[11px] text-gray-500">
                              {formatMoney(entry.product.price, currency)}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              className="flex h-6 w-6 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-100"
                              type="button"
                              onClick={() => updateDraftQty(entry.product.id, -1)}
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="w-5 text-center text-xs font-bold text-gray-900">{entry.quantity}</span>
                            <button
                              className="flex h-6 w-6 items-center justify-center rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                              type="button"
                              onClick={() => updateDraftQty(entry.product.id, 1)}
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <input
                          className="mt-1.5 w-full rounded-lg border border-blue-100 bg-white px-2.5 py-1 text-[11px] outline-none focus:border-blue-400"
                          placeholder="Ghi chú món (ít cay, không hành...)"
                          value={entry.note}
                          onChange={(event) => updateDraftNote(entry.product.id, event.target.value)}
                        />
                      </div>
                    );
                  })}
                </div>

                <input
                  className="mt-2 w-full rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-400"
                  placeholder="Ghi chú chung cho đơn..."
                  value={currentNote}
                  onChange={(event) =>
                    setNoteByTarget((prev) => ({ ...prev, [activeTargetId]: event.target.value }))
                  }
                />

                <button
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50"
                  disabled={submitting}
                  type="button"
                  onClick={() => void sendDraftToKitchen()}
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>
                    {submitting
                      ? "Đang gửi bếp..."
                      : `Gửi bếp (${draftSummary.count} món · ${draftSummary.totalLabel})`}
                  </span>
                </button>
              </div>
            )}

            {/* Existing Unpaid Orders on This Table */}
            {currentOrders.length > 0 ? (
              <div className="space-y-3">
                <div className="text-xs font-bold uppercase tracking-wide text-gray-500">
                  Món đã gọi tại {targetLabel}
                </div>
                {currentOrders.map((order, roundIdx) => (
                  <div className="rounded-xl border border-gray-100 bg-gray-50/80 p-3" key={order.id}>
                    <div className="mb-1.5 flex items-center justify-between text-[11px]">
                      <span className="font-bold text-gray-700">
                        Lần {roundIdx + 1} · {order.orderCode}
                      </span>
                      <span
                        className={
                          order.status === "pending"
                            ? "rounded-full bg-orange-100 px-2 py-0.5 font-semibold text-orange-700"
                            : "rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-700"
                        }
                      >
                        {order.status === "pending" ? "Chưa làm · Có thể hủy" : "Bếp đã nhận"}
                      </span>
                    </div>

                    <div className="divide-y divide-gray-200/70">
                      {order.items.map((item, index) => {
                        const currency =
                          productCurrencyMap.get(item.productId) ?? item.currency ?? order.currency ?? defaultCurrency;
                        const cancelled = item.status === "cancelled";
                        const canCancelItem = item.status === "pending";
                        const isBusy = cancellingKey === `${order.id}:${index}`;
                        return (
                          <div
                            className={`flex items-center justify-between gap-2 py-1.5 text-xs ${
                              cancelled ? "text-gray-400 line-through" : "text-gray-800"
                            }`}
                            key={`${item.productId}-${index}`}
                          >
                            <div className="min-w-0 flex-1">
                              <span className="mr-1 font-bold text-gray-700">{item.quantity}×</span>
                              <span className="font-medium">{item.productName}</span>
                              {cancelled && (
                                <span className="ml-1.5 text-[10px] font-semibold text-red-500 no-underline">
                                  ({itemStatusLabel[item.status]})
                                </span>
                              )}
                              {item.note && (
                                <div className="text-[11px] text-amber-700">Ghi chú: {item.note}</div>
                              )}
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="whitespace-nowrap font-semibold text-gray-700">
                                {formatMoney(item.totalPrice, currency)}
                              </span>
                              {canCancelItem && (
                                <button
                                  className="rounded-lg border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-bold text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                                  disabled={isBusy}
                                  type="button"
                                  onClick={() => void cancelPendingDish(order, index)}
                                >
                                  {isBusy ? "..." : "Hủy món"}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {order.note && (
                      <div className="mt-1.5 rounded bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
                        Ghi chú đơn: {order.note}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              currentDraft.length === 0 && (
                <div className="flex flex-col items-center justify-center py-14 text-center text-gray-400">
                  <UtensilsCrossed className="mb-2 h-8 w-8 text-gray-300" />
                  <p className="text-sm font-medium text-gray-600">{targetLabel} hiện đang trống</p>
                  <p className="mt-1 text-xs">Bấm &ldquo;Chọn món&rdquo; để lên đơn cho bàn này.</p>
                  <button
                    className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
                    type="button"
                    onClick={() => setLeftMode("menu")}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Chọn món ngay
                  </button>
                </div>
              )
            )}
          </div>

          {/* Sticky Bill Actions Footer */}
          {currentOrders.length > 0 && (
            <div className="space-y-2.5 rounded-b-2xl border-t border-gray-100 bg-gray-50/80 p-4">
              {/* Quick % or Amount Discount for Temp Bill & Checkout */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-gray-600">Giảm giá</span>
                    <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 text-[11px] font-bold">
                      <button
                        className={
                          currentDiscountEntry.mode === "percent"
                            ? "rounded-md bg-blue-600 px-2 py-0.5 text-white"
                            : "rounded-md px-2 py-0.5 text-gray-500 hover:text-gray-800"
                        }
                        type="button"
                        onClick={() =>
                          setDiscountByTarget((prev) => ({ ...prev, [activeTargetId]: { mode: "percent", value: "" } }))
                        }
                      >
                        %
                      </button>
                      <button
                        className={
                          currentDiscountEntry.mode === "amount"
                            ? "rounded-md bg-blue-600 px-2 py-0.5 text-white"
                            : "rounded-md px-2 py-0.5 text-gray-500 hover:text-gray-800"
                        }
                        type="button"
                        onClick={() =>
                          setDiscountByTarget((prev) => ({ ...prev, [activeTargetId]: { mode: "amount", value: "" } }))
                        }
                      >
                        {currentOrdersSummary.currency}
                      </button>
                    </div>
                  </div>
                  <div className="relative w-24">
                    <input
                      className="w-full rounded-lg border border-gray-200 bg-white py-1 pr-6 pl-2 text-right text-xs font-bold text-gray-900 outline-none focus:border-blue-500"
                      inputMode="numeric"
                      placeholder="0"
                      value={currentDiscountEntry.value}
                      onChange={(event) =>
                        setDiscountByTarget((prev) => ({
                          ...prev,
                          [activeTargetId]: { mode: currentDiscountEntry.mode, value: event.target.value },
                        }))
                      }
                    />
                    <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[11px] font-bold text-gray-400">
                      {currentDiscountEntry.mode === "percent"
                        ? "%"
                        : currentOrdersSummary.currency === "JPY"
                          ? "¥"
                          : currentOrdersSummary.currency === "USD"
                            ? "$"
                            : "đ"}
                    </span>
                  </div>
                </div>
                {currentDiscountEntry.mode === "percent" && (
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <div className="flex flex-wrap gap-1">
                      {[0, 5, 10, 15, 20].map((pct) => (
                        <button
                          className={
                            currentDiscountPct === pct && (pct > 0 || !currentDiscountEntry.value)
                              ? "rounded-lg bg-blue-600 px-2 py-0.5 text-[11px] font-bold text-white"
                              : "rounded-lg border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-gray-600 hover:bg-gray-100"
                          }
                          key={pct}
                          type="button"
                          onClick={() =>
                            setDiscountByTarget((prev) => ({
                              ...prev,
                              [activeTargetId]: { mode: "percent", value: pct === 0 ? "" : String(pct) },
                            }))
                          }
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                    {currentDiscountAmount > 0 && (
                      <span className="text-xs font-semibold text-amber-700">
                        -{formatMoney(currentDiscountAmount, currentOrdersSummary.currency)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between border-t border-gray-200/70 pt-2">
                <span className="text-xs font-semibold text-gray-600">
                  {currentDiscountAmount > 0 ? "Sau giảm giá" : "Tổng tạm tính"}
                </span>
                <span className="text-lg font-extrabold text-blue-700">
                  {currentDiscountAmount > 0
                    ? formatMoney(currentFinalTotal, currentOrdersSummary.currency)
                    : currentOrdersSummary.totalLabel}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-semibold text-gray-700 transition hover:bg-gray-100"
                  type="button"
                  onClick={() => printCurrentBill(false)}
                >
                  <Printer className="h-3.5 w-3.5" />
                  In tạm tính
                </button>
                <button
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
                  disabled={paying}
                  type="button"
                  onClick={() => setCheckoutOpen(true)}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Thanh toán & In bill
                </button>
              </div>
              <button
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50/70 px-3 py-2 text-xs font-semibold text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                disabled={paying}
                type="button"
                onClick={() => void resetTableToEmpty()}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Khách bỏ về · Hủy đơn &amp; Chuyển bàn trống
              </button>
            </div>
          )}
        </aside>
      </div>

      {checkoutOpen && currentOrders.length > 0 && (
        <CheckoutModal
          busy={paying}
          currency={currentOrdersSummary.currency}
          dishCount={currentOrdersSummary.dishCount}
          initialDiscountMode={currentDiscountEntry.mode}
          initialDiscountValue={currentDiscountEntry.value}
          subtotal={currentOrdersSummary.rawTotal}
          title={targetLabel}
          onClose={() => setCheckoutOpen(false)}
          onConfirm={confirmCheckout}
          onPrintTemp={(modalDiscount) => printCurrentBill(false, undefined, modalDiscount)}
        />
      )}
    </div>
  );
}

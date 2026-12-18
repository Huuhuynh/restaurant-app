"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  Minus,
  Plus,
  QrCode,
  Receipt,
  Search,
  ShoppingBag,
  Utensils,
  UtensilsCrossed,
} from "lucide-react";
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
import { orderStatusLabel, roleLabel } from "@/lib/labels";
import { createOrderCode, deriveOrderStatus, saveOrderState } from "@/lib/orders";
import { useSession } from "@/lib/session";
import { THEME_PALETTES, useStoreSettings } from "@/lib/store-settings";
import type { Category, Currency, Order, OrderItem, Product, Table } from "@/types";

type CartLine = { product: Product; quantity: number; note: string };
type StaffTableFilter = "all" | "occupied" | "available";

const TAKEAWAY_TABLE: Table = {
  id: "__takeaway__",
  tableNumber: "Mang về",
  tableName: "Mang về",
  qrToken: "",
  status: "available",
  isActive: true,
};

function formatElapsed(orders: Order[], nowMs: number) {
  if (orders.length === 0 || nowMs <= 0) return "";
  let earliestSec = Infinity;
  for (const order of orders) {
    const sec = createdSeconds(order.createdAt ?? order.updatedAt);
    if (sec > 0 && sec < earliestSec) earliestSec = sec;
  }
  if (!Number.isFinite(earliestSec)) return "";
  const mins = Math.max(1, Math.floor((nowMs - earliestSec * 1000) / 60000));
  if (mins < 60) return `${mins}p`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}g${m}p` : `${h}g`;
}

export function CustomerMenu() {
  const searchParams = useSearchParams();
  const token = searchParams.get("t")?.trim() ?? "";
  const preselectedTableId = searchParams.get("tableId")?.trim() ?? "";
  const { profile, ready: sessionReady } = useSession();
  const settings = useStoreSettings((state) => state.settings);
  const palette = THEME_PALETTES[settings.theme];
  const isStaff = Boolean(sessionReady && profile && profile.isActive);

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [staffTables, setStaffTables] = useState<Table[]>([]);
  const [staffOrders, setStaffOrders] = useState<Order[]>([]);
  const [staffTableFilter, setStaffTableFilter] = useState<StaffTableFilter>("all");
  const [staffTableSearch, setStaffTableSearch] = useState("");
  const [staffStep, setStaffStep] = useState<"tables" | "menu">(preselectedTableId ? "menu" : "tables");
  const [billOpen, setBillOpen] = useState(false);
  const [cancellingKey, setCancellingKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [table, setTable] = useState<Table | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tableError, setTableError] = useState<string | null>(null);
  const [orderCode, setOrderCode] = useState<string | null>(null);
  const [savedOrderIds, setSavedOrderIds] = useState<string[]>(() => {
    if (typeof window === "undefined" || !token) return [];
    try {
      const raw = window.localStorage.getItem(`himlam_orders_${token}`);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
  const [queryTableOrders, setQueryTableOrders] = useState<Order[]>([]);
  const [fallbackOrdersMap, setFallbackOrdersMap] = useState<Record<string, Order>>({});

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError(null);
      setTableError(null);
      setTable(null);
      if (!firebaseReady) {
        setError(firebaseMessage({ code: "auth/invalid-api-key" }));
        setLoading(false);
        return;
      }
      try {
        const [catSnap, prodSnap] = await Promise.all([
          getDocs(collection(db, "categories")),
          getDocs(query(collection(db, "products"), where("isActive", "==", true))),
        ]);
        if (!active) return;
        setCategories(catSnap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Category).sort(bySortName));
        setProducts(prodSnap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product).sort(bySortName));

        if (token) {
          let found: Table | null = null;
          try {
            const qrSnap = await getDoc(doc(db, "tableQrs", token));
            if (qrSnap.exists()) {
              const qrData = qrSnap.data() as {
                tableId: string;
                tableNumber: string;
                tableName?: string;
                isActive?: boolean;
              };
              found = {
                id: qrData.tableId,
                tableNumber: qrData.tableNumber,
                tableName: qrData.tableName ?? `Bàn ${qrData.tableNumber}`,
                qrToken: token,
                status: "available",
                isActive: qrData.isActive !== false,
              };
            }
          } catch {
            // Fall through to legacy tables lookup if updated rules are not yet published.
          }

          if (!found) {
            try {
              const tablesSnap = await getDocs(
                query(collection(db, "tables"), where("qrToken", "==", token), limit(1)),
              );
              if (!tablesSnap.empty) {
                const docSnap = tablesSnap.docs[0];
                found = { id: docSnap.id, ...docSnap.data() } as Table;
              }
            } catch {
              // Under strict rules, unauthenticated listing of `tables` is blocked by design.
            }
          }

          if (!active) return;
          if (!found || !found.isActive) {
            setTableError("Mã QR không hợp lệ hoặc bàn đang tạm khóa. Vui lòng quét lại mã QR đặt tại bàn.");
          } else {
            setTable(found);
          }
        }
      } catch (loadError) {
        if (active) setError(firebaseMessage(loadError));
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  useEffect(() => {
    if (!firebaseReady || !isStaff) return;
    const tick = () => setNowMs(Date.now());
    const initTimer = setTimeout(tick, 0);
    const interval = setInterval(tick, 30000);

    const unsubTables = onSnapshot(
      collection(db, "tables"),
      (snap) => {
        const activeTables = snap.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Table)
          .filter((item) => item.isActive)
          .sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, "vi", { numeric: true }));
        setStaffTables(activeTables);
        if (!token && preselectedTableId) {
          const matched = activeTables.find((item) => item.id === preselectedTableId) ?? null;
          if (matched) setTable((prev) => prev ?? matched);
        }
      },
      () => setStaffTables([]),
    );

    const unsubOrders = onSnapshot(
      collection(db, "orders"),
      (snap) => {
        const activeList = snap.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order)
          .filter((order) => order.status !== "cancelled" && order.paymentStatus !== "paid")
          .sort((a, b) => createdSeconds(a.createdAt ?? a.updatedAt) - createdSeconds(b.createdAt ?? b.updatedAt));
        setStaffOrders(activeList);
      },
      () => setStaffOrders([]),
    );

    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
      unsubTables();
      unsubOrders();
    };
  }, [isStaff, preselectedTableId, token]);

  // Primary realtime listener for ALL unpaid non-cancelled orders of this QR table
  useEffect(() => {
    if (!firebaseReady || !token) return;
    const unsub = onSnapshot(
      query(collection(db, "orders"), where("tableToken", "==", token), where("paymentStatus", "==", "unpaid")),
      (snap) => {
        const list = snap.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Order)
          .filter((order) => order.status !== "cancelled")
          .sort((a, b) => createdSeconds(a.createdAt ?? a.updatedAt) - createdSeconds(b.createdAt ?? b.updatedAt));
        setQueryTableOrders(list);
      },
      () => {
        // Fallback doc listeners below still work if updated firestore.rules aren't published yet.
      },
    );
    return () => unsub();
  }, [token]);

  // Fallback per-document listeners for savedOrderIds in localStorage (auto-prunes paid orders)
  useEffect(() => {
    if (!firebaseReady || !token || savedOrderIds.length === 0) return;
    const unsubs = savedOrderIds.map((orderId) =>
      onSnapshot(
        doc(db, "orders", orderId),
        (snap) => {
          if (!snap.exists()) {
            setFallbackOrdersMap((prev) => {
              if (!(orderId in prev)) return prev;
              const next = { ...prev };
              delete next[orderId];
              return next;
            });
            return;
          }
          const data = { id: snap.id, ...snap.data() } as Order;
          if (data.paymentStatus === "paid") {
            setFallbackOrdersMap((prev) => {
              if (!(orderId in prev)) return prev;
              const next = { ...prev };
              delete next[orderId];
              return next;
            });
            setSavedOrderIds((prev) => {
              const next = prev.filter((id) => id !== orderId);
              try {
                if (next.length > 0) window.localStorage.setItem(`himlam_orders_${token}`, JSON.stringify(next));
                else window.localStorage.removeItem(`himlam_orders_${token}`);
              } catch {
                // Ignore storage errors
              }
              return next;
            });
            return;
          }
          setFallbackOrdersMap((prev) => ({ ...prev, [orderId]: data }));
        },
        () => {
          // Ignore individual doc permission errors
        },
      ),
    );
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [savedOrderIds, token]);

  const customerActiveOrders = useMemo(() => {
    const merged = new Map<string, Order>();
    for (const order of Object.values(fallbackOrdersMap)) {
      if (order.paymentStatus !== "paid") merged.set(order.id, order);
    }
    for (const order of queryTableOrders) {
      if (order.paymentStatus !== "paid" && order.status !== "cancelled") merged.set(order.id, order);
    }
    return [...merged.values()].sort(
      (a, b) => createdSeconds(a.createdAt ?? a.updatedAt) - createdSeconds(b.createdAt ?? b.updatedAt),
    );
  }, [fallbackOrdersMap, queryTableOrders]);

  const visibleCategories = useMemo(
    () => categories.filter((category) => category.isActive && products.some((product) => product.categoryId === category.id)),
    [categories, products],
  );

  const hasValidQrTable = Boolean(table && token && table.qrToken === token && table.isActive && !tableError);
  const staffModeOrdering = isStaff && !hasValidQrTable;
  const canOrder = hasValidQrTable || Boolean(isStaff && table && table.isActive);
  const canAddToCart = hasValidQrTable || isStaff;
  const count = cart.reduce((sum, line) => sum + line.quantity, 0);
  const total = cart.reduce((sum, line) => sum + line.product.price * line.quantity, 0);
  const totalLabel = formatCurrencyTotals(
    cart.map((line) => ({ amount: line.product.price * line.quantity, currency: line.product.currency })),
  );

  const changeQty = (product: Product, delta: number) => {
    if (!canAddToCart) return;
    setCart((current) => {
      const existing = current.find((line) => line.product.id === product.id);
      if (!existing) return delta > 0 ? [...current, { product, quantity: 1, note: "" }] : current;
      const quantity = existing.quantity + delta;
      if (quantity <= 0) return current.filter((line) => line.product.id !== product.id);
      return current.map((line) => (line.product.id === product.id ? { ...line, quantity } : line));
    });
  };

  const placeOrder = async () => {
    if (!canOrder || !table || cart.length === 0 || submitting) return;
    const effectiveToken = token || table.qrToken;
    setSubmitting(true);
    setError(null);
    try {
      ensureFirebase();
      const items: OrderItem[] = cart.map((line) => {
        const currency: Currency = line.product.currency ?? "JPY";
        const item: OrderItem = {
          productId: line.product.id,
          productName: line.product.name,
          ...(line.product.nameJa?.trim() ? { productNameJa: line.product.nameJa.trim() } : {}),
          quantity: line.quantity,
          unitPrice: line.product.price,
          totalPrice: line.product.price * line.quantity,
          currency,
          status: "pending",
        };
        if (line.note.trim()) item.note = line.note.trim();
        return item;
      });
      const distinctCurrencies = new Set(items.map((item) => item.currency ?? "JPY"));
      const orderCurrency: Currency | undefined = distinctCurrencies.size === 1 ? [...distinctCurrencies][0] : undefined;
      const code = createOrderCode();
      const orderRef = await addDoc(collection(db, "orders"), {
        orderCode: code,
        tableId: table.id,
        tableNumber: table.tableNumber,
        ...(effectiveToken ? { tableToken: effectiveToken } : {}),
        status: "pending",
        items,
        subtotal: total,
        totalAmount: total,
        ...(orderCurrency ? { currency: orderCurrency } : {}),
        paymentStatus: "unpaid",
        ...(note.trim() ? { note: note.trim() } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (table.id !== TAKEAWAY_TABLE.id) {
        try {
          await updateDoc(doc(db, "tables", table.id), {
            status: "occupied",
            currentOrderId: orderRef.id,
          });
        } catch {
          // Order is already saved; table status will still reflect active orders in Admin.
        }
      }
      setOrderCode(code);
      if (token) {
        setSavedOrderIds((prev) => {
          const next = prev.includes(orderRef.id) ? prev : [...prev, orderRef.id];
          try {
            window.localStorage.setItem(`himlam_orders_${token}`, JSON.stringify(next));
          } catch {
            // Ignore storage errors
          }
          return next;
        });
      }
      setCart([]);
      setCartOpen(false);
      setNote("");
      if (staffModeOrdering) setBillOpen(true);
    } catch (submitError) {
      setError(firebaseMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  };

  const cancelPendingDish = async (order: Order, itemIndex: number) => {
    const targetItem = order.items[itemIndex];
    if (!targetItem || targetItem.status !== "pending") return;
    if (!window.confirm(`Hủy món "${targetItem.productName}" (${targetItem.quantity}×) khỏi ${selectedTableLabel ?? "bàn này"}?`)) {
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
    } catch (cancelError) {
      setError(firebaseMessage(cancelError));
    } finally {
      setCancellingKey(null);
    }
  };

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((product) => {
      if (selectedCategory !== "all" && product.categoryId !== selectedCategory) return false;
      if (
        q &&
        !product.name.toLowerCase().includes(q) &&
        !(product.nameJa ?? "").toLowerCase().includes(q) &&
        !(product.description ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [products, searchQuery, selectedCategory]);

  const displayedCategories = useMemo(
    () => visibleCategories.filter((cat) => filteredProducts.some((prod) => prod.categoryId === cat.id)),
    [filteredProducts, visibleCategories],
  );

  const defaultCurrency = useMemo(() => dominantCurrency(products), [products]);

  const staffOrdersByTable = useMemo(() => {
    const map = new Map<string, Order[]>();
    const takeaway = staffOrders.filter(
      (order) =>
        order.tableId === TAKEAWAY_TABLE.id ||
        order.tableNumber.trim().toLowerCase() === TAKEAWAY_TABLE.tableNumber.toLowerCase(),
    );
    if (takeaway.length > 0) map.set(TAKEAWAY_TABLE.id, takeaway);
    for (const item of staffTables) {
      const matched = staffOrders.filter((order) => orderMatchesTable(order, item));
      if (matched.length > 0) map.set(item.id, matched);
    }
    return map;
  }, [staffOrders, staffTables]);

  const staffTableStats = useMemo(() => {
    let occupied = 0;
    let available = 0;
    let pendingQr = 0;
    for (const item of staffTables) {
      const list = staffOrdersByTable.get(item.id) ?? [];
      const inUse = list.length > 0 || item.status !== "available";
      if (inUse) occupied += 1;
      else available += 1;
      if (list.some((o) => o.status === "pending")) pendingQr += 1;
    }
    return { total: staffTables.length, occupied, available, pendingQr };
  }, [staffOrdersByTable, staffTables]);

  const visibleStaffTables = useMemo(() => {
    const q = staffTableSearch.trim().toLowerCase();
    return staffTables.filter((item) => {
      if (staffTableFilter !== "all") {
        const inUse = (staffOrdersByTable.get(item.id)?.length ?? 0) > 0 || item.status !== "available";
        if (staffTableFilter === "occupied" ? !inUse : inUse) return false;
      }
      if (
        q &&
        !item.tableNumber.toLowerCase().includes(q) &&
        !item.tableName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [staffOrdersByTable, staffTableFilter, staffTableSearch, staffTables]);

  const summarizeStaffOrders = (list: Order[]) => {
    const entries: { amount: number; currency?: Currency }[] = [];
    let dishCount = 0;
    for (const order of list) {
      for (const item of order.items) {
        if (item.status === "cancelled") continue;
        dishCount += item.quantity;
        entries.push({
          amount: Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity,
          currency: item.currency ?? order.currency ?? defaultCurrency,
        });
      }
    }
    return {
      dishCount,
      orderCount: list.length,
      totalLabel: formatCurrencyTotals(entries, defaultCurrency),
    };
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FDFBF7] p-8 text-center text-sm text-gray-500">
        Đang tải thực đơn...
      </div>
    );
  }

  const showStaffTablesStep = Boolean(staffModeOrdering && profile && staffStep === "tables");
  const selectedTableLabel = table
    ? table.id === TAKEAWAY_TABLE.id
      ? "Mang về"
      : `Bàn ${table.tableNumber}`
    : null;
  const selectedTableOrders = table ? staffOrdersByTable.get(table.id) ?? [] : [];
  const selectedTableSummary = summarizeStaffOrders(selectedTableOrders);

  return (
    <div className={`min-h-screen bg-[#FDFBF7] text-gray-900 ${canAddToCart ? "pb-28" : "pb-12"}`}>
      {/* Brand Header */}
      <header className={`sticky top-0 z-20 border-b-2 bg-gradient-to-r text-white shadow-md ${palette.headerBorder} ${palette.headerGradient}`}>
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              aria-label="Trang chủ"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-sm ${palette.badgeBg} ${palette.badgeText}`}
              href="/"
            >
              <UtensilsCrossed className="h-5 w-5" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-extrabold tracking-tight text-white sm:text-base">
                {settings.subtitle ? `${settings.name} · ${settings.subtitle}` : settings.name}
              </h1>
              <p className="mt-0.5 truncate text-xs text-amber-100/90">
                {canOrder && table ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-black/25 px-2 py-0.5 font-semibold text-[#F8D54B]">
                    {table.id === TAKEAWAY_TABLE.id ? "Mang về" : `Bàn ${table.tableNumber} · ${table.tableName}`}
                  </span>
                ) : isStaff ? (
                  `${profile?.displayName ?? "Nhân viên"} · ${profile ? roleLabel[profile.role] : ""}`
                ) : (
                  "Thực đơn quán · Chỉ xem"
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {staffModeOrdering && profile && (
              <Link
                className="hidden rounded-xl bg-white/15 px-3 py-2 text-xs font-semibold text-amber-100 transition hover:bg-white/25 sm:inline-flex"
                href={profile.role === "kitchen" ? "/kitchen" : "/admin"}
              >
                ← {profile.role === "kitchen" ? "Bếp" : profile.role === "cashier" ? "Thu ngân" : "Admin"}
              </Link>
            )}
            {canAddToCart ? (
              <button
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#F8D54B] px-3 py-2 text-xs font-bold text-[#7A130F] shadow-sm transition active:scale-95 disabled:opacity-60"
                disabled={count === 0}
                type="button"
                onClick={() => setCartOpen((prev) => !prev)}
              >
                <ShoppingBag className="h-4 w-4" />
                <span>Giỏ ({count})</span>
              </button>
            ) : (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold text-amber-100">
                <QrCode className="h-3.5 w-3.5" />
                Chỉ xem
              </span>
            )}
          </div>
        </div>

        {/* Staff 2-Step Bar: Phòng bàn | Thực đơn */}
        {staffModeOrdering && profile && (
          <div className="border-t border-white/15 bg-black/15">
            <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-2">
              <div className="inline-flex rounded-xl bg-black/25 p-1">
                <button
                  className={
                    staffStep === "tables"
                      ? "inline-flex items-center gap-1.5 rounded-lg bg-[#F8D54B] px-3 py-1.5 text-xs font-bold text-[#7A130F] shadow-xs"
                      : "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-white/10"
                  }
                  type="button"
                  onClick={() => setStaffStep("tables")}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>Phòng bàn ({staffTableStats.total})</span>
                </button>
                <button
                  className={
                    staffStep === "menu"
                      ? "inline-flex items-center gap-1.5 rounded-lg bg-[#F8D54B] px-3 py-1.5 text-xs font-bold text-[#7A130F] shadow-xs"
                      : "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-white/10"
                  }
                  type="button"
                  onClick={() => setStaffStep("menu")}
                >
                  <UtensilsCrossed className="h-3.5 w-3.5" />
                  <span>
                    Thực đơn{selectedTableLabel ? ` · ${selectedTableLabel}` : ""}
                  </span>
                </button>
              </div>

              <Link
                className="text-xs font-semibold text-amber-100 hover:underline sm:hidden"
                href={profile.role === "kitchen" ? "/kitchen" : "/admin"}
              >
                ← {profile.role === "kitchen" ? "Bếp" : profile.role === "cashier" ? "Thu ngân" : "Admin"}
              </Link>
            </div>
          </div>
        )}

        {/* Sticky Sub-bar: Table Filter (when on Phòng bàn) OR Dish Search & Category Pills (when on Thực đơn) */}
        {showStaffTablesStep ? (
          <div className="border-t border-white/10 bg-[#FDFBF7]/95 text-gray-900 backdrop-blur">
            <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-gray-700">
                {(
                  [
                    { id: "all", label: `Tất cả (${staffTableStats.total})` },
                    { id: "occupied", label: `Sử dụng (${staffTableStats.occupied})` },
                    { id: "available", label: `Còn trống (${staffTableStats.available})` },
                  ] as const
                ).map((opt) => (
                  <label className="inline-flex cursor-pointer items-center gap-1.5" key={opt.id}>
                    <input
                      checked={staffTableFilter === opt.id}
                      className="h-4 w-4 accent-blue-600"
                      name="customer-staff-table-filter"
                      type="radio"
                      onChange={() => setStaffTableFilter(opt.id)}
                    />
                    <span className={staffTableFilter === opt.id ? "font-semibold text-blue-700" : ""}>
                      {opt.label}
                    </span>
                  </label>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {staffTableStats.pendingQr > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-orange-300 bg-orange-50 px-2.5 py-1 text-[11px] font-semibold text-orange-700">
                    <Bell className="h-3 w-3 text-orange-500" />
                    QR ({staffTableStats.pendingQr})
                  </span>
                )}
                {staffTables.length > 6 && (
                  <div className="relative w-36 sm:w-48">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
                    <input
                      className="w-full rounded-xl border border-gray-200 bg-white py-1.5 pr-2.5 pl-8 text-xs outline-none focus:border-blue-500"
                      placeholder="Tìm bàn..."
                      value={staffTableSearch}
                      onChange={(event) => setStaffTableSearch(event.target.value)}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          visibleCategories.length > 0 && (
            <div className="border-t border-white/10 bg-[#FDFBF7]/95 text-gray-900 backdrop-blur">
              <div className="mx-auto max-w-4xl space-y-2 px-4 py-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <input
                    className="w-full rounded-xl border border-amber-900/15 bg-white py-1.5 pr-3 pl-9 text-sm outline-none focus:border-[#9E1B16]"
                    placeholder="Tìm món ăn / メニュー検索..."
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                  />
                </div>
                <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                  <button
                    className={
                      selectedCategory === "all"
                        ? "shrink-0 rounded-full bg-[#9E1B16] px-3 py-1 text-xs font-bold text-white shadow-sm"
                        : "shrink-0 rounded-full bg-white px-3 py-1 text-xs font-medium text-gray-700 ring-1 ring-amber-900/15 hover:bg-amber-50"
                    }
                    type="button"
                    onClick={() => setSelectedCategory("all")}
                  >
                    Tất cả ({products.length})
                  </button>
                  {visibleCategories.map((cat) => (
                    <button
                      className={
                        selectedCategory === cat.id
                          ? "shrink-0 rounded-full bg-[#9E1B16] px-3 py-1 text-xs font-bold text-white shadow-sm"
                          : "shrink-0 rounded-full bg-white px-3 py-1 text-xs font-medium text-gray-700 ring-1 ring-amber-900/15 hover:bg-amber-50"
                      }
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategory(cat.id)}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )
        )}
      </header>

      <main className="mx-auto max-w-4xl space-y-4 px-4 py-4">
        {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        {tableError && !isStaff && (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-900">
            <QrCode className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">Không thể đặt món</p>
              <p className="mt-0.5 text-amber-800">{tableError}</p>
            </div>
          </div>
        )}
        {!token && !tableError && !isStaff && (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3.5 text-sm text-amber-950">
            <QrCode className="mt-0.5 h-5 w-5 shrink-0 text-[#9E1B16]" />
            <div>
              <p className="font-semibold">Chế độ xem thực đơn</p>
              <p className="mt-0.5 text-xs leading-relaxed text-amber-900/90 sm:text-sm">
                Để tránh đơn ảo, chức năng đặt món chỉ mở khi bạn <strong>quét mã QR đặt tại bàn ở quán</strong>.
              </p>
            </div>
          </div>
        )}

        {/* STEP 1 (STAFF): FULL-SCREEN FLOOR PLAN */}
        {showStaffTablesStep ? (
          <section className="space-y-3">
            {tableError && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-700">{tableError}</p>}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {/* Mang về Tile */}
              {(() => {
                const takeawayOrders = staffOrdersByTable.get(TAKEAWAY_TABLE.id) ?? [];
                const takeawayInUse = takeawayOrders.length > 0;
                const selected = table?.id === TAKEAWAY_TABLE.id;
                const stats = summarizeStaffOrders(takeawayOrders);
                return (
                  <button
                    className={`flex flex-col items-center justify-between rounded-2xl p-3 text-center shadow-xs transition ${
                      selected
                        ? "bg-blue-600 text-white shadow-md ring-2 ring-blue-600 ring-offset-1"
                        : takeawayInUse
                          ? "bg-sky-100/90 text-gray-900 hover:bg-sky-200/80"
                          : "border border-gray-200/80 bg-white text-gray-800 hover:border-blue-300 hover:bg-gray-50"
                    }`}
                    type="button"
                    onClick={() => {
                      setTable(TAKEAWAY_TABLE);
                      setTableError(null);
                      setBillOpen(takeawayOrders.length > 0);
                      setStaffStep("menu");
                    }}
                  >
                    <div className="flex h-16 w-full flex-col items-center justify-center">
                      <span
                        className={`flex h-11 w-11 items-center justify-center rounded-xl ${
                          selected
                            ? "bg-white/20 text-white"
                            : takeawayInUse
                              ? "bg-blue-600/15 text-blue-700"
                              : "bg-sky-100 text-blue-500"
                        }`}
                      >
                        <ShoppingBag className="h-5 w-5" />
                      </span>
                      {takeawayInUse && (
                        <span
                          className={`mt-1 text-[10px] font-bold ${selected ? "text-blue-100" : "text-blue-700"}`}
                        >
                          {stats.totalLabel}
                        </span>
                      )}
                    </div>
                    <span className="mt-1.5 text-xs font-bold uppercase">Mang về</span>
                  </button>
                );
              })()}

              {/* Tables */}
              {visibleStaffTables.map((item) => {
                const list = staffOrdersByTable.get(item.id) ?? [];
                const inUse = list.length > 0 || item.status !== "available";
                const selected = table?.id === item.id;
                const hasPendingQr = list.some((o) => o.status === "pending");
                const stats = summarizeStaffOrders(list);
                const dur = formatElapsed(list, nowMs);

                return (
                  <button
                    className={`relative flex flex-col items-center justify-between rounded-2xl p-3 text-center shadow-xs transition ${
                      selected
                        ? "bg-blue-600 text-white shadow-md ring-2 ring-blue-600 ring-offset-1"
                        : inUse
                          ? "bg-sky-100/90 text-gray-900 hover:bg-sky-200/80"
                          : "border border-gray-200/80 bg-white text-gray-800 hover:border-blue-300 hover:bg-gray-50"
                    }`}
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTable(item);
                      setTableError(null);
                      setBillOpen(list.length > 0);
                      setStaffStep("menu");
                    }}
                  >
                    {hasPendingQr && (
                      <span
                        className="absolute top-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-orange-500 text-white"
                        title="Có đơn mới từ QR"
                      >
                        <Bell className="h-3 w-3" />
                      </span>
                    )}

                    <div className="relative mt-0.5 flex h-16 w-full items-center justify-center">
                      <span
                        className={`absolute top-0 left-[28%] h-1 w-5 rounded-full ${
                          selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                        }`}
                      />
                      <span
                        className={`absolute top-0 right-[28%] h-1 w-5 rounded-full ${
                          selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                        }`}
                      />
                      <span
                        className={`absolute bottom-0 left-[28%] h-1 w-5 rounded-full ${
                          selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                        }`}
                      />
                      <span
                        className={`absolute right-[28%] bottom-0 h-1 w-5 rounded-full ${
                          selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                        }`}
                      />
                      <span
                        className={`absolute top-1/2 left-0.5 h-6 w-1 -translate-y-1/2 rounded-full ${
                          selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                        }`}
                      />
                      <span
                        className={`absolute top-1/2 right-0.5 h-6 w-1 -translate-y-1/2 rounded-full ${
                          selected ? "bg-white/70" : inUse ? "bg-blue-400/70" : "bg-slate-300"
                        }`}
                      />

                      <div
                        className={`flex h-12 w-[82%] flex-col justify-between rounded-xl border-2 px-1.5 py-1 ${
                          selected
                            ? "border-white bg-blue-500/40 text-white"
                            : inUse
                              ? "border-blue-500 bg-sky-50/70 text-gray-900"
                              : "border-slate-300 bg-white text-gray-400"
                        }`}
                      >
                        {inUse && list.length > 0 ? (
                          <>
                            <div className="flex items-center justify-between gap-1 text-[10px] font-bold">
                              <span className="truncate">{stats.totalLabel}</span>
                              {dur && (
                                <span className={selected ? "text-blue-100" : "text-gray-600"}>{dur}</span>
                              )}
                            </div>
                            <div
                              className={`flex items-center gap-1.5 text-[10px] font-medium ${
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
                        ) : null}
                      </div>
                    </div>

                    <span className="mt-1.5 truncate text-xs font-bold uppercase">
                      {item.tableName &&
                      !item.tableName.toLowerCase().startsWith("bàn ") &&
                      item.tableName.toLowerCase() !== item.tableNumber.toLowerCase()
                        ? item.tableName
                        : `BÀN ${item.tableNumber}`}
                    </span>
                  </button>
                );
              })}
            </div>

            {staffTables.length === 0 && (
              <p className="rounded-xl bg-amber-50 p-4 text-center text-xs text-amber-700">
                Chưa có bàn nào đang mở. Hãy tạo hoặc mở bàn trong trang Admin.
              </p>
            )}
          </section>
        ) : (
          /* STEP 2 (STAFF MENU) OR CUSTOMER QR MENU */
          <>
            {/* Compact Active Table Bar + Full Table Bill for Staff */}
            {staffModeOrdering && profile && (
              <div className="overflow-hidden rounded-2xl border border-blue-200 bg-white shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-blue-50/80 px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 font-semibold text-blue-900">
                    {table ? (
                      <>
                        <span className="rounded-md bg-blue-600 px-2 py-0.5 font-bold text-white">
                          {selectedTableLabel}
                        </span>
                        {selectedTableOrders.length > 0 ? (
                          <span className="text-blue-800">
                            {selectedTableSummary.dishCount} món ({selectedTableOrders.length} lần gọi) ·{" "}
                            <strong className="text-blue-950">{selectedTableSummary.totalLabel}</strong>
                          </span>
                        ) : (
                          <span className="text-blue-700">Bàn trống · Chọn món bên dưới</span>
                        )}
                      </>
                    ) : (
                      <span className="text-amber-800">Chưa chọn bàn — hãy bấm chọn bàn để gửi đơn</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {selectedTableOrders.length > 0 && (
                      <button
                        className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1 font-bold text-white transition hover:bg-blue-700"
                        type="button"
                        onClick={() => setBillOpen((prev) => !prev)}
                      >
                        <Receipt className="h-3.5 w-3.5" />
                        <span>{billOpen ? "Thu gọn bill" : `Xem bill (${selectedTableSummary.dishCount})`}</span>
                        {billOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>
                    )}
                    <button
                      className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 font-bold text-blue-700 ring-1 ring-blue-200 transition hover:bg-blue-100"
                      type="button"
                      onClick={() => setStaffStep("tables")}
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Đổi bàn
                    </button>
                  </div>
                </div>

                {billOpen && selectedTableOrders.length > 0 && (
                  <div className="divide-y divide-gray-100 border-t border-blue-100 px-3.5 py-2.5">
                    {selectedTableOrders.map((order, roundIdx) => (
                      <div className="py-2 first:pt-0 last:pb-0" key={order.id}>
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
                            {order.status === "pending" ? "Chưa làm · Có thể hủy" : orderStatusLabel[order.status]}
                          </span>
                        </div>

                        <div className="divide-y divide-gray-100 rounded-xl bg-gray-50/80 px-2.5">
                          {order.items.map((item, itemIdx) => {
                            const isCancelled = item.status === "cancelled";
                            const canCancelItem = item.status === "pending";
                            const isBusy = cancellingKey === `${order.id}:${itemIdx}`;
                            return (
                              <div
                                className="flex items-center justify-between gap-2 py-2 text-xs"
                                key={`${item.productId}-${itemIdx}`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className={isCancelled ? "text-gray-400 line-through" : "font-semibold text-gray-900"}>
                                    <span className="mr-1 font-bold text-[#9E1B16]">{item.quantity}×</span>
                                    {item.productName}
                                  </div>
                                  {item.productNameJa && (
                                    <div className={`text-[11px] ${isCancelled ? "text-gray-400 line-through" : "text-amber-800/80"}`}>
                                      {item.productNameJa}
                                    </div>
                                  )}
                                  {item.note && (
                                    <div className="text-[11px] text-amber-700">Ghi chú: {item.note}</div>
                                  )}
                                </div>

                                <div className="flex shrink-0 items-center gap-2">
                                  {isCancelled ? (
                                    <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-600">
                                      Đã hủy
                                    </span>
                                  ) : (
                                    <>
                                      <span className="font-bold text-gray-800">
                                        {formatMoney(item.totalPrice, item.currency ?? order.currency ?? defaultCurrency)}
                                      </span>
                                      {canCancelItem && (
                                        <button
                                          className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-bold text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                                          disabled={isBusy}
                                          type="button"
                                          onClick={() => void cancelPendingDish(order, itemIdx)}
                                        >
                                          {isBusy ? "Đang hủy..." : "Hủy món"}
                                        </button>
                                      )}
                                    </>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                    <div className="mt-2 flex items-center justify-between pt-2.5 text-sm">
                      <span className="font-semibold text-gray-600">
                        Tổng bill {selectedTableLabel} ({selectedTableSummary.dishCount} món)
                      </span>
                      <span className="text-base font-extrabold text-blue-700">{selectedTableSummary.totalLabel}</span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!staffModeOrdering && customerActiveOrders.length > 0 && (
              <CustomerTableOrdersCard
                defaultCurrency={defaultCurrency}
                orders={customerActiveOrders}
                tableLabel={table ? `Bàn ${table.tableNumber}` : "Bàn của bạn"}
              />
            )}

            {orderCode && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 shadow-sm">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                  <span>
                    Đã gửi order <strong>{orderCode}</strong> xuống bếp!
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs font-bold">
                  <button
                    className="text-emerald-700 underline"
                    type="button"
                    onClick={() => setOrderCode(null)}
                  >
                    Đóng
                  </button>
                  {staffModeOrdering && (
                    <button
                      className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-white hover:bg-blue-700"
                      type="button"
                      onClick={() => {
                        setOrderCode(null);
                        setStaffStep("tables");
                      }}
                    >
                      ← Chọn bàn khác
                    </button>
                  )}
                </div>
              </div>
            )}

            {displayedCategories.map((category) => (
              <section key={category.id}>
                <h2 className="mb-2 flex items-center gap-2 text-sm font-extrabold text-[#8F1914] sm:text-base">
                  <span className="h-4 w-1 rounded-full bg-[#F8D54B]" />
                  {category.name}
                </h2>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {filteredProducts
                    .filter((product) => product.categoryId === category.id)
                    .map((product) => {
                      const line = cart.find((item) => item.product.id === product.id);
                      return (
                        <div
                          className={`flex items-center gap-2.5 rounded-2xl border bg-white p-2.5 shadow-xs transition ${
                            line ? "border-amber-400 ring-2 ring-amber-100" : "border-amber-900/10"
                          }`}
                          key={product.id}
                        >
                          <ProductThumb name={product.name} url={product.imageUrl} />
                          <div className="min-w-0 flex-1">
                            <h3 className="line-clamp-2 text-sm font-bold leading-snug text-gray-900">
                              {product.name}
                            </h3>
                            {product.nameJa && (
                              <p className="truncate text-xs font-medium text-amber-800/90">{product.nameJa}</p>
                            )}
                            {product.description && (
                              <p className="mt-0.5 line-clamp-1 text-[11px] text-gray-500">{product.description}</p>
                            )}
                            <p className="mt-1 text-sm font-extrabold text-[#9E1B16]">
                              {formatMoney(product.price, product.currency)}
                            </p>
                          </div>
                          {!product.isAvailable ? (
                            <span className="shrink-0 rounded-full bg-gray-100 px-2 py-1 text-[11px] font-medium text-gray-400">
                              Hết món
                            </span>
                          ) : !canAddToCart ? null : line ? (
                            <div className="flex shrink-0 items-center gap-1">
                              <QtyButton label="Giảm" onClick={() => changeQty(product, -1)}>
                                <Minus className="h-3.5 w-3.5" />
                              </QtyButton>
                              <span className="w-5 text-center text-xs font-bold text-gray-900">{line.quantity}</span>
                              <QtyButton label="Tăng" onClick={() => changeQty(product, 1)}>
                                <Plus className="h-3.5 w-3.5" />
                              </QtyButton>
                            </div>
                          ) : (
                            <button
                              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-[#9E1B16] px-3 text-xs font-bold text-white shadow-xs transition hover:bg-[#861612] active:scale-95"
                              type="button"
                              onClick={() => changeQty(product, 1)}
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>Thêm</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                </div>
              </section>
            ))}

            {displayedCategories.length === 0 && !error && (
              <p className="rounded-2xl border border-dashed border-amber-200 bg-white py-12 text-center text-sm text-gray-500">
                {products.length === 0
                  ? "Chưa có món. Thêm danh mục và món trong trang Admin."
                  : "Không tìm thấy món phù hợp."}
              </p>
            )}
          </>
        )}
      </main>

      {canAddToCart && cart.length > 0 && (
        <>
          {/* Backdrop when cart drawer is expanded */}
          {cartOpen && (
            <div
              className="fixed inset-0 z-30 bg-black/40 backdrop-blur-[1px]"
              onClick={() => setCartOpen(false)}
            />
          )}

          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white shadow-2xl">
            <div className="mx-auto flex max-w-2xl flex-col">
              {/* Expandable Scrollable Cart Details */}
              {cartOpen && (
                <div className="flex max-h-[65vh] flex-col border-b border-gray-100">
                  <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
                    <div className="flex items-center gap-2 text-sm font-bold text-gray-900">
                      <ShoppingBag className="h-4 w-4 text-orange-500" />
                      <span>Giỏ hàng ({count} món)</span>
                    </div>
                    <button
                      className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-600 hover:bg-gray-200"
                      type="button"
                      onClick={() => setCartOpen(false)}
                    >
                      <span>Thu gọn</span>
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
                    {cart.map((line) => (
                      <div
                        className="rounded-xl border border-gray-100 bg-gray-50/70 p-3 text-sm"
                        key={line.product.id}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-gray-900">{line.product.name}</div>
                            {line.product.nameJa && (
                              <div className="text-xs font-medium text-amber-800/90">{line.product.nameJa}</div>
                            )}
                            <div className="mt-0.5 text-xs text-gray-500">
                              {line.quantity} × {formatMoney(line.product.price, line.product.currency)}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <QtyButton label="Giảm" onClick={() => changeQty(line.product, -1)}>
                              <Minus className="h-4 w-4" />
                            </QtyButton>
                            <span className="w-5 text-center text-sm font-semibold">{line.quantity}</span>
                            <QtyButton label="Tăng" onClick={() => changeQty(line.product, 1)}>
                              <Plus className="h-4 w-4" />
                            </QtyButton>
                          </div>
                        </div>
                        <input
                          className="mt-2 w-full rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-orange-400"
                          placeholder="Ghi chú món, ví dụ ít cay, không hành..."
                          value={line.note}
                          onChange={(event) =>
                            setCart((current) =>
                              current.map((item) =>
                                item.product.id === line.product.id ? { ...item, note: event.target.value } : item,
                              ),
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>

                  <div className="border-t border-gray-100 bg-gray-50/60 px-4 py-2.5">
                    <input
                      className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:border-orange-400"
                      placeholder="Ghi chú chung cho bếp..."
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                    />
                  </div>
                </div>
              )}

              {/* Compact Always-Visible Bottom Bar */}
              <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <button
                  className="flex min-w-0 items-center gap-2.5 text-left"
                  type="button"
                  onClick={() => setCartOpen((prev) => !prev)}
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-[#9E1B16]">
                    {cartOpen ? <ChevronDown className="h-5 w-5" /> : <ChevronUp className="h-5 w-5" />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
                      <span>{count} món</span>
                      <span>·</span>
                      <span className="font-semibold text-[#9E1B16]">{cartOpen ? "Thu gọn" : "Xem giỏ & ghi chú"}</span>
                    </div>
                    <div className="truncate text-base font-extrabold text-[#9E1B16]">{totalLabel}</div>
                  </div>
                </button>

                <button
                  className="min-h-[44px] shrink-0 rounded-2xl bg-gradient-to-r from-[#9E1B16] to-red-700 px-5 py-3 text-sm font-bold text-white shadow-md transition hover:from-[#861612] hover:to-red-800 active:scale-95 disabled:opacity-50"
                  disabled={submitting || !canOrder}
                  type="button"
                  onClick={placeOrder}
                >
                  {submitting
                    ? "Đang gửi..."
                    : table
                      ? `Gửi order · Bàn ${table.tableNumber}`
                      : "Chọn bàn ở trên"}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function CustomerTableOrdersCard({
  orders,
  tableLabel,
  defaultCurrency,
}: {
  orders: Order[];
  tableLabel: string;
  defaultCurrency: Currency;
}) {
  const [expanded, setExpanded] = useState(true);

  const allCancelledItems = orders.flatMap((order) => order.items.filter((item) => item.status === "cancelled"));
  const allActiveEntries = orders.flatMap((order) =>
    order.items
      .filter((item) => item.status !== "cancelled")
      .map((item) => ({
        quantity: item.quantity,
        amount: Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity,
        currency: item.currency ?? order.currency ?? defaultCurrency,
      })),
  );
  const totalDishCount = allActiveEntries.reduce((sum, entry) => sum + entry.quantity, 0);
  const grandTotal = formatCurrencyTotals(allActiveEntries, defaultCurrency);
  const hasCancellation = allCancelledItems.length > 0;

  return (
    <section
      className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${
        hasCancellation ? "border-red-300" : "border-emerald-200"
      }`}
    >
      <button
        className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-left ${
          hasCancellation ? "bg-amber-50 text-amber-950" : "bg-emerald-50 text-emerald-950"
        }`}
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <div className="flex min-w-0 items-center gap-2">
          {hasCancellation ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
          ) : (
            <Receipt className="h-4 w-4 shrink-0 text-emerald-600" />
          )}
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">
              Món đã gọi · {tableLabel} ({totalDishCount} món)
            </div>
            <div className="text-xs text-gray-600">
              {orders.length} lần gọi · Tạm tính: <strong className="text-[#9E1B16]">{grandTotal}</strong>
            </div>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/80 px-2.5 py-1 text-xs font-semibold text-gray-700">
          {expanded ? "Thu gọn" : "Xem chi tiết"}
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="space-y-3 p-4 text-sm">
          {hasCancellation && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              Bếp đã hủy {allCancelledItems.length} món do hết nguyên liệu:{" "}
              <strong>{allCancelledItems.map((item) => item.productName).join(", ")}</strong>. Tiền món đã được trừ khỏi hóa đơn.
            </p>
          )}

          <div className="space-y-2.5">
            {orders.map((order, roundIdx) => (
              <div className="rounded-xl border border-gray-100 bg-gray-50/70 p-2.5" key={order.id}>
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-bold text-gray-700">
                    Lần {roundIdx + 1} · {order.orderCode}
                  </span>
                  <span
                    className={
                      order.status === "cancelled"
                        ? "rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-700"
                        : order.status === "pending"
                          ? "rounded-full bg-orange-100 px-2 py-0.5 font-semibold text-orange-700"
                          : "rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-700"
                    }
                  >
                    {orderStatusLabel[order.status]}
                  </span>
                </div>

                <div className="divide-y divide-gray-100">
                  {order.items.map((item, idx) => {
                    const isCancelled = item.status === "cancelled";
                    return (
                      <div
                        className="flex items-center justify-between gap-2 py-1.5 text-xs sm:text-sm"
                        key={`${item.productId}-${idx}`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className={isCancelled ? "text-gray-400 line-through" : "font-medium text-gray-900"}>
                            {item.quantity}× {item.productName}
                          </div>
                          {item.productNameJa && (
                            <div className={`text-xs ${isCancelled ? "text-gray-400 line-through" : "text-amber-800/80"}`}>
                              {item.productNameJa}
                            </div>
                          )}
                          {item.note && <div className="text-[11px] text-amber-700">Ghi chú: {item.note}</div>}
                        </div>
                        {isCancelled ? (
                          <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">
                            Bếp đã hủy
                          </span>
                        ) : (
                          <span className="shrink-0 font-semibold text-gray-800">
                            {formatMoney(item.totalPrice, item.currency ?? order.currency ?? defaultCurrency)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between border-t border-gray-100 pt-2 text-sm">
            <span className="font-medium text-gray-600">Tổng tạm tính ({totalDishCount} món)</span>
            <span className="text-base font-extrabold text-[#9E1B16]">{grandTotal}</span>
          </div>
        </div>
      )}
    </section>
  );
}

function QtyButton({ children, label, onClick }: { children: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      aria-label={label}
      className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#9E1B16] text-white shadow-xs transition hover:bg-[#861612] active:scale-95"
      type="button"
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function ProductThumb({ url, name }: { url?: string; name: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!url || failedUrl === url) {
    return (
      <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-300">
        <UtensilsCrossed className="h-6 w-6" />
      </div>
    );
  }
  return (
    // External menu photos are arbitrary URLs, so a plain image is intentional.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt={name}
      className="h-16 w-16 shrink-0 rounded-xl border border-amber-900/10 object-cover"
      referrerPolicy="no-referrer"
      src={url}
      onError={() => setFailedUrl(url)}
    />
  );
}

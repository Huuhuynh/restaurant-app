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
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Minus,
  Plus,
  QrCode,
  Receipt,
  Search,
  ShieldCheck,
  ShoppingBag,
  Utensils,
  UtensilsCrossed,
  X,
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
import { createOrderCode } from "@/lib/orders";
import { useSession } from "@/lib/session";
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
  const isStaff = Boolean(sessionReady && profile && profile.isActive);

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [staffTables, setStaffTables] = useState<Table[]>([]);
  const [staffOrders, setStaffOrders] = useState<Order[]>([]);
  const [staffTableFilter, setStaffTableFilter] = useState<StaffTableFilter>("all");
  const [tablePickerExpanded, setTablePickerExpanded] = useState(true);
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
  const [trackedOrderId, setTrackedOrderId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      return window.sessionStorage.getItem(`himlam_order_${token || "staff"}`);
    } catch {
      return null;
    }
  });
  const [trackedOrder, setTrackedOrder] = useState<Order | null>(null);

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
          .filter((order) => order.status !== "cancelled" && order.paymentStatus !== "paid");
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

  useEffect(() => {
    if (!firebaseReady || !trackedOrderId) return;
    const unsub = onSnapshot(
      doc(db, "orders", trackedOrderId),
      (snap) => {
        if (!snap.exists()) {
          setTrackedOrder(null);
          return;
        }
        setTrackedOrder({ id: snap.id, ...snap.data() } as Order);
      },
      () => {
        // Ignore if Firestore rules for customer `get` on orders are not published yet.
      },
    );
    return () => unsub();
  }, [trackedOrderId]);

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
      setTrackedOrderId(orderRef.id);
      try {
        window.sessionStorage.setItem(`himlam_order_${token || "staff"}`, orderRef.id);
      } catch {
        // Ignore storage errors
      }
      setCart([]);
      setCartOpen(false);
      setNote("");
    } catch (submitError) {
      setError(firebaseMessage(submitError));
    } finally {
      setSubmitting(false);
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
    if (staffTableFilter === "all") return staffTables;
    return staffTables.filter((item) => {
      const inUse = (staffOrdersByTable.get(item.id)?.length ?? 0) > 0 || item.status !== "available";
      return staffTableFilter === "occupied" ? inUse : !inUse;
    });
  }, [staffOrdersByTable, staffTableFilter, staffTables]);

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

  return (
    <div className={`min-h-screen bg-[#FDFBF7] text-gray-900 ${canAddToCart ? "pb-28" : "pb-12"}`}>
      {/* Brand Header */}
      <header className="sticky top-0 z-20 border-b-2 border-[#F8D54B] bg-gradient-to-r from-[#8F1914] via-[#A62019] to-[#7A130F] text-white shadow-md">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              aria-label="Trang chủ"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F8D54B] text-[#8F1914] shadow-sm"
              href="/"
            >
              <UtensilsCrossed className="h-5 w-5" />
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-base font-extrabold tracking-tight text-white">
                Him Lam Restaurants · ベトナム料理
              </h1>
              <p className="mt-0.5 truncate text-xs text-amber-100/90">
                {canOrder && table ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-black/25 px-2 py-0.5 font-semibold text-[#F8D54B]">
                    Bàn {table.tableNumber} · {table.tableName}
                  </span>
                ) : isStaff ? (
                  "Chế độ nhân viên · Chọn bàn để lên đơn"
                ) : (
                  "Thực đơn quán · Chỉ xem"
                )}
              </p>
            </div>
          </div>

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

        {/* Sticky Search & Category Pills */}
        {visibleCategories.length > 0 && (
          <div className="border-t border-white/10 bg-[#FDFBF7]/95 text-gray-900 backdrop-blur">
            <div className="mx-auto max-w-2xl space-y-2 px-4 py-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  className="w-full rounded-xl border border-amber-900/15 bg-white py-2 pr-3 pl-9 text-sm outline-none focus:border-[#9E1B16]"
                  placeholder="Tìm món ăn / メニュー検索..."
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
              </div>
              <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                <button
                  className={
                    selectedCategory === "all"
                      ? "shrink-0 rounded-full bg-[#9E1B16] px-3.5 py-1.5 text-xs font-bold text-white shadow-sm"
                      : "shrink-0 rounded-full bg-white px-3.5 py-1.5 text-xs font-medium text-gray-700 ring-1 ring-amber-900/15 hover:bg-amber-50"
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
                        ? "shrink-0 rounded-full bg-[#9E1B16] px-3.5 py-1.5 text-xs font-bold text-white shadow-sm"
                        : "shrink-0 rounded-full bg-white px-3.5 py-1.5 text-xs font-medium text-gray-700 ring-1 ring-amber-900/15 hover:bg-amber-50"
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
        )}
      </header>

      <main className="mx-auto max-w-2xl space-y-5 px-4 py-4">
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
        {staffModeOrdering && profile && (
          <div className="space-y-3 rounded-2xl border border-blue-200/80 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-blue-900">
                <ShieldCheck className="h-4 w-4 text-blue-600" />
                <span>
                  Lên đơn giúp khách ({profile.displayName} · {roleLabel[profile.role]})
                </span>
              </div>
              <div className="flex items-center gap-3">
                {table && (
                  <button
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                    type="button"
                    onClick={() => setTablePickerExpanded((prev) => !prev)}
                  >
                    {tablePickerExpanded ? (
                      <>
                        Thu gọn bàn
                        <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        Đổi bàn ({table.id === TAKEAWAY_TABLE.id ? "Mang về" : `Bàn ${table.tableNumber}`})
                        <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                )}
                <Link
                  className="text-xs font-semibold text-[#9E1B16] hover:underline"
                  href={profile.role === "kitchen" ? "/kitchen" : "/admin"}
                >
                  ← Về trang {profile.role === "kitchen" ? "Bếp" : profile.role === "cashier" ? "Thu ngân" : "Admin"}
                </Link>
              </div>
            </div>

            {tableError && <p className="text-xs text-amber-700">{tableError} Bạn vẫn có thể chọn bàn bên dưới:</p>}

            {tablePickerExpanded && (
              <>
                {/* Radio Filter Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
                  <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-gray-700">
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

                  {staffTableStats.pendingQr > 0 && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-300 bg-orange-50 px-2.5 py-1 text-[11px] font-semibold text-orange-700">
                      <Bell className="h-3 w-3 text-orange-500" />
                      Gọi món qua QR ({staffTableStats.pendingQr})
                    </span>
                  )}
                </div>

                {/* Visual Floor Plan Grid */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
                  {/* Mang về Tile */}
                  {(() => {
                    const takeawayOrders = staffOrdersByTable.get(TAKEAWAY_TABLE.id) ?? [];
                    const takeawayInUse = takeawayOrders.length > 0;
                    const selected = table?.id === TAKEAWAY_TABLE.id;
                    const stats = summarizeStaffOrders(takeawayOrders);
                    return (
                      <button
                        className={`flex flex-col items-center justify-between rounded-2xl p-2.5 text-center transition ${
                          selected
                            ? "bg-blue-600 text-white shadow-md ring-2 ring-blue-600 ring-offset-1"
                            : takeawayInUse
                              ? "bg-sky-100/90 text-gray-900 hover:bg-sky-200/80"
                              : "border border-gray-100 bg-white text-gray-800 hover:border-blue-200 hover:bg-gray-50"
                        }`}
                        type="button"
                        onClick={() => {
                          setTable(TAKEAWAY_TABLE);
                          setTableError(null);
                        }}
                      >
                        <div className="flex h-16 w-full flex-col items-center justify-center">
                          <span
                            className={`flex h-10 w-10 items-center justify-center rounded-xl ${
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
                              className={`mt-1 text-[10px] font-bold ${
                                selected ? "text-blue-100" : "text-blue-700"
                              }`}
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
                        className={`relative flex flex-col items-center justify-between rounded-2xl p-2.5 text-center transition ${
                          selected
                            ? "bg-blue-600 text-white shadow-md ring-2 ring-blue-600 ring-offset-1"
                            : inUse
                              ? "bg-sky-100/90 text-gray-900 hover:bg-sky-200/80"
                              : "border border-gray-100 bg-white text-gray-800 hover:border-blue-200 hover:bg-gray-50"
                        }`}
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setTable(item);
                          setTableError(null);
                        }}
                      >
                        {hasPendingQr && (
                          <span
                            className="absolute top-1.5 right-1.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-orange-500 text-white"
                            title="Có đơn mới từ QR"
                          >
                            <Bell className="h-2.5 w-2.5" />
                          </span>
                        )}

                        <div className="relative mt-0.5 flex h-16 w-full items-center justify-center">
                          {/* Chairs */}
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

                          {/* Table top */}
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
                  <p className="text-xs text-amber-700">Chưa có bàn nào đang mở. Hãy tạo hoặc mở bàn trong trang Admin.</p>
                )}
              </>
            )}
          </div>
        )}

        {trackedOrder ? (
          <CustomerOrderStatusCard
            order={trackedOrder}
            onDismiss={() => {
              setTrackedOrder(null);
              setTrackedOrderId(null);
              setOrderCode(null);
              try {
                window.sessionStorage.removeItem(`himlam_order_${token || "staff"}`);
              } catch {
                // Ignore
              }
            }}
          />
        ) : (
          orderCode && (
            <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm text-emerald-900 shadow-sm">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div className="flex-1">
                Đã gửi order <strong>{orderCode}</strong>! Bếp sẽ chế biến trong ít phút.
                <button
                  className="ml-2 font-bold text-emerald-700 underline"
                  type="button"
                  onClick={() => setOrderCode(null)}
                >
                  Đặt thêm món
                </button>
              </div>
            </div>
          )
        )}

        {displayedCategories.map((category) => (
          <section key={category.id}>
            <h2 className="mb-3 flex items-center gap-2 text-base font-extrabold text-[#8F1914]">
              <span className="h-4 w-1 rounded-full bg-[#F8D54B]" />
              {category.name}
            </h2>
            <div className="space-y-3">
              {filteredProducts
                .filter((product) => product.categoryId === category.id)
                .map((product) => {
                  const line = cart.find((item) => item.product.id === product.id);
                  return (
                    <div
                      className={`flex items-center gap-3.5 rounded-2xl border bg-white p-3.5 shadow-sm transition ${
                        line ? "border-amber-400 ring-2 ring-amber-100" : "border-amber-900/10"
                      }`}
                      key={product.id}
                    >
                      <ProductThumb name={product.name} url={product.imageUrl} />
                      <div className="min-w-0 flex-1">
                        <h3 className="text-[15px] font-bold leading-snug text-gray-900">{product.name}</h3>
                        {product.nameJa && (
                          <p className="mt-0.5 text-xs font-semibold text-amber-800/90 sm:text-sm">{product.nameJa}</p>
                        )}
                        {product.description && (
                          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-gray-500">{product.description}</p>
                        )}
                        {product.descriptionJa && (
                          <p className="line-clamp-1 text-xs text-gray-400">{product.descriptionJa}</p>
                        )}
                        <p className="mt-1.5 text-base font-extrabold text-[#9E1B16]">
                          {formatMoney(product.price, product.currency)}
                        </p>
                      </div>
                      {!product.isAvailable ? (
                        <span className="shrink-0 rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-400">
                          Hết món
                        </span>
                      ) : !canAddToCart ? null : line ? (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <QtyButton label="Giảm" onClick={() => changeQty(product, -1)}>
                            <Minus className="h-4 w-4" />
                          </QtyButton>
                          <span className="w-6 text-center text-sm font-bold text-gray-900">{line.quantity}</span>
                          <QtyButton label="Tăng" onClick={() => changeQty(product, 1)}>
                            <Plus className="h-4 w-4" />
                          </QtyButton>
                        </div>
                      ) : (
                        <button
                          className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-xl bg-[#9E1B16] px-3.5 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#861612] active:scale-95"
                          type="button"
                          onClick={() => changeQty(product, 1)}
                        >
                          <Plus className="h-4 w-4" />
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

function CustomerOrderStatusCard({ order, onDismiss }: { order: Order; onDismiss: () => void }) {
  const cancelledItems = order.items.filter((item) => item.status === "cancelled");
  const activeItems = order.items.filter((item) => item.status !== "cancelled");
  const currentTotal = formatCurrencyTotals(
    activeItems.map((item) => ({
      amount: Number.isFinite(item.totalPrice) ? item.totalPrice : item.unitPrice * item.quantity,
      currency: item.currency ?? order.currency,
    })),
    order.currency,
  );
  const isOrderCancelled = order.status === "cancelled";

  return (
    <section
      className={`overflow-hidden rounded-2xl border bg-white shadow-sm ${
        isOrderCancelled || cancelledItems.length > 0 ? "border-red-300" : "border-emerald-200"
      }`}
    >
      <div
        className={`flex items-center justify-between gap-2 px-4 py-3 ${
          isOrderCancelled
            ? "bg-red-50 text-red-900"
            : cancelledItems.length > 0
              ? "bg-amber-50 text-amber-950"
              : "bg-emerald-50 text-emerald-900"
        }`}
      >
        <div className="flex items-center gap-2 text-sm font-bold">
          {isOrderCancelled || cancelledItems.length > 0 ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          )}
          <span>
            Đơn {order.orderCode} · {orderStatusLabel[order.status]}
          </span>
        </div>
        <button
          aria-label="Đóng thông báo đơn"
          className="rounded-lg p-1 text-gray-500 hover:bg-black/5"
          type="button"
          onClick={onDismiss}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-2.5 p-4 text-sm">
        {isOrderCancelled ? (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
            Đơn hàng này đã bị bếp hủy (hết nguyên liệu). Quý khách vui lòng chọn món khác nhé!
          </p>
        ) : cancelledItems.length > 0 ? (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
            Bếp đã hủy {cancelledItems.length} món do hết nguyên liệu:{" "}
            <strong>{cancelledItems.map((item) => item.productName).join(", ")}</strong>. Tiền món đã được trừ khỏi hóa đơn.
          </p>
        ) : null}

        <div className="divide-y divide-gray-100 rounded-xl border border-gray-100 bg-gray-50/70 px-3">
          {order.items.map((item, idx) => {
            const isCancelled = item.status === "cancelled";
            return (
              <div className="flex items-center justify-between gap-2 py-2 text-xs sm:text-sm" key={`${item.productId}-${idx}`}>
                <div className="min-w-0 flex-1">
                  <div className={isCancelled ? "text-gray-400 line-through" : "font-medium text-gray-900"}>
                    {item.quantity}× {item.productName}
                  </div>
                  {item.productNameJa && (
                    <div className={`text-xs ${isCancelled ? "text-gray-400 line-through" : "text-amber-800/80"}`}>
                      {item.productNameJa}
                    </div>
                  )}
                </div>
                {isCancelled ? (
                  <span className="shrink-0 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">
                    Bếp đã hủy
                  </span>
                ) : (
                  <span className="shrink-0 font-semibold text-gray-800">
                    {formatMoney(item.totalPrice, item.currency ?? order.currency)}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {!isOrderCancelled && (
          <div className="flex items-center justify-between pt-1 text-sm">
            <span className="text-gray-500">Tổng tiền hiện tại</span>
            <span className="text-base font-extrabold text-[#9E1B16]">{currentTotal}</span>
          </div>
        )}
      </div>
    </section>
  );
}

function QtyButton({ children, label, onClick }: { children: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      aria-label={label}
      className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#9E1B16] text-white shadow-sm transition hover:bg-[#861612] active:scale-95"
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
      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-300">
        <UtensilsCrossed className="h-7 w-7" />
      </div>
    );
  }
  return (
    // External menu photos are arbitrary URLs, so a plain image is intentional.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt={name}
      className="h-20 w-20 shrink-0 rounded-xl border border-amber-900/10 object-cover"
      referrerPolicy="no-referrer"
      src={url}
      onError={() => setFailedUrl(url)}
    />
  );
}

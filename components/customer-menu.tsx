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
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import { ChevronDown, ChevronUp, QrCode, ShieldCheck, ShoppingBag } from "lucide-react";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { bySortName, formatCurrencyTotals, formatMoney } from "@/lib/format";
import { roleLabel } from "@/lib/labels";
import { createOrderCode } from "@/lib/orders";
import { useSession } from "@/lib/session";
import type { Category, Currency, OrderItem, Product, Table } from "@/types";

type CartLine = { product: Product; quantity: number; note: string };

export function CustomerMenu() {
  const searchParams = useSearchParams();
  const token = searchParams.get("t")?.trim() ?? "";
  const preselectedTableId = searchParams.get("tableId")?.trim() ?? "";
  const { profile, ready: sessionReady } = useSession();
  const isStaff = Boolean(sessionReady && profile && profile.isActive);

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [staffTables, setStaffTables] = useState<Table[]>([]);
  const [table, setTable] = useState<Table | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tableError, setTableError] = useState<string | null>(null);
  const [orderCode, setOrderCode] = useState<string | null>(null);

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
    let active = true;
    const loadStaffTables = async () => {
      try {
        const tablesSnap = await getDocs(collection(db, "tables"));
        if (!active) return;
        const activeTables = tablesSnap.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Table)
          .filter((item) => item.isActive)
          .sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, "vi", { numeric: true }));
        setStaffTables(activeTables);
        if (!token && preselectedTableId) {
          const matched = activeTables.find((item) => item.id === preselectedTableId) ?? null;
          if (matched) setTable(matched);
        }
      } catch {
        if (active) setStaffTables([]);
      }
    };
    void loadStaffTables();
    return () => {
      active = false;
    };
  }, [isStaff, preselectedTableId, token]);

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
      try {
        await updateDoc(doc(db, "tables", table.id), {
          status: "occupied",
          currentOrderId: orderRef.id,
        });
      } catch {
        // Order is already saved; table status will still reflect active orders in Admin.
      }
      setOrderCode(code);
      setCart([]);
      setCartOpen(false);
      setNote("");
    } catch (submitError) {
      setError(firebaseMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="p-8 text-center text-gray-500">Đang tải menu...</div>;

  return (
    <div className={`min-h-screen bg-gray-50 ${canAddToCart ? "pb-40" : "pb-12"}`}>
      <header className="sticky top-0 z-10 border-b bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-4">
          <div className="min-w-0">
            <h1 className="truncate text-lg font-bold text-orange-600">Him Lam Restaurants - ベトナム料理</h1>
            <p className="text-sm text-gray-500">
              {canOrder && table
                ? `${table.tableName} · Bàn ${table.tableNumber}`
                : isStaff
                  ? "Chế độ nhân viên · Chọn bàn để lên đơn"
                  : "Thực đơn quán · Chỉ xem"}
            </p>
          </div>
          {canAddToCart ? (
            <button
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-orange-50 px-3 py-1.5 text-sm font-semibold text-orange-600 transition hover:bg-orange-100 disabled:opacity-50"
              disabled={count === 0}
              type="button"
              onClick={() => setCartOpen((prev) => !prev)}
            >
              <ShoppingBag className="h-4 w-4" />
              <span>Giỏ: {count}</span>
            </button>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
              <QrCode className="h-3.5 w-3.5" />
              Chỉ xem
            </span>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-6 px-4 py-6">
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
          <div className="flex items-start gap-3 rounded-2xl border border-orange-200 bg-orange-50/80 px-4 py-3.5 text-sm text-orange-950">
            <QrCode className="mt-0.5 h-5 w-5 shrink-0 text-orange-600" />
            <div>
              <p className="font-semibold">Chế độ xem thực đơn</p>
              <p className="mt-0.5 text-orange-800">
                Để tránh đơn ảo, chức năng đặt món chỉ mở khi bạn <strong>quét mã QR đặt tại bàn ở quán</strong>.
              </p>
            </div>
          </div>
        )}
        {staffModeOrdering && profile && (
          <div className="space-y-3 rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-800">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <span>
                  Lên đơn giúp khách ({profile.displayName} · {roleLabel[profile.role]})
                </span>
              </div>
              <Link
                className="text-xs font-semibold text-orange-600 hover:underline"
                href={profile.role === "kitchen" ? "/kitchen" : "/admin"}
              >
                ← Về trang {profile.role === "kitchen" ? "Bếp" : "Admin"}
              </Link>
            </div>
            {tableError && <p className="text-xs text-amber-700">{tableError} Bạn vẫn có thể chọn bàn bên dưới:</p>}
            <label className="block text-sm font-medium text-gray-700">
              Chọn bàn
              <select
                className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-orange-400"
                value={table?.id ?? ""}
                onChange={(event) => {
                  const chosen = staffTables.find((item) => item.id === event.target.value) ?? null;
                  setTable(chosen);
                  setTableError(null);
                }}
              >
                <option value="">-- Chọn số bàn để lên đơn --</option>
                {staffTables.map((item) => (
                  <option key={item.id} value={item.id}>
                    Bàn {item.tableNumber} · {item.tableName}
                  </option>
                ))}
              </select>
            </label>
            {staffTables.length === 0 && (
              <p className="text-xs text-amber-700">Chưa có bàn nào đang mở. Hãy tạo hoặc mở bàn trong trang Admin.</p>
            )}
          </div>
        )}

        {orderCode && (
          <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            Đã gửi order <strong>{orderCode}</strong>. Bếp sẽ nhận trong ít phút.
            <button className="ml-2 underline" type="button" onClick={() => setOrderCode(null)}>
              Đặt tiếp
            </button>
          </div>
        )}

        {visibleCategories.map((category) => (
          <section key={category.id}>
            <h2 className="mb-3 text-lg font-semibold">{category.name}</h2>
            <div className="space-y-3">
              {products
                .filter((product) => product.categoryId === category.id)
                .map((product) => {
                  const line = cart.find((item) => item.product.id === product.id);
                  return (
                    <div className="flex items-center gap-4 rounded-xl bg-white p-4 shadow-sm" key={product.id}>
                      <ProductThumb name={product.name} url={product.imageUrl} />
                      <div className="min-w-0 flex-1">
                        <h3 className="font-medium text-gray-900">{product.name}</h3>
                        {product.nameJa && <p className="mt-0.5 text-sm font-medium text-amber-800/90">{product.nameJa}</p>}
                        {product.description && <p className="mt-0.5 text-sm text-gray-500">{product.description}</p>}
                        {product.descriptionJa && <p className="text-sm text-gray-400">{product.descriptionJa}</p>}
                        <p className="mt-1 font-semibold text-orange-600">{formatMoney(product.price, product.currency)}</p>
                      </div>
                      {!product.isAvailable ? (
                        <span className="text-sm text-gray-400">Hết món</span>
                      ) : !canAddToCart ? null : line ? (
                        <div className="flex items-center gap-2">
                          <QtyButton label="Giảm" onClick={() => changeQty(product, -1)}>-</QtyButton>
                          <span className="w-6 text-center font-medium">{line.quantity}</span>
                          <QtyButton label="Tăng" onClick={() => changeQty(product, 1)}>+</QtyButton>
                        </div>
                      ) : (
                        <button className="rounded-lg bg-orange-500 px-4 py-2 text-sm text-white" type="button" onClick={() => changeQty(product, 1)}>
                          Thêm
                        </button>
                      )}
                    </div>
                  );
                })}
            </div>
          </section>
        ))}

        {products.length === 0 && !error && (
          <p className="py-12 text-center text-gray-500">Chưa có món. Thêm danh mục và món trong trang Admin.</p>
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
                            <QtyButton label="Giảm" onClick={() => changeQty(line.product, -1)}>-</QtyButton>
                            <span className="w-5 text-center text-sm font-semibold">{line.quantity}</span>
                            <QtyButton label="Tăng" onClick={() => changeQty(line.product, 1)}>+</QtyButton>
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
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <button
                  className="flex min-w-0 items-center gap-2.5 text-left"
                  type="button"
                  onClick={() => setCartOpen((prev) => !prev)}
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-orange-600">
                    {cartOpen ? <ChevronDown className="h-5 w-5" /> : <ChevronUp className="h-5 w-5" />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
                      <span>{count} món</span>
                      <span>·</span>
                      <span className="font-semibold text-orange-600">{cartOpen ? "Thu gọn" : "Xem giỏ & ghi chú"}</span>
                    </div>
                    <div className="truncate text-base font-bold text-orange-600">{totalLabel}</div>
                  </div>
                </button>

                <button
                  className="shrink-0 rounded-xl bg-orange-500 px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-orange-600 disabled:opacity-50"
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

function QtyButton({ children, label, onClick }: { children: string; label: string; onClick: () => void }) {
  return (
    <button aria-label={label} className="h-8 w-8 rounded-lg bg-orange-500 text-white" type="button" onClick={onClick}>
      {children}
    </button>
  );
}

function ProductThumb({ url, name }: { url?: string; name: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!url || failedUrl === url) return null;
  return (
    // External menu photos are arbitrary URLs, so a plain image is intentional.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt={name}
      className="h-16 w-16 shrink-0 rounded-lg object-cover"
      referrerPolicy="no-referrer"
      src={url}
      onError={() => setFailedUrl(url)}
    />
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { addDoc, collection, doc, getDocs, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { bySortName, formatCurrencyTotals, formatMoney, normalizeTableKey } from "@/lib/format";
import { createOrderCode } from "@/lib/orders";
import type { Category, Currency, OrderItem, Product, Table } from "@/types";

type CartLine = { product: Product; quantity: number; note: string };

export function CustomerMenu() {
  const searchParams = useSearchParams();
  const token = searchParams.get("t")?.trim() ?? "";
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [table, setTable] = useState<Table | null>(null);
  const [manualTable, setManualTable] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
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
      if (!firebaseReady) {
        setError(firebaseMessage({ code: "auth/invalid-api-key" }));
        setLoading(false);
        return;
      }
      try {
        const [catSnap, prodSnap, tablesSnap] = await Promise.all([
          getDocs(collection(db, "categories")),
          getDocs(query(collection(db, "products"), where("isActive", "==", true))),
          getDocs(collection(db, "tables")),
        ]);
        if (!active) return;
        setCategories(catSnap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Category).sort(bySortName));
        setProducts(prodSnap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product).sort(bySortName));
        const activeTables = tablesSnap.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Table)
          .filter((item) => item.isActive)
          .sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, "vi", { numeric: true }));
        setTables(activeTables);

        if (token) {
          const found = tablesSnap.docs
            .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Table)
            .find((item) => item.qrToken === token);
          if (!found || !found.isActive) setTableError("Mã bàn không hợp lệ hoặc bàn đang khóa.");
          else setTable(found);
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

  const visibleCategories = useMemo(
    () => categories.filter((category) => category.isActive && products.some((product) => product.categoryId === category.id)),
    [categories, products],
  );

  const tableNumber = table?.tableNumber ?? manualTable.trim();
  const count = cart.reduce((sum, line) => sum + line.quantity, 0);
  const total = cart.reduce((sum, line) => sum + line.product.price * line.quantity, 0);
  const totalLabel = formatCurrencyTotals(
    cart.map((line) => ({ amount: line.product.price * line.quantity, currency: line.product.currency })),
  );

  const changeQty = (product: Product, delta: number) => {
    setCart((current) => {
      const existing = current.find((line) => line.product.id === product.id);
      if (!existing) return delta > 0 ? [...current, { product, quantity: 1, note: "" }] : current;
      const quantity = existing.quantity + delta;
      if (quantity <= 0) return current.filter((line) => line.product.id !== product.id);
      return current.map((line) => (line.product.id === product.id ? { ...line, quantity } : line));
    });
  };

  const placeOrder = async () => {
    if (!tableNumber || cart.length === 0 || submitting) return;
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
      let resolvedTable = table;
      if (!resolvedTable && tableNumber) {
        const inputKey = normalizeTableKey(tableNumber);
        resolvedTable =
          tables.find(
            (item) => normalizeTableKey(item.tableNumber) === inputKey || normalizeTableKey(item.tableName) === inputKey,
          ) ?? null;
      }
      const code = createOrderCode();
      const orderRef = await addDoc(collection(db, "orders"), {
        orderCode: code,
        tableId: resolvedTable?.id ?? "manual",
        tableNumber: resolvedTable?.tableNumber ?? tableNumber,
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
      if (resolvedTable) {
        try {
          await updateDoc(doc(db, "tables", resolvedTable.id), {
            status: "occupied",
            currentOrderId: orderRef.id,
          });
        } catch {
          // Order is already saved; table status will still reflect active orders in Admin.
        }
      }
      setOrderCode(code);
      setCart([]);
      setNote("");
    } catch (submitError) {
      setError(firebaseMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <div className="p-8 text-center text-gray-500">Đang tải menu...</div>;

  return (
    <div className="min-h-screen bg-gray-50 pb-40">
      <header className="sticky top-0 z-10 border-b bg-white">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-4 py-4">
          <div>
            <h1 className="text-lg font-bold text-orange-600">Him Lam Restaurants - ベトナム料理</h1>
            <p className="text-sm text-gray-500">{table ? `${table.tableName} · Bàn ${table.tableNumber}` : "Menu · Chưa gắn bàn"}</p>
          </div>
          <div className="font-medium text-orange-600">Giỏ: {count}</div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-6 px-4 py-6">
        {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        {tableError && <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{tableError}</p>}
        {!token && (
          <label className="block rounded-xl bg-white p-4 text-sm shadow-sm">
            Chọn bàn
            {tables.length > 0 ? (
              <select
                className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 outline-none focus:border-orange-400"
                value={table?.id ?? ""}
                onChange={(event) => {
                  const chosen = tables.find((item) => item.id === event.target.value) ?? null;
                  setTable(chosen);
                }}
              >
                <option value="">-- Chọn số bàn --</option>
                {tables.map((item) => (
                  <option key={item.id} value={item.id}>
                    Bàn {item.tableNumber} · {item.tableName}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 outline-none focus:border-orange-400"
                placeholder="Nhập số bàn, hoặc quét QR trên bàn"
                value={manualTable}
                onChange={(event) => setManualTable(event.target.value)}
              />
            )}
          </label>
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
                        {product.nameJa && <p className="text-xs font-medium text-amber-800/80">{product.nameJa}</p>}
                        {product.description && <p className="mt-0.5 text-sm text-gray-500">{product.description}</p>}
                        {product.descriptionJa && <p className="text-xs text-gray-400">{product.descriptionJa}</p>}
                        <p className="mt-1 font-semibold text-orange-600">{formatMoney(product.price, product.currency)}</p>
                      </div>
                      {!product.isAvailable ? (
                        <span className="text-sm text-gray-400">Hết món</span>
                      ) : line ? (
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

      {cart.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 border-t bg-white p-4 shadow-lg">
          <div className="mx-auto max-w-2xl space-y-3">
            {cart.map((line) => (
              <div className="flex items-center gap-3 text-sm" key={line.product.id}>
                <div className="flex-1">
                  <div className="font-medium">{line.product.name}</div>
                  {line.product.nameJa && <div className="text-xs text-amber-800/80">{line.product.nameJa}</div>}
                  <input
                    className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-1 text-xs outline-none focus:border-orange-400"
                    placeholder="Ghi chú món, ví dụ ít cay"
                    value={line.note}
                    onChange={(event) =>
                      setCart((current) => current.map((item) => (item.product.id === line.product.id ? { ...item, note: event.target.value } : item)))
                    }
                  />
                </div>
                <span className="whitespace-nowrap text-gray-500">
                  {line.quantity} × {formatMoney(line.product.price, line.product.currency)}
                </span>
              </div>
            ))}
            <input
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-orange-400"
              placeholder="Ghi chú chung cho bếp"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <div className="flex items-center justify-between">
              <div>
                <div className="font-medium">{count} món</div>
                <div className="font-bold text-orange-600">{totalLabel}</div>
              </div>
              <button
                className="rounded-xl bg-orange-500 px-6 py-3 font-medium text-white disabled:opacity-50"
                disabled={submitting || !tableNumber || Boolean(tableError)}
                type="button"
                onClick={placeOrder}
              >
                {submitting ? "Đang gửi..." : tableNumber ? "Gửi order" : "Nhập số bàn"}
              </button>
            </div>
          </div>
        </div>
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

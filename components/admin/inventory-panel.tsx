"use client";

import { useEffect, useMemo, useState } from "react";
import { addDoc, collection, deleteDoc, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import { useForm, useWatch, type FieldPath, type UseFormReturn } from "react-hook-form";
import type { ZodError } from "zod";
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Boxes,
  History,
  Package,
  PackageX,
  Pencil,
  Plus,
  Scale,
  Search,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import {
  createdSeconds,
  CURRENCIES,
  DEFAULT_CURRENCY,
  formatAge,
  formatCurrencyTotals,
  formatMoney,
  isDecimalCurrency,
} from "@/lib/format";
import { roleLabel } from "@/lib/labels";
import { inventoryItemSchema, type InventoryItemForm } from "@/lib/schemas";
import { useSession } from "@/lib/session";
import type { InventoryItem, InventoryLog } from "@/types";
import { inputClass, primaryButtonClass } from "@/components/ui";

const INVENTORY_CATEGORIES = [
  "Thịt & Hải sản",
  "Rau củ",
  "Gia vị",
  "Đồ khô",
  "Đồ uống",
  "Bao bì",
  "Khác",
] as const;

const COMMON_UNITS = ["kg", "g", "lít", "ml", "chai", "lon", "gói", "hộp", "bó", "cái"] as const;

const emptyItem: InventoryItemForm = {
  name: "",
  category: "Thịt & Hải sản",
  unit: "kg",
  quantity: 0,
  minStock: 5,
  unitCost: 0,
  currency: DEFAULT_CURRENCY,
  supplier: "",
};

type StockView = "stock" | "history";
type StockStatusFilter = "all" | "low" | "out" | "ok";
type MoveModalState = { item: InventoryItem; type: "in" | "out" | "adjust" } | null;

export function InventoryPanel() {
  const profile = useSession((state) => state.profile);
  const isAdmin = profile?.role === "owner" || profile?.role === "admin";

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [logs, setLogs] = useState<InventoryLog[]>([]);
  const [view, setView] = useState<StockView>("stock");
  const [statusFilter, setStatusFilter] = useState<StockStatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [moveModal, setMoveModal] = useState<MoveModalState>(null);
  const [moveQty, setMoveQty] = useState<string>("");
  const [moveNote, setMoveNote] = useState<string>("");
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );
  const [success, setSuccess] = useState<string | null>(null);

  const form = useForm<InventoryItemForm>({ defaultValues: emptyItem });
  const selectedCurrency = useWatch({ control: form.control, name: "currency" }) ?? DEFAULT_CURRENCY;

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubItems = onSnapshot(
      collection(db, "inventory"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as InventoryItem);
        setItems(data.sort((a, b) => a.name.localeCompare(b.name, "vi")));
      },
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    const unsubLogs = onSnapshot(
      collection(db, "inventoryLogs"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as InventoryLog);
        setLogs(data.sort((a, b) => createdSeconds(b.createdAt) - createdSeconds(a.createdAt)));
      },
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    return () => {
      unsubItems();
      unsubLogs();
    };
  }, []);

  const summary = useMemo(() => {
    let low = 0;
    let out = 0;
    let ok = 0;
    const valueEntries: { amount: number; currency?: InventoryItem["currency"] }[] = [];

    for (const item of items) {
      if (item.quantity <= 0) out += 1;
      else if (item.quantity <= item.minStock) low += 1;
      else ok += 1;

      valueEntries.push({
        amount: item.quantity * item.unitCost,
        currency: item.currency ?? DEFAULT_CURRENCY,
      });
    }

    return {
      total: items.length,
      low,
      out,
      ok,
      totalValueLabel: formatCurrencyTotals(valueEntries, DEFAULT_CURRENCY),
    };
  }, [items]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== "all" && item.category !== categoryFilter) return false;
      if (statusFilter === "out" && item.quantity > 0) return false;
      if (statusFilter === "low" && !(item.quantity > 0 && item.quantity <= item.minStock)) return false;
      if (statusFilter === "ok" && item.quantity <= item.minStock) return false;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.category.toLowerCase().includes(q) &&
        !(item.supplier ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [categoryFilter, items, searchQuery, statusFilter]);

  const saveItem = form.handleSubmit(async (values) => {
    if (!isAdmin) return;
    form.clearErrors();
    setSuccess(null);
    const parsed = inventoryItemSchema.safeParse(values);
    if (!parsed.success) {
      applyIssues(form, parsed.error);
      return;
    }

    const payload = {
      name: parsed.data.name,
      category: parsed.data.category,
      unit: parsed.data.unit,
      quantity: parsed.data.quantity,
      minStock: parsed.data.minStock,
      unitCost: parsed.data.unitCost,
      currency: parsed.data.currency,
      ...(parsed.data.supplier ? { supplier: parsed.data.supplier } : { supplier: "" }),
      updatedAt: serverTimestamp(),
    };

    try {
      ensureFirebase();
      if (editingId) {
        await updateDoc(doc(db, "inventory", editingId), payload);
        setSuccess(`Đã cập nhật nguyên liệu "${parsed.data.name}".`);
      } else {
        const ref = await addDoc(collection(db, "inventory"), {
          ...payload,
          createdAt: serverTimestamp(),
        });
        if (parsed.data.quantity > 0) {
          await addDoc(collection(db, "inventoryLogs"), {
            itemId: ref.id,
            itemName: parsed.data.name,
            unit: parsed.data.unit,
            type: "in",
            delta: parsed.data.quantity,
            beforeQty: 0,
            afterQty: parsed.data.quantity,
            note: "Khởi tạo tồn đầu kỳ",
            staffName: profile?.displayName ?? "Quản lý",
            staffRole: profile?.role ?? "admin",
            createdAt: serverTimestamp(),
          });
        }
        setSuccess(`Đã thêm nguyên liệu "${parsed.data.name}" vào kho.`);
      }
      setEditingId(null);
      setShowAddForm(false);
      form.reset({ ...emptyItem, category: parsed.data.category, currency: parsed.data.currency });
      setError(null);
    } catch (saveError) {
      setError(firebaseMessage(saveError));
    }
  });

  const openMoveModal = (item: InventoryItem, type: "in" | "out" | "adjust") => {
    setMoveModal({ item, type });
    setMoveQty(type === "adjust" ? String(item.quantity) : "");
    setMoveNote("");
    setError(null);
    setSuccess(null);
  };

  const confirmStockMove = async () => {
    if (!moveModal) return;
    const num = Number(moveQty);
    if (!Number.isFinite(num) || num < 0 || (moveModal.type !== "adjust" && num <= 0)) {
      setError("Vui lòng nhập số lượng hợp lệ.");
      return;
    }

    const beforeQty = moveModal.item.quantity;
    let afterQty = beforeQty;
    let delta = 0;

    if (moveModal.type === "in") {
      afterQty = roundQty(beforeQty + num);
      delta = num;
    } else if (moveModal.type === "out") {
      if (num > beforeQty) {
        setError(`Không đủ tồn kho (hiện còn ${beforeQty} ${moveModal.item.unit}).`);
        return;
      }
      afterQty = roundQty(beforeQty - num);
      delta = -num;
    } else {
      afterQty = roundQty(num);
      delta = roundQty(afterQty - beforeQty);
    }

    setMoving(true);
    try {
      ensureFirebase();
      await updateDoc(doc(db, "inventory", moveModal.item.id), {
        quantity: afterQty,
        updatedAt: serverTimestamp(),
      });
      await addDoc(collection(db, "inventoryLogs"), {
        itemId: moveModal.item.id,
        itemName: moveModal.item.name,
        unit: moveModal.item.unit,
        type: moveModal.type,
        delta,
        beforeQty,
        afterQty,
        ...(moveNote.trim() ? { note: moveNote.trim() } : {}),
        staffName: profile?.displayName ?? "Nhân viên",
        staffRole: profile?.role ?? "cashier",
        createdAt: serverTimestamp(),
      });
      setMoveModal(null);
      setError(null);
      setSuccess(
        moveModal.type === "in"
          ? `Đã nhập +${num} ${moveModal.item.unit} ${moveModal.item.name}.`
          : moveModal.type === "out"
            ? `Đã xuất -${num} ${moveModal.item.unit} ${moveModal.item.name}.`
            : `Đã kiểm kho ${moveModal.item.name}: ${beforeQty} → ${afterQty} ${moveModal.item.unit}.`,
      );
    } catch (moveError) {
      setError(firebaseMessage(moveError));
    } finally {
      setMoving(false);
    }
  };

  const removeItem = async (item: InventoryItem) => {
    if (!isAdmin) return;
    if (!window.confirm(`Xóa nguyên liệu "${item.name}" khỏi kho?`)) return;
    try {
      ensureFirebase();
      await deleteDoc(doc(db, "inventory", item.id));
      if (editingId === item.id) {
        setEditingId(null);
        setShowAddForm(false);
        form.reset(emptyItem);
      }
      setError(null);
    } catch (deleteError) {
      setError(firebaseMessage(deleteError));
    }
  };

  return (
    <div className="space-y-5">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {success && <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{success}</p>}

      {/* Top 4 KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-blue-100/80 bg-gradient-to-br from-white via-white to-blue-50/90 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-blue-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Tổng mặt hàng</span>
                <Boxes className="h-4 w-4 text-blue-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.total}</div>
              <p className="mt-0.5 text-xs text-gray-500">{summary.ok} mặt hàng ổn định</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-100/80 bg-gradient-to-br from-white via-white to-amber-50/90 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-amber-500" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Sắp hết hàng</span>
                <AlertTriangle className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-amber-700">{summary.low}</div>
              <p className="mt-0.5 text-xs text-gray-500">Dưới định mức cảnh báo</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-red-100/80 bg-gradient-to-br from-white via-white to-red-50/90 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-red-500" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Hết hàng</span>
                <PackageX className="h-4 w-4 text-red-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-red-600">{summary.out}</div>
              <p className="mt-0.5 text-xs text-gray-500">Cần nhập bổ sung ngay</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-gradient-to-br from-white via-white to-emerald-50/90 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-emerald-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Giá trị tồn kho</span>
                <Wallet className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.totalValueLabel}</div>
              <p className="mt-0.5 text-xs text-gray-500">Ước tính theo giá nhập</p>
            </div>
          </div>
        </div>
      </div>

      {/* Role banner + View Switcher + Add Button */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-100 bg-white p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={
              view === "stock"
                ? "inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm"
                : "inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
            }
            type="button"
            onClick={() => setView("stock")}
          >
            <Package className="h-4 w-4" />
            Tồn kho ({items.length})
          </button>
          <button
            className={
              view === "history"
                ? "inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm"
                : "inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
            }
            type="button"
            onClick={() => setView("history")}
          >
            <History className="h-4 w-4" />
            Lịch sử xuất nhập ({logs.length})
          </button>
          {!isAdmin && (
            <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800">
              Quyền nhân viên: Xem kho & Nhập/Xuất kho
            </span>
          )}
        </div>

        {isAdmin && view === "stock" && (
          <button
            className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-orange-600"
            type="button"
            onClick={() => {
              if (showAddForm && !editingId) {
                setShowAddForm(false);
              } else {
                setEditingId(null);
                form.reset(emptyItem);
                setShowAddForm(true);
              }
            }}
          >
            <Plus className="h-4 w-4" />
            {showAddForm && !editingId ? "Ẩn form" : "Thêm nguyên liệu"}
          </button>
        )}
      </div>

      {/* Add / Edit Form (Admin & Owner only) */}
      {isAdmin && showAddForm && view === "stock" && (
        <section
          className={`rounded-2xl border bg-white p-5 shadow-sm ${
            editingId ? "border-orange-300 ring-2 ring-orange-100" : "border-gray-100"
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-gray-100 pb-3">
            <h2 className="flex items-center gap-2 text-sm font-bold text-gray-900">
              {editingId ? <Pencil className="h-4 w-4 text-orange-500" /> : <Plus className="h-4 w-4 text-orange-500" />}
              {editingId ? "Chỉnh sửa nguyên liệu" : "Thêm nguyên liệu mới vào kho"}
            </h2>
            <button
              className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-600 hover:bg-gray-200"
              type="button"
              onClick={() => {
                setEditingId(null);
                setShowAddForm(false);
                form.reset(emptyItem);
              }}
            >
              <X className="h-3.5 w-3.5" />
              Đóng
            </button>
          </div>

          <form className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" onSubmit={saveItem}>
            <label className="text-sm text-gray-700">
              Tên nguyên liệu *
              <input className={inputClass} placeholder="Ví dụ: Thịt bò tái, Bánh phở" {...form.register("name")} />
              <FieldError message={form.formState.errors.name?.message} />
            </label>

            <label className="text-sm text-gray-700">
              Nhóm kho *
              <select className={inputClass} {...form.register("category")}>
                {INVENTORY_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <FieldError message={form.formState.errors.category?.message} />
            </label>

            <label className="text-sm text-gray-700">
              Đơn vị tính *
              <input
                className={inputClass}
                list="inventory-units"
                placeholder="kg, chai, gói..."
                {...form.register("unit")}
              />
              <datalist id="inventory-units">
                {COMMON_UNITS.map((u) => (
                  <option key={u} value={u} />
                ))}
              </datalist>
              <FieldError message={form.formState.errors.unit?.message} />
            </label>

            <label className="text-sm text-gray-700">
              Tồn kho hiện tại
              <input
                className={inputClass}
                min={0}
                step="any"
                type="number"
                {...form.register("quantity", { valueAsNumber: true })}
              />
              <FieldError message={form.formState.errors.quantity?.message} />
            </label>

            <label className="text-sm text-gray-700">
              Cảnh báo khi tồn ≤
              <input
                className={inputClass}
                min={0}
                step="any"
                type="number"
                {...form.register("minStock", { valueAsNumber: true })}
              />
              <FieldError message={form.formState.errors.minStock?.message} />
            </label>

            <label className="text-sm text-gray-700">
              Giá nhập / đơn vị
              <div className="mt-1 flex gap-2">
                <input
                  className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-orange-400"
                  min={0}
                  step={isDecimalCurrency(selectedCurrency) ? "0.01" : "1"}
                  type="number"
                  {...form.register("unitCost", { valueAsNumber: true })}
                />
                <select
                  aria-label="Đơn vị tiền tệ"
                  className="w-24 shrink-0 rounded-lg border border-gray-200 bg-gray-50 px-2 py-2 text-xs font-medium text-gray-900 outline-none focus:border-orange-400"
                  {...form.register("currency")}
                >
                  {CURRENCIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <FieldError message={form.formState.errors.unitCost?.message} />
            </label>

            <label className="text-sm text-gray-700 sm:col-span-2 lg:col-span-3">
              Nhà cung cấp (tùy chọn)
              <input className={inputClass} placeholder="Ví dụ: Chợ đầu mối Osaka, Công ty ABC..." {...form.register("supplier")} />
            </label>

            <button
              className={`${primaryButtonClass} sm:col-span-2 lg:col-span-3`}
              disabled={form.formState.isSubmitting}
              type="submit"
            >
              {form.formState.isSubmitting ? "Đang lưu..." : editingId ? "Cập nhật nguyên liệu" : "Lưu vào kho"}
            </button>
          </form>
        </section>
      )}

      {/* Stock List View */}
      {view === "stock" && (
        <>
          <div className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-3.5 shadow-sm lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: "Tất cả", count: summary.total },
                  { id: "out", label: "Hết hàng", count: summary.out },
                  { id: "low", label: "Sắp hết", count: summary.low },
                  { id: "ok", label: "Ổn định", count: summary.ok },
                ] as const
              ).map((item) => (
                <button
                  className={
                    statusFilter === item.id
                      ? "inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm"
                      : "inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
                  }
                  key={item.id}
                  type="button"
                  onClick={() => setStatusFilter(item.id)}
                >
                  <span>{item.label}</span>
                  <span
                    className={
                      statusFilter === item.id
                        ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[11px]"
                        : "rounded-full bg-white px-1.5 py-0.5 text-[11px] text-gray-500"
                    }
                  >
                    {item.count}
                  </span>
                </button>
              ))}

              <select
                aria-label="Lọc theo nhóm kho"
                className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium text-gray-700 outline-none focus:border-blue-400"
                value={categoryFilter}
                onChange={(event) => setCategoryFilter(event.target.value)}
              >
                <option value="all">Mọi nhóm kho</option>
                {INVENTORY_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative w-full lg:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                className="w-full rounded-xl border border-gray-200 bg-gray-50 py-1.5 pr-3 pl-9 text-sm outline-none focus:border-blue-400 focus:bg-white"
                placeholder="Tìm nguyên liệu, NCC..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {visibleItems.map((item) => {
              const stockState = item.quantity <= 0 ? "out" : item.quantity <= item.minStock ? "low" : "ok";
              const badge = stockBadge(stockState);
              const totalVal = formatMoney(item.quantity * item.unitCost, item.currency ?? DEFAULT_CURRENCY);

              return (
                <article
                  className={`flex flex-col justify-between gap-3 rounded-2xl border bg-white p-4 shadow-sm transition hover:shadow-md ${
                    stockState === "out"
                      ? "border-red-200"
                      : stockState === "low"
                        ? "border-amber-200"
                        : "border-gray-100"
                  }`}
                  key={item.id}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate font-bold text-gray-900">{item.name}</h3>
                        <span className={badge.className}>{badge.label}</span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                        <span className="rounded-md bg-gray-100 px-2 py-0.5 font-medium text-gray-600">{item.category}</span>
                        <span>Định mức: {item.minStock} {item.unit}</span>
                        {item.supplier && <span>· NCC: {item.supplier}</span>}
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <div className="text-lg font-extrabold text-gray-900">
                        {item.quantity}{" "}
                        <span className="text-xs font-semibold text-gray-500">{item.unit}</span>
                      </div>
                      <div className="text-xs text-gray-400">
                        {formatMoney(item.unitCost, item.currency ?? DEFAULT_CURRENCY)}/{item.unit} · {totalVal}
                      </div>
                    </div>
                  </div>

                  {/* Quick Stock Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
                        type="button"
                        onClick={() => openMoveModal(item, "in")}
                      >
                        <ArrowDownCircle className="h-3.5 w-3.5" />
                        Nhập kho
                      </button>
                      <button
                        className="inline-flex items-center gap-1 rounded-xl bg-orange-50 px-2.5 py-1.5 text-xs font-semibold text-orange-700 transition hover:bg-orange-100 disabled:opacity-40"
                        disabled={item.quantity <= 0}
                        type="button"
                        onClick={() => openMoveModal(item, "out")}
                      >
                        <ArrowUpCircle className="h-3.5 w-3.5" />
                        Xuất kho
                      </button>
                      {isAdmin && (
                        <button
                          className="inline-flex items-center gap-1 rounded-xl bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100"
                          type="button"
                          onClick={() => openMoveModal(item, "adjust")}
                        >
                          <Scale className="h-3.5 w-3.5" />
                          Kiểm kho
                        </button>
                      )}
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-1">
                        <button
                          className="rounded-lg p-1.5 text-gray-500 transition hover:bg-gray-100 hover:text-gray-800"
                          title="Sửa thông tin"
                          type="button"
                          onClick={() => {
                            setEditingId(item.id);
                            setShowAddForm(true);
                            form.reset({
                              name: item.name,
                              category: item.category,
                              unit: item.unit,
                              quantity: item.quantity,
                              minStock: item.minStock,
                              unitCost: item.unitCost,
                              currency: item.currency ?? DEFAULT_CURRENCY,
                              supplier: item.supplier ?? "",
                            });
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          className="rounded-lg p-1.5 text-red-500 transition hover:bg-red-50"
                          title="Xóa nguyên liệu"
                          type="button"
                          onClick={() => void removeItem(item)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {visibleItems.length === 0 && (
            <div className="rounded-2xl border border-dashed border-gray-200 bg-white py-14 text-center text-sm text-gray-500">
              {items.length === 0
                ? isAdmin
                  ? 'Kho chưa có nguyên liệu nào. Bấm "Thêm nguyên liệu" để bắt đầu.'
                  : "Kho chưa có nguyên liệu nào."
                : "Không tìm thấy nguyên liệu phù hợp."}
            </div>
          )}
        </>
      )}

      {/* History Logs View */}
      {view === "history" && (
        <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <h2 className="border-b border-gray-100 pb-3 text-sm font-bold text-gray-900">
            Lịch sử xuất – nhập – kiểm kho gần nhất
          </h2>
          <div className="mt-2 divide-y divide-gray-100">
            {logs.slice(0, 50).map((log) => (
              <div className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm" key={log.id}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={
                        log.type === "in"
                          ? "rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-700"
                          : log.type === "out"
                            ? "rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-semibold text-orange-700"
                            : "rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-700"
                      }
                    >
                      {log.type === "in" ? "Nhập kho" : log.type === "out" ? "Xuất kho" : "Kiểm kho"}
                    </span>
                    <span className="font-semibold text-gray-900">{log.itemName}</span>
                    <span className="text-xs text-gray-400">
                      ({log.beforeQty} → {log.afterQty} {log.unit})
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-gray-500">
                    {log.staffName} ({roleLabel[log.staffRole]})
                    {formatAge(log.createdAt) ? ` · ${formatAge(log.createdAt)} trước` : ""}
                    {log.note ? ` · ${log.note}` : ""}
                  </p>
                </div>
                <span
                  className={`whitespace-nowrap text-sm font-bold ${
                    log.delta > 0 ? "text-emerald-600" : log.delta < 0 ? "text-orange-600" : "text-gray-500"
                  }`}
                >
                  {log.delta > 0 ? `+${log.delta}` : log.delta} {log.unit}
                </span>
              </div>
            ))}
            {logs.length === 0 && (
              <p className="py-10 text-center text-sm text-gray-400">Chưa có lịch sử xuất nhập kho.</p>
            )}
          </div>
        </section>
      )}

      {/* Stock Move Modal */}
      {moveModal && (
        <div
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          onClick={() => setMoveModal(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-gray-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-gray-900">
                  {moveModal.type === "in"
                    ? "Nhập kho"
                    : moveModal.type === "out"
                      ? "Xuất kho"
                      : "Kiểm kho (điều chỉnh tồn)"}
                </h3>
                <p className="text-xs text-gray-500">
                  {moveModal.item.name} · Hiện tồn:{" "}
                  <strong>
                    {moveModal.item.quantity} {moveModal.item.unit}
                  </strong>
                </p>
              </div>
              <button
                aria-label="Đóng"
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                type="button"
                onClick={() => setMoveModal(null)}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <label className="block text-sm font-medium text-gray-700">
                {moveModal.type === "adjust"
                  ? `Số lượng thực tế (${moveModal.item.unit})`
                  : `Số lượng ${moveModal.type === "in" ? "nhập thêm" : "xuất ra"} (${moveModal.item.unit})`}
                <input
                  autoFocus
                  className={inputClass}
                  min={0}
                  placeholder="Nhập số lượng..."
                  step="any"
                  type="number"
                  value={moveQty}
                  onChange={(event) => setMoveQty(event.target.value)}
                />
              </label>

              <label className="block text-sm font-medium text-gray-700">
                Ghi chú (tùy chọn)
                <input
                  className={inputClass}
                  placeholder={
                    moveModal.type === "in"
                      ? "Ví dụ: Nhập hàng sáng nay"
                      : moveModal.type === "out"
                        ? "Ví dụ: Xuất cho bếp nấu ca trưa"
                        : "Ví dụ: Kiểm kê cuối ngày"
                  }
                  value={moveNote}
                  onChange={(event) => setMoveNote(event.target.value)}
                />
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                className="rounded-xl bg-gray-100 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-200"
                type="button"
                onClick={() => setMoveModal(null)}
              >
                Hủy
              </button>
              <button
                className={`rounded-xl px-4 py-2 text-sm font-semibold text-white shadow-sm disabled:opacity-50 ${
                  moveModal.type === "in"
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : moveModal.type === "out"
                      ? "bg-orange-500 hover:bg-orange-600"
                      : "bg-blue-600 hover:bg-blue-700"
                }`}
                disabled={moving}
                type="button"
                onClick={() => void confirmStockMove()}
              >
                {moving ? "Đang lưu..." : "Xác nhận"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function stockBadge(state: "ok" | "low" | "out") {
  if (state === "out") {
    return { label: "Hết hàng", className: "rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700" };
  }
  if (state === "low") {
    return { label: "Sắp hết", className: "rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800" };
  }
  return { label: "Ổn định", className: "rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700" };
}

function roundQty(value: number) {
  return Math.round(value * 1000) / 1000;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <span className="mt-1 block text-xs text-red-600">{message}</span>;
}

function applyIssues(form: UseFormReturn<InventoryItemForm>, error: ZodError<InventoryItemForm>) {
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === "string") form.setError(key as FieldPath<InventoryItemForm>, { message: issue.message });
  }
}

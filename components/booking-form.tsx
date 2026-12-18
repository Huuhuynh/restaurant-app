"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { addDoc, collection, getDocs, query, serverTimestamp, where } from "firebase/firestore";
import { useForm, useWatch, type FieldPath, type UseFormReturn } from "react-hook-form";
import type { ZodError } from "zod";
import {
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  User,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { bySortName, DEFAULT_CURRENCY, formatCurrencyTotals, formatMoney, todayKey } from "@/lib/format";
import { createReservationCode } from "@/lib/orders";
import { reservationSchema, type ReservationForm } from "@/lib/schemas";
import { useStoreSettings } from "@/lib/store-settings";
import type { Category, Currency, Product, ReservationItem } from "@/types";
import { inputClass } from "@/components/ui";

const FACEBOOK_PAGE_ID = "61578926090707";
export const FACEBOOK_PAGE_URL = `https://www.facebook.com/profile.php?id=${FACEBOOK_PAGE_ID}`;

type PreOrderLine = { product: Product; quantity: number; note: string };

interface SubmittedBooking {
  code: string;
  customerName: string;
  phone: string;
  guestCount: number;
  arrivalDate: string;
  arrivalTime: string;
  note: string;
  items: ReservationItem[];
  totalLabel: string;
  messageText: string;
}

export function BookingForm() {
  const settings = useStoreSettings((state) => state.settings);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedCat, setSelectedCat] = useState<string>("all");
  const [cart, setCart] = useState<PreOrderLine[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(firebaseReady);
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );
  const [submitted, setSubmitted] = useState<SubmittedBooking | null>(null);
  const [copied, setCopied] = useState(false);

  const form = useForm<ReservationForm>({
    defaultValues: {
      customerName: "",
      phone: "",
      guestCount: 2,
      arrivalDate: todayKey(),
      arrivalTime: "18:00",
      note: "",
    },
  });
  const guestCount = useWatch({ control: form.control, name: "guestCount" });
  const safeGuestCount = Number.isFinite(guestCount) && guestCount >= 1 ? Math.floor(guestCount) : 1;

  useEffect(() => {
    if (!firebaseReady) return;
    let active = true;
    void Promise.all([
      getDocs(collection(db, "categories")),
      getDocs(query(collection(db, "products"), where("isActive", "==", true))),
    ])
      .then(([catSnap, prodSnap]) => {
        if (!active) return;
        const cats = catSnap.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Category)
          .filter((item) => item.isActive)
          .sort(bySortName);
        const prods = prodSnap.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product)
          .filter((item) => item.isAvailable)
          .sort(bySortName);
        setCategories(cats);
        setProducts(prods);
      })
      .catch((loadError) => {
        if (active) setError(firebaseMessage(loadError));
      })
      .finally(() => {
        if (active) setLoadingMenu(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const visibleCategories = useMemo(
    () => categories.filter((cat) => products.some((prod) => prod.categoryId === cat.id)),
    [categories, products],
  );

  const visibleProducts = useMemo(() => {
    if (selectedCat === "all") return products;
    return products.filter((prod) => prod.categoryId === selectedCat);
  }, [products, selectedCat]);

  const itemCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const totalAmount = cart.reduce((sum, line) => sum + line.product.price * line.quantity, 0);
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

  const onSubmit = form.handleSubmit(async (values) => {
    form.clearErrors();
    setError(null);
    const parsed = reservationSchema.safeParse(values);
    if (!parsed.success) {
      applyIssues(form, parsed.error);
      return;
    }

    const items: ReservationItem[] = cart.map((line) => {
      const currency: Currency = line.product.currency ?? DEFAULT_CURRENCY;
      const item: ReservationItem = {
        productId: line.product.id,
        productName: line.product.name,
        ...(line.product.nameJa?.trim() ? { productNameJa: line.product.nameJa.trim() } : {}),
        quantity: line.quantity,
        unitPrice: line.product.price,
        totalPrice: line.product.price * line.quantity,
        currency,
      };
      if (line.note.trim()) item.note = line.note.trim();
      return item;
    });

    const distinctCurrencies = new Set(items.map((item) => item.currency ?? DEFAULT_CURRENCY));
    const reservationCurrency: Currency | undefined =
      distinctCurrencies.size === 1 ? [...distinctCurrencies][0] : DEFAULT_CURRENCY;

    const code = createReservationCode();
    const summaryTotalLabel = items.length > 0 ? totalLabel : formatMoney(0, DEFAULT_CURRENCY);

    try {
      ensureFirebase();
      await addDoc(collection(db, "reservations"), {
        reservationCode: code,
        customerName: parsed.data.customerName,
        phone: parsed.data.phone,
        guestCount: parsed.data.guestCount,
        arrivalDate: parsed.data.arrivalDate,
        arrivalTime: parsed.data.arrivalTime,
        ...(parsed.data.note ? { note: parsed.data.note } : {}),
        items,
        totalAmount,
        ...(reservationCurrency ? { currency: reservationCurrency } : {}),
        status: "pending",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const messageText = buildFacebookMessage({
        code,
        customerName: parsed.data.customerName,
        phone: parsed.data.phone,
        guestCount: parsed.data.guestCount,
        arrivalDate: parsed.data.arrivalDate,
        arrivalTime: parsed.data.arrivalTime,
        note: parsed.data.note,
        items,
        totalLabel: summaryTotalLabel,
      });

      setSubmitted({
        code,
        customerName: parsed.data.customerName,
        phone: parsed.data.phone,
        guestCount: parsed.data.guestCount,
        arrivalDate: parsed.data.arrivalDate,
        arrivalTime: parsed.data.arrivalTime,
        note: parsed.data.note,
        items,
        totalLabel: summaryTotalLabel,
        messageText,
      });
      setCart([]);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (submitError) {
      setError(firebaseMessage(submitError));
    }
  });

  return (
    <div className="min-h-screen bg-[#FDFBF7] pb-16 text-gray-900">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-amber-900/10 bg-[#FDFBF7]/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3.5">
          <Link className="inline-flex items-center gap-2 text-sm font-semibold text-gray-700 hover:text-[#9E1B16]" href="/">
            <ArrowLeft className="h-4 w-4" />
            <span>Trang chủ</span>
          </Link>
          <div className="text-right leading-tight">
            <div className="text-sm font-bold text-[#8F1914]">{settings.name}</div>
            <div className="text-[11px] font-medium text-amber-800/80">
              {settings.features.bilingualJa ? "Đặt bàn · ご予約" : "Đặt bàn trước"}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6">
        {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

        {/* Success Confirmation & Messenger Send Card */}
        {submitted ? (
          <section className="overflow-hidden rounded-3xl border border-emerald-200 bg-white shadow-xl">
            <div className="bg-gradient-to-r from-emerald-600 to-teal-600 px-6 py-6 text-white">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-8 w-8 shrink-0" />
                <div>
                  <h1 className="text-xl font-bold">Đã gửi đặt bàn thành công!</h1>
                  <p className="text-sm text-emerald-50">
                    Mã đặt bàn <strong>{submitted.code}</strong> đã được chuyển ngay tới quản lý quán.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-5 p-6">
              <div className="grid gap-3 rounded-2xl bg-gray-50 p-4 text-sm sm:grid-cols-2">
                <div>
                  <span className="text-xs text-gray-500">Người đặt</span>
                  <div className="font-semibold text-gray-900">{submitted.customerName}</div>
                </div>
                <div>
                  <span className="text-xs text-gray-500">Số điện thoại</span>
                  <div className="font-semibold text-gray-900">{submitted.phone}</div>
                </div>
                <div>
                  <span className="text-xs text-gray-500">Thời gian đến</span>
                  <div className="font-semibold text-gray-900">
                    {submitted.arrivalTime} · {submitted.arrivalDate}
                  </div>
                </div>
                <div>
                  <span className="text-xs text-gray-500">Số lượng khách</span>
                  <div className="font-semibold text-gray-900">{submitted.guestCount} khách</div>
                </div>
                {submitted.note && (
                  <div className="sm:col-span-2">
                    <span className="text-xs text-gray-500">Ghi chú</span>
                    <div className="font-medium text-amber-800">{submitted.note}</div>
                  </div>
                )}
              </div>

              {submitted.items.length > 0 && (
                <div>
                  <h2 className="text-sm font-bold text-gray-800">Món đã đặt trước</h2>
                  <div className="mt-2 divide-y divide-gray-100 rounded-2xl border border-gray-100 bg-white px-4">
                    {submitted.items.map((item, idx) => (
                      <div className="flex items-center justify-between gap-3 py-2.5 text-sm" key={`${item.productId}-${idx}`}>
                        <div>
                          <div className="font-medium text-gray-900">
                            {item.quantity}× {item.productName}
                          </div>
                          {item.productNameJa && <div className="text-xs text-amber-800/80">{item.productNameJa}</div>}
                        </div>
                        <span className="font-semibold text-gray-800">{formatMoney(item.totalPrice, item.currency)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 flex items-center justify-between px-1 text-sm font-bold">
                    <span>Tạm tính</span>
                    <span className="text-base text-orange-600">{submitted.totalLabel}</span>
                  </div>
                </div>
              )}

              {/* Facebook Fanpage Messenger Box */}
              <div className="rounded-2xl border border-blue-200 bg-blue-50/70 p-4">
                <h2 className="flex items-center gap-2 text-sm font-bold text-blue-900">
                  <MessageCircle className="h-4 w-4 text-blue-600" />
                  Gửi xác nhận sang Fanpage Facebook của quán
                </h2>
                <p className="mt-1 text-xs text-blue-800/80">
                  Bấm nút bên dưới để mở Messenger Fanpage (nội dung đặt bàn được tự động điền sẵn & sao chép sẵn để bạn dán nếu cần).
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <a
                    className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700"
                    href={`https://m.me/${FACEBOOK_PAGE_ID}?text=${encodeURIComponent(submitted.messageText)}`}
                    rel="noreferrer"
                    target="_blank"
                    onClick={() => {
                      void navigator.clipboard?.writeText(submitted.messageText).catch(() => {});
                    }}
                  >
                    <MessageCircle className="h-4 w-4" />
                    Gửi qua Messenger Fanpage
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <button
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2.5 text-xs font-semibold text-blue-700 ring-1 ring-blue-200 transition hover:bg-blue-100/50"
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(submitted.messageText);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 2000);
                    }}
                  >
                    {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                    {copied ? "Đã chép nội dung" : "Sao chép nội dung"}
                  </button>
                  <a
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2.5 text-xs font-semibold text-gray-700 ring-1 ring-gray-200 transition hover:bg-gray-50"
                    href={FACEBOOK_PAGE_URL}
                    rel="noreferrer"
                    target="_blank"
                  >
                    Mở Fanpage
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>

              <div className="flex flex-wrap justify-between gap-3 pt-1">
                <button
                  className="rounded-xl bg-gray-100 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-200"
                  type="button"
                  onClick={() => {
                    setSubmitted(null);
                    form.reset({
                      customerName: "",
                      phone: "",
                      guestCount: 2,
                      arrivalDate: todayKey(),
                      arrivalTime: "18:00",
                      note: "",
                    });
                  }}
                >
                  Đặt bàn khác
                </button>
                <Link
                  className="rounded-xl bg-[#9E1B16] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#861612]"
                  href="/"
                >
                  Về trang chủ
                </Link>
              </div>
            </div>
          </section>
        ) : (
          <form className="space-y-6" noValidate onSubmit={onSubmit}>
            {/* Title Banner */}
            <section className="rounded-3xl border border-amber-200 bg-gradient-to-r from-[#F8D54B]/40 via-amber-50 to-white p-5 sm:p-6">
              <h1 className="text-2xl font-extrabold text-[#8F1914]">Đặt bàn & Đặt món trước</h1>
              <p className="mt-1 text-sm text-gray-600">
                Điền thông tin giờ đến và chọn trước món ăn nếu muốn quán chuẩn bị sẵn. Thông tin sẽ gửi ngay cho quản lý và hỗ trợ gửi nhanh qua Messenger Fanpage.
              </p>
            </section>

            {/* Step 1: Reservation Info */}
            <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <h2 className="flex items-center gap-2 border-b border-gray-100 pb-3 text-base font-bold text-gray-900">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#9E1B16] text-xs font-bold text-white">
                  1
                </span>
                Thông tin đặt bàn
              </h2>

              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-medium text-gray-700">
                  <span className="inline-flex items-center gap-1.5">
                    <User className="h-3.5 w-3.5 text-gray-400" />
                    Tên người đặt bàn *
                  </span>
                  <input className={inputClass} placeholder="Ví dụ: Anh Nam / 田中様" {...form.register("customerName")} />
                  <FieldError message={form.formState.errors.customerName?.message} />
                </label>

                <label className="text-sm font-medium text-gray-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 text-gray-400" />
                    Số điện thoại *
                  </span>
                  <input className={inputClass} placeholder="070-xxxx-xxxx" type="tel" {...form.register("phone")} />
                  <FieldError message={form.formState.errors.phone?.message} />
                </label>

                <label className="text-sm font-medium text-gray-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-gray-400" />
                    Ngày đến *
                  </span>
                  <input className={inputClass} type="date" {...form.register("arrivalDate")} />
                  <FieldError message={form.formState.errors.arrivalDate?.message} />
                </label>

                <label className="text-sm font-medium text-gray-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-gray-400" />
                    Giờ đến *
                  </span>
                  <input className={inputClass} type="time" {...form.register("arrivalTime")} />
                  <FieldError message={form.formState.errors.arrivalTime?.message} />
                </label>

                <div className="text-sm font-medium text-gray-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 text-gray-400" />
                    Số lượng khách *
                  </span>
                  <div className="mt-1 flex items-center gap-2">
                    <button
                      aria-label="Giảm số khách"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-gray-50 text-gray-700 transition hover:bg-gray-100 disabled:opacity-40"
                      disabled={safeGuestCount <= 1}
                      type="button"
                      onClick={() => form.setValue("guestCount", Math.max(1, safeGuestCount - 1), { shouldValidate: true })}
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <input
                      aria-label="Số lượng khách"
                      className="h-10 min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 text-center text-sm font-bold text-gray-900 outline-none focus:border-orange-400"
                      inputMode="numeric"
                      max={100}
                      min={1}
                      type="number"
                      {...form.register("guestCount", { valueAsNumber: true })}
                    />
                    <button
                      aria-label="Tăng số khách"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-gray-50 text-gray-700 transition hover:bg-gray-100 disabled:opacity-40"
                      disabled={safeGuestCount >= 100}
                      type="button"
                      onClick={() => form.setValue("guestCount", Math.min(100, safeGuestCount + 1), { shouldValidate: true })}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                  <FieldError message={form.formState.errors.guestCount?.message} />
                </div>

                <label className="text-sm font-medium text-gray-700">
                  Ghi chú (tùy chọn)
                  <input className={inputClass} placeholder="Ví dụ: có trẻ em, bàn yên tĩnh, ít cay..." {...form.register("note")} />
                </label>
              </div>
            </section>

            {/* Step 2: Optional Pre-order Dishes */}
            <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
                <h2 className="flex items-center gap-2 text-base font-bold text-gray-900">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#9E1B16] text-xs font-bold text-white">
                    2
                  </span>
                  Đặt món trước (tùy chọn)
                </h2>
                {itemCount > 0 && (
                  <span className="rounded-full bg-orange-100 px-3 py-1 text-xs font-bold text-orange-700">
                    Đã chọn {itemCount} món · {totalLabel}
                  </span>
                )}
              </div>

              {loadingMenu ? (
                <p className="py-8 text-center text-sm text-gray-400">Đang tải thực đơn...</p>
              ) : products.length === 0 ? (
                <p className="py-8 text-center text-sm text-gray-400">Thực đơn đang được cập nhật.</p>
              ) : (
                <>
                  {visibleCategories.length > 1 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <button
                        className={
                          selectedCat === "all"
                            ? "rounded-xl bg-[#9E1B16] px-3 py-1.5 text-xs font-semibold text-white"
                            : "rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200"
                        }
                        type="button"
                        onClick={() => setSelectedCat("all")}
                      >
                        Tất cả ({products.length})
                      </button>
                      {visibleCategories.map((cat) => (
                        <button
                          className={
                            selectedCat === cat.id
                              ? "rounded-xl bg-[#9E1B16] px-3 py-1.5 text-xs font-semibold text-white"
                              : "rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200"
                          }
                          key={cat.id}
                          type="button"
                          onClick={() => setSelectedCat(cat.id)}
                        >
                          {cat.name}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {visibleProducts.map((product) => {
                      const line = cart.find((item) => item.product.id === product.id);
                      return (
                        <div
                          className={`flex items-center gap-3 rounded-xl border p-3 transition ${
                            line ? "border-orange-300 bg-orange-50/40" : "border-gray-100 bg-gray-50/50"
                          }`}
                          key={product.id}
                        >
                          <DishThumb name={product.name} url={product.imageUrl} />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-gray-900">{product.name}</div>
                            {product.nameJa && <div className="truncate text-xs text-amber-800/80">{product.nameJa}</div>}
                            <div className="mt-1 text-sm font-bold text-orange-600">
                              {formatMoney(product.price, product.currency)}
                            </div>
                          </div>
                          {line ? (
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                aria-label="Giảm"
                                className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-500 text-white"
                                type="button"
                                onClick={() => changeQty(product, -1)}
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="w-5 text-center text-sm font-bold">{line.quantity}</span>
                              <button
                                aria-label="Tăng"
                                className="flex h-7 w-7 items-center justify-center rounded-lg bg-orange-500 text-white"
                                type="button"
                                onClick={() => changeQty(product, 1)}
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-orange-600 ring-1 ring-orange-200 transition hover:bg-orange-500 hover:text-white"
                              type="button"
                              onClick={() => changeQty(product, 1)}
                            >
                              + Chọn
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </section>

            {/* Submit Bar */}
            <div className="flex flex-col items-stretch justify-between gap-3 rounded-2xl border border-amber-200 bg-white p-4 shadow-md sm:flex-row sm:items-center">
              <div>
                <div className="text-xs text-gray-500">
                  {itemCount > 0 ? `Đặt trước ${itemCount} món` : "Đặt bàn trước (chưa chọn món)"}
                </div>
                {itemCount > 0 && <div className="text-lg font-bold text-orange-600">Tạm tính: {totalLabel}</div>}
              </div>
              <button
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#9E1B16] to-red-700 px-7 py-3.5 text-sm font-bold text-white shadow-md transition hover:from-[#861612] hover:to-red-800 disabled:opacity-60"
                disabled={form.formState.isSubmitting}
                type="submit"
              >
                {form.formState.isSubmitting ? "Đang gửi đặt bàn..." : "Xác nhận đặt bàn"}
              </button>
            </div>
          </form>
        )}
      </main>
    </div>
  );
}

function buildFacebookMessage(data: {
  code: string;
  customerName: string;
  phone: string;
  guestCount: number;
  arrivalDate: string;
  arrivalTime: string;
  note: string;
  items: ReservationItem[];
  totalLabel: string;
}) {
  const lines = [
    `[ĐẶT BÀN - HIM LAM RESTAURANTS]`,
    `Mã: ${data.code}`,
    `Khách hàng: ${data.customerName}`,
    `SĐT: ${data.phone}`,
    `Thời gian đến: ${data.arrivalTime} ngày ${data.arrivalDate}`,
    `Số khách: ${data.guestCount} người`,
  ];
  if (data.note) lines.push(`Ghi chú: ${data.note}`);
  if (data.items.length > 0) {
    lines.push(`--- Món đặt trước ---`);
    for (const item of data.items) {
      const ja = item.productNameJa ? ` (${item.productNameJa})` : "";
      lines.push(`• ${item.quantity}× ${item.productName}${ja} - ${formatMoney(item.totalPrice, item.currency)}`);
    }
    lines.push(`Tạm tính: ${data.totalLabel}`);
  }
  return lines.join("\n");
}

function DishThumb({ url, name }: { url?: string; name: string }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return (
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-400">
        <UtensilsCrossed className="h-5 w-5" />
      </div>
    );
  }
  return (
    // External menu photos are arbitrary URLs, so a plain image is intentional.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt={name}
      className="h-12 w-12 shrink-0 rounded-lg object-cover"
      referrerPolicy="no-referrer"
      src={url}
      onError={() => setFailed(true)}
    />
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <span className="mt-1 block text-xs text-red-600">{message}</span>;
}

function applyIssues(form: UseFormReturn<ReservationForm>, error: ZodError<ReservationForm>) {
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === "string") form.setError(key as FieldPath<ReservationForm>, { message: issue.message });
  }
}

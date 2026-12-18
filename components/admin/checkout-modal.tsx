"use client";

import { useMemo, useState } from "react";
import { Banknote, CheckCircle2, CreditCard, Printer, QrCode, X } from "lucide-react";
import { currencySymbol, formatMoney, isDecimalCurrency } from "@/lib/format";
import type { Currency, Order } from "@/types";

export interface CheckoutResult {
  discount: number;
  paidAmount: number;
  cashReceived: number;
  changeAmount: number;
  paymentMethod: NonNullable<Order["paymentMethod"]>;
  printReceipt: boolean;
}

interface CheckoutModalProps {
  title: string;
  dishCount: number;
  subtotal: number;
  currency: Currency;
  busy?: boolean;
  initialDiscountMode?: "percent" | "amount";
  initialDiscountValue?: string;
  onPrintTemp?: (discount: number) => void;
  onClose: () => void;
  onConfirm: (result: CheckoutResult) => Promise<void> | void;
}

function quickDenominations(total: number, currency: Currency): number[] {
  const candidates = new Set<number>();
  if (total > 0) candidates.add(total);

  if (currency === "JPY") {
    const ceil1000 = Math.ceil(total / 1000) * 1000;
    const ceil5000 = Math.ceil(total / 5000) * 5000;
    const ceil10000 = Math.ceil(total / 10000) * 10000;
    for (const v of [ceil1000, ceil5000, ceil10000, 1000, 2000, 5000, 10000]) {
      if (v >= total && v > 0) candidates.add(v);
    }
  } else if (currency === "VND") {
    const ceil50k = Math.ceil(total / 50000) * 50000;
    const ceil100k = Math.ceil(total / 100000) * 100000;
    for (const v of [ceil50k, ceil100k, 50000, 100000, 200000, 500000]) {
      if (v >= total && v > 0) candidates.add(v);
    }
  } else if (currency === "KRW") {
    const ceil10k = Math.ceil(total / 10000) * 10000;
    const ceil50k = Math.ceil(total / 50000) * 50000;
    for (const v of [ceil10k, ceil50k, 10000, 20000, 50000, 100000]) {
      if (v >= total && v > 0) candidates.add(v);
    }
  } else if (currency === "TWD" || currency === "THB") {
    const ceil100 = Math.ceil(total / 100) * 100;
    const ceil500 = Math.ceil(total / 500) * 500;
    const ceil1000 = Math.ceil(total / 1000) * 1000;
    for (const v of [ceil100, ceil500, ceil1000, 100, 500, 1000]) {
      if (v >= total && v > 0) candidates.add(v);
    }
  } else {
    const ceil10 = Math.ceil(total / 10) * 10;
    const ceil20 = Math.ceil(total / 20) * 20;
    for (const v of [ceil10, ceil20, 10, 20, 50, 100]) {
      if (v >= total && v > 0) candidates.add(v);
    }
  }

  return [...candidates].sort((a, b) => a - b).slice(0, 5);
}

function calcDiscountAmount(raw: string, mode: "percent" | "amount", subtotal: number, currency: Currency) {
  const parsed = Number(raw.replace(/[^\d.]/g, ""));
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  if (mode === "percent") {
    const pct = Math.min(100, parsed);
    return isDecimalCurrency(currency) ? Math.round(subtotal * pct) / 100 : Math.round((subtotal * pct) / 100);
  }
  return Math.min(subtotal, parsed);
}

export function CheckoutModal({
  title,
  dishCount,
  subtotal,
  currency,
  busy = false,
  initialDiscountMode = "percent",
  initialDiscountValue = "",
  onPrintTemp,
  onClose,
  onConfirm,
}: CheckoutModalProps) {
  const [discountMode, setDiscountMode] = useState<"percent" | "amount">(initialDiscountMode);
  const [discountInput, setDiscountInput] = useState(initialDiscountValue);
  const [paymentMethod, setPaymentMethod] = useState<NonNullable<Order["paymentMethod"]>>("cash");
  const [cashInput, setCashInput] = useState(() => {
    const initDiscount = calcDiscountAmount(initialDiscountValue, initialDiscountMode, subtotal, currency);
    return String(Math.round(Math.max(0, subtotal - initDiscount)));
  });

  const discount = useMemo(
    () => calcDiscountAmount(discountInput, discountMode, subtotal, currency),
    [currency, discountInput, discountMode, subtotal],
  );
  const discountPercent =
    discountMode === "percent"
      ? Math.min(100, Math.max(0, Number(discountInput.replace(/[^\d.]/g, "")) || 0))
      : subtotal > 0
        ? Math.round((discount / subtotal) * 100)
        : 0;

  const finalTotal = Math.max(0, subtotal - discount);

  const cashReceived = useMemo(() => {
    if (paymentMethod !== "cash") return finalTotal;
    const parsed = Number(cashInput.replace(/[^\d.]/g, ""));
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }, [cashInput, finalTotal, paymentMethod]);

  const diff = cashReceived - finalTotal;
  const isShort = paymentMethod === "cash" && diff < 0;
  const changeAmount = Math.max(0, diff);

  const suggestions = useMemo(() => quickDenominations(finalTotal, currency), [currency, finalTotal]);

  const applyDiscountChange = (nextRaw: string, nextMode: "percent" | "amount") => {
    const prevFinal = finalTotal;
    setDiscountInput(nextRaw);
    setDiscountMode(nextMode);
    const nextDiscount = calcDiscountAmount(nextRaw, nextMode, subtotal, currency);
    const nextTotal = Math.max(0, subtotal - nextDiscount);
    const currentCashNum = Number(cashInput.replace(/[^\d.]/g, "")) || 0;
    if (paymentMethod !== "cash" || currentCashNum === Math.round(prevFinal)) {
      setCashInput(String(Math.round(nextTotal)));
    }
  };

  const handleMethodChange = (next: NonNullable<Order["paymentMethod"]>) => {
    setPaymentMethod(next);
    if (next !== "cash") {
      setCashInput(String(Math.round(finalTotal)));
    }
  };

  const handleSubmit = (printReceipt: boolean) => {
    if (busy || isShort) return;
    void onConfirm({
      discount,
      paidAmount: finalTotal,
      cashReceived,
      changeAmount,
      paymentMethod,
      printReceipt,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-gray-100 bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-4 text-white">
          <div>
            <h3 className="text-base font-extrabold">Thanh toán · {title}</h3>
            <p className="text-xs text-emerald-100">{dishCount} món · Kiểm tra tiền khách gửi trước khi in bill</p>
          </div>
          <button
            aria-label="Đóng"
            className="rounded-xl bg-white/15 p-1.5 text-white transition hover:bg-white/25"
            type="button"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Subtotal & Discount */}
          <div className="space-y-2 rounded-2xl border border-gray-100 bg-gray-50/80 p-3.5 text-sm">
            <div className="flex items-center justify-between text-gray-600">
              <span>Tổng tiền hàng</span>
              <span className="font-semibold text-gray-900">{formatMoney(subtotal, currency)}</span>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label className="text-gray-600" htmlFor="checkout-discount">
                    Giảm giá
                  </label>
                  <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 text-[11px] font-bold">
                    <button
                      className={
                        discountMode === "percent"
                          ? "rounded-md bg-emerald-600 px-2 py-0.5 text-white"
                          : "rounded-md px-2 py-0.5 text-gray-500 hover:text-gray-800"
                      }
                      type="button"
                      onClick={() => applyDiscountChange("", "percent")}
                    >
                      %
                    </button>
                    <button
                      className={
                        discountMode === "amount"
                          ? "rounded-md bg-emerald-600 px-2 py-0.5 text-white"
                          : "rounded-md px-2 py-0.5 text-gray-500 hover:text-gray-800"
                      }
                      type="button"
                      onClick={() => applyDiscountChange("", "amount")}
                    >
                      {currency}
                    </button>
                  </div>
                </div>
                <div className="relative w-28">
                  <input
                    className="w-full rounded-xl border border-gray-200 bg-white py-1.5 pr-7 pl-3 text-right text-sm font-semibold text-gray-900 outline-none focus:border-emerald-500"
                    id="checkout-discount"
                    inputMode="numeric"
                    placeholder="0"
                    value={discountInput}
                    onChange={(event) => applyDiscountChange(event.target.value, discountMode)}
                  />
                  <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs font-bold text-gray-400">
                    {discountMode === "percent" ? "%" : currencySymbol(currency)}
                  </span>
                </div>
              </div>

              {discountMode === "percent" && (
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap gap-1">
                    {[0, 5, 10, 15, 20].map((pct) => (
                      <button
                        className={
                          discountPercent === pct && (pct > 0 || !discountInput)
                            ? "rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white"
                            : "rounded-lg border border-gray-200 bg-white px-2 py-1 text-[11px] font-semibold text-gray-600 hover:bg-gray-100"
                        }
                        key={pct}
                        type="button"
                        onClick={() => applyDiscountChange(pct === 0 ? "" : String(pct), "percent")}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                  {discount > 0 && (
                    <span className="text-xs font-semibold text-amber-700">
                      -{formatMoney(discount, currency)}
                    </span>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-gray-200 pt-2">
              <span className="font-bold text-gray-900">Khách cần trả</span>
              <span className="text-xl font-extrabold text-emerald-700">{formatMoney(finalTotal, currency)}</span>
            </div>
          </div>

          {/* Payment Method */}
          <div>
            <div className="mb-1.5 text-xs font-semibold text-gray-600">Phương thức thanh toán</div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "cash", label: "Tiền mặt", icon: Banknote },
                  { id: "transfer", label: "CK / QR", icon: QrCode },
                  { id: "card", label: "Thẻ", icon: CreditCard },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = paymentMethod === item.id;
                return (
                  <button
                    className={
                      active
                        ? "flex items-center justify-center gap-1.5 rounded-xl border-2 border-emerald-600 bg-emerald-50 py-2 text-xs font-bold text-emerald-800"
                        : "flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white py-2 text-xs font-medium text-gray-600 hover:bg-gray-50"
                    }
                    key={item.id}
                    type="button"
                    onClick={() => handleMethodChange(item.id)}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Cash Tendered Input + Quick Suggestions */}
          {paymentMethod === "cash" && (
            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-600" htmlFor="checkout-cash">
                  Tiền khách đưa / お預り ({currency})
                </label>
                <input
                  autoFocus
                  className="w-full rounded-xl border-2 border-emerald-300 bg-white px-3.5 py-2.5 text-right text-xl font-extrabold text-gray-900 outline-none focus:border-emerald-600"
                  id="checkout-cash"
                  inputMode="numeric"
                  placeholder="0"
                  value={cashInput}
                  onChange={(event) => setCashInput(event.target.value)}
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((amount, idx) => (
                  <button
                    className={
                      cashReceived === amount
                        ? "rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white shadow-xs"
                        : "rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-100"
                    }
                    key={amount}
                    type="button"
                    onClick={() => setCashInput(String(Math.round(amount)))}
                  >
                    {idx === 0 && amount === finalTotal ? `Đủ (${formatMoney(amount, currency)})` : formatMoney(amount, currency)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Change / Shortfall Display */}
          <div
            className={`flex items-center justify-between rounded-2xl px-4 py-3 ${
              isShort
                ? "border border-red-200 bg-red-50 text-red-700"
                : "border border-emerald-200 bg-emerald-50 text-emerald-900"
            }`}
          >
            <span className="text-xs font-bold uppercase tracking-wide">
              {isShort ? "Khách đưa còn thiếu" : "Tiền thối lại / お釣り"}
            </span>
            <span className="text-xl font-extrabold tabular-nums">
              {formatMoney(isShort ? Math.abs(diff) : changeAmount, currency)}
            </span>
          </div>

          {/* Action Buttons */}
          <div className="space-y-2 pt-1">
            <button
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-md transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={busy || isShort}
              type="button"
              onClick={() => handleSubmit(true)}
            >
              <Printer className="h-4 w-4" />
              <span>{busy ? "Đang xử lý..." : "Thanh toán & In bill K80"}</span>
            </button>
            <div className="grid grid-cols-2 gap-2">
              {onPrintTemp && (
                <button
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-bold text-gray-700 transition hover:bg-gray-100"
                  type="button"
                  onClick={() => onPrintTemp(discount)}
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>In tạm tính</span>
                </button>
              )}
              <button
                className={`flex items-center justify-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 ${
                  onPrintTemp ? "" : "col-span-2"
                }`}
                disabled={busy || isShort}
                type="button"
                onClick={() => handleSubmit(false)}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Chốt (không in)</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

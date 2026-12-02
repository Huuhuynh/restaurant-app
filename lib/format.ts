import type { Currency } from "@/types";

export const DEFAULT_CURRENCY: Currency = "JPY";

export const CURRENCIES: { value: Currency; label: string }[] = [
  { value: "JPY", label: "¥ Nhật" },
  { value: "VND", label: "VNĐ" },
  { value: "USD", label: "USD ($)" },
];

export function formatMoney(value: number, currency: Currency = DEFAULT_CURRENCY) {
  const amount = Number.isFinite(value) ? value : 0;
  if (currency === "USD") {
    const hasFraction = Math.abs(amount % 1) > 1e-9;
    return `$${amount.toLocaleString("en-US", {
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: 2,
    })}`;
  }
  if (currency === "JPY") {
    return `¥${Math.round(amount).toLocaleString("ja-JP")}`;
  }
  return `${Math.round(amount).toLocaleString("vi-VN")}đ`;
}

export function dominantCurrency(items: { currency?: Currency }[]): Currency {
  const counts = new Map<Currency, number>();
  for (const item of items) {
    if (!item.currency) continue;
    counts.set(item.currency, (counts.get(item.currency) ?? 0) + 1);
  }
  let best: Currency = DEFAULT_CURRENCY;
  let bestCount = 0;
  for (const [currency, count] of counts.entries()) {
    if (count > bestCount) {
      best = currency;
      bestCount = count;
    }
  }
  return best;
}

export function formatCurrencyTotals(
  entries: { amount: number; currency?: Currency }[],
  fallbackCurrency: Currency = DEFAULT_CURRENCY,
) {
  if (entries.length === 0) return formatMoney(0, fallbackCurrency);
  const totals = new Map<Currency, number>();
  for (const entry of entries) {
    const currency: Currency = entry.currency ?? fallbackCurrency;
    totals.set(currency, (totals.get(currency) ?? 0) + (Number.isFinite(entry.amount) ? entry.amount : 0));
  }
  return [...totals.entries()].map(([currency, amount]) => formatMoney(amount, currency)).join(" + ");
}

export function bySortName<T extends { sortOrder?: number; name: string }>(a: T, b: T) {
  return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, "vi");
}

export function formatAge(
  value: { toDate?: () => Date; seconds?: number } | null | undefined,
  now = Date.now(),
) {
  let ms: number | null = null;
  if (value && typeof value.toDate === "function") ms = value.toDate().getTime();
  else if (value && typeof value.seconds === "number") ms = value.seconds * 1000;
  if (ms == null) return "";
  const mins = Math.max(0, Math.floor((now - ms) / 60000));
  if (mins < 1) return "Vừa xong";
  if (mins < 60) return `${mins} phút`;
  const hours = Math.floor(mins / 60);
  return `${hours} giờ ${mins % 60} phút`;
}

export function todayKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function timestampKey(value: { toDate?: () => Date; seconds?: number } | null | undefined) {
  let date: Date | null = null;
  if (value && typeof value.toDate === "function") date = value.toDate();
  else if (value && typeof value.seconds === "number") date = new Date(value.seconds * 1000);
  if (!date) return "";
  return todayKey(date);
}

export function createdSeconds(value: { seconds?: number } | null | undefined) {
  return value?.seconds ?? 0;
}

export function normalizeTableKey(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^b[aà]n\s*/i, "")
    .replace(/^0+(?=\d)/, "");
}

export function orderMatchesTable(
  order: { tableId?: string; tableNumber?: string },
  table: { id: string; tableNumber: string; tableName?: string },
) {
  if (order.tableId && order.tableId === table.id) return true;
  const orderKey = normalizeTableKey(order.tableNumber);
  if (!orderKey) return false;
  return orderKey === normalizeTableKey(table.tableNumber) || (Boolean(table.tableName) && orderKey === normalizeTableKey(table.tableName));
}

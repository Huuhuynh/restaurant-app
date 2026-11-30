export function formatMoney(value: number) {
  return `${(Number.isFinite(value) ? value : 0).toLocaleString("vi-VN")}đ`;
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

import type { Order, OrderItem, Reservation, Table, User } from "@/types";

export const roleLabel: Record<User["role"], string> = {
  owner: "Chủ quán",
  admin: "Quản lý",
  kitchen: "Bếp",
  cashier: "Thu ngân",
};

export const orderStatusLabel: Record<Order["status"], string> = {
  pending: "Chờ nhận",
  confirmed: "Đã nhận",
  preparing: "Đã nhận",
  ready: "Đã nhận",
  completed: "Đã giao xong",
  cancelled: "Đã hủy",
};

export const itemStatusLabel: Record<OrderItem["status"], string> = {
  pending: "Chờ nhận",
  preparing: "Đã nhận",
  ready: "Đã nhận",
  served: "Đã giao",
  cancelled: "Đã hủy",
};

export const tableStatusLabel: Record<Table["status"], string> = {
  available: "Trống",
  occupied: "Có khách",
  waiting_payment: "Chờ thanh toán",
};

export const advanceLabel: Partial<Record<Order["status"], string>> = {
  pending: "Chấp nhận đơn",
  confirmed: "Đã giao xong",
  preparing: "Đã giao xong",
  ready: "Đã giao xong",
};

export const reservationStatusLabel: Record<Reservation["status"], string> = {
  pending: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
  arrived: "Khách đã đến",
  cancelled: "Đã hủy",
};

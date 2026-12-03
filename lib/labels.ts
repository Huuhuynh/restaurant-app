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
  preparing: "Đang làm",
  ready: "Sẵn sàng",
  completed: "Hoàn tất",
  cancelled: "Đã hủy",
};

export const itemStatusLabel: Record<OrderItem["status"], string> = {
  pending: "Chờ",
  preparing: "Đang làm",
  ready: "Xong",
  served: "Đã giao",
  cancelled: "Hủy",
};

export const tableStatusLabel: Record<Table["status"], string> = {
  available: "Trống",
  occupied: "Có khách",
  waiting_payment: "Chờ thanh toán",
};

export const advanceLabel: Partial<Record<Order["status"], string>> = {
  pending: "Nhận đơn",
  confirmed: "Báo sẵn sàng",
  preparing: "Báo sẵn sàng",
  ready: "Đã giao",
};

export const reservationStatusLabel: Record<Reservation["status"], string> = {
  pending: "Chờ xác nhận",
  confirmed: "Đã xác nhận",
  arrived: "Khách đã đến",
  cancelled: "Đã hủy",
};

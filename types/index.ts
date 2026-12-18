import { Timestamp } from "firebase/firestore";

export type Currency = "JPY" | "VND" | "USD" | "EUR" | "GBP" | "AUD" | "CAD" | "KRW" | "SGD" | "THB" | "TWD";

export interface Product {
  id: string;
  name: string;
  nameJa?: string;
  description?: string;
  descriptionJa?: string;
  imageUrl?: string;
  categoryId: string;
  price: number;
  currency?: Currency;
  isAvailable: boolean;
  isActive: boolean;
  sortOrder: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Category {
  id: string;
  name: string;
  description?: string;
  sortOrder: number;
  isActive: boolean;
}

export interface Table {
  id: string;
  tableNumber: string;
  tableName: string;
  qrToken: string;
  status: "available" | "occupied" | "waiting_payment";
  isActive: boolean;
  currentOrderId?: string;
}

export interface OrderItem {
  productId: string;
  productName: string;
  productNameJa?: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  currency?: Currency;
  note?: string;
  status: "pending" | "preparing" | "ready" | "served" | "cancelled";
}

export interface Order {
  id: string;
  orderCode: string;
  tableId: string;
  tableNumber: string;
  tableToken?: string;
  status: "pending" | "confirmed" | "preparing" | "ready" | "completed" | "cancelled";
  items: OrderItem[];
  subtotal: number;
  discount?: number;
  totalAmount: number;
  paidAmount?: number;
  cashReceived?: number;
  changeAmount?: number;
  paymentMethod?: "cash" | "transfer" | "card";
  currency?: Currency;
  paymentStatus: "unpaid" | "paid";
  note?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface User {
  id: string;
  displayName: string;
  email: string;
  role: "owner" | "admin" | "kitchen" | "cashier";
  isActive: boolean;
}

export interface ReservationItem {
  productId: string;
  productName: string;
  productNameJa?: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  currency?: Currency;
  note?: string;
}

export interface Reservation {
  id: string;
  reservationCode: string;
  customerName: string;
  phone: string;
  guestCount: number;
  arrivalDate: string;
  arrivalTime: string;
  note?: string;
  items: ReservationItem[];
  totalAmount: number;
  currency?: Currency;
  status: "pending" | "confirmed" | "arrived" | "cancelled";
  tableId?: string;
  tableNumber?: string;
  convertedOrderId?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface InventoryItem {
  id: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  minStock: number;
  unitCost: number;
  currency?: Currency;
  supplier?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface InventoryLog {
  id: string;
  itemId: string;
  itemName: string;
  unit: string;
  type: "in" | "out" | "adjust";
  delta: number;
  beforeQty: number;
  afterQty: number;
  note?: string;
  staffName: string;
  staffRole: User["role"];
  createdAt: Timestamp;
}

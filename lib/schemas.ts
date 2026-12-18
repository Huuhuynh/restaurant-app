import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().trim().email("Email không hợp lệ"),
  password: z.string().min(6, "Mật khẩu ít nhất 6 ký tự"),
});

export const categorySchema = z.object({
  name: z.string().trim().min(1, "Nhập tên danh mục"),
  sortOrder: z.number().int().min(0, "Thứ tự không hợp lệ"),
  isActive: z.boolean(),
});

export const currencySchema = z.enum([
  "JPY",
  "VND",
  "USD",
  "EUR",
  "GBP",
  "AUD",
  "CAD",
  "KRW",
  "SGD",
  "THB",
  "TWD",
]);

export const productSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên món"),
  nameJa: z.string().trim(),
  description: z.string().trim(),
  descriptionJa: z.string().trim(),
  imageUrl: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || /^https?:\/\/.+/i.test(value) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(value),
      "Ảnh phải là URL http(s) hoặc file ảnh tải lên",
    ),
  categoryId: z.string().min(1, "Chọn danh mục"),
  price: z.number({ invalid_type_error: "Giá không hợp lệ" }).finite("Giá không hợp lệ").min(0, "Giá không hợp lệ"),
  currency: currencySchema,
  isAvailable: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z.number({ invalid_type_error: "Thứ tự không hợp lệ" }).int("Thứ tự không hợp lệ").min(0, "Thứ tự không hợp lệ"),
});

export const tableSchema = z.object({
  tableNumber: z.string().trim().min(1, "Nhập số bàn"),
  tableName: z.string().trim().min(1, "Nhập tên bàn"),
});

export const staffSchema = z.object({
  displayName: z.string().trim().min(1, "Nhập tên nhân viên"),
  email: z.string().trim().email("Email không hợp lệ"),
  password: z.string().min(6, "Mật khẩu ít nhất 6 ký tự"),
  role: z.enum(["owner", "admin", "kitchen", "cashier"]),
});

export const reservationSchema = z.object({
  customerName: z.string().trim().min(1, "Nhập tên người đặt bàn"),
  phone: z.string().trim().min(6, "Nhập số điện thoại liên hệ"),
  guestCount: z
    .number({ invalid_type_error: "Nhập số lượng khách" })
    .int("Số khách phải là số nguyên")
    .min(1, "Ít nhất 1 khách")
    .max(100, "Tối đa 100 khách"),
  arrivalDate: z.string().trim().min(1, "Chọn ngày đến"),
  arrivalTime: z.string().trim().min(1, "Chọn giờ đến"),
  note: z.string().trim(),
});

export const inventoryItemSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên nguyên liệu"),
  category: z.string().trim().min(1, "Chọn nhóm kho"),
  unit: z.string().trim().min(1, "Nhập đơn vị tính"),
  quantity: z.number({ invalid_type_error: "Số lượng không hợp lệ" }).finite("Số lượng không hợp lệ").min(0, "Số lượng không âm"),
  minStock: z.number({ invalid_type_error: "Định mức không hợp lệ" }).finite("Định mức không hợp lệ").min(0, "Định mức không âm"),
  unitCost: z.number({ invalid_type_error: "Giá nhập không hợp lệ" }).finite("Giá nhập không hợp lệ").min(0, "Giá nhập không âm"),
  currency: currencySchema,
  supplier: z.string().trim(),
});

export type LoginForm = z.infer<typeof loginSchema>;
export type CategoryForm = z.infer<typeof categorySchema>;
export type ProductForm = z.infer<typeof productSchema>;
export type TableForm = z.infer<typeof tableSchema>;
export type StaffForm = z.infer<typeof staffSchema>;
export type ReservationForm = z.infer<typeof reservationSchema>;
export type InventoryItemForm = z.infer<typeof inventoryItemSchema>;

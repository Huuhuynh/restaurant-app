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

export const currencySchema = z.enum(["VND", "USD", "JPY"]);

export const productSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên món"),
  nameJa: z.string().trim(),
  description: z.string().trim(),
  descriptionJa: z.string().trim(),
  imageUrl: z
    .string()
    .trim()
    .refine((value) => value === "" || /^https?:\/\/.+/i.test(value), "Ảnh phải là URL http(s)"),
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

export type LoginForm = z.infer<typeof loginSchema>;
export type CategoryForm = z.infer<typeof categorySchema>;
export type ProductForm = z.infer<typeof productSchema>;
export type TableForm = z.infer<typeof tableSchema>;
export type StaffForm = z.infer<typeof staffSchema>;

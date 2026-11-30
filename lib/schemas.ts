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

export const productSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên món"),
  description: z.string().trim(),
  imageUrl: z
    .string()
    .trim()
    .refine((value) => value === "" || /^https?:\/\/.+/i.test(value), "Ảnh phải là URL http(s)"),
  categoryId: z.string().min(1, "Chọn danh mục"),
  price: z.number().finite().min(0, "Giá không hợp lệ"),
  isAvailable: z.boolean(),
  isActive: z.boolean(),
  sortOrder: z.number().int().min(0, "Thứ tự không hợp lệ"),
});

export const tableSchema = z.object({
  tableNumber: z.string().trim().min(1, "Nhập số bàn"),
  tableName: z.string().trim().min(1, "Nhập tên bàn"),
});

export type LoginForm = z.infer<typeof loginSchema>;
export type CategoryForm = z.infer<typeof categorySchema>;
export type ProductForm = z.infer<typeof productSchema>;
export type TableForm = z.infer<typeof tableSchema>;

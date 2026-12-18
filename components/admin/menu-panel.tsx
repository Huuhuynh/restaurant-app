"use client";

import { useEffect, useMemo, useState } from "react";
import { addDoc, collection, deleteDoc, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import { useForm, useWatch, type FieldPath, type UseFormReturn } from "react-hook-form";
import type { ZodError } from "zod";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FolderOpen,
  ImageOff,
  ImagePlus,
  Pencil,
  Plus,
  Search,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { bySortName, CURRENCIES, formatMoney, isDecimalCurrency } from "@/lib/format";
import { categorySchema, productSchema, type ProductForm } from "@/lib/schemas";
import type { Category, Product } from "@/types";
import { inputClass, primaryButtonClass } from "@/components/ui";

const emptyProduct: ProductForm = {
  name: "",
  nameJa: "",
  description: "",
  descriptionJa: "",
  imageUrl: "",
  categoryId: "",
  price: 0,
  currency: "JPY",
  isAvailable: true,
  isActive: true,
  sortOrder: 1,
};

async function compressDishImageToDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Không đọc được file ảnh này."));
      el.src = objectUrl;
    });

    const maxSide = 640;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Trình duyệt không hỗ trợ xử lý ảnh.");
    ctx.drawImage(img, 0, 0, width, height);

    let quality = 0.82;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    while (dataUrl.length > 260_000 && quality > 0.4) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL("image/jpeg", quality);
    }
    if (dataUrl.length > 350_000) {
      throw new Error("Ảnh món ăn quá lớn, vui lòng chọn ảnh nhẹ hơn.");
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function MenuPanel() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );
  const [success, setSuccess] = useState<string | null>(null);
  const [catName, setCatName] = useState("");
  const [catSort, setCatSort] = useState(1);
  const [savingCat, setSavingCat] = useState(false);
  const form = useForm<ProductForm>({ defaultValues: emptyProduct });
  const selectedCurrency = useWatch({ control: form.control, name: "currency" }) ?? "JPY";
  const previewImageUrl = (useWatch({ control: form.control, name: "imageUrl" }) ?? "").trim();

  useEffect(() => {
    if (!firebaseReady) return;
    const unsubCategories = onSnapshot(
      collection(db, "categories"),
      (snap) => setCategories(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Category).sort(bySortName)),
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    const unsubProducts = onSnapshot(
      collection(db, "products"),
      (snap) => setProducts(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product).sort(bySortName)),
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    return () => {
      unsubCategories();
      unsubProducts();
    };
  }, []);

  useEffect(() => {
    const currentId = form.getValues("categoryId");
    const exists = categories.some((category) => category.id === currentId);
    if ((!currentId || !exists) && categories[0]) {
      form.setValue("categoryId", categories[0].id);
    } else if (currentId && !exists && categories.length === 0) {
      form.setValue("categoryId", "");
    }
  }, [categories, form]);

  const summary = useMemo(() => {
    const activeProducts = products.filter((p) => p.isActive).length;
    const availableProducts = products.filter((p) => p.isAvailable).length;
    const outOfStock = products.length - availableProducts;
    const activeCategories = categories.filter((c) => c.isActive).length;
    return {
      totalProducts: products.length,
      activeProducts,
      hiddenProducts: products.length - activeProducts,
      availableProducts,
      outOfStock,
      totalCategories: categories.length,
      activeCategories,
    };
  }, [categories, products]);

  const countByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const product of products) {
      map.set(product.categoryId, (map.get(product.categoryId) ?? 0) + 1);
    }
    return map;
  }, [products]);

  const visibleProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((product) => {
      if (selectedCategoryFilter !== "all" && product.categoryId !== selectedCategoryFilter) return false;
      if (
        q &&
        !product.name.toLowerCase().includes(q) &&
        !(product.nameJa ?? "").toLowerCase().includes(q) &&
        !(product.description ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [products, searchQuery, selectedCategoryFilter]);

  const saveCategory = async () => {
    setSuccess(null);
    const parsed = categorySchema.safeParse({ name: catName, sortOrder: catSort, isActive: true });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Danh mục không hợp lệ");
      return;
    }
    setSavingCat(true);
    try {
      ensureFirebase();
      await addDoc(collection(db, "categories"), parsed.data);
      setCatName("");
      setCatSort(categories.length + 2);
      setError(null);
      setSuccess(`Đã thêm danh mục "${parsed.data.name}".`);
    } catch (saveError) {
      setError(firebaseMessage(saveError));
    } finally {
      setSavingCat(false);
    }
  };

  const saveProduct = form.handleSubmit(async (values) => {
    form.clearErrors();
    setSuccess(null);
    const parsed = productSchema.safeParse(values);
    if (!parsed.success) {
      applyIssues(form, parsed.error);
      return;
    }
    const payload = {
      ...parsed.data,
      description: parsed.data.description,
      imageUrl: parsed.data.imageUrl,
      updatedAt: serverTimestamp(),
    };
    try {
      ensureFirebase();
      if (editingId) {
        await updateDoc(doc(db, "products", editingId), payload);
        setSuccess(`Đã cập nhật món "${parsed.data.name}".`);
      } else {
        await addDoc(collection(db, "products"), { ...payload, createdAt: serverTimestamp() });
        setSuccess(`Đã thêm món "${parsed.data.name}".`);
      }
      setEditingId(null);
      form.reset({ ...emptyProduct, categoryId: parsed.data.categoryId, currency: parsed.data.currency });
      setError(null);
    } catch (saveError) {
      setError(firebaseMessage(saveError));
    }
  });

  const toggleProductAvailable = async (product: Product) => {
    try {
      ensureFirebase();
      await updateDoc(doc(db, "products", product.id), {
        isAvailable: !product.isAvailable,
        updatedAt: serverTimestamp(),
      });
      setError(null);
    } catch (updateError) {
      setError(firebaseMessage(updateError));
    }
  };

  return (
      <div className="space-y-5">
        {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        {success && <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{success}</p>}

            {/* Top 3 KPI Summary Cards */}
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-blue-100/80 bg-gradient-to-br from-white via-white to-blue-50/80 p-4 shadow-sm">
                <div className="flex items-start gap-3">
                  <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-blue-600" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                      <span>Tổng số món</span>
                      <UtensilsCrossed className="h-4 w-4 text-blue-500" />
                    </div>
                    <div className="mt-1 text-2xl font-bold text-gray-900">{summary.totalProducts}</div>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {summary.activeProducts} đang hiện{summary.hiddenProducts > 0 ? ` · ${summary.hiddenProducts} ẩn` : ""}
                    </p>
                  </div>
                </div>
              </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-gradient-to-br from-white via-white to-emerald-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-emerald-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Đang còn bán</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.availableProducts}</div>
              <p className="mt-0.5 text-xs text-gray-500">
                {summary.outOfStock > 0 ? `${summary.outOfStock} món tạm hết` : "Tất cả món đang sẵn sàng"}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-100/80 bg-gradient-to-br from-white via-white to-amber-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-amber-500" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Danh mục</span>
                <FolderOpen className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.totalCategories}</div>
              <p className="mt-0.5 text-xs text-gray-500">{summary.activeCategories} danh mục đang hiển thị</p>
            </div>
          </div>
        </div>
      </div>

      {/* Forms Section: Product Form + Categories */}
      <div className="grid gap-5 lg:grid-cols-[1.25fr_0.75fr]">
        {/* Add / Edit Product Form */}
        <section
          className={`rounded-2xl border bg-white p-5 shadow-sm ${
            editingId ? "border-orange-300 ring-2 ring-orange-100" : "border-gray-100"
          }`}
        >
          <div className="flex items-center justify-between gap-2 border-b border-gray-100 pb-3">
            <h2 className="flex items-center gap-2 text-sm font-bold text-gray-900">
              {editingId ? <Pencil className="h-4 w-4 text-orange-500" /> : <Plus className="h-4 w-4 text-orange-500" />}
              {editingId ? "Chỉnh sửa món" : "Thêm món mới"}
            </h2>
            {editingId && (
              <button
                className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-600 hover:bg-gray-200"
                type="button"
                onClick={() => {
                  setEditingId(null);
                  form.reset({ ...emptyProduct, categoryId: categories[0]?.id ?? "" });
                }}
              >
                <X className="h-3.5 w-3.5" />
                Hủy sửa
              </button>
            )}
          </div>

          <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={saveProduct}>
            <label className="text-sm text-gray-700">
              Tên món (Tiếng Việt)
              <input className={inputClass} placeholder="Ví dụ: Phở bò đặc biệt" {...form.register("name")} />
              <FieldError message={form.formState.errors.name?.message} />
            </label>

            <label className="text-sm text-gray-700">
              Đơn giá
              <div className="mt-1 flex gap-2">
                <input
                  className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-orange-400"
                  min={0}
                  step={isDecimalCurrency(selectedCurrency) ? "0.01" : "1"}
                  type="number"
                  {...form.register("price", { valueAsNumber: true })}
                />
                <select
                  aria-label="Đơn vị tiền tệ"
                  className="w-28 shrink-0 rounded-lg border border-gray-200 bg-gray-50 px-2 py-2 text-sm font-medium text-gray-900 outline-none focus:border-orange-400"
                  {...form.register("currency")}
                >
                  {CURRENCIES.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
              <FieldError message={form.formState.errors.price?.message ?? form.formState.errors.currency?.message} />
            </label>

            <label className="text-sm text-gray-700">
              Danh mục
              <select className={inputClass} {...form.register("categoryId")}>
                <option value="">Chọn danh mục</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                    {!category.isActive ? " (Đang ẩn)" : ""}
                  </option>
                ))}
              </select>
              <FieldError message={form.formState.errors.categoryId?.message} />
            </label>

            <label className="text-sm text-gray-700">
              Thứ tự hiển thị
              <input className={inputClass} min={0} type="number" {...form.register("sortOrder", { valueAsNumber: true })} />
              <FieldError message={form.formState.errors.sortOrder?.message} />
            </label>

            <label className="text-sm text-gray-700 sm:col-span-2">
              Mô tả ngắn (Tiếng Việt)
              <input className={inputClass} placeholder="Thành phần, hương vị, khẩu phần..." {...form.register("description")} />
            </label>

            {/* Dedicated Japanese Language Section */}
            <div className="rounded-xl border border-amber-200/80 bg-amber-50/50 p-3.5 sm:col-span-2">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wide text-amber-900">
                  Ngôn ngữ tiếng Nhật (日本語)
                </span>
                <span className="text-[11px] text-amber-700">Hiển thị dưới tên món ở menu, bill, đơn & bếp</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm text-gray-700">
                  Tên món (日本語)
                  <input className={inputClass} placeholder="Ví dụ: 特製牛肉フォー" {...form.register("nameJa")} />
                  <FieldError message={form.formState.errors.nameJa?.message} />
                </label>
                <label className="text-sm text-gray-700">
                  Mô tả (日本語)
                  <input className={inputClass} placeholder="Ví dụ: 牛肉たっぷり特製フォー" {...form.register("descriptionJa")} />
                </label>
              </div>
            </div>

            <div className="space-y-2 text-sm text-gray-700 sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Hình ảnh món ăn (tải từ máy hoặc dán URL)</span>
                <div className="flex items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-orange-700">
                    <ImagePlus className="h-3.5 w-3.5" />
                    <span>{uploadingImage ? "Đang xử lý..." : "Chọn ảnh từ máy"}</span>
                    <input
                      accept="image/*"
                      className="hidden"
                      disabled={uploadingImage}
                      type="file"
                      onChange={async (event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        if (!file.type.startsWith("image/")) {
                          form.setError("imageUrl", { message: "Vui lòng chọn đúng file hình ảnh." });
                          return;
                        }
                        setUploadingImage(true);
                        form.clearErrors("imageUrl");
                        try {
                          const dataUrl = await compressDishImageToDataUrl(file);
                          form.setValue("imageUrl", dataUrl, { shouldDirty: true, shouldValidate: true });
                        } catch (uploadErr) {
                          form.setError("imageUrl", {
                            message: uploadErr instanceof Error ? uploadErr.message : "Không thể tải ảnh lên.",
                          });
                        } finally {
                          setUploadingImage(false);
                        }
                      }}
                    />
                  </label>
                  {previewImageUrl && (
                    <button
                      className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-600 transition hover:bg-red-100"
                      type="button"
                      onClick={() => form.setValue("imageUrl", "", { shouldDirty: true })}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Xóa ảnh
                    </button>
                  )}
                </div>
              </div>

              <input
                className={inputClass}
                placeholder="https://... (hoặc bấm Chọn ảnh từ máy ở trên)"
                value={previewImageUrl.startsWith("data:") ? "" : previewImageUrl}
                onChange={(event) => form.setValue("imageUrl", event.target.value, { shouldDirty: true })}
              />
              <FieldError message={form.formState.errors.imageUrl?.message} />
              {(previewImageUrl.startsWith("data:image/") || /^https?:\/\/.+/i.test(previewImageUrl)) && (
                <div className="flex items-center gap-3 rounded-xl bg-gray-50 p-2">
                  <ProductThumb name="Xem trước" showError size="md" url={previewImageUrl} />
                  <span className="text-xs text-gray-500">
                    {previewImageUrl.startsWith("data:") ? "Đã chọn ảnh từ máy · Sẵn sàng lưu" : "Xem trước ảnh món ăn"}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-4 pt-1 sm:col-span-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
                <input className="accent-orange-500" type="checkbox" {...form.register("isAvailable")} />
                Còn bán
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
                <input className="accent-orange-500" type="checkbox" {...form.register("isActive")} />
                Hiển thị trên menu
              </label>
            </div>

            <button
              className={`${primaryButtonClass} inline-flex items-center justify-center gap-1.5 sm:col-span-2`}
              disabled={form.formState.isSubmitting}
              type="submit"
            >
              {form.formState.isSubmitting ? "Đang lưu..." : editingId ? "Cập nhật món" : "Lưu món mới"}
            </button>
          </form>
        </section>

        {/* Categories Manager */}
        <section className="flex flex-col rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
          <div className="border-b border-gray-100 pb-3">
            <h2 className="flex items-center gap-2 text-sm font-bold text-gray-900">
              <FolderOpen className="h-4 w-4 text-amber-500" />
              Danh mục món
            </h2>
          </div>

          <div className="mt-3 flex gap-2">
            <input
              className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:border-orange-400"
              placeholder="Tên danh mục..."
              value={catName}
              onChange={(event) => setCatName(event.target.value)}
            />
            <input
              aria-label="Thứ tự danh mục"
              className="w-16 rounded-lg border border-gray-200 bg-white px-2 py-2 text-center text-sm outline-none focus:border-orange-400"
              min={0}
              title="Thứ tự"
              type="number"
              value={catSort}
              onChange={(event) => setCatSort(Number(event.target.value))}
            />
            <button
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-orange-500 px-3 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50"
              disabled={savingCat}
              type="button"
              onClick={() => void saveCategory()}
            >
              <Plus className="h-4 w-4" />
              Thêm
            </button>
          </div>

          <div className="mt-4 flex-1 space-y-2 overflow-y-auto">
            {categories.map((category) => (
              <div
                className="flex items-center justify-between gap-2 rounded-xl border border-gray-100 bg-gray-50/70 px-3 py-2 text-sm"
                key={category.id}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`truncate font-medium ${category.isActive ? "text-gray-900" : "text-gray-400"}`}>
                      {category.name}
                    </span>
                    <span className="rounded-full bg-white px-1.5 py-0.5 text-[11px] font-medium text-gray-500 ring-1 ring-gray-200">
                      {countByCategory.get(category.id) ?? 0}
                    </span>
                  </div>
                  {!category.isActive && <span className="text-[11px] text-gray-400">Đang ẩn khỏi menu</span>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    className="rounded-lg p-1.5 text-gray-500 transition hover:bg-white hover:text-gray-800"
                    title={category.isActive ? "Ẩn danh mục" : "Hiện danh mục"}
                    type="button"
                    onClick={() => {
                      try {
                        ensureFirebase();
                      } catch (updateError) {
                        setError(firebaseMessage(updateError));
                        return;
                      }
                      void updateDoc(doc(db, "categories", category.id), { isActive: !category.isActive }).catch(
                        (updateError) => setError(firebaseMessage(updateError)),
                      );
                    }}
                  >
                    {category.isActive ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                  </button>
                  <button
                    className="rounded-lg p-1.5 text-red-500 transition hover:bg-red-50"
                    title="Xóa danh mục"
                    type="button"
                    onClick={() => void removeCategory(category, products, setError)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
            {categories.length === 0 && (
              <p className="py-8 text-center text-xs text-gray-400">Chưa có danh mục nào. Hãy thêm danh mục trước.</p>
            )}
          </div>
        </section>
      </div>

      {/* Product Catalog Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-3.5 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            className={
              selectedCategoryFilter === "all"
                ? "inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm"
                : "inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
            }
            type="button"
            onClick={() => setSelectedCategoryFilter("all")}
          >
            <span>Tất cả</span>
            <span
              className={
                selectedCategoryFilter === "all"
                  ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[11px]"
                  : "rounded-full bg-white px-1.5 py-0.5 text-[11px] text-gray-500"
              }
            >
              {products.length}
            </span>
          </button>
          {categories.map((category) => (
            <button
              className={
                selectedCategoryFilter === category.id
                  ? "inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm"
                  : "inline-flex items-center gap-1.5 rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
              }
              key={category.id}
              type="button"
              onClick={() => setSelectedCategoryFilter(category.id)}
            >
              <span>{category.name}</span>
              <span
                className={
                  selectedCategoryFilter === category.id
                    ? "rounded-full bg-white/20 px-1.5 py-0.5 text-[11px]"
                    : "rounded-full bg-white px-1.5 py-0.5 text-[11px] text-gray-500"
                }
              >
                {countByCategory.get(category.id) ?? 0}
              </span>
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            className="w-full rounded-xl border border-gray-200 bg-gray-50 py-1.5 pr-3 pl-9 text-sm outline-none focus:border-blue-400 focus:bg-white"
            placeholder="Tìm tên món..."
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
          />
        </div>
      </div>

      {/* Products Grid */}
      <section className="grid gap-3 md:grid-cols-2">
        {visibleProducts.map((product) => {
          const categoryName = categories.find((category) => category.id === product.categoryId)?.name ?? "Chưa phân loại";
          const isEditing = editingId === product.id;

          return (
            <article
              className={`flex items-center justify-between gap-3 rounded-2xl border bg-white p-3.5 shadow-sm transition hover:shadow-md ${
                isEditing ? "border-orange-400 ring-2 ring-orange-100" : "border-gray-100"
              } ${!product.isActive ? "opacity-70" : ""}`}
              key={product.id}
            >
              <div className="flex min-w-0 items-center gap-3.5">
                <ProductThumb name={product.name} showError size="lg" url={product.imageUrl} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="truncate font-semibold text-gray-900">{product.name}</h3>
                    {!product.isActive && (
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500">
                        Đang ẩn
                      </span>
                    )}
                  </div>
                  {product.nameJa && <p className="mt-0.5 truncate text-sm font-medium text-amber-800/90">{product.nameJa}</p>}
                  {product.description && (
                    <p className="mt-0.5 truncate text-xs text-gray-500">{product.description}</p>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-orange-600">
                      {formatMoney(product.price, product.currency)}
                    </span>
                    <span className="rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                      {categoryName}
                    </span>
                    <button
                      className={
                        product.isAvailable
                          ? "rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                          : "rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-600 hover:bg-red-100"
                      }
                      title="Bấm để đổi trạng thái còn món / hết món"
                      type="button"
                      onClick={() => void toggleProductAvailable(product)}
                    >
                      {product.isAvailable ? "Còn bán" : "Hết món"}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
                <button
                  className="inline-flex items-center justify-center gap-1 rounded-xl bg-gray-100 px-2.5 py-2 text-xs font-medium text-gray-700 transition hover:bg-blue-50 hover:text-blue-700"
                  title="Sửa món"
                  type="button"
                  onClick={() => {
                    setEditingId(product.id);
                    setSuccess(null);
                    form.reset({
                      name: product.name,
                      nameJa: product.nameJa ?? "",
                      description: product.description ?? "",
                      descriptionJa: product.descriptionJa ?? "",
                      imageUrl: product.imageUrl ?? "",
                      categoryId: product.categoryId,
                      price: product.price,
                      currency: product.currency ?? "JPY",
                      isAvailable: product.isAvailable,
                      isActive: product.isActive,
                      sortOrder: product.sortOrder ?? 0,
                    });
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sửa</span>
                </button>
                <button
                  className="inline-flex items-center justify-center gap-1 rounded-xl bg-red-50 px-2.5 py-2 text-xs font-medium text-red-600 transition hover:bg-red-100"
                  title="Xóa món"
                  type="button"
                  onClick={() =>
                    void removeProduct(product, setError, () => {
                      if (editingId === product.id) {
                        setEditingId(null);
                        form.reset({ ...emptyProduct, categoryId: categories[0]?.id ?? "" });
                      }
                    })
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Xóa</span>
                </button>
              </div>
            </article>
          );
        })}
      </section>

      {visibleProducts.length === 0 && (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white py-12 text-center text-sm text-gray-500">
          {products.length === 0 ? "Chưa có món nào. Thêm món đầu tiên ở form phía trên." : "Không tìm thấy món phù hợp."}
        </div>
      )}
    </div>
  );
}

function ProductThumb({
  url,
  name,
  showError,
  size = "md",
}: {
  url?: string;
  name: string;
  showError?: boolean;
  size?: "md" | "lg";
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const dim = size === "lg" ? "h-16 w-16" : "h-12 w-12";

  if (!url) {
    return (
      <div className={`flex ${dim} shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-300`}>
        <UtensilsCrossed className="h-5 w-5" />
      </div>
    );
  }

  if (failedUrl === url) {
    if (!showError) return null;
    return (
      <div
        className={`flex ${dim} shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border border-dashed border-red-200 bg-red-50 px-1 text-center text-[10px] leading-tight text-red-500`}
        title="Không tải được ảnh từ URL này"
      >
        <ImageOff className="h-4 w-4" />
        <span>Lỗi ảnh</span>
      </div>
    );
  }

  return (
    // External menu photos are arbitrary URLs, so a plain image is intentional.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt={name}
      className={`${dim} shrink-0 rounded-xl border border-gray-100 object-cover`}
      referrerPolicy="no-referrer"
      src={url}
      onError={() => setFailedUrl(url)}
    />
  );
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <span className="mt-1 block text-xs text-red-600">{message}</span>;
}

function applyIssues(form: UseFormReturn<ProductForm>, error: ZodError<ProductForm>) {
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === "string") form.setError(key as FieldPath<ProductForm>, { message: issue.message });
  }
}

async function removeCategory(category: Category, products: Product[], setError: (message: string | null) => void) {
  if (products.some((product) => product.categoryId === category.id)) {
    setError("Chuyển hoặc xóa món trong danh mục này trước.");
    return;
  }
  if (!window.confirm(`Xóa danh mục ${category.name}?`)) return;
  try {
    ensureFirebase();
    await deleteDoc(doc(db, "categories", category.id));
    setError(null);
  } catch (deleteError) {
    setError(firebaseMessage(deleteError));
  }
}

async function removeProduct(product: Product, setError: (message: string | null) => void, onDeleted?: () => void) {
  if (!window.confirm(`Xóa món ${product.name}?`)) return;
  try {
    ensureFirebase();
    await deleteDoc(doc(db, "products", product.id));
    onDeleted?.();
    setError(null);
  } catch (deleteError) {
    setError(firebaseMessage(deleteError));
  }
}

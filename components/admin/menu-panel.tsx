"use client";

import { useEffect, useState } from "react";
import { addDoc, collection, deleteDoc, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import { useForm, type FieldPath, type UseFormReturn } from "react-hook-form";
import type { ZodError } from "zod";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { bySortName, formatMoney } from "@/lib/format";
import { categorySchema, productSchema, type ProductForm } from "@/lib/schemas";
import type { Category, Product } from "@/types";
import { inputClass, primaryButtonClass } from "@/components/ui";

const emptyProduct: ProductForm = {
  name: "",
  description: "",
  imageUrl: "",
  categoryId: "",
  price: 0,
  isAvailable: true,
  isActive: true,
  sortOrder: 1,
};

export function MenuPanel() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }));
  const [catName, setCatName] = useState("");
  const [catSort, setCatSort] = useState(1);
  const [savingCat, setSavingCat] = useState(false);
  const form = useForm<ProductForm>({ defaultValues: emptyProduct });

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
    if (!form.getValues("categoryId") && categories[0]) form.setValue("categoryId", categories[0].id);
  }, [categories, form]);

  const saveCategory = async () => {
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
      setError(null);
    } catch (saveError) {
      setError(firebaseMessage(saveError));
    } finally {
      setSavingCat(false);
    }
  };

  const saveProduct = form.handleSubmit(async (values) => {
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
      if (editingId) await updateDoc(doc(db, "products", editingId), payload);
      else await addDoc(collection(db, "products"), { ...payload, createdAt: serverTimestamp() });
      setEditingId(null);
      form.reset({ ...emptyProduct, categoryId: parsed.data.categoryId });
      setError(null);
    } catch (saveError) {
      setError(firebaseMessage(saveError));
    }
  });

  return (
    <div className="space-y-6">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <h2 className="font-semibold">Danh mục</h2>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input className={inputClass} placeholder="Tên danh mục" value={catName} onChange={(event) => setCatName(event.target.value)} />
          <input className={inputClass} type="number" value={catSort} onChange={(event) => setCatSort(Number(event.target.value))} />
          <button className={primaryButtonClass} disabled={savingCat} type="button" onClick={() => void saveCategory()}>
            Thêm
          </button>
        </div>
        <div className="mt-4 space-y-2">
          {categories.map((category) => (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-100 px-3 py-2 text-sm" key={category.id}>
              <span>
                {category.name}
                {!category.isActive && <span className="ml-2 text-gray-400">Đang ẩn</span>}
              </span>
              <span className="flex gap-2">
                <button
                  className="text-gray-600"
                  type="button"
                  onClick={() => {
                    try {
                      ensureFirebase();
                    } catch (updateError) {
                      setError(firebaseMessage(updateError));
                      return;
                    }
                    void updateDoc(doc(db, "categories", category.id), { isActive: !category.isActive }).catch((updateError) => setError(firebaseMessage(updateError)));
                  }}
                >
                  {category.isActive ? "Ẩn" : "Hiện"}
                </button>
                <button
                  className="text-red-600"
                  type="button"
                  onClick={() => void removeCategory(category, products, setError)}
                >
                  Xóa
                </button>
              </span>
            </div>
          ))}
          {categories.length === 0 && <p className="text-sm text-gray-500">Chưa có danh mục.</p>}
        </div>
      </section>

      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">{editingId ? "Sửa món" : "Thêm món"}</h2>
          {editingId && (
            <button
              className="text-sm text-gray-500"
              type="button"
              onClick={() => {
                setEditingId(null);
                form.reset({ ...emptyProduct, categoryId: categories[0]?.id ?? "" });
              }}
            >
              Hủy sửa
            </button>
          )}
        </div>
        <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={saveProduct}>
          <label className="text-sm">
            Tên món
            <input className={inputClass} {...form.register("name")} />
            <FieldError message={form.formState.errors.name?.message} />
          </label>
          <label className="text-sm">
            Giá
            <input className={inputClass} type="number" {...form.register("price", { valueAsNumber: true })} />
            <FieldError message={form.formState.errors.price?.message} />
          </label>
          <label className="text-sm">
            Danh mục
            <select className={inputClass} {...form.register("categoryId")}>
              <option value="">Chọn danh mục</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
            <FieldError message={form.formState.errors.categoryId?.message} />
          </label>
          <label className="text-sm">
            Thứ tự
            <input className={inputClass} type="number" {...form.register("sortOrder", { valueAsNumber: true })} />
            <FieldError message={form.formState.errors.sortOrder?.message} />
          </label>
          <label className="text-sm sm:col-span-2">
            Mô tả
            <input className={inputClass} {...form.register("description")} />
          </label>
          <label className="text-sm sm:col-span-2">
            URL ảnh
            <input className={inputClass} placeholder="https://..." {...form.register("imageUrl")} />
            <FieldError message={form.formState.errors.imageUrl?.message} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...form.register("isAvailable")} /> Còn bán
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...form.register("isActive")} /> Đang hiện
          </label>
          <button className={`${primaryButtonClass} sm:col-span-2`} disabled={form.formState.isSubmitting} type="submit">
            {form.formState.isSubmitting ? "Đang lưu..." : "Lưu món"}
          </button>
        </form>
      </section>

      <section className="space-y-2">
        {products.map((product) => (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 shadow-sm" key={product.id}>
            <div>
              <div className="font-medium">{product.name}</div>
              <div className="text-sm text-gray-500">
                {formatMoney(product.price)} · {categories.find((category) => category.id === product.categoryId)?.name ?? "Chưa phân loại"}
                {!product.isAvailable && " · Hết món"}
                {!product.isActive && " · Đang ẩn"}
              </div>
            </div>
            <div className="flex gap-3 text-sm">
              <button
                type="button"
                onClick={() => {
                  setEditingId(product.id);
                  form.reset({
                    name: product.name,
                    description: product.description ?? "",
                    imageUrl: product.imageUrl ?? "",
                    categoryId: product.categoryId,
                    price: product.price,
                    isAvailable: product.isAvailable,
                    isActive: product.isActive,
                    sortOrder: product.sortOrder ?? 0,
                  });
                }}
              >
                Sửa
              </button>
              <button className="text-red-600" type="button" onClick={() => void removeProduct(product, setError)}>
                Xóa
              </button>
            </div>
          </div>
        ))}
      </section>
    </div>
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

async function removeProduct(product: Product, setError: (message: string | null) => void) {
  if (!window.confirm(`Xóa món ${product.name}?`)) return;
  try {
    ensureFirebase();
    await deleteDoc(doc(db, "products", product.id));
    setError(null);
  } catch (deleteError) {
    setError(firebaseMessage(deleteError));
  }
}

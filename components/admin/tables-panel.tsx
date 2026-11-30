"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { addDoc, collection, deleteDoc, doc, onSnapshot, updateDoc } from "firebase/firestore";
import { useForm } from "react-hook-form";
import { db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { tableSchema, type TableForm } from "@/lib/schemas";
import { tableStatusLabel } from "@/lib/labels";
import type { Table } from "@/types";
import { inputClass, primaryButtonClass } from "@/components/ui";

const TableQr = dynamic(() => import("@/components/admin/table-qr").then((mod) => mod.TableQr), { ssr: false });

export function TablesPanel() {
  const [tables, setTables] = useState<Table[]>([]);
  const [error, setError] = useState<string | null>(firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }));
  const [copied, setCopied] = useState<string | null>(null);
  const form = useForm<TableForm>({ defaultValues: { tableNumber: "", tableName: "" } });

  useEffect(() => {
    if (!firebaseReady) return;
    const unsub = onSnapshot(
      collection(db, "tables"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Table);
        setTables(data.sort((a, b) => a.tableNumber.localeCompare(b.tableNumber, "vi", { numeric: true })));
      },
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    return () => unsub();
  }, []);

  const saveTable = form.handleSubmit(async (values) => {
    const parsed = tableSchema.safeParse(values);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "tableNumber" || key === "tableName") form.setError(key, { message: issue.message });
      }
      return;
    }
    if (tables.some((table) => table.tableNumber === parsed.data.tableNumber)) {
      form.setError("tableNumber", { message: "Số bàn này đã có" });
      return;
    }
    try {
      ensureFirebase();
      await addDoc(collection(db, "tables"), {
        ...parsed.data,
        qrToken: crypto.randomUUID(),
        status: "available",
        isActive: true,
      });
      form.reset();
      setError(null);
    } catch (saveError) {
      setError(firebaseMessage(saveError));
    }
  });

  return (
    <div className="space-y-6">
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      <form className="grid gap-3 rounded-2xl bg-white p-4 shadow-sm sm:grid-cols-[1fr_1fr_auto]" onSubmit={saveTable}>
        <label className="text-sm">
          Số bàn
          <input className={inputClass} {...form.register("tableNumber")} />
          {form.formState.errors.tableNumber && <span className="mt-1 block text-xs text-red-600">{form.formState.errors.tableNumber.message}</span>}
        </label>
        <label className="text-sm">
          Tên bàn
          <input className={inputClass} placeholder="Bàn cửa sổ" {...form.register("tableName")} />
          {form.formState.errors.tableName && <span className="mt-1 block text-xs text-red-600">{form.formState.errors.tableName.message}</span>}
        </label>
        <button className={`${primaryButtonClass} self-end`} disabled={form.formState.isSubmitting} type="submit">
          Tạo bàn
        </button>
      </form>

      <div className="grid gap-4 sm:grid-cols-2">
        {tables.map((table) => {
          return (
            <article className="rounded-2xl bg-white p-4 shadow-sm" key={table.id}>
              <div className="flex gap-4">
                <div className="rounded-lg bg-white p-2">
                  <TableQr token={table.qrToken} />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold">Bàn {table.tableNumber}</h2>
                  <p className="text-sm text-gray-500">{table.tableName}</p>
                  <p className="mt-1 text-sm">{tableStatusLabel[table.status]}{!table.isActive && " · Đang khóa"}</p>
                  <div className="mt-3 flex flex-wrap gap-2 text-sm">
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(`${window.location.origin}/customer?t=${table.qrToken}`);
                        setCopied(table.id);
                      }}
                    >
                      {copied === table.id ? "Đã chép link" : "Chép link"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          ensureFirebase();
                        } catch (updateError) {
                          setError(firebaseMessage(updateError));
                          return;
                        }
                        void updateDoc(doc(db, "tables", table.id), { qrToken: crypto.randomUUID() }).catch((updateError) => setError(firebaseMessage(updateError)));
                      }}
                    >
                      Tạo lại QR
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          ensureFirebase();
                        } catch (updateError) {
                          setError(firebaseMessage(updateError));
                          return;
                        }
                        void updateDoc(doc(db, "tables", table.id), { isActive: !table.isActive }).catch((updateError) => setError(firebaseMessage(updateError)));
                      }}
                    >
                      {table.isActive ? "Khóa" : "Mở"}
                    </button>
                    <button
                      className="text-red-600"
                      type="button"
                      onClick={() => {
                        if (!window.confirm(`Xóa bàn ${table.tableNumber}? QR cũ sẽ không dùng được.`)) return;
                        try {
                          ensureFirebase();
                        } catch (deleteError) {
                          setError(firebaseMessage(deleteError));
                          return;
                        }
                        void deleteDoc(doc(db, "tables", table.id)).catch((deleteError) => setError(firebaseMessage(deleteError)));
                      }}
                    >
                      Xóa
                    </button>
                  </div>
                </div>
              </div>
              <label className="mt-3 block text-sm">
                Trạng thái
                <select
                  className={inputClass}
                  value={table.status}
                  onChange={(event) => {
                    const status = event.target.value;
                    try {
                      ensureFirebase();
                    } catch (updateError) {
                      setError(firebaseMessage(updateError));
                      return;
                    }
                    void updateDoc(doc(db, "tables", table.id), { status }).catch((updateError) => setError(firebaseMessage(updateError)));
                  }}
                >
                  <option value="available">Trống</option>
                  <option value="occupied">Có khách</option>
                  <option value="waiting_payment">Chờ thanh toán</option>
                </select>
              </label>
            </article>
          );
        })}
      </div>
    </div>
  );
}

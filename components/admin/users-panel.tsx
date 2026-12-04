"use client";

import { useEffect, useMemo, useState } from "react";
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  setDoc,
  updateDoc,
  writeBatch,
  type DocumentReference,
} from "firebase/firestore";
import { useForm, type FieldPath, type UseFormReturn } from "react-hook-form";
import type { ZodError } from "zod";
import { AlertTriangle, ChefHat, Lock, Mail, Search, ShieldCheck, Trash2, Unlock, UserPlus, Users } from "lucide-react";
import { createStaffAuthUser, db, ensureFirebase, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { roleLabel } from "@/lib/labels";
import { staffSchema, type StaffForm } from "@/lib/schemas";
import { useSession } from "@/lib/session";
import type { User } from "@/types";
import { inputClass, primaryButtonClass } from "@/components/ui";

const emptyStaff: StaffForm = {
  displayName: "",
  email: "",
  password: "",
  role: "kitchen",
};

const ROLE_OPTIONS: { value: User["role"]; label: string; hint: string }[] = [
  { value: "kitchen", label: "Bếp", hint: "Chỉ vào trang Bếp" },
  { value: "admin", label: "Quản lý (Admin)", hint: "Vào Admin & Bếp" },
  { value: "cashier", label: "Thu ngân", hint: "Tổng quan, Đơn, Báo cáo" },
  { value: "owner", label: "Chủ quán", hint: "Toàn quyền" },
];

type RoleFilter = "all" | User["role"];

export function UsersPanel() {
  const currentUser = useSession((state) => state.profile);
  const [users, setUsers] = useState<User[]>([]);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [error, setError] = useState<string | null>(
    firebaseReady ? null : firebaseMessage({ code: "auth/invalid-api-key" }),
  );
  const [success, setSuccess] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetConfirmText, setResetConfirmText] = useState("");
  const [resetting, setResetting] = useState(false);
  const form = useForm<StaffForm>({ defaultValues: emptyStaff });

  useEffect(() => {
    if (!firebaseReady) return;
    const unsub = onSnapshot(
      collection(db, "users"),
      (snap) => {
        const data = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as User);
        setUsers(data.sort((a, b) => a.displayName.localeCompare(b.displayName, "vi")));
      },
      (snapshotError) => setError(firebaseMessage(snapshotError)),
    );
    return () => unsub();
  }, []);

  const summary = useMemo(() => {
    const active = users.filter((u) => u.isActive).length;
    const locked = users.length - active;
    const admins = users.filter((u) => u.role === "owner" || u.role === "admin").length;
    const kitchen = users.filter((u) => u.role === "kitchen").length;
    const cashier = users.filter((u) => u.role === "cashier").length;
    return { total: users.length, active, locked, admins, kitchen, cashier };
  }, [users]);

  const visibleUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((user) => {
      if (roleFilter !== "all" && user.role !== roleFilter) return false;
      if (q && !user.displayName.toLowerCase().includes(q) && !user.email.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [roleFilter, searchQuery, users]);

  const createStaff = form.handleSubmit(async (values) => {
    form.clearErrors();
    setSuccess(null);
    const parsed = staffSchema.safeParse(values);
    if (!parsed.success) {
      applyIssues(form, parsed.error);
      return;
    }

    try {
      const uid = await createStaffAuthUser(parsed.data.email, parsed.data.password);
      await setDoc(doc(db, "users", uid), {
        displayName: parsed.data.displayName,
        email: parsed.data.email,
        role: parsed.data.role,
        isActive: true,
      });
      setError(null);
      setSuccess(`Đã tạo tài khoản ${parsed.data.email} (${roleLabel[parsed.data.role]}). Nhân viên có thể đăng nhập ngay.`);
      form.reset({ ...emptyStaff, role: parsed.data.role });
    } catch (createError) {
      setError(firebaseMessage(createError));
    }
  });

  const changeRole = async (user: User, role: User["role"]) => {
    if (user.id === currentUser?.id) return;
    setBusyId(user.id);
    setSuccess(null);
    try {
      ensureFirebase();
      await updateDoc(doc(db, "users", user.id), { role });
      setError(null);
    } catch (updateError) {
      setError(firebaseMessage(updateError));
    } finally {
      setBusyId(null);
    }
  };

  const toggleActive = async (user: User) => {
    if (user.id === currentUser?.id) return;
    setBusyId(user.id);
    setSuccess(null);
    try {
      ensureFirebase();
      await updateDoc(doc(db, "users", user.id), { isActive: !user.isActive });
      setError(null);
    } catch (updateError) {
      setError(firebaseMessage(updateError));
    } finally {
      setBusyId(null);
    }
  };

  const removeUser = async (user: User) => {
    if (user.id === currentUser?.id) return;
    if (!window.confirm(`Xóa hồ sơ nhân viên ${user.displayName} (${user.email})? Nhân viên sẽ không vào được hệ thống nữa.`)) {
      return;
    }
    setBusyId(user.id);
    setSuccess(null);
    try {
      ensureFirebase();
      await deleteDoc(doc(db, "users", user.id));
      setError(null);
    } catch (deleteError) {
      setError(firebaseMessage(deleteError));
    } finally {
      setBusyId(null);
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
                <span>Tổng nhân viên</span>
                <Users className="h-4 w-4 text-blue-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.total}</div>
              <p className="mt-0.5 text-xs text-gray-500">
                {summary.active} đang hoạt động{summary.locked > 0 ? ` · ${summary.locked} khóa` : ""}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-violet-100/80 bg-gradient-to-br from-white via-white to-violet-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-violet-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Quản trị (Admin / Chủ quán)</span>
                <ShieldCheck className="h-4 w-4 text-violet-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.admins}</div>
              <p className="mt-0.5 text-xs text-gray-500">Có quyền quản lý hệ thống</p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-gradient-to-br from-white via-white to-emerald-50/80 p-4 shadow-sm">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-10 w-1 shrink-0 rounded-full bg-emerald-600" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-medium text-gray-500">
                <span>Bếp & Thu ngân</span>
                <ChefHat className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-1 text-2xl font-bold text-gray-900">{summary.kitchen + summary.cashier}</div>
              <p className="mt-0.5 text-xs text-gray-500">
                {summary.kitchen} Bếp · {summary.cashier} Thu ngân
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Add Staff Form */}
      <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
        <div className="border-b border-gray-100 pb-3">
          <h2 className="flex items-center gap-2 text-sm font-bold text-gray-900">
            <UserPlus className="h-4 w-4 text-orange-500" />
            Thêm tài khoản nhân viên
          </h2>
          <p className="mt-1 text-xs text-gray-500">
            Tạo trực tiếp tài khoản Email/Mật khẩu và gán quyền Bếp hoặc Admin — không làm đăng xuất phiên hiện tại.
          </p>
        </div>

        <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={createStaff}>
          <label className="text-sm text-gray-700">
            Tên hiển thị
            <input className={inputClass} placeholder="Ví dụ: Bếp 1, Quản lý Nam" {...form.register("displayName")} />
            <FieldError message={form.formState.errors.displayName?.message} />
          </label>
          <label className="text-sm text-gray-700">
            Quyền truy cập
            <select className={inputClass} {...form.register("role")}>
              {ROLE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label} — {option.hint}
                </option>
              ))}
            </select>
            <FieldError message={form.formState.errors.role?.message} />
          </label>
          <label className="text-sm text-gray-700">
            Email đăng nhập
            <input
              autoComplete="off"
              className={inputClass}
              placeholder="bep1@himlam.com"
              type="email"
              {...form.register("email")}
            />
            <FieldError message={form.formState.errors.email?.message} />
          </label>
          <label className="text-sm text-gray-700">
            Mật khẩu
            <input
              autoComplete="new-password"
              className={inputClass}
              placeholder="Ít nhất 6 ký tự"
              type="password"
              {...form.register("password")}
            />
            <FieldError message={form.formState.errors.password?.message} />
          </label>
          <button
            className={`${primaryButtonClass} inline-flex items-center justify-center gap-1.5 sm:col-span-2`}
            disabled={form.formState.isSubmitting}
            type="submit"
          >
            <UserPlus className="h-4 w-4" />
            {form.formState.isSubmitting ? "Đang tạo tài khoản..." : "Tạo nhân viên"}
          </button>
        </form>
      </section>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-3.5 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: "Tất cả" },
              { id: "owner", label: "Chủ quán" },
              { id: "admin", label: "Quản lý" },
              { id: "kitchen", label: "Bếp" },
              { id: "cashier", label: "Thu ngân" },
            ] as const
          ).map((item) => (
            <button
              className={
                roleFilter === item.id
                  ? "rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm"
                  : "rounded-xl bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
              }
              key={item.id}
              type="button"
              onClick={() => setRoleFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            className="w-full rounded-xl border border-gray-200 bg-gray-50 py-1.5 pr-3 pl-9 text-sm outline-none focus:border-blue-400 focus:bg-white"
            placeholder="Tìm tên hoặc email..."
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
          />
        </div>
      </div>

      {/* Staff List Grid */}
      <section className="grid gap-3 md:grid-cols-2">
        {visibleUsers.map((user) => {
          const isSelf = user.id === currentUser?.id;
          const isBusy = busyId === user.id;
          const theme = roleTheme(user.role);
          const initial = (user.displayName || user.email || "?").trim().charAt(0).toUpperCase();

          return (
            <article
              className={`flex flex-col justify-between gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm transition hover:shadow-md ${
                !user.isActive ? "opacity-70" : ""
              }`}
              key={user.id}
            >
              <div className="flex items-start gap-3">
                <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-base font-bold ${theme.avatar}`}>
                  {initial}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="truncate font-semibold text-gray-900">{user.displayName}</h3>
                    <span className={theme.badge}>{roleLabel[user.role]}</span>
                    {isSelf && (
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500">
                        Bạn
                      </span>
                    )}
                    {!user.isActive && (
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                        Đã khóa
                      </span>
                    )}
                  </div>
                  <p className="mt-1 flex items-center gap-1.5 truncate text-xs text-gray-500">
                    <Mail className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                    <span className="truncate">{user.email}</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
                <select
                  aria-label={`Quyền của ${user.displayName}`}
                  className="rounded-xl border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-xs font-medium text-gray-800 outline-none focus:border-orange-400 disabled:opacity-60"
                  disabled={isSelf || isBusy}
                  value={user.role}
                  onChange={(event) => void changeRole(user, event.target.value as User["role"])}
                >
                  {ROLE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>

                {!isSelf ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      className="inline-flex items-center gap-1 rounded-xl bg-gray-100 px-2.5 py-1.5 text-xs font-medium text-gray-700 transition hover:bg-gray-200 disabled:opacity-50"
                      disabled={isBusy}
                      type="button"
                      onClick={() => void toggleActive(user)}
                    >
                      {user.isActive ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                      {user.isActive ? "Khóa" : "Mở"}
                    </button>
                    <button
                      className="inline-flex items-center gap-1 rounded-xl bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-600 transition hover:bg-red-100 disabled:opacity-50"
                      disabled={isBusy}
                      type="button"
                      onClick={() => void removeUser(user)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Xóa
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-gray-400">Đang đăng nhập</span>
                )}
              </div>
            </article>
          );
        })}
      </section>

      {visibleUsers.length === 0 && (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white py-12 text-center text-sm text-gray-500">
          Không có nhân viên nào phù hợp.
        </div>
      )}

      {/* Danger Zone: Wipe Demo Data (Keep Users Only) */}
      {(currentUser?.role === "owner" || currentUser?.role === "admin") && (
        <section className="rounded-2xl border border-red-200 bg-red-50/40 p-5 shadow-xs">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-600">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold text-red-900">Xóa toàn bộ dữ liệu demo để bắt đầu vận hành</h3>
              <p className="mt-1 text-xs leading-relaxed text-red-800/90">
                Thao tác này sẽ xóa sạch toàn bộ: <strong>Đơn hàng, Đặt bàn, Kho &amp; lịch sử kho, Bàn &amp; QR, Danh mục, Thực đơn</strong>.{" "}
                <strong>Chỉ giữ lại tài khoản nhân viên (`users`)</strong> để bạn đăng nhập và thiết lập mới hoàn toàn.
              </p>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  className="w-48 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-gray-900 outline-none focus:border-red-500"
                  placeholder='Nhập chữ "XOA" để xác nhận'
                  value={resetConfirmText}
                  onChange={(event) => setResetConfirmText(event.target.value)}
                />
                <button
                  className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={resetting || resetConfirmText.trim().toUpperCase() !== "XOA"}
                  type="button"
                  onClick={async () => {
                    if (
                      !window.confirm(
                        "Xác nhận xóa TOÀN BỘ dữ liệu demo (chỉ giữ lại tài khoản users)? Hành động này không thể hoàn tác.",
                      )
                    ) {
                      return;
                    }
                    setResetting(true);
                    setError(null);
                    setSuccess(null);
                    try {
                      ensureFirebase();
                      const collectionsToClear = [
                        "orders",
                        "reservations",
                        "inventoryLogs",
                        "inventory",
                        "products",
                        "categories",
                      ] as const;

                      const refsToDelete: DocumentReference[] = [];

                      // Read tables + collect their tableQrs tokens first
                      const tablesSnap = await getDocs(collection(db, "tables"));
                      for (const docSnap of tablesSnap.docs) {
                        refsToDelete.push(docSnap.ref);
                        const qrToken = docSnap.data()?.qrToken;
                        if (typeof qrToken === "string" && qrToken.trim()) {
                          refsToDelete.push(doc(db, "tableQrs", qrToken.trim()));
                        }
                      }

                      for (const colName of collectionsToClear) {
                        const snap = await getDocs(collection(db, colName));
                        for (const docSnap of snap.docs) {
                          refsToDelete.push(docSnap.ref);
                        }
                      }

                      // Commit in chunks of 400 (Firestore batch limit is 500)
                      for (let i = 0; i < refsToDelete.length; i += 400) {
                        const batch = writeBatch(db);
                        for (const ref of refsToDelete.slice(i, i + 400)) {
                          batch.delete(ref);
                        }
                        await batch.commit();
                      }

                      setResetConfirmText("");
                      setSuccess(
                        `Đã xóa sạch ${refsToDelete.length} dữ liệu demo! Tài khoản nhân viên (users) được giữ nguyên.`,
                      );
                    } catch (resetError) {
                      setError(firebaseMessage(resetError));
                    } finally {
                      setResetting(false);
                    }
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{resetting ? "Đang xóa dữ liệu..." : "Xóa hết dữ liệu demo"}</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function roleTheme(role: User["role"]) {
  if (role === "owner") {
    return {
      avatar: "bg-purple-100 text-purple-700",
      badge: "rounded-full bg-purple-100 px-2.5 py-0.5 text-[11px] font-semibold text-purple-700",
    };
  }
  if (role === "admin") {
    return {
      avatar: "bg-blue-100 text-blue-700",
      badge: "rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700",
    };
  }
  if (role === "kitchen") {
    return {
      avatar: "bg-emerald-100 text-emerald-700",
      badge: "rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700",
    };
  }
  return {
    avatar: "bg-amber-100 text-amber-800",
    badge: "rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800",
  };
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <span className="mt-1 block text-xs text-red-600">{message}</span>;
}

function applyIssues(form: UseFormReturn<StaffForm>, error: ZodError<StaffForm>) {
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === "string") form.setError(key as FieldPath<StaffForm>, { message: issue.message });
  }
}

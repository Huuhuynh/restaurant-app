"use client";

import { useEffect, useState, type ComponentType } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signInWithEmailAndPassword } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { useForm } from "react-hook-form";
import Link from "next/link";
import { ArrowLeft, ChefHat, ShieldCheck, Wallet } from "lucide-react";
import { auth, db, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { loginSchema, type LoginForm as LoginFormValues } from "@/lib/schemas";

type LoginRoleChoice = "admin" | "kitchen" | "cashier";

const ROLE_CHOICES: {
  id: LoginRoleChoice;
  label: string;
  desc: string;
  icon: ComponentType<{ className?: string }>;
  activeClass: string;
  iconBg: string;
}[] = [
  {
    id: "admin",
    label: "Quản lý",
    desc: "Admin & Chủ quán",
    icon: ShieldCheck,
    activeClass: "border-blue-500 bg-blue-50/80 ring-2 ring-blue-100",
    iconBg: "bg-blue-600 text-white",
  },
  {
    id: "kitchen",
    label: "Bếp",
    desc: "Nhận & làm món",
    icon: ChefHat,
    activeClass: "border-emerald-500 bg-emerald-50/80 ring-2 ring-emerald-100",
    iconBg: "bg-emerald-600 text-white",
  },
  {
    id: "cashier",
    label: "Thu ngân",
    desc: "Đơn & thanh toán",
    icon: Wallet,
    activeClass: "border-amber-500 bg-amber-50/80 ring-2 ring-amber-100",
    iconBg: "bg-amber-500 text-white",
  },
];

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialRole: LoginRoleChoice = searchParams.get("next")?.startsWith("/kitchen") ? "kitchen" : "admin";
  const [selectedRole, setSelectedRole] = useState<LoginRoleChoice>(initialRole);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({ defaultValues: { email: "", password: "" } });

  useEffect(() => {
    if (!firebaseReady) return;
    let active = true;
    const unsub = auth.onAuthStateChanged(async (user) => {
      if (!user || !active) return;
      let role: string | null = null;
      try {
        const snap = await getDoc(doc(db, "users", user.uid));
        role = snap.exists() ? String(snap.data().role) : null;
      } catch {
        role = null;
      }
      if (!active) return;
      const next = safeNext(searchParams.get("next"));
      if (role === "kitchen") {
        router.replace(next && !next.startsWith("/admin") ? next : "/kitchen");
        return;
      }
      if (role === "cashier") {
        router.replace(next && !next.startsWith("/kitchen") ? next : "/admin");
        return;
      }
      if (next) {
        router.replace(next);
        return;
      }
      router.replace(selectedRole === "kitchen" ? "/kitchen" : "/admin");
    });
    return () => {
      active = false;
      unsub();
    };
  }, [router, searchParams, selectedRole]);

  const onSubmit = handleSubmit(async (values) => {
    const parsed = loginSchema.safeParse(values);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "email" || key === "password") setError(key, { message: issue.message });
      }
      return;
    }

    setFormError(null);
    try {
      await signInWithEmailAndPassword(auth, parsed.data.email, parsed.data.password);
    } catch (error) {
      setFormError(firebaseMessage(error));
    }
  });

  const activeChoice = ROLE_CHOICES.find((item) => item.id === selectedRole) ?? ROLE_CHOICES[0];

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#FDFBF7] via-orange-50 to-amber-100/80 p-4">
      <form className="w-full max-w-md rounded-3xl border border-amber-200/70 bg-white p-7 shadow-xl sm:p-8" onSubmit={onSubmit}>
        {!firebaseReady && (
          <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
            {firebaseMessage({ code: "auth/invalid-api-key" })}
          </p>
        )}

        <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">
          Him Lam Restaurants · ベトナム料理
        </p>
        <h1 className="mt-1 text-2xl font-bold text-[#8F1914]">Đăng nhập</h1>
        <p className="mt-1 text-sm text-gray-500">Chọn vai trò làm việc để tiếp tục</p>

        {/* Role Selector */}
        <div className="mt-5 grid grid-cols-3 gap-2.5">
          {ROLE_CHOICES.map((role) => {
            const Icon = role.icon;
            const active = selectedRole === role.id;
            return (
              <button
                className={`flex flex-col items-center rounded-2xl border p-3 text-center transition ${
                  active ? role.activeClass : "border-gray-200 bg-gray-50/70 hover:bg-gray-100/80"
                }`}
                key={role.id}
                type="button"
                onClick={() => setSelectedRole(role.id)}
              >
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                    active ? role.iconBg : "bg-white text-gray-500 ring-1 ring-gray-200"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="mt-2 text-xs font-bold text-gray-900">{role.label}</span>
                <span className="mt-0.5 text-[10px] leading-tight text-gray-500">{role.desc}</span>
              </button>
            );
          })}
        </div>

        <label className="mt-5 block text-sm font-medium text-gray-700">
          Email
          <input
            autoComplete="username"
            className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50/70 px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:bg-white"
            placeholder="email@himlam.com"
            type="email"
            {...register("email")}
          />
          {errors.email && <span className="mt-1 block text-xs text-red-600">{errors.email.message}</span>}
        </label>

        <label className="mt-4 block text-sm font-medium text-gray-700">
          Mật khẩu
          <input
            autoComplete="current-password"
            className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50/70 px-3.5 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:bg-white"
            placeholder="••••••••"
            type="password"
            {...register("password")}
          />
          {errors.password && <span className="mt-1 block text-xs text-red-600">{errors.password.message}</span>}
        </label>

        {formError && <p className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{formError}</p>}

        <button
          className="mt-6 w-full rounded-2xl bg-gradient-to-r from-[#9E1B16] to-red-700 py-3 text-sm font-bold text-white shadow-md transition hover:from-[#861612] hover:to-red-800 disabled:opacity-60"
          disabled={isSubmitting || !firebaseReady}
          type="submit"
        >
          {isSubmitting ? "Đang đăng nhập..." : `Đăng nhập ${activeChoice.label}`}
        </button>

        <div className="mt-5 text-center">
          <Link
            className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 transition hover:text-[#9E1B16]"
            href="/"
          >
            <ArrowLeft className="h-4 w-4" />
            Về trang chủ
          </Link>
        </div>
      </form>
    </div>
  );
}

function safeNext(value: string | null) {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/login")) return null;
  return value;
}

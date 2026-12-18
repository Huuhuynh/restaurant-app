"use client";

import { useEffect, useState, type ComponentType } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signInWithEmailAndPassword } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { useForm } from "react-hook-form";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  ChefHat,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import { auth, db, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { loginSchema, type LoginForm as LoginFormValues } from "@/lib/schemas";
import { INDUSTRY_PRESETS, THEME_PALETTES, useStoreSettings } from "@/lib/store-settings";

type LoginRoleChoice = "admin" | "kitchen" | "cashier";

const ROLE_CHOICES: {
  id: LoginRoleChoice;
  label: string;
  desc: string;
  icon: ComponentType<{ className?: string }>;
  activeClass: string;
  iconBg: string;
  checkBg: string;
}[] = [
  {
    id: "admin",
    label: "Quản lý",
    desc: "Admin & Chủ quán",
    icon: ShieldCheck,
    activeClass: "border-blue-500 bg-blue-50/90 ring-2 ring-blue-100",
    iconBg: "bg-blue-600 text-white",
    checkBg: "bg-blue-600 text-white",
  },
  {
    id: "kitchen",
    label: "Bếp",
    desc: "Nhận & làm món",
    icon: ChefHat,
    activeClass: "border-emerald-500 bg-emerald-50/90 ring-2 ring-emerald-100",
    iconBg: "bg-emerald-600 text-white",
    checkBg: "bg-emerald-600 text-white",
  },
  {
    id: "cashier",
    label: "Thu ngân",
    desc: "Đơn & thanh toán",
    icon: Wallet,
    activeClass: "border-amber-500 bg-amber-50/90 ring-2 ring-amber-100",
    iconBg: "bg-amber-500 text-white",
    checkBg: "bg-amber-500 text-white",
  },
];

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const settings = useStoreSettings((state) => state.settings);
  const palette = THEME_PALETTES[settings.theme];
  const industryLabels = INDUSTRY_PRESETS[settings.industry].labels;
  const initialRole: LoginRoleChoice = searchParams.get("next")?.startsWith("/kitchen") ? "kitchen" : "admin";
  const [selectedRole, setSelectedRole] = useState<LoginRoleChoice>(initialRole);
  const [showPassword, setShowPassword] = useState(false);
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

  const visibleRoleChoices = ROLE_CHOICES.filter((r) => r.id !== "kitchen" || settings.features.kitchen).map((r) =>
    r.id === "kitchen" ? { ...r, label: industryLabels.kitchenLabel } : r,
  );
  const activeChoice = visibleRoleChoices.find((item) => item.id === selectedRole) ?? visibleRoleChoices[0];

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-[#FDFBF7] via-amber-50 to-orange-100/70 p-4">
      <div className="w-full max-w-lg overflow-hidden rounded-3xl border border-amber-300/70 bg-white shadow-2xl">
        {/* Prominent Brand Header */}
        <div className={`bg-gradient-to-r px-6 py-6 text-center ${palette.loginHeaderBg}`}>
          <div
            className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl text-amber-100 shadow-md"
            style={{ backgroundColor: palette.previewHex }}
          >
            <UtensilsCrossed className="h-6 w-6" />
          </div>
          <h1 className={`mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl ${palette.loginTitleText}`}>
            {settings.name}
          </h1>
          {settings.subtitle && (
            <p className="mt-0.5 text-sm font-bold tracking-wide text-gray-700/90">{settings.subtitle}</p>
          )}
        </div>

        <form className="p-6 sm:p-8" onSubmit={onSubmit}>
          {!firebaseReady && (
            <p className="mb-4 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
              {firebaseMessage({ code: "auth/invalid-api-key" })}
            </p>
          )}

          <div className="text-center">
            <h2 className="text-lg font-bold text-gray-900">Đăng nhập hệ thống</h2>
            <p className="mt-0.5 text-sm text-gray-500">Chọn vai trò và nhập tài khoản nhân viên</p>
          </div>

          {/* Role Selector */}
          <div className="mt-5">
            <span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-gray-500">
              Vai trò làm việc
            </span>
            <div className={`grid gap-2.5 ${visibleRoleChoices.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
              {visibleRoleChoices.map((role) => {
                const Icon = role.icon;
                const active = selectedRole === role.id;
                return (
                  <button
                    className={`relative flex flex-col items-center rounded-2xl border p-3.5 text-center transition ${
                      active ? role.activeClass : "border-gray-200 bg-gray-50/70 hover:border-gray-300 hover:bg-gray-100/70"
                    }`}
                    key={role.id}
                    type="button"
                    onClick={() => setSelectedRole(role.id)}
                  >
                    {active && (
                      <span
                        className={`absolute top-2 right-2 flex h-4 w-4 items-center justify-center rounded-full ${role.checkBg}`}
                      >
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                      </span>
                    )}
                    <span
                      className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                        active ? role.iconBg : "bg-white text-gray-500 ring-1 ring-gray-200"
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="mt-2 text-sm font-bold text-gray-900">{role.label}</span>
                    <span className="mt-0.5 text-[11px] leading-tight text-gray-500">{role.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Email */}
          <div className="mt-5">
            <label className="block text-sm font-semibold text-gray-800" htmlFor="login-email">
              Email
            </label>
            <div className="relative mt-1.5">
              <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                autoComplete="username"
                className="w-full rounded-xl border border-gray-300 bg-white py-2.5 pr-3.5 pl-10 text-sm text-gray-900 outline-none transition placeholder:text-gray-400 focus:border-[#9E1B16] focus:ring-2 focus:ring-orange-100"
                id="login-email"
                placeholder="email@himlam.com"
                type="email"
                {...register("email")}
              />
            </div>
            {errors.email && <span className="mt-1 block text-xs font-medium text-red-600">{errors.email.message}</span>}
          </div>

          {/* Password with Show/Hide Toggle */}
          <div className="mt-4">
            <label className="block text-sm font-semibold text-gray-800" htmlFor="login-password">
              Mật khẩu
            </label>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                autoComplete="current-password"
                className="w-full rounded-xl border border-gray-300 bg-white py-2.5 pr-11 pl-10 text-sm text-gray-900 outline-none transition placeholder:text-gray-400 focus:border-[#9E1B16] focus:ring-2 focus:ring-orange-100"
                id="login-password"
                placeholder="Nhập mật khẩu"
                type={showPassword ? "text" : "password"}
                {...register("password")}
              />
              <button
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-700"
                title={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {errors.password && (
              <span className="mt-1 block text-xs font-medium text-red-600">{errors.password.message}</span>
            )}
          </div>

          {formError && (
            <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700">
              {formError}
            </p>
          )}

          <button
            className={`mt-6 w-full rounded-2xl bg-gradient-to-r py-3.5 text-sm font-bold text-white shadow-md transition disabled:opacity-60 ${palette.primaryBtn}`}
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
    </div>
  );
}

function safeNext(value: string | null) {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/login")) return null;
  return value;
}

"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signInWithEmailAndPassword } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { useForm } from "react-hook-form";
import Link from "next/link";
import { auth, db, firebaseReady } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { loginSchema, type LoginForm } from "@/lib/schemas";

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({ defaultValues: { email: "", password: "" } });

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
      router.replace(next ?? "/admin");
    });
    return () => {
      active = false;
      unsub();
    };
  }, [router, searchParams]);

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

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-orange-50 to-amber-100 p-4">
      <form className="w-full max-w-md rounded-2xl bg-white p-8 shadow-xl" onSubmit={onSubmit}>
        {!firebaseReady && (
          <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{firebaseMessage({ code: "auth/invalid-api-key" })}</p>
        )}
        <p className="text-xs font-semibold uppercase tracking-wide text-orange-500">Him Lam Restaurants - ベトナム料理</p>
        <h1 className="mt-1 text-2xl font-bold text-orange-600">Đăng nhập nhân viên</h1>
        <p className="mt-1 text-sm text-gray-500">Dùng tài khoản Email/Password đã tạo trong Firebase Authentication.</p>

        <label className="mt-6 block text-sm font-medium">
          Email
          <input className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 outline-none focus:border-orange-400" type="email" autoComplete="username" {...register("email")} />
          {errors.email && <span className="mt-1 block text-xs text-red-600">{errors.email.message}</span>}
        </label>

        <label className="mt-4 block text-sm font-medium">
          Mật khẩu
          <input className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 outline-none focus:border-orange-400" type="password" autoComplete="current-password" {...register("password")} />
          {errors.password && <span className="mt-1 block text-xs text-red-600">{errors.password.message}</span>}
        </label>

        {formError && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>}

        <button className="mt-6 w-full rounded-xl bg-orange-500 py-3 font-medium text-white disabled:opacity-60" disabled={isSubmitting || !firebaseReady} type="submit">
          {isSubmitting ? "Đang đăng nhập..." : "Đăng nhập"}
        </button>

        <p className="mt-4 text-xs leading-5 text-gray-500">
          User đầu tiên: tạo trong Authentication, rồi thêm document <code>users/&#123;uid&#125;</code> với role <code>owner</code> và <code>isActive: true</code>.
        </p>
        <Link className="mt-4 inline-block text-sm text-orange-600" href="/">
          Về trang chủ
        </Link>
      </form>
    </div>
  );
}

function safeNext(value: string | null) {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/login")) return null;
  return value;
}

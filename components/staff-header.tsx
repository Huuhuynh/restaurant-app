"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "firebase/auth";
import { ChefHat, Home, LogOut, ShieldCheck, UtensilsCrossed, Wallet } from "lucide-react";
import { auth } from "@/lib/firebase";
import { useSession } from "@/lib/session";

export function StaffHeader({
  title,
  subtitle,
  tone = "light",
}: {
  title: string;
  subtitle?: string;
  tone?: "light" | "dark";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const profile = useSession((state) => state.profile);
  const dark = tone === "dark";

  const linkClass = (active: boolean) => {
    if (dark) {
      return active
        ? "inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 text-sm font-semibold text-white"
        : "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium text-gray-300 transition hover:bg-white/10 hover:text-white";
    }
    return active
      ? "inline-flex items-center gap-1.5 rounded-xl bg-orange-50 px-3 py-1.5 text-sm font-semibold text-orange-600"
      : "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium text-gray-600 transition hover:bg-gray-100 hover:text-gray-900";
  };

  return (
    <header
      className={
        dark
          ? "sticky top-0 z-20 border-b border-gray-800 bg-gray-900/95 px-4 py-3 text-white backdrop-blur"
          : "sticky top-0 z-20 border-b border-gray-100 bg-white/95 px-4 py-3 backdrop-blur"
      }
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className={`truncate text-lg font-bold sm:text-xl ${dark ? "text-white" : "text-gray-900"}`}>{title}</h1>
          {subtitle && <p className={`truncate text-xs sm:text-sm ${dark ? "text-gray-400" : "text-gray-500"}`}>{subtitle}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Link className={linkClass(pathname === "/")} href="/">
            <Home className="h-4 w-4" />
            <span className="hidden sm:inline">Trang chủ</span>
          </Link>
          {profile && (
            <Link className={linkClass(pathname.startsWith("/customer"))} href="/customer">
              <UtensilsCrossed className="h-4 w-4" />
              <span>Lên đơn</span>
            </Link>
          )}
          {profile && profile.role !== "kitchen" && (
            <Link className={linkClass(pathname.startsWith("/admin"))} href="/admin">
              {profile.role === "cashier" ? <Wallet className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
              <span>{profile.role === "cashier" ? "Thu ngân" : "Admin"}</span>
            </Link>
          )}
          {profile && profile.role !== "cashier" && (
            <Link className={linkClass(pathname.startsWith("/kitchen"))} href="/kitchen">
              <ChefHat className="h-4 w-4" />
              <span>Bếp</span>
            </Link>
          )}
          <button
            className={
              dark
                ? "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium text-gray-300 transition hover:bg-red-500/20 hover:text-red-300"
                : "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium text-gray-600 transition hover:bg-red-50 hover:text-red-600"
            }
            type="button"
            onClick={async () => {
              await signOut(auth);
              router.replace("/login");
            }}
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Thoát</span>
          </button>
        </div>
      </div>
    </header>
  );
}

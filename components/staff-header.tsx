"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "firebase/auth";
import { ChefHat, Home, LogOut, ShieldCheck, UtensilsCrossed, Wallet } from "lucide-react";
import { auth } from "@/lib/firebase";
import { useSession } from "@/lib/session";
import { INDUSTRY_PRESETS, THEME_PALETTES, useStoreSettings } from "@/lib/store-settings";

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
  const settings = useStoreSettings((state) => state.settings);
  const palette = THEME_PALETTES[settings.theme];
  const industryLabels = INDUSTRY_PRESETS[settings.industry].labels;
  const dark = tone === "dark";

  const linkClass = (active: boolean) => {
    if (dark) {
      return active
        ? "inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-1.5 text-sm font-bold text-gray-950 shadow-sm"
        : "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium text-gray-200 transition hover:bg-white/10 hover:text-white";
    }
    return active
      ? `inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-bold shadow-sm ${palette.badgeBg} ${palette.badgeText}`
      : "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium text-white/90 transition hover:bg-white/15 hover:text-white";
  };

  return (
    <header
      className={
        dark
          ? "sticky top-0 z-20 border-b-2 border-amber-400/70 bg-gradient-to-r from-gray-950 via-slate-900 to-gray-950 px-4 py-3 text-white shadow-lg"
          : `sticky top-0 z-20 border-b-2 bg-gradient-to-r px-4 py-3 text-white shadow-md ${palette.headerBorder} ${palette.headerGradient}`
      }
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={
              dark
                ? "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400 text-gray-950 shadow-sm"
                : `flex h-9 w-9 shrink-0 items-center justify-center rounded-xl shadow-sm ${palette.badgeBg} ${palette.badgeText}`
            }
          >
            <UtensilsCrossed className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-base font-extrabold tracking-tight text-white sm:text-lg">{title}</h1>
            {subtitle && (
              <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-amber-100/90">
                <span
                  className={
                    dark
                      ? "inline-block rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300"
                      : "inline-block rounded-full bg-black/20 px-2 py-0.5 text-[11px] font-semibold text-[#F8D54B]"
                  }
                >
                  {subtitle}
                </span>
              </p>
            )}
          </div>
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
          {profile && profile.role !== "cashier" && settings.features.kitchen && (
            <Link className={linkClass(pathname.startsWith("/kitchen"))} href="/kitchen">
              <ChefHat className="h-4 w-4" />
              <span>{industryLabels.kitchenLabel}</span>
            </Link>
          )}
          <button
            className="inline-flex items-center gap-1.5 rounded-xl bg-black/20 px-3 py-1.5 text-sm font-medium text-amber-50 transition hover:bg-black/35 hover:text-white"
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

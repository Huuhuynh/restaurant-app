"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { signOut } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { roleLabel } from "@/lib/labels";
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
  const profile = useSession((state) => state.profile);
  const dark = tone === "dark";

  return (
    <header className={dark ? "sticky top-0 z-10 border-b border-gray-700 bg-gray-800 px-4 py-3 text-white" : "sticky top-0 z-10 border-b bg-white px-4 py-3"}>
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{title}</h1>
          {subtitle && <p className={dark ? "text-sm text-gray-400" : "text-sm text-gray-500"}>{subtitle}</p>}
        </div>
        <div className="flex items-center gap-1 text-sm">
          {profile && (
            <span className={dark ? "mr-1 hidden text-gray-300 sm:inline" : "mr-1 hidden text-gray-500 sm:inline"}>
              {profile.displayName} · {roleLabel[profile.role]}
            </span>
          )}
          <Link className={dark ? "rounded-lg px-2 py-1 hover:bg-gray-700" : "rounded-lg px-2 py-1 text-gray-600 hover:bg-gray-100"} href="/">
            Trang chủ
          </Link>
          {profile && profile.role !== "kitchen" && (
            <Link className={dark ? "rounded-lg px-2 py-1 hover:bg-gray-700" : "rounded-lg px-2 py-1 text-gray-600 hover:bg-gray-100"} href="/admin">
              Admin
            </Link>
          )}
          {profile && profile.role !== "cashier" && (
            <Link className={dark ? "rounded-lg px-2 py-1 hover:bg-gray-700" : "rounded-lg px-2 py-1 text-gray-600 hover:bg-gray-100"} href="/kitchen">
              Bếp
            </Link>
          )}
          <button
            className={dark ? "rounded-lg px-2 py-1 hover:bg-gray-700" : "rounded-lg px-2 py-1 text-gray-600 hover:bg-gray-100"}
            type="button"
            onClick={async () => {
              await signOut(auth);
              router.replace("/login");
            }}
          >
            Thoát
          </button>
        </div>
      </div>
    </header>
  );
}

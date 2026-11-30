"use client";

import Link from "next/link";
import { signOut } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { roleLabel } from "@/lib/labels";
import { useSession } from "@/lib/session";

export default function Home() {
  const { profile, ready } = useSession();

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-orange-50 to-amber-100 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-xl">
        <h1 className="mb-2 text-3xl font-bold text-orange-600">Quán Ăn</h1>
        <p className="mb-8 text-gray-500">Đặt món, bếp và quản lý</p>

        {ready && profile && (
          <p className="mb-4 text-sm text-gray-600">
            Xin chào {profile.displayName} · {roleLabel[profile.role]}
          </p>
        )}

        <div className="space-y-4">
          <Link className="block w-full rounded-xl bg-orange-500 py-4 font-medium text-white transition hover:bg-orange-600" href="/customer">
            Customer App
            <span className="block text-sm font-normal opacity-80">Quét QR · Đặt món</span>
          </Link>
          <Link className="block w-full rounded-xl bg-emerald-500 py-4 font-medium text-white transition hover:bg-emerald-600" href="/kitchen">
            Kitchen App
            <span className="block text-sm font-normal opacity-80">Nhận order realtime</span>
          </Link>
          <Link className="block w-full rounded-xl bg-blue-500 py-4 font-medium text-white transition hover:bg-blue-600" href="/admin">
            Admin App
            <span className="block text-sm font-normal opacity-80">Món, bàn, đơn, báo cáo</span>
          </Link>
        </div>

        <div className="mt-6">
          {ready && profile ? (
            <button className="text-sm text-gray-500" type="button" onClick={() => void signOut(auth)}>
              Đăng xuất
            </button>
          ) : (
            <Link className="text-sm text-gray-500" href="/login">
              Đăng nhập nhân viên
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

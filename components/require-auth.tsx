"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { signOut } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { useSession } from "@/lib/session";
import type { User } from "@/types";

export const ADMIN_ROLES: User["role"][] = ["owner", "admin", "cashier"];
export const KITCHEN_ROLES: User["role"][] = ["owner", "admin", "kitchen"];

export function RequireAuth({
  allow,
  children,
}: {
  allow: User["role"][];
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { authUser, profile, ready } = useSession();

  useEffect(() => {
    if (!ready) return;
    if (!authUser) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    if (profile && profile.isActive && !allow.includes(profile.role)) {
      router.replace(profile.role === "kitchen" ? "/kitchen" : "/admin");
    }
  }, [allow, authUser, pathname, profile, ready, router]);

  if (!ready || !authUser) {
    return <p className="p-8 text-center text-gray-500">Đang kiểm tra đăng nhập...</p>;
  }

  if (!profile) return <MissingProfile uid={authUser.uid} email={authUser.email ?? ""} />;
  if (!profile.isActive) {
    return (
      <div className="mx-auto max-w-md p-8 text-center">
        <p className="font-medium">Tài khoản đã bị khóa.</p>
        <button className="mt-4 text-sm text-orange-600" onClick={() => signOut(auth)} type="button">
          Đăng xuất
        </button>
      </div>
    );
  }
  if (!allow.includes(profile.role)) {
    return (
      <p className="p-8 text-center text-gray-500">
        Bạn không có quyền truy cập trang này. Đang chuyển về {profile.role === "kitchen" ? "trang Bếp" : "trang Admin"}...
      </p>
    );
  }

  return children;
}

function MissingProfile({ uid, email }: { uid: string; email: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <div className="mx-auto max-w-lg p-6">
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
        <h1 className="text-lg font-semibold">Chưa có hồ sơ nhân viên</h1>
        <p className="mt-2">
          Tài khoản {email || "này"} đã đăng nhập, nhưng Firestore chưa có document <code>users/{uid}</code>.
        </p>
        <p className="mt-3">Tạo document đó với ID đúng bằng UID, rồi thêm các field:</p>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-white p-3 text-xs">{`{
  "displayName": "Chủ quán",
  "email": "${email}",
  "role": "owner",
  "isActive": true
}`}</pre>
        <p className="mt-2">role nhận một trong: owner, admin, kitchen, cashier.</p>
        <div className="mt-4 flex gap-3">
          <button
            className="rounded-lg bg-amber-600 px-3 py-2 text-white"
            type="button"
            onClick={async () => {
              await navigator.clipboard.writeText(uid);
              setCopied(true);
            }}
          >
            {copied ? "Đã chép UID" : "Chép UID"}
          </button>
          <button className="rounded-lg px-3 py-2" type="button" onClick={() => signOut(auth)}>
            Đăng xuất
          </button>
        </div>
      </div>
    </div>
  );
}

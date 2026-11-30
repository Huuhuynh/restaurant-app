"use client";

import { useState } from "react";
import { MenuPanel } from "@/components/admin/menu-panel";
import { OrdersPanel } from "@/components/admin/orders-panel";
import { ReportsPanel } from "@/components/admin/reports-panel";
import { TablesPanel } from "@/components/admin/tables-panel";
import { ADMIN_ROLES, RequireAuth } from "@/components/require-auth";
import { StaffHeader } from "@/components/staff-header";
import { useSession } from "@/lib/session";
import type { User } from "@/types";

type Tab = "menu" | "tables" | "orders" | "reports";

const tabs: { id: Tab; label: string; roles: User["role"][] }[] = [
  { id: "menu", label: "Món", roles: ["owner", "admin"] },
  { id: "tables", label: "Bàn", roles: ["owner", "admin"] },
  { id: "orders", label: "Đơn", roles: ["owner", "admin", "cashier"] },
  { id: "reports", label: "Báo cáo", roles: ["owner", "admin", "cashier"] },
];

export default function AdminPage() {
  return (
    <RequireAuth allow={ADMIN_ROLES}>
      <AdminHome />
    </RequireAuth>
  );
}

function AdminHome() {
  const profile = useSession((state) => state.profile);
  const visibleTabs = tabs.filter((tab) => profile && tab.roles.includes(profile.role));
  const [tab, setTab] = useState<Tab>(profile?.role === "cashier" ? "orders" : "menu");
  const current = visibleTabs.some((item) => item.id === tab) ? tab : visibleTabs[0]?.id ?? "orders";

  return (
    <div className="min-h-screen bg-gray-50">
      <StaffHeader subtitle="Quản lý quán" title="Admin" />
      <main className="mx-auto max-w-5xl p-4">
        <div className="mb-4 flex gap-2 overflow-x-auto">
          {visibleTabs.map((item) => (
            <button
              className={current === item.id ? "rounded-xl bg-blue-500 px-4 py-2 text-sm font-medium text-white" : "rounded-xl bg-white px-4 py-2 text-sm font-medium"}
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {current === "menu" && <MenuPanel />}
        {current === "tables" && <TablesPanel />}
        {current === "orders" && <OrdersPanel />}
        {current === "reports" && <ReportsPanel />}
        <p className="mt-8 text-xs leading-5 text-gray-400">
          Nhân viên mới: tạo user Email/Password trong Firebase Authentication, rồi thêm document users với đúng UID và role owner, admin, kitchen hoặc cashier.
          Nhớ Publish lại file firestore.rules.
        </p>
      </main>
    </div>
  );
}

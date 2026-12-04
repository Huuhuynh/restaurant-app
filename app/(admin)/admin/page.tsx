"use client";

import { useState, type ComponentType } from "react";
import { BarChart3, Boxes, CalendarClock, ClipboardList, LayoutDashboard, QrCode, Receipt, Users, UtensilsCrossed } from "lucide-react";
import { InventoryPanel } from "@/components/admin/inventory-panel";
import { MenuPanel } from "@/components/admin/menu-panel";
import { OrdersPanel } from "@/components/admin/orders-panel";
import { OverviewPanel } from "@/components/admin/overview-panel";
import { PosPanel } from "@/components/admin/pos-panel";
import { ReportsPanel } from "@/components/admin/reports-panel";
import { ReservationsPanel } from "@/components/admin/reservations-panel";
import { TablesPanel } from "@/components/admin/tables-panel";
import { UsersPanel } from "@/components/admin/users-panel";
import { ADMIN_ROLES, RequireAuth } from "@/components/require-auth";
import { StaffHeader } from "@/components/staff-header";
import { roleLabel } from "@/lib/labels";
import { useSession } from "@/lib/session";
import type { User } from "@/types";

type Tab = "overview" | "pos" | "reservations" | "menu" | "tables" | "orders" | "inventory" | "reports" | "users";

const tabs: { id: Tab; label: string; icon: ComponentType<{ className?: string }>; roles: User["role"][] }[] = [
  { id: "overview", label: "Tổng quan", icon: LayoutDashboard, roles: ["owner", "admin", "cashier"] },
  { id: "pos", label: "Lên đơn", icon: ClipboardList, roles: ["owner", "admin", "cashier"] },
  { id: "reservations", label: "Đặt bàn", icon: CalendarClock, roles: ["owner", "admin", "cashier"] },
  { id: "menu", label: "Món", icon: UtensilsCrossed, roles: ["owner", "admin"] },
  { id: "tables", label: "Bàn", icon: QrCode, roles: ["owner", "admin", "cashier"] },
  { id: "orders", label: "Đơn", icon: Receipt, roles: ["owner", "admin", "cashier"] },
  { id: "inventory", label: "Kho", icon: Boxes, roles: ["owner", "admin", "cashier"] },
  { id: "reports", label: "Báo cáo", icon: BarChart3, roles: ["owner", "admin", "cashier"] },
  { id: "users", label: "Nhân viên", icon: Users, roles: ["owner", "admin"] },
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
  const [tab, setTab] = useState<Tab>("overview");
  const current = visibleTabs.some((item) => item.id === tab) ? tab : visibleTabs[0]?.id ?? "overview";

  return (
    <div className="min-h-screen bg-gray-50">
      <StaffHeader subtitle={profile ? roleLabel[profile.role] : "Quản lý"} title="Him Lam Restaurants - ベトナム料理" />
      <main className="mx-auto max-w-6xl p-4">
        <nav
          aria-label="Điều hướng quản trị"
          className="mb-5 flex gap-1.5 overflow-x-auto rounded-2xl border border-gray-100 bg-white p-1.5 shadow-sm"
        >
          {visibleTabs.map((item) => {
            const Icon = item.icon;
            const active = current === item.id;
            return (
              <button
                className={
                  active
                    ? "inline-flex shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-blue-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition"
                    : "inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-gray-600 transition hover:bg-gray-100/80 hover:text-gray-900"
                }
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
              >
                <Icon className={active ? "h-4 w-4 text-white" : "h-4 w-4 text-gray-400"} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
        {current === "overview" && <OverviewPanel />}
        {current === "pos" && <PosPanel />}
        {current === "reservations" && <ReservationsPanel />}
        {current === "menu" && <MenuPanel />}
        {current === "tables" && <TablesPanel />}
        {current === "orders" && <OrdersPanel />}
        {current === "inventory" && <InventoryPanel />}
        {current === "reports" && <ReportsPanel />}
        {current === "users" && <UsersPanel />}
        <footer className="mt-8 border-t border-gray-200/80 pt-4 text-center text-xs leading-5 text-gray-500">
          <p className="font-semibold text-gray-700">Him Lam Restaurants - ベトナム料理</p>
          <p>〒532-0026 大阪府大阪市淀川区塚本2丁目28-14 · TEL: 070-8947-6868</p>
        </footer>
      </main>
    </div>
  );
}
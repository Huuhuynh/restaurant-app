"use client";

import { useState, type ComponentType } from "react";
import {
  BarChart3,
  Boxes,
  CalendarClock,
  ClipboardList,
  LayoutDashboard,
  QrCode,
  Receipt,
  Settings,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { InventoryPanel } from "@/components/admin/inventory-panel";
import { MenuPanel } from "@/components/admin/menu-panel";
import { OrdersPanel } from "@/components/admin/orders-panel";
import { OverviewPanel } from "@/components/admin/overview-panel";
import { PosPanel } from "@/components/admin/pos-panel";
import { ReportsPanel } from "@/components/admin/reports-panel";
import { ReservationsPanel } from "@/components/admin/reservations-panel";
import { SettingsPanel } from "@/components/admin/settings-panel";
import { TablesPanel } from "@/components/admin/tables-panel";
import { UsersPanel } from "@/components/admin/users-panel";
import { ADMIN_ROLES, RequireAuth } from "@/components/require-auth";
import { StaffHeader } from "@/components/staff-header";
import { roleLabel } from "@/lib/labels";
import { useSession } from "@/lib/session";
import { formatStoreTitle, INDUSTRY_PRESETS, useStoreSettings, type StoreFeatures } from "@/lib/store-settings";
import type { User } from "@/types";

type Tab =
  | "overview"
  | "pos"
  | "reservations"
  | "menu"
  | "tables"
  | "orders"
  | "inventory"
  | "reports"
  | "users"
  | "settings";

const tabs: {
  id: Tab;
  label: string;
  icon: ComponentType<{ className?: string }>;
  roles: User["role"][];
  feature?: keyof StoreFeatures;
}[] = [
  { id: "overview", label: "Tổng quan", icon: LayoutDashboard, roles: ["owner", "admin", "cashier"] },
  { id: "pos", label: "Lên đơn", icon: ClipboardList, roles: ["owner", "admin", "cashier"] },
  { id: "reservations", label: "Đặt bàn", icon: CalendarClock, roles: ["owner", "admin", "cashier"], feature: "reservations" },
  { id: "menu", label: "Món", icon: UtensilsCrossed, roles: ["owner", "admin"] },
  { id: "tables", label: "Bàn", icon: QrCode, roles: ["owner", "admin", "cashier"], feature: "tables" },
  { id: "orders", label: "Đơn", icon: Receipt, roles: ["owner", "admin", "cashier"] },
  { id: "inventory", label: "Kho", icon: Boxes, roles: ["owner", "admin", "cashier"], feature: "inventory" },
  { id: "reports", label: "Báo cáo", icon: BarChart3, roles: ["owner", "admin", "cashier"] },
  { id: "users", label: "Nhân viên", icon: Users, roles: ["owner", "admin"] },
  { id: "settings", label: "Cài đặt", icon: Settings, roles: ["owner", "admin"] },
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
  const settings = useStoreSettings((state) => state.settings);
  const industryLabels = INDUSTRY_PRESETS[settings.industry].labels;

  const visibleTabs = tabs
    .filter((tab) => {
      if (!profile || !tab.roles.includes(profile.role)) return false;
      if (tab.feature && !settings.features[tab.feature]) return false;
      return true;
    })
    .map((tab) => (tab.id === "menu" ? { ...tab, label: industryLabels.itemTab } : tab));

  const [tab, setTab] = useState<Tab>("overview");
  const current = visibleTabs.some((item) => item.id === tab) ? tab : visibleTabs[0]?.id ?? "overview";

  return (
    <div className="min-h-screen bg-gray-50">
      <StaffHeader subtitle={profile ? roleLabel[profile.role] : "Quản lý"} title={formatStoreTitle(settings)} />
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
        {current === "settings" && <SettingsPanel />}
        <footer className="mt-8 border-t border-gray-200/80 pt-4 text-center text-xs leading-5 text-gray-500">
          <p className="font-semibold text-gray-700">{formatStoreTitle(settings)}</p>
          {(settings.address || settings.phone) && (
            <p>
              {[settings.address, settings.phone ? `TEL: ${settings.phone}` : ""].filter(Boolean).join(" · ")}
            </p>
          )}
        </footer>
      </main>
    </div>
  );
}
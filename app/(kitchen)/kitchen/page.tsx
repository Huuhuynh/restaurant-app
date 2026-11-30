"use client";

import { RequireAuth, KITCHEN_ROLES } from "@/components/require-auth";
import { KitchenBoard } from "@/components/kitchen-board";

export default function KitchenPage() {
  return (
    <RequireAuth allow={KITCHEN_ROLES}>
      <KitchenBoard />
    </RequireAuth>
  );
}

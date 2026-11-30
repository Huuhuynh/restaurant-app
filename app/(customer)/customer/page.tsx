import { Suspense } from "react";
import { CustomerMenu } from "@/components/customer-menu";

export default function CustomerPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-gray-500">Đang tải menu...</div>}>
      <CustomerMenu />
    </Suspense>
  );
}

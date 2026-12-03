import { Suspense } from "react";
import { BookingForm } from "@/components/booking-form";

export default function BookingPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-gray-500">Đang tải trang đặt bàn...</div>}>
      <BookingForm />
    </Suspense>
  );
}

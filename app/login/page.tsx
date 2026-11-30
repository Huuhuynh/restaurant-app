import { Suspense } from "react";
import { LoginForm } from "@/components/login-form";

export default function LoginPage() {
  return (
    <Suspense fallback={<p className="p-8 text-center text-gray-500">Đang tải...</p>}>
      <LoginForm />
    </Suspense>
  );
}
